// @vitest-environment node
import { exp } from '../shared/fixtures';
import { reminderText, runReminders } from '../../server/reminders';
import type { Send } from '../../server/bot';
import { pair, payment, userIdOf, type Pair } from './pair';
import { setup } from './setup';

let ctx: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  ctx = await setup();
}, 60_000);
afterEach(() => ctx.db.close());

type Sent = { chatId: number; text: string; url: string };
/** Подделка Bot API: копит сообщения; behave(chatId) решает исход. */
function fakeSend(behave: (chatId: number) => 'ok' | 'blocked' | 'throw' = () => 'ok') {
  const sent: Sent[] = [];
  const send: Send = async (chatId, text, url) => {
    const r = behave(chatId);
    if (r === 'throw') throw new Error('Telegram 500');
    if (r === 'ok') sent.push({ chatId, text, url });
    return r;
  };
  return { send, sent };
}
const sec = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const run = (send: Send, iso: string) => runReminders({ withSql: (fn) => fn(ctx.db), send, botUsername: 'test_bot', now: sec(iso) });
/** Трату «добавили» 1 ноября: сроки в декабре уже не «прошедшие на момент добавления». */
const backdate = () => ctx.db.query("update expenses set created_at = '2026-11-01T00:00:00Z'");
async function withExpense(p: Pair, over: Record<string, unknown> = {}) {
  const r = await p.owner('POST', `${p.base}/expenses`, payment(p, { day: 12, remindDays: [3], ...over }));
  expect(r.status).toBe(200);
  await backdate();
}
const opts = (tz: string) => ({ tz, allowsWrite: true });

test('приходит в свой час по своему поясу: 10:00 Алматы, не раньше', async () => {
  const p = await pair(ctx, opts('Asia/Almaty'));
  await withExpense(p);
  const f = fakeSend();
  expect(await run(f.send, '2026-12-09T04:50:00Z')).toEqual({ sent: 0, blocked: 0, failed: 0 });
  expect(await run(f.send, '2026-12-09T05:00:00Z')).toEqual({ sent: 2, blocked: 0, failed: 0 });
  expect(f.sent.map((s) => s.chatId).sort()).toEqual([p.ownerTg, p.memberTg].sort());
  expect(f.sent[0].url).toBe('https://t.me/test_bot?startapp');
  expect(f.sent[0].text).toContain('Коммуналка');
});

test('Калькутта: час 10 наступает в 04:30 UTC; без пояса — ничего', async () => {
  const p = await pair(ctx, opts('Asia/Kolkata'));
  await withExpense(p);
  await ctx.db.query('update users set timezone = null where id = $1', [p.memberId]);
  const f = fakeSend();
  expect((await run(f.send, '2026-12-09T04:29:00Z')).sent).toBe(0);
  expect((await run(f.send, '2026-12-09T04:30:00Z')).sent).toBe(1);
  expect(f.sent[0].chatId).toBe(p.ownerTg);
});

test('повторный запуск в тот же день ничего не шлёт, даже после изменения трат', async () => {
  const p = await pair(ctx, opts('Europe/Moscow'));
  await withExpense(p);
  const f = fakeSend();
  await run(f.send, '2026-12-09T07:00:00Z');
  expect((await run(f.send, '2026-12-09T07:10:00Z')).sent).toBe(0);
  await ctx.db.query('update users set reminders_checked_on = null');
  expect((await run(f.send, '2026-12-09T07:20:00Z')).sent).toBe(0);
  expect(f.sent).toHaveLength(2);
});

test('одно сообщение на человека за день, оба календаря в нём', async () => {
  const p = await pair(ctx, opts('Europe/Moscow'));
  await ctx.db.query('delete from members where user_id = $1', [p.memberId]);
  await withExpense(p);
  const second = (await p.owner('POST', '/api/calendars', { name: 'Личный' })).data.id as string;
  const s = (await p.owner('GET', `/api/calendars/${second}`)).data;
  await p.owner('POST', `/api/calendars/${second}/expenses`, { ...payment(p, { title: 'Интернет', day: 11, remindDays: [3] }), categoryId: s.categories[2].id });
  await backdate();
  const f = fakeSend();
  expect((await run(f.send, '2026-12-09T07:00:00Z')).sent).toBe(1);
  expect(f.sent[0].text).toContain('«Мой календарь»');
  expect(f.sent[0].text).toContain('«Личный»');
  expect(f.sent[0].text).toContain('Интернет');
});

test('скрытая запись не приходит тому, от кого скрыта; автору приходит', async () => {
  const p = await pair(ctx, opts('Europe/Moscow'));
  await withExpense(p, { hiddenFrom: [p.memberId] });
  const f = fakeSend();
  expect((await run(f.send, '2026-12-09T07:00:00Z')).sent).toBe(1);
  expect(f.sent[0].chatId).toBe(p.ownerTg);
});

test('«Мои напоминания» выключены в календаре — из него ничего', async () => {
  const p = await pair(ctx, opts('Europe/Moscow'));
  await withExpense(p);
  await p.member('PUT', `${p.base}/reminders`, { on: false });
  const f = fakeSend();
  await run(f.send, '2026-12-09T07:00:00Z');
  expect(f.sent.map((s) => s.chatId)).toEqual([p.ownerTg]);
});

test('оплаченное не напоминаем', async () => {
  const p = await pair(ctx, opts('Europe/Moscow'));
  const e = payment(p, { day: 12, remindDays: [3] });
  await p.owner('POST', `${p.base}/expenses`, e);
  await backdate();
  expect((await p.owner('PUT', `${p.base}/expenses/${e.id}/months/2026-12/paid`, { paid: true, fromSavings: false })).status).toBe(200);
  const f = fakeSend();
  expect((await run(f.send, '2026-12-09T07:00:00Z')).sent).toBe(0);
});

test('бот заблокирован: bot_allowed = false, строки sent_reminders удалены, остальные получают', async () => {
  const p = await pair(ctx, opts('Europe/Moscow'));
  await withExpense(p);
  const f = fakeSend((chat) => (chat === p.ownerTg ? 'blocked' : 'ok'));
  expect(await run(f.send, '2026-12-09T07:00:00Z')).toEqual({ sent: 1, blocked: 1, failed: 0 });
  expect(f.sent.map((s) => s.chatId)).toEqual([p.memberTg]);
  expect((await p.owner('GET', '/api/me')).data.botAllowed).toBe(false);
  const rows = await ctx.db.query('select 1 from sent_reminders where user_id = $1', [p.ownerId]);
  expect(rows).toHaveLength(0);
});

test('ошибка Telegram у одного: остальные получают, у него повтор в следующий запуск', async () => {
  const p = await pair(ctx, opts('Europe/Moscow'));
  await withExpense(p);
  let fail = true;
  const f = fakeSend((chat) => (chat === p.ownerTg && fail ? 'throw' : 'ok'));
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  expect(await run(f.send, '2026-12-09T07:00:00Z')).toEqual({ sent: 1, blocked: 0, failed: 1 });
  fail = false;
  expect(await run(f.send, '2026-12-09T07:10:00Z')).toEqual({ sent: 1, blocked: 0, failed: 0 });
  expect(f.sent.map((s) => s.chatId)).toEqual([p.memberTg, p.ownerTg]);
  // В журнал не попадают названия трат и имена.
  const logged = JSON.stringify(err.mock.calls);
  expect(logged).not.toContain('Коммуналка');
  expect(logged).not.toContain(`U${p.ownerTg}`);
  err.mockRestore();
});

test('порция: 41 человек → первый запуск шлёт 40, второй — 1', async () => {
  const p = await pair(ctx, opts('Europe/Moscow'));
  await withExpense(p);
  for (let i = 0; i < 39; i++) {
    const tg = 50_000 + i;
    await ctx.as(tg, opts('Europe/Moscow'))('GET', '/api/me');
    await ctx.db.query("insert into members (calendar_id, user_id, role) values ($1, $2, 'editor')", [p.cal, await userIdOf(ctx, tg)]);
  }
  const f = fakeSend();
  expect((await run(f.send, '2026-12-09T07:00:00Z')).sent).toBe(40);
  expect((await run(f.send, '2026-12-09T07:10:00Z')).sent).toBe(1);
  expect(new Set(f.sent.map((s) => s.chatId)).size).toBe(41);
});

test('не успели за сутки: уходит в день события', async () => {
  const p = await pair(ctx, opts('Europe/Moscow'));
  await withExpense(p);
  const f = fakeSend();
  expect((await run(f.send, '2026-12-12T07:00:00Z')).sent).toBe(2);
});

test('после даты события — не уходит', async () => {
  const p = await pair(ctx, opts('Europe/Moscow'));
  await withExpense(p);
  const f = fakeSend();
  expect((await run(f.send, '2026-12-13T07:00:00Z')).sent).toBe(0);
});

test('одновременные запуски не дублируют', async () => {
  const p = await pair(ctx, opts('Europe/Moscow'));
  await withExpense(p);
  const f = fakeSend();
  await Promise.all([run(f.send, '2026-12-09T07:00:00Z'), run(f.send, '2026-12-09T07:00:00Z')]);
  expect(f.sent).toHaveLength(2);
  expect(new Set(f.sent.map((s) => s.chatId)).size).toBe(2);
});

test('reminderText: пример из плана', () => {
  const NB = ' ';
  const mortgage = exp({ title: 'Ипотека', kind: 'payment', day: 9 });
  const birthday = exp({ title: 'День рождения', kind: 'gift', personId: 'p-mama', day: 12, every: 12 });
  const text = reminderText(
    [{
      calendar: 'Семья', currency: 'RUB', people: [{ id: 'p-mama', name: 'Мама' }],
      items: [
        { expense: mortgage, date: '2026-12-09', amount: 25000, days: [0] },
        { expense: birthday, date: '2026-12-12', amount: 7000, days: [3] },
      ],
    }],
    '2026-12-09',
  );
  expect(text).toBe(`Напоминания\n\n«Семья»\n• сегодня — Ипотека, 25${NB}000${NB}₽\n• 12 декабря, через 3 дня — Мама: День рождения, 7${NB}000${NB}₽`);
});

test('reminderText: завтра, склонения, несколько календарей', () => {
  const a = exp({ title: 'А' });
  const g = (date: string) => ({ expense: a, date, amount: 1, days: [1] });
  const text = reminderText(
    [
      { calendar: 'Один', currency: 'RUB', people: [], items: [g('2026-12-10'), g('2026-12-11'), g('2026-12-14')] },
      { calendar: 'Два', currency: 'USD', people: [], items: [g('2026-12-30')] },
    ],
    '2026-12-09',
  );
  expect(text).toContain('• завтра — А');
  expect(text).toContain('• 11 декабря, через 2 дня — А');
  expect(text).toContain('• 14 декабря, через 5 дней — А');
  expect(text).toContain('• 30 декабря, через 21 день — А');
  expect(text).toContain('\n\n«Два»\n');
});
