// @vitest-environment node
import { get, pair, type Pair } from './pair';
import { NOW, setup } from './setup';

let ctx: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ctx = await setup();
}, 60_000);
afterAll(() => ctx.db.close());
afterEach(() => {
  ctx.clock.now = NOW;
  ctx.bot.calls.length = 0;
  ctx.bot.state.failCancel = false;
});

const DAY = 86400;
/** Активная подписка: платёж-месяц от участника, paid_until через 20 дней. */
async function subscribe(p: Pair, payer: 'owner' | 'member' = 'member', charge = `ch-${crypto.randomUUID()}`) {
  const payerId = payer === 'owner' ? p.ownerId : p.memberId;
  const payerTg = String(payer === 'owner' ? p.ownerTg : p.memberTg);
  await ctx.db.query(
    `insert into payments (id, calendar_id, payer_id, payer_tg, plan, stars, days, auto_renew, subscription_id, created_at)
     values ($1, $2, $3, $4, 'month', 200, 30, true, $1, to_timestamp($5))`,
    [charge, p.cal, payerId, payerTg, NOW - 10 * DAY], // оплачен 10 дней назад: срок до NOW + 20 дней
  );
  await ctx.db.query('update calendars set paid_until = to_timestamp($2), paid_by = $3 where id = $1', [p.cal, NOW + 20 * DAY, payerId]);
  return { charge, payerTg };
}

test('billing нового календаря: обе цены, ничего не оплачено, пробный доступен владельцу', async () => {
  const p = await pair(ctx);
  const b = (await p.owner('GET', `${p.base}/billing`)).data;
  expect(b).toEqual({
    prices: { month: { stars: 200, days: 30, renews: true }, year: { stars: 1800, days: 365, renews: false } },
    paidUntil: null, trialUntil: null, paidByName: null, renewing: false, renewingMine: false, trialAvailable: true,
  });
  expect((await p.member('GET', `${p.base}/billing`)).data.trialAvailable).toBe(false);
  expect((await ctx.as(80_001)('GET', `${p.base}/billing`)).status).toBe(404);
});

test('пробный: 14 дней, второй раз — 409; другой свой календарь — тоже 409 (один раз на человека)', async () => {
  const p = await pair(ctx);
  expect((await p.member('POST', `${p.base}/trial`)).status).toBe(403);
  const r = await p.owner('POST', `${p.base}/trial`);
  expect(r.status).toBe(200);
  expect(r.data.entitlements.aheadMonths).toBe(24);
  const b = (await p.owner('GET', `${p.base}/billing`)).data;
  expect(b.trialUntil).toBe(new Date((NOW + 14 * DAY) * 1000).toISOString());
  expect(b.trialAvailable).toBe(false);
  expect(await p.owner('POST', `${p.base}/trial`)).toEqual({ status: 409, data: { error: 'Пробный период уже использован' } });
  const other = (await p.owner('POST', '/api/calendars', { name: 'Второй' })).data.id;
  expect((await p.owner('GET', `/api/calendars/${other}/billing`)).data.trialAvailable).toBe(false);
  expect((await p.owner('POST', `/api/calendars/${other}/trial`)).status).toBe(409);
});

test('пробный недоступен календарю, у которого был платёж', async () => {
  const p = await pair(ctx);
  await subscribe(p);
  await ctx.db.query('update payments set canceled_at = now() where calendar_id = $1', [p.cal]);
  expect((await p.owner('GET', `${p.base}/billing`)).data.trialAvailable).toBe(false);
  expect(await p.owner('POST', `${p.base}/trial`)).toEqual({ status: 409, data: { error: 'Календарь уже был платным' } });
});

test('счёт: payload v1|cal|month|user, 200 звёзд, подписка; year — 1800, разовый; неизвестный тариф — 400', async () => {
  const p = await pair(ctx);
  const r = await p.member('POST', `${p.base}/invoice`, { plan: 'month' });
  expect(r.status).toBe(200);
  expect(r.data.url).toMatch(/^https:\/\/t\.me\/\$invoice/);
  expect(ctx.bot.of('createInvoiceLink')[0].args[0]).toMatchObject({
    title: 'Платная версия · месяц', payload: expect.stringMatching(new RegExp(`^v2\\|${p.cal}\\|month\\|${p.memberId}\\|[0-9a-f]{8}$`)), stars: 200, subscription: true,
  });
  await p.member('POST', `${p.base}/invoice`, { plan: 'year' });
  expect(ctx.bot.of('createInvoiceLink')[1].args[0]).toMatchObject({ title: 'Платная версия · год', stars: 1800, subscription: false });
  expect((await p.member('POST', `${p.base}/invoice`, { plan: 'week' })).status).toBe(400);
});

test('при активном автопродлении счёт — 409 «Сначала отмените автопродление»', async () => {
  const p = await pair(ctx);
  await subscribe(p);
  const b = (await p.owner('GET', `${p.base}/billing`)).data;
  expect(b).toMatchObject({ renewing: true, renewingMine: false, paidByName: `U${p.memberTg}` });
  expect(await p.owner('POST', `${p.base}/invoice`, { plan: 'year' })).toEqual({ status: 409, data: { error: 'Сначала отмените автопродление' } });
});

test('отмена автопродления: только плательщик; cancelSubscription(payerTg, subscriptionId); срок остаётся', async () => {
  const p = await pair(ctx);
  const { charge, payerTg } = await subscribe(p);
  expect(await p.owner('POST', `${p.base}/subscription/cancel`)).toEqual({ status: 403, data: { error: 'Отменить может тот, кто оплатил' } });
  const r = await p.member('POST', `${p.base}/subscription/cancel`);
  expect(r.status).toBe(200);
  expect(r.data).toMatchObject({ renewing: false, paidUntil: new Date((NOW + 20 * DAY) * 1000).toISOString() });
  expect(ctx.bot.of('cancelSubscription').map((c) => c.args)).toEqual([[payerTg, charge]]);
});

test('Telegram не отменил — 502, автопродление по-прежнему включено', async () => {
  const p = await pair(ctx);
  await subscribe(p);
  ctx.bot.state.failCancel = true;
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  expect(await p.member('POST', `${p.base}/subscription/cancel`)).toEqual({ status: 502, data: { error: 'Telegram не ответил. Попробуйте позже.' } });
  err.mockRestore();
  expect((await p.member('GET', `${p.base}/billing`)).data.renewing).toBe(true);
});

test('подписка, не продлившаяся больше суток после paid_until, не считается активной', async () => {
  const p = await pair(ctx);
  await subscribe(p);
  ctx.clock.now = NOW + 20 * DAY + 2 * DAY;
  const b = (await p.owner('GET', `${p.base}/billing`)).data;
  expect(b.renewing).toBe(false);
  expect((await p.owner('POST', `${p.base}/invoice`, { plan: 'month' })).status).toBe(200);
  expect((await get(p.owner, p.base)).entitlements.paid).toEqual([]);
});
