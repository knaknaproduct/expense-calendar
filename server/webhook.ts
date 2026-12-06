// Обновления от Telegram на /api/bot/webhook (описание, 5.13, 6.4.1): оплата, возврат, личные сообщения боту.
// Отказы по существу отвечают 200, чтобы Telegram не повторял; непредвиденная ошибка — 500, и Telegram повторит
// (повтор безопасен: платёж записывается по номеру один раз).
import { renewingSubscription } from './billing';
import type { BotApi } from './botApi';
import { isPlan, PLANS, type PlanId } from './plans';
import { quickFact } from './quickfact';
import type { Sql } from './sql';

const PAYLOAD = /^v1\|([0-9a-f-]{36})\|(month|year)\|([0-9a-f-]{36})$/;

export type WebhookDeps = { bot: BotApi; botUsername: string; adminIds: string[]; now: number };
type TgUser = { id: number; first_name?: string };
type Update = {
  pre_checkout_query?: { id: string; from: TgUser; currency: string; total_amount: number; invoice_payload: string };
  message?: {
    message_id?: number;
    chat: { id: number; type: string };
    from?: TgUser;
    text?: string;
    successful_payment?: {
      currency: string; total_amount: number; invoice_payload: string; telegram_payment_charge_id: string;
      is_recurring?: boolean; is_first_recurring?: boolean;
    };
  };
};

const userByTg = async (sql: Sql, tgId: number) =>
  (await sql.query<{ user_id: string }>("select user_id from user_logins where provider = 'telegram' and external_id = $1", [String(tgId)]))[0]?.user_id ?? null;

function parse(payload: string): { cal: string; plan: PlanId } | null {
  const m = PAYLOAD.exec(payload);
  return m && isPlan(m[2]) ? { cal: m[1], plan: m[2] } : null;
}

/** Причина отказа или null — можно платить. */
async function checkoutError(sql: Sql, q: NonNullable<Update['pre_checkout_query']>, now: number): Promise<string | null> {
  const p = parse(q.invoice_payload);
  if (!p) return 'Счёт устарел, откройте его заново';
  if (!(await sql.query('select 1 from calendars where id = $1', [p.cal])).length) return 'Календарь не найден';
  const user = await userByTg(sql, q.from.id);
  if (!user || !(await sql.query('select 1 from members where calendar_id = $1 and user_id = $2', [p.cal, user])).length)
    return 'Вы больше не участник календаря';
  if (q.currency !== 'XTR' || q.total_amount !== PLANS[p.plan].stars) return 'Цена изменилась, откройте счёт заново';
  if (await renewingSubscription(sql, p.cal, now)) return 'Сначала отмените автопродление';
  return null;
}

async function recordPayment(sql: Sql, msg: NonNullable<Update['message']>, now: number): Promise<void> {
  const sp = msg.successful_payment!;
  const p = parse(sp.invoice_payload);
  if (!p || !msg.from) {
    console.error('webhook: оплата с непонятным счётом', sp.telegram_payment_charge_id);
    return;
  }
  const plan = PLANS[p.plan];
  const payer = await userByTg(sql, msg.from.id);
  await sql.tx(async (tx) => {
    const exists = (await tx.query('select 1 from calendars where id = $1 for update', [p.cal])).length > 0;
    let subscription = sp.telegram_payment_charge_id;
    if (sp.is_recurring && !sp.is_first_recurring) {
      const [prev] = await tx.query<{ subscription_id: string }>(
        `select subscription_id from payments where calendar_id = $1 and payer_tg = $2 and plan = 'month' and auto_renew
          order by created_at desc limit 1`,
        [p.cal, String(msg.from!.id)],
      );
      if (prev) subscription = prev.subscription_id;
    }
    const inserted = await tx.query(
      `insert into payments (id, calendar_id, payer_id, payer_tg, plan, stars, days, auto_renew, subscription_id, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, to_timestamp($10)) on conflict (id) do nothing returning id`,
      [sp.telegram_payment_charge_id, exists ? p.cal : null, payer, String(msg.from!.id), p.plan, sp.total_amount, plan.days, plan.renews, subscription, now],
    );
    if (!inserted.length || !exists) return; // повтор того же платежа или календарь уже удалён
    await tx.query(
      `update calendars set paid_until = greatest(coalesce(paid_until, to_timestamp($2)), to_timestamp($2)) + make_interval(days => $3), paid_by = $4
        where id = $1`,
      [p.cal, now, plan.days, payer],
    );
  });
}

async function refund(sql: Sql, deps: WebhookDeps, chatId: number, chargeId: string): Promise<void> {
  const [pay] = await sql.query<{ calendar_id: string | null; payer_tg: string; days: number; auto_renew: boolean; subscription_id: string; refunded_at: unknown; canceled_at: unknown }>(
    'select calendar_id, payer_tg, days, auto_renew, subscription_id, refunded_at, canceled_at from payments where id = $1',
    [chargeId],
  );
  if (!pay) return void (await deps.bot.sendMessage(chatId, 'Платёж не найден'));
  if (pay.refunded_at !== null) return void (await deps.bot.sendMessage(chatId, 'Уже возвращён'));
  try {
    await deps.bot.refund(pay.payer_tg, chargeId);
  } catch (e) {
    return void (await deps.bot.sendMessage(chatId, `Telegram не сделал возврат: ${e instanceof Error ? e.message : 'ошибка'}`));
  }
  await sql.tx(async (tx) => {
    await tx.query('update payments set refunded_at = to_timestamp($2) where id = $1', [chargeId, deps.now]);
    if (pay.calendar_id)
      await tx.query('update calendars set paid_until = paid_until - make_interval(days => $2) where id = $1 and paid_until is not null', [pay.calendar_id, pay.days]);
  });
  if (pay.auto_renew && pay.canceled_at === null) {
    try {
      await deps.bot.cancelSubscription(pay.payer_tg, pay.subscription_id);
      await sql.query('update payments set canceled_at = to_timestamp($2) where subscription_id = $1 and canceled_at is null', [pay.subscription_id, deps.now]);
    } catch (e) {
      console.error('webhook: отмена автопродления после возврата не удалась', e instanceof Error ? e.message : 'unknown');
    }
  }
  await deps.bot.sendMessage(chatId, 'Возврат сделан');
}

export async function handleUpdate(sql: Sql, deps: WebhookDeps, update: Update): Promise<void> {
  const q = update.pre_checkout_query;
  if (q) {
    const error = await checkoutError(sql, q, deps.now);
    await deps.bot.answerPreCheckout(q.id, error === null ? true : { error });
    return;
  }
  const msg = update.message;
  if (!msg || msg.chat.type !== 'private' || !msg.from) return;
  if (msg.successful_payment) return recordPayment(sql, msg, deps.now);

  // Человек написал боту — значит, бот может ему писать (описание, 5.8).
  const user = await userByTg(sql, msg.from.id);
  if (user) await sql.query('update users set bot_allowed = true where id = $1 and not bot_allowed', [user]);
  const text = (msg.text ?? '').trim();
  const refundCmd = /^\/refund(?:@\w+)?\s+(\S+)$/.exec(text);
  if (refundCmd) {
    if (deps.adminIds.includes(String(msg.from.id))) await refund(sql, deps, msg.chat.id, refundCmd[1]);
    return;
  }
  if (/^\/start\b/.test(text)) return void (await deps.bot.sendMessage(msg.chat.id, 'Календарь расходов открывается кнопкой ниже.', `https://t.me/${deps.botUsername}?startapp`));
  if (user && text && !text.startsWith('/') && msg.message_id !== undefined) await quickFact(sql, deps, user, msg.chat.id, msg.message_id, text);
}
