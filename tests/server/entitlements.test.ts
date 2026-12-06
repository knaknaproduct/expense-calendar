// @vitest-environment node
import { get, pair } from './pair';
import { NOW, setup } from './setup';

let ctx: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ctx = await setup();
}, 60_000);
afterAll(() => ctx.db.close());
afterEach(() => {
  ctx.clock.now = NOW;
});

const FREE = { members: 2, aheadMonths: 6, paid: [] };
const PAID = { members: 10, aheadMonths: 24, paid: ['facts'] };

test('новый календарь бесплатный: 2 участника, 6 месяцев, без функций', async () => {
  const p = await pair(ctx);
  expect((await get(p.owner, p.base)).entitlements).toEqual(FREE);
});

test('paid_until в будущем — платно; истёк — снова бесплатно', async () => {
  const p = await pair(ctx);
  await ctx.db.query('update calendars set paid_until = to_timestamp($2) where id = $1', [p.cal, NOW + 86400]);
  expect((await get(p.owner, p.base)).entitlements).toEqual(PAID);
  ctx.clock.now = NOW + 2 * 86400;
  expect((await get(p.owner, p.base)).entitlements).toEqual(FREE);
});

test('trial_until в будущем — платно', async () => {
  const p = await pair(ctx);
  await ctx.db.query('update calendars set trial_until = to_timestamp($2) where id = $1', [p.cal, NOW + 86400]);
  expect((await get(p.member, p.base)).entitlements).toEqual(PAID);
});

test('платный календарь принимает третьего участника; после конца срока — 409, третий остаётся', async () => {
  const p = await pair(ctx);
  await ctx.db.query('update calendars set paid_until = to_timestamp($2) where id = $1', [p.cal, NOW + 86400]);
  const third = ctx.as(70_001, { startParam: 'inv_x' });
  const fourth = ctx.as(70_002, { startParam: 'inv_y' });
  const a = await p.owner('POST', `${p.base}/invites`, { hiddenExpenseIds: [] });
  expect(a.status).toBe(201);
  const code = new URL(a.data.link).searchParams.get('startapp')!.slice(4);
  expect((await third('POST', `/api/invites/${code}/accept`)).status).toBe(200);
  const b = await p.owner('POST', `${p.base}/invites`, { hiddenExpenseIds: [] });
  ctx.clock.now = NOW + 2 * 86400;
  const code2 = new URL(b.data.link).searchParams.get('startapp')!.slice(4);
  expect(await fourth('POST', `/api/invites/${code2}/accept`)).toEqual({ status: 409, data: { error: 'В календаре уже 2 участника' } });
  expect((await get(p.owner, p.base)).members).toHaveLength(3);
  expect((await p.owner('POST', `${p.base}/invites`, { hiddenExpenseIds: [] })).status).toBe(409);
});
