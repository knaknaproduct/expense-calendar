// @vitest-environment node
// Находки независимой проверки оплаты: несколько подписок, продление «в пустоту», отмена в Telegram, /paysupport, /refund.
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
  ctx.bot.state.failCancel = false;
  ctx.bot.state.refundError = null;
});

const DAY = 86400;
let upd = 90_000;
let charge = 0;
const hook = (update: object) =>
  ctx.handle(
    new Request('http://x/api/bot/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': WEBHOOK_SECRET },
      body: JSON.stringify({ update_id: ++upd, ...update }),
    }),
  );
const payloadOf = (p: Pair, who: 'owner' | 'member', plan = 'month', nonce = '0a0b0c0d') =>
  `v2|${p.cal}|${plan}|${who === 'owner' ? p.ownerId : p.memberId}|${nonce}`;
/** Оплата через вебхук; renewal — очередное продление подписки. */
async function pay(p: Pair, who: 'owner' | 'member', o: { plan?: 'month' | 'year'; renewal?: boolean; nonce?: string } = {}) {
  const tg = who === 'owner' ? p.ownerTg : p.memberTg;
  const plan = o.plan ?? 'month';
  const id = `ch-s-${++charge}`;
  const res = await hook({
    message: {
      message_id: 1, date: ctx.clock.now, chat: { id: tg, type: 'private' }, from: { id: tg, first_name: 'A' },
      successful_payment: {
        currency: 'XTR', total_amount: plan === 'month' ? 200 : 1800, invoice_payload: payloadOf(p, who, plan, o.nonce),
        telegram_payment_charge_id: id, provider_payment_charge_id: '',
        ...(plan === 'month' ? { is_recurring: true, is_first_recurring: !o.renewal, subscription_expiration_date: ctx.clock.now + 30 * DAY } : {}),
      },
    },
  });
  expect(res.status).toBe(200);
  return id;
}
const say = (tg: number, text: string) =>
  hook({ message: { message_id: 3, date: NOW, chat: { id: tg, type: 'private' }, from: { id: tg, first_name: 'A' }, text } });
const lastText = () => ctx.bot.of('sendMessage').at(-1)!.args[1] as string;
const paidUntil = async (cal: string) =>
  (await ctx.db.query<{ t: number | null }>('select extract(epoch from paid_until)::int as t from calendars where id = $1', [cal]))[0].t;
const cancels = () => ctx.bot.of('cancelSubscription').map((c) => c.args[1]);

test('две подписки: уходит один плательщик — отменяется только его', async () => {
  const p = await pair(ctx);
  const mine = await pay(p, 'member');
  const theirs = await pay(p, 'owner');
  expect((await p.member('DELETE', `${p.base}/members/me`)).status).toBeLessThan(300);
  expect(cancels()).toEqual([mine]);
  expect(cancels()).not.toContain(theirs);
});

test('подписка вне «суток льготы» тоже отменяется при выходе плательщика', async () => {
  const p = await pair(ctx);
  const first = await pay(p, 'member');
  ctx.clock.now = NOW + 33 * DAY; // продление не прошло, срок кончился 3 дня назад
  await p.member('DELETE', `${p.base}/members/me`);
  expect(cancels()).toEqual([first]);
});

test('удаление календаря отменяет все его подписки', async () => {
  const p = await pair(ctx);
  const a = await pay(p, 'member');
  const b = await pay(p, 'owner');
  expect((await p.owner('DELETE', p.base)).status).toBe(204);
  expect(cancels().sort()).toEqual([a, b].sort());
});

test('продление за удалённый календарь: подписка отменяется по номеру первого платежа, срок никому не продлён', async () => {
  const p = await pair(ctx);
  const first = await pay(p, 'member');
  ctx.bot.state.failCancel = true;
  await p.owner('DELETE', p.base); // отмена у Telegram не удалась
  ctx.bot.state.failCancel = false;
  ctx.bot.calls.length = 0;
  ctx.clock.now = NOW + 30 * DAY;
  const renewal = await pay(p, 'member', { renewal: true });
  expect(cancels()).toEqual([first]);
  const [row] = await ctx.db.query<{ subscription_id: string; calendar_id: string | null }>('select subscription_id, calendar_id from payments where id = $1', [renewal]);
  expect(row).toEqual({ subscription_id: first, calendar_id: null });
});

test('продление после ухода плательщика: отмена, срок календаря не растёт', async () => {
  const p = await pair(ctx);
  const first = await pay(p, 'member');
  const before = await paidUntil(p.cal);
  await ctx.db.query('delete from members where calendar_id = $1 and user_id = $2', [p.cal, p.memberId]); // ушёл, отмена «потерялась»
  ctx.clock.now = NOW + 30 * DAY;
  await pay(p, 'member', { renewal: true });
  expect(cancels()).toEqual([first]);
  expect(await paidUntil(p.cal)).toBe(before);
});

test('update.subscription: отмена в Telegram видна сразу, повторное включение — тоже', async () => {
  const p = await pair(ctx);
  await pay(p, 'member');
  const sub = (state: string) => hook({ subscription: { user: { id: p.memberTg, first_name: 'A' }, invoice_payload: payloadOf(p, 'member'), state } });
  expect((await p.owner('GET', `${p.base}/billing`)).data.renewing).toBe(true);
  expect((await sub('canceled')).status).toBe(200);
  expect((await p.owner('GET', `${p.base}/billing`)).data.renewing).toBe(false);
  expect((await p.owner('POST', `${p.base}/invoice`, { plan: 'year' })).status).toBe(200);
  await sub('active');
  expect((await p.owner('GET', `${p.base}/billing`)).data.renewing).toBe(true);
  await sub('failed');
  expect((await p.owner('GET', `${p.base}/billing`)).data.renewing).toBe(false);
});

test('update.subscription «active» от ушедшего плательщика — отменяем снова', async () => {
  const p = await pair(ctx);
  const first = await pay(p, 'member');
  await p.member('DELETE', `${p.base}/members/me`);
  ctx.bot.calls.length = 0;
  await hook({ subscription: { user: { id: p.memberTg, first_name: 'A' }, invoice_payload: payloadOf(p, 'member'), state: 'active' } });
  expect(cancels()).toEqual([first]);
});

test('/paysupport и /terms отвечают', async () => {
  const p = await pair(ctx);
  await say(p.ownerTg, '/paysupport');
  expect(lastText()).toMatch(/^Вопросы об оплате/);
  await say(p.ownerTg, '/terms');
  expect(lastText()).toMatch(/^Условия/);
});

test('/refund: Telegram отказал — в базе ничего не меняется', async () => {
  const p = await pair(ctx);
  const id = await pay(p, 'member', { plan: 'year' });
  const before = await paidUntil(p.cal);
  ctx.bot.state.refundError = 'Telegram refundStarPayment 400: Bad Request: STARS_NOT_ENOUGH';
  await say(Number(ADMIN_TG), `/refund ${id}`);
  expect(lastText()).toMatch(/^Telegram не сделал возврат/);
  expect(await paidUntil(p.cal)).toBe(before);
  expect((await ctx.db.query<{ r: unknown }>('select refunded_at as r from payments where id = $1', [id]))[0].r).toBeNull();
});

test('/refund: «уже возвращён» у Telegram считается успехом и дописывает базу', async () => {
  const p = await pair(ctx);
  const id = await pay(p, 'member', { plan: 'year' });
  ctx.bot.state.refundError = 'Telegram refundStarPayment 400: Bad Request: CHARGE_ALREADY_REFUNDED';
  await say(Number(ADMIN_TG), `/refund ${id}`);
  expect(lastText()).toBe('Возврат сделан');
  expect(await paidUntil(p.cal)).toBe(NOW);
});

test('/refund старого израсходованного платежа не трогает срок, оплаченный позже', async () => {
  const p = await pair(ctx);
  const old = await pay(p, 'member', { plan: 'year' });
  ctx.clock.now = NOW + 400 * DAY;
  await pay(p, 'member', { plan: 'year', nonce: '11111111' });
  const before = await paidUntil(p.cal);
  await say(Number(ADMIN_TG), `/refund ${old}`);
  expect(lastText()).toBe('Возврат сделан');
  expect(await paidUntil(p.cal)).toBe(before);
});

test('/refund частично израсходованного: срезается только остаток', async () => {
  const p = await pair(ctx);
  const id = await pay(p, 'member', { plan: 'year' });
  ctx.clock.now = NOW + 100 * DAY;
  await say(Number(ADMIN_TG), `/refund ${id}`);
  expect(await paidUntil(p.cal)).toBe(NOW + 100 * DAY);
});

test('/refund: отмена подписки не удалась — админ узнаёт, повтор /refund отменяет', async () => {
  const p = await pair(ctx);
  const id = await pay(p, 'member');
  ctx.bot.state.failCancel = true;
  await say(Number(ADMIN_TG), `/refund ${id}`);
  expect(lastText()).toMatch(/^Возврат сделан, но автопродление отменить не удалось/);
  ctx.bot.state.failCancel = false;
  await say(Number(ADMIN_TG), `/refund ${id}`);
  expect(lastText()).toBe('Уже возвращён, автопродление отменено');
  expect((await get(p.owner, p.base)).entitlements.paid).toEqual([]);
});

test('оплата во время пробного: оставшиеся пробные дни сохраняются', async () => {
  const p = await pair(ctx);
  expect((await p.owner('POST', `${p.base}/trial`)).status).toBe(200);
  ctx.clock.now = NOW + 4 * DAY; // до конца пробного ещё 10 дней
  await pay(p, 'member', { plan: 'year' });
  expect(await paidUntil(p.cal)).toBe(NOW + 14 * DAY + 365 * DAY);
});
