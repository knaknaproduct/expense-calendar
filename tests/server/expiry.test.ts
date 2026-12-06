// @vitest-environment node
import type { Send } from '../../server/bot';
import { runExpiryWarnings } from '../../server/expiry';
import { pair, type Pair } from './pair';
import { NOW, setup } from './setup';

let ctx: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  ctx = await setup();
}, 60_000);
afterEach(() => ctx.db.close());

const DAY = 86400;
function fakeSend() {
  const sent: { chatId: number; text: string; url: string }[] = [];
  const send: Send = async (chatId, text, url) => (sent.push({ chatId, text, url }), 'ok');
  return { send, sent };
}
const run = (send: Send, now = NOW) => runExpiryWarnings({ withSql: (fn) => fn(ctx.db), send, botUsername: 'test_bot', now });
const opts = { tz: 'Europe/Moscow', allowsWrite: true };
/** Срок кончается через 2,5 дня (6 декабря 00:13 МСК при NOW = 3 декабря 15:13 МСК). */
async function ending(p: Pair, payer: 'owner' | 'member', renew = false) {
  const payerId = payer === 'owner' ? p.ownerId : p.memberId;
  await ctx.db.query('update calendars set paid_until = to_timestamp($2), paid_by = $3, name = $4 where id = $1', [p.cal, NOW + 2.5 * DAY, payerId, 'Семья']);
  if (renew)
    await ctx.db.query(
      `insert into payments (id, calendar_id, payer_id, payer_tg, plan, stars, days, auto_renew, subscription_id) values ('ch-r', $1, $2, '1', 'month', 200, 30, true, 'ch-r')`,
      [p.cal, payerId],
    );
}

test('за 3 дня до конца без автопродления — плательщику одно сообщение; повторный запуск молчит', async () => {
  const p = await pair(ctx, opts);
  await ending(p, 'member');
  const f = fakeSend();
  expect(await run(f.send)).toEqual({ sent: 1 });
  expect(f.sent).toEqual([{ chatId: p.memberTg, text: 'Платная версия календаря «Семья» закончится 6 декабря. Продлить: Настройки → Платная версия.', url: 'https://t.me/test_bot?startapp' }]);
  expect(await run(f.send)).toEqual({ sent: 0 });
});

test('больше чем за 3 дня — не предупреждаем', async () => {
  const p = await pair(ctx, opts);
  await ending(p, 'member');
  const f = fakeSend();
  expect(await run(f.send, NOW - DAY)).toEqual({ sent: 0 });
});

test('с автопродлением — не предупреждаем', async () => {
  const p = await pair(ctx, opts);
  await ending(p, 'member', true);
  const f = fakeSend();
  expect(await run(f.send)).toEqual({ sent: 0 });
});

test('плательщик ушёл — предупреждение владельцу', async () => {
  const p = await pair(ctx, opts);
  await ending(p, 'member');
  await ctx.db.query('delete from members where user_id = $1', [p.memberId]);
  const f = fakeSend();
  await run(f.send);
  expect(f.sent.map((s) => s.chatId)).toEqual([p.ownerTg]);
});

test('пробный — владельцу, свой текст', async () => {
  const p = await pair(ctx, opts);
  await ctx.db.query('update calendars set trial_until = to_timestamp($2), name = $3 where id = $1', [p.cal, NOW + 2 * DAY, 'Семья']);
  const f = fakeSend();
  await run(f.send);
  expect(f.sent).toEqual([{ chatId: p.ownerTg, text: 'Пробный период календаря «Семья» закончится 5 декабря. Продлить: Настройки → Платная версия.', url: 'https://t.me/test_bot?startapp' }]);
});

test('бот не может писать — не шлём', async () => {
  const p = await pair(ctx, { tz: 'Europe/Moscow' });
  await ending(p, 'member');
  const f = fakeSend();
  expect(await run(f.send)).toEqual({ sent: 0 });
});

test('новая оплата (новый paid_until) — предупреждение снова возможно', async () => {
  const p = await pair(ctx, opts);
  await ending(p, 'member');
  const f = fakeSend();
  await run(f.send);
  await ctx.db.query('update calendars set paid_until = paid_until + interval \'30 days\' where id = $1', [p.cal]);
  expect(await run(f.send, NOW + 30 * DAY)).toEqual({ sent: 1 });
});
