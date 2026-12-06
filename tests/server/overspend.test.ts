// @vitest-environment node
import type { Send } from '../../server/bot';
import { runOverspend } from '../../server/overspend';
import { pair, payment, type Pair } from './pair';
import { NOW, setup } from './setup';

let ctx: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  ctx = await setup();
}, 60_000);
afterEach(() => ctx.db.close());

const DAY = 86400;
function fakeSend(result: 'ok' | 'blocked' = 'ok') {
  const sent: { chatId: number; text: string; url: string }[] = [];
  const send: Send = async (chatId, text, url) => (sent.push({ chatId, text, url }), result);
  return { send, sent };
}
const run = (send: Send, now = NOW) => runOverspend({ withSql: (fn) => fn(ctx.db), send, botUsername: 'test_bot', now });
const opts = { tz: 'Europe/Moscow', allowsWrite: true };

async function setupOver(p: Pair, factAmount = 9000) {
  await ctx.db.query('update calendars set paid_until = to_timestamp($2), name = $3 where id = $1', [p.cal, NOW + 20 * DAY, 'Семья']);
  await p.owner('POST', `${p.base}/expenses`, payment(p, { amount: 8000 }));
  const r = await p.owner('POST', `${p.base}/facts`, { id: crypto.randomUUID(), categoryId: p.home, date: '2026-12-02', amount: factAmount });
  expect(r.status).toBe(200);
}

test('перерасход: обоим участникам одно сообщение; повтор молчит', async () => {
  const p = await pair(ctx, opts);
  await setupOver(p);
  const f = fakeSend();
  expect(await run(f.send)).toEqual({ sent: 2 });
  const text = 'Календарь «Семья»: в декабре траты превысили план. Дом — на 1 000 ₽.';
  expect(f.sent).toEqual(
    expect.arrayContaining([
      { chatId: p.ownerTg, text, url: 'https://t.me/test_bot?startapp' },
      { chatId: p.memberTg, text, url: 'https://t.me/test_bot?startapp' },
    ]),
  );
  expect(await run(f.send)).toEqual({ sent: 0 });
});

test('в пределах плана — молчим', async () => {
  const p = await pair(ctx, opts);
  await setupOver(p, 3000);
  const f = fakeSend();
  expect(await run(f.send)).toEqual({ sent: 0 });
});

test('без напоминаний или без разрешения боту — не пишем', async () => {
  const p = await pair(ctx, opts);
  await setupOver(p);
  await ctx.db.query('update members set reminders = false where user_id = $1', [p.memberId]);
  await ctx.db.query('update users set bot_allowed = false where id = $1', [p.ownerId]);
  const f = fakeSend();
  expect(await run(f.send)).toEqual({ sent: 0 });
});

test('категория без плана — не перерасход', async () => {
  const p = await pair(ctx, opts);
  await ctx.db.query('update calendars set paid_until = to_timestamp($2) where id = $1', [p.cal, NOW + 20 * DAY]);
  await p.owner('POST', `${p.base}/facts`, { id: crypto.randomUUID(), categoryId: p.gifts, date: '2026-12-02', amount: 500 });
  const f = fakeSend();
  expect(await run(f.send)).toEqual({ sent: 0 });
});

test('скрытая трата: тому, от кого скрыта, план не виден — ему не пишем', async () => {
  const p = await pair(ctx, opts);
  await ctx.db.query('update calendars set paid_until = to_timestamp($2) where id = $1', [p.cal, NOW + 20 * DAY]);
  await p.owner('POST', `${p.base}/expenses`, { ...payment(p, { amount: 8000 }), hiddenFrom: [p.memberId] });
  await p.owner('POST', `${p.base}/facts`, { id: crypto.randomUUID(), categoryId: p.home, date: '2026-12-02', amount: 9000 });
  const f = fakeSend();
  expect(await run(f.send)).toEqual({ sent: 1 });
  expect(f.sent[0].chatId).toBe(p.ownerTg);
});

test('бесплатный календарь — молчим', async () => {
  const p = await pair(ctx, opts);
  await setupOver(p);
  await ctx.db.query('update calendars set paid_until = null where id = $1', [p.cal]);
  const f = fakeSend();
  expect(await run(f.send)).toEqual({ sent: 0 });
});

test('бот заблокирован — bot_allowed снимается', async () => {
  const p = await pair(ctx, opts);
  await setupOver(p);
  const f = fakeSend('blocked');
  await run(f.send);
  const rows = await ctx.db.query<{ bot_allowed: boolean }>('select bot_allowed from users where id = any($1)', [[p.ownerId, p.memberId]]);
  expect(rows.every((r) => !r.bot_allowed)).toBe(true);
});
