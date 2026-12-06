// @vitest-environment node
import { get, pair, type Pair } from './pair';
import { ADMIN_TG, NOW, setup, WEBHOOK_SECRET } from './setup';

let ctx: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ctx = await setup();
}, 60_000);
afterAll(() => ctx.db.close());
afterEach(() => {
  ctx.clock.now = NOW;
  ctx.bot.calls.length = 0;
});

const DAY = 86400;
let upd = 0;
async function hook(update: object, secret: string | null = WEBHOOK_SECRET) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (secret !== null) headers['x-telegram-bot-api-secret-token'] = secret;
  const res = await ctx.handle(new Request('http://x/api/bot/webhook', { method: 'POST', headers, body: JSON.stringify({ update_id: ++upd, ...update }) }));
  return res.status;
}
const payload = (p: Pair, plan = 'month', who = p.memberId) => `v1|${p.cal}|${plan}|${who}`;
const checkout = (p: Pair, over: Record<string, unknown> = {}) =>
  hook({ pre_checkout_query: { id: `q${upd}`, from: { id: p.memberTg, first_name: 'A' }, currency: 'XTR', total_amount: 200, invoice_payload: payload(p), ...over } });
const paid = (p: Pair, charge: string, over: Record<string, unknown> = {}, plan = 'month') =>
  hook({
    message: {
      message_id: 1, date: NOW, chat: { id: p.memberTg, type: 'private' }, from: { id: p.memberTg, first_name: 'A' },
      successful_payment: {
        currency: 'XTR', total_amount: plan === 'month' ? 200 : 1800, invoice_payload: payload(p, plan), telegram_payment_charge_id: charge,
        provider_payment_charge_id: '', ...(plan === 'month' ? { is_recurring: true, is_first_recurring: true } : {}), ...over,
      },
    },
  });
const lastAnswer = () => ctx.bot.of('answerPreCheckout').at(-1)!.args[1];
const paidUntil = async (cal: string) =>
  ((await ctx.db.query<{ t: number | null }>('select extract(epoch from paid_until)::int as t from calendars where id = $1', [cal]))[0].t);
const text = (from: number, t: string) => hook({ message: { message_id: 2, date: NOW, chat: { id: from, type: 'private' }, from: { id: from, first_name: 'X' }, text: t } });

test('без секретного заголовка — 401, с неверным — 401', async () => {
  expect(await hook({}, null)).toBe(401);
  expect(await hook({}, 'wrong')).toBe(401);
  expect(await hook({})).toBe(200);
});

test('pre_checkout: участник и верная сумма — ok; чужой — отказ; сумма 150 — отказ; мусорный payload — отказ', async () => {
  const p = await pair(ctx);
  expect(await checkout(p)).toBe(200);
  expect(lastAnswer()).toBe(true);
  await checkout(p, { from: { id: 81_001, first_name: 'Z' } });
  expect(lastAnswer()).toEqual({ error: 'Вы больше не участник календаря' });
  await checkout(p, { total_amount: 150 });
  expect(lastAnswer()).toEqual({ error: 'Цена изменилась, откройте счёт заново' });
  await checkout(p, { currency: 'USD' });
  expect(lastAnswer()).toEqual({ error: 'Цена изменилась, откройте счёт заново' });
  await checkout(p, { invoice_payload: 'garbage' });
  expect(lastAnswer()).toEqual({ error: 'Счёт устарел, откройте его заново' });
  await checkout(p, { invoice_payload: `v1|${crypto.randomUUID()}|month|${p.memberId}` });
  expect(lastAnswer()).toEqual({ error: 'Календарь не найден' });
});

test('pre_checkout при включённом автопродлении — «Сначала отмените автопродление»', async () => {
  const p = await pair(ctx);
  await paid(p, 'ch-a1');
  await checkout(p, { total_amount: 1800, invoice_payload: payload(p, 'year') });
  expect(lastAnswer()).toEqual({ error: 'Сначала отмените автопродление' });
});

test('оплата месяца: paid_until = now + 30 дней, paid_by = плательщик, тариф платный', async () => {
  const p = await pair(ctx);
  expect(await paid(p, 'ch-b1')).toBe(200);
  expect(await paidUntil(p.cal)).toBe(NOW + 30 * DAY);
  const b = (await p.owner('GET', `${p.base}/billing`)).data;
  expect(b).toMatchObject({ paidByName: `U${p.memberTg}`, renewing: true });
  expect((await get(p.owner, p.base)).entitlements.paid).toEqual(['facts']);
});

test('повтор того же charge id — срок не меняется', async () => {
  const p = await pair(ctx);
  await paid(p, 'ch-c1');
  await paid(p, 'ch-c1');
  expect(await paidUntil(p.cal)).toBe(NOW + 30 * DAY);
  expect((await ctx.db.query('select 1 from payments where id = $1', ['ch-c1'])).length).toBe(1);
});

test('оплата, пока срок идёт: продлевает от paid_until; после конца — от сегодня', async () => {
  const p = await pair(ctx);
  await paid(p, 'ch-d1', {}, 'year');
  await paid(p, 'ch-d2', {}, 'year');
  expect(await paidUntil(p.cal)).toBe(NOW + 730 * DAY);
  ctx.clock.now = NOW + 800 * DAY;
  await paid(p, 'ch-d3', {}, 'year');
  expect(await paidUntil(p.cal)).toBe(NOW + 800 * DAY + 365 * DAY);
});

test('продление подписки (is_recurring) получает subscription_id первого платежа', async () => {
  const p = await pair(ctx);
  await paid(p, 'ch-e1');
  ctx.clock.now = NOW + 30 * DAY;
  await paid(p, 'ch-e2', { is_first_recurring: undefined });
  const rows = await ctx.db.query<{ id: string; subscription_id: string }>('select id, subscription_id from payments where calendar_id = $1 order by id', [p.cal]);
  expect(rows).toEqual([{ id: 'ch-e1', subscription_id: 'ch-e1' }, { id: 'ch-e2', subscription_id: 'ch-e1' }]);
  expect(await paidUntil(p.cal)).toBe(NOW + 60 * DAY);
});

test('/refund от админа: возврат, срок урезан, автопродление отменено; повтор — «Уже возвращён»', async () => {
  const p = await pair(ctx);
  await paid(p, 'ch-f1');
  expect(await text(Number(ADMIN_TG), '/refund ch-f1')).toBe(200);
  expect(ctx.bot.of('refund').map((c) => c.args)).toEqual([[String(p.memberTg), 'ch-f1']]);
  expect(ctx.bot.of('cancelSubscription').map((c) => c.args)).toEqual([[String(p.memberTg), 'ch-f1']]);
  expect(await paidUntil(p.cal)).toBe(NOW);
  expect(ctx.bot.of('sendMessage').at(-1)!.args.slice(0, 2)).toEqual([Number(ADMIN_TG), 'Возврат сделан']);
  expect((await p.owner('GET', `${p.base}/billing`)).data.renewing).toBe(false);
  await text(Number(ADMIN_TG), '/refund ch-f1');
  expect(ctx.bot.of('sendMessage').at(-1)!.args[1]).toBe('Уже возвращён');
  await text(Number(ADMIN_TG), '/refund nope');
  expect(ctx.bot.of('sendMessage').at(-1)!.args[1]).toBe('Платёж не найден');
  expect(ctx.bot.of('refund')).toHaveLength(1);
});

test('/refund не от админа — бот молчит, ничего не меняется', async () => {
  const p = await pair(ctx);
  await paid(p, 'ch-g1');
  ctx.bot.calls.length = 0;
  await text(p.memberTg, '/refund ch-g1');
  expect(ctx.bot.of('refund')).toEqual([]);
  expect(ctx.bot.of('sendMessage')).toEqual([]);
  expect(await paidUntil(p.cal)).toBe(NOW + 30 * DAY);
});

test('/start от знакомого: bot_allowed = true и ответ с кнопкой', async () => {
  const p = await pair(ctx);
  await ctx.db.query('update users set bot_allowed = false where id = $1', [p.ownerId]);
  await text(p.ownerTg, '/start');
  expect((await p.owner('GET', '/api/me')).data.botAllowed).toBe(true);
  expect(ctx.bot.of('sendMessage').at(-1)!.args).toEqual([p.ownerTg, 'Календарь расходов открывается кнопкой ниже.', 'https://t.me/test_bot?startapp']);
});
