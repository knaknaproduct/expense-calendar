// @vitest-environment node
import { get, pair, payment, userIdOf } from './pair';
import { NOW, setup } from './setup';

let ctx: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ctx = await setup();
}, 60_000);
afterAll(() => ctx.db.close());
afterEach(() => {
  ctx.bot.calls.length = 0;
});

const DAY = 86400;

test('согласие: сначала нет, после POST — версия и время', async () => {
  const me = ctx.as(91_001);
  expect((await me('GET', '/api/me')).data.consentVersion).toBeNull();
  expect((await me('POST', '/api/me/consent', { version: 0 })).status).toBe(400);
  const r = await me('POST', '/api/me/consent', { version: 1 });
  expect(r.status).toBe(200);
  expect(r.data.consentVersion).toBe(1);
  const [u] = await ctx.db.query<{ t: number }>('select extract(epoch from consent_at)::int as t from users where id = $1', [await userIdOf(ctx, 91_001)]);
  expect(u.t).toBe(NOW);
});

test('удаление: свой календарь исчезает, вход создаёт нового пользователя', async () => {
  const me = ctx.as(91_002);
  const cal = (await me('GET', '/api/me')).data.calendars[0].id;
  const oldId = await userIdOf(ctx, 91_002);
  expect((await me('DELETE', '/api/me')).status).toBe(204);
  expect(await ctx.db.query('select 1 from calendars where id = $1', [cal])).toHaveLength(0);
  expect(await ctx.db.query('select 1 from users where id = $1', [oldId])).toHaveLength(0);
  const again = (await me('GET', '/api/me')).data;
  expect(again.calendars).toHaveLength(1);
  expect(again.calendars[0].id).not.toBe(cal);
  expect(again.consentVersion).toBeNull();
});

test('удаление владельца общего календаря: права у самого давнего участника, записи без автора', async () => {
  const p = await pair(ctx);
  const e = payment(p);
  await p.owner('POST', `${p.base}/expenses`, e);
  expect((await p.owner('DELETE', '/api/me')).status).toBe(204);
  const s = await get(p.member, p.base);
  expect(s.role).toBe('owner');
  expect(s.members.map((m) => m.userId)).toEqual([p.memberId]);
  expect(s.expenses.find((x) => x.id === e.id)?.createdBy).toBeNull();
});

test('удаление участника: календарь владельца цел, участника в нём нет', async () => {
  const p = await pair(ctx);
  expect((await p.member('DELETE', '/api/me')).status).toBe(204);
  const s = await get(p.owner, p.base);
  expect(s.members.map((m) => m.userId)).toEqual([p.ownerId]);
});

test('удаление плательщика: автопродление отменяется, платёж остаётся для учёта', async () => {
  const p = await pair(ctx);
  await ctx.db.query(
    `insert into payments (id, calendar_id, payer_id, payer_tg, plan, stars, days, auto_renew, subscription_id)
     values ('ch-del', $1, $2, $3, 'month', 200, 30, true, 'ch-del')`,
    [p.cal, p.memberId, String(p.memberTg)],
  );
  await ctx.db.query('update calendars set paid_until = to_timestamp($2), paid_by = $3 where id = $1', [p.cal, NOW + 20 * DAY, p.memberId]);
  expect((await p.member('DELETE', '/api/me')).status).toBe(204);
  expect(ctx.bot.of('cancelSubscription').map((c) => c.args)).toEqual([[String(p.memberTg), 'ch-del']]);
  const [pay] = await ctx.db.query<{ payer_id: string | null; canceled: boolean }>(
    'select payer_id, canceled_at is not null as canceled from payments where id = $1',
    ['ch-del'],
  );
  expect(pay).toEqual({ payer_id: null, canceled: true });
});

test('ошибка Telegram при отмене не мешает удалению', async () => {
  const p = await pair(ctx);
  await ctx.db.query(
    `insert into payments (id, calendar_id, payer_id, payer_tg, plan, stars, days, auto_renew, subscription_id)
     values ('ch-del2', $1, $2, $3, 'month', 200, 30, true, 'ch-del2')`,
    [p.cal, p.ownerId, String(p.ownerTg)],
  );
  await ctx.db.query('update calendars set paid_until = to_timestamp($2), paid_by = $3 where id = $1', [p.cal, NOW + 20 * DAY, p.ownerId]);
  ctx.bot.state.failCancel = true;
  expect((await p.owner('DELETE', '/api/me')).status).toBe(204);
  ctx.bot.state.failCancel = false;
});
