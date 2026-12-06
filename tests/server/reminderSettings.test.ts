// @vitest-environment node
import { get, pair, payment, userIdOf } from './pair';
import { setup } from './setup';

let ctx: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ctx = await setup();
}, 60_000);
afterAll(() => ctx.db.close());

let tg = 9000;
const user = async (id: string) =>
  (await ctx.db.query<{ timezone: string | null; bot_allowed: boolean; reminders_checked_on: unknown }>(
    'select timezone, bot_allowed, reminders_checked_on from users where id = $1', [id],
  ))[0];

test('x-tz сохраняется, неверный пояс игнорируется', async () => {
  const id = ++tg;
  await ctx.as(id, { tz: 'Asia/Almaty' })('GET', '/api/me');
  const uid = await userIdOf(ctx, id);
  expect((await user(uid)).timezone).toBe('Asia/Almaty');
  await ctx.as(id, { tz: 'Mars/Base' })('GET', '/api/me');
  expect((await user(uid)).timezone).toBe('Asia/Almaty');
  await ctx.as(id, { tz: 'Europe/Moscow' })('GET', '/api/me');
  expect((await user(uid)).timezone).toBe('Europe/Moscow');
});

test('allows_write_to_pm: при первом входе ставит botAllowed; позже не меняет его ни в какую сторону', async () => {
  const id = ++tg;
  expect((await ctx.as(id, { allowsWrite: true })('GET', '/api/me')).data.botAllowed).toBe(true);
  expect((await ctx.as(id)('GET', '/api/me')).data.botAllowed).toBe(true);
  expect((await ctx.as(id, { allowsWrite: false })('GET', '/api/me')).data.botAllowed).toBe(true);
  // Уже знакомый человек: поле из Telegram не включает отправку после блокировки бота.
  const known = ++tg;
  await ctx.as(known)('GET', '/api/me');
  expect((await ctx.as(known, { allowsWrite: true })('GET', '/api/me')).data.botAllowed).toBe(false);
});

test('GET /api/me по умолчанию: remindHour 10, botAllowed false', async () => {
  const r = await ctx.as(++tg)('GET', '/api/me');
  expect(r.data).toMatchObject({ remindHour: 10, botAllowed: false });
});

test('PATCH /api/me: remindHour 21 сохраняется; 24, 9.5, "x" → 400; botAllowed false → 400', async () => {
  const me = ctx.as(++tg);
  const r = await me('PATCH', '/api/me', { remindHour: 21 });
  expect(r.status).toBe(200);
  expect(r.data).toMatchObject({ remindHour: 21, botAllowed: false });
  expect(r.data.calendars).toHaveLength(1);
  for (const bad of [24, -1, 9.5, 'x']) expect((await me('PATCH', '/api/me', { remindHour: bad })).status).toBe(400);
  expect((await me('PATCH', '/api/me', { botAllowed: false })).status).toBe(400);
  expect((await me('PATCH', '/api/me', { botAllowed: true })).data.botAllowed).toBe(true);
  expect((await me('GET', '/api/me')).data.remindHour).toBe(21);
});

test('PUT reminders: myReminders false, только у себя; чужой календарь → 404', async () => {
  const p = await pair(ctx);
  expect((await get(p.owner, p.base)).myReminders).toBe(true);
  const r = await p.owner('PUT', `${p.base}/reminders`, { on: false });
  expect(r.status).toBe(200);
  expect(r.data.myReminders).toBe(false);
  expect((await get(p.member, p.base)).myReminders).toBe(true);
  expect((await p.owner('PUT', `${p.base}/reminders`, { on: 'no' })).status).toBe(400);
  expect((await ctx.as(++tg)('PUT', `${p.base}/reminders`, { on: false })).status).toBe(404);
});

test('создание и изменение траты сбрасывает reminders_checked_on у всех участников', async () => {
  const p = await pair(ctx);
  const check = () => ctx.db.query("update users set reminders_checked_on = '2026-12-03' where id = any($1::uuid[])", [[p.ownerId, p.memberId]]);
  await check();
  const e = payment(p);
  expect((await p.member('POST', `${p.base}/expenses`, e)).status).toBe(200);
  expect((await user(p.ownerId)).reminders_checked_on).toBeNull();
  expect((await user(p.memberId)).reminders_checked_on).toBeNull();
  await check();
  const { id, ...input } = e;
  const r = await p.owner('PATCH', `${p.base}/expenses/${id}`, { scope: 'following', month: '2026-12', version: 1, ...input, day: 12 });
  expect(r.status).toBe(200);
  expect((await user(p.memberId)).reminders_checked_on).toBeNull();
});

test('включение «Мои напоминания» и смена часа сбрасывают checked_on только себе', async () => {
  const p = await pair(ctx);
  const check = () => ctx.db.query("update users set reminders_checked_on = '2026-12-03' where id = any($1::uuid[])", [[p.ownerId, p.memberId]]);
  await check();
  await p.owner('PUT', `${p.base}/reminders`, { on: true });
  expect((await user(p.ownerId)).reminders_checked_on).toBeNull();
  expect((await user(p.memberId)).reminders_checked_on).not.toBeNull();
  await check();
  await p.member('PATCH', '/api/me', { remindHour: 8 });
  expect((await user(p.memberId)).reminders_checked_on).toBeNull();
  expect((await user(p.ownerId)).reminders_checked_on).not.toBeNull();
});
