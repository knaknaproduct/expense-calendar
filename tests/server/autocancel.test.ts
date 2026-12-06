// @vitest-environment node
import { pair, type Pair } from './pair';
import { NOW, setup } from './setup';

let ctx: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ctx = await setup();
}, 60_000);
afterAll(() => ctx.db.close());
afterEach(() => {
  ctx.bot.calls.length = 0;
  ctx.bot.state.failCancel = false;
});

const DAY = 86400;
async function subscribe(p: Pair, payer: 'owner' | 'member') {
  const charge = `ch-${crypto.randomUUID()}`;
  const payerId = payer === 'owner' ? p.ownerId : p.memberId;
  const payerTg = String(payer === 'owner' ? p.ownerTg : p.memberTg);
  await ctx.db.query(
    `insert into payments (id, calendar_id, payer_id, payer_tg, plan, stars, days, auto_renew, subscription_id)
     values ($1, $2, $3, $4, 'month', 200, 30, true, $1)`,
    [charge, p.cal, payerId, payerTg],
  );
  await ctx.db.query('update calendars set paid_until = to_timestamp($2), paid_by = $3 where id = $1', [p.cal, NOW + 20 * DAY, payerId]);
  return { charge, payerTg };
}
const paidUntil = async (cal: string) => (await ctx.db.query<{ t: number }>('select extract(epoch from paid_until)::int as t from calendars where id = $1', [cal]))[0].t;

test('плательщик вышел — cancelSubscription вызван, paid_until прежний', async () => {
  const p = await pair(ctx);
  const { charge, payerTg } = await subscribe(p, 'member');
  expect((await p.member('DELETE', `${p.base}/members/me`)).status).toBe(204);
  expect(ctx.bot.of('cancelSubscription').map((c) => c.args)).toEqual([[payerTg, charge]]);
  expect(await paidUntil(p.cal)).toBe(NOW + 20 * DAY);
  expect((await p.owner('GET', `${p.base}/billing`)).data.renewing).toBe(false);
});

test('плательщика убрал владелец — то же', async () => {
  const p = await pair(ctx);
  const { charge } = await subscribe(p, 'member');
  expect((await p.owner('DELETE', `${p.base}/members/${p.memberId}`)).status).toBe(200);
  expect(ctx.bot.of('cancelSubscription').map((c) => c.args[1])).toEqual([charge]);
});

test('вышел не плательщик — отмены нет', async () => {
  const p = await pair(ctx);
  await subscribe(p, 'owner');
  expect((await p.member('DELETE', `${p.base}/members/me`)).status).toBe(204);
  expect(ctx.bot.of('cancelSubscription')).toEqual([]);
  expect((await p.owner('GET', `${p.base}/billing`)).data.renewing).toBe(true);
});

test('календарь удалён — отмена до удаления; платёж остался с calendar_id null', async () => {
  const p = await pair(ctx);
  const { charge } = await subscribe(p, 'member');
  expect((await p.owner('DELETE', p.base)).status).toBe(204);
  expect(ctx.bot.of('cancelSubscription').map((c) => c.args[1])).toEqual([charge]);
  const [row] = await ctx.db.query<{ calendar_id: string | null; canceled: boolean }>('select calendar_id, canceled_at is not null as canceled from payments where id = $1', [charge]);
  expect(row).toEqual({ calendar_id: null, canceled: true });
});

test('ошибка Telegram при отмене не мешает выходу', async () => {
  const p = await pair(ctx);
  await subscribe(p, 'member');
  ctx.bot.state.failCancel = true;
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  expect((await p.member('DELETE', `${p.base}/members/me`)).status).toBe(204);
  err.mockRestore();
  expect((await p.owner('GET', p.base)).data.members).toHaveLength(1);
});
