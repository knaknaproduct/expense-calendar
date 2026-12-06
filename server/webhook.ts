// Обновления от Telegram на /api/bot/webhook (описание, 5.13, 6.4.1): оплата, подписки, возврат, личные сообщения боту.
// Отказы по существу отвечают 200, чтобы Telegram не повторял; непредвиденная ошибка — 500, и Telegram повторит
// (повтор безопасен: платёж записывается по номеру один раз).
import { cancelOne, renewingSubscription } from './billing';
import type { BotApi } from './botApi';
import { isPlan, PLANS, type PlanId } from './plans';
import { quickFact } from './quickfact';
import type { Sql } from './sql';

/** v1 — старые счета без случайной части; v2 — с ней, чтобы у каждой подписки был свой payload. */
const PAYLOAD = /^v[12]\|([0-9a-f-]{36})\|(month|year)\|([0-9a-f-]{36})(?:\|[0-9a-f]{8})?$/;

export type WebhookDeps = { bot: BotApi; botUsername: string; adminIds: string[]; support: string; now: number };
type TgUser = { id: number; first_name?: string };
type Update = {
  pre_checkout_query?: { id: string; from: TgUser; currency: string; total_amount: number; invoice_payload: string };
  /** Подписку отменили, включили снова или списание не прошло (Bot API: BotSubscriptionUpdated). */
  subscription?: { user: TgUser; invoice_payload: string; state: string };
  message?: {
    message_id?: number;
    chat: { id: number; type: string };
    from?: TgUser;
    text?: string;
    successful_payment?: {
      currency: string; total_amount: number; invoice_payload: string; telegram_payment_charge_id: string;
      is_recurring?: boolean; is_first_recurring?: boolean; subscription_expiration_date?: number;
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

const isMember = async (sql: Sql, cal: string, user: string | null) =>
  !!user && (await sql.query('select 1 from members where calendar_id = $1 and user_id = $2', [cal, user])).length > 0;

/** Номер подписки (первого платежа) по плательщику и счёту; для старых счетов v1 — по календарю. */
async function subscriptionOf(sql: Sql, payerTg: string, payload: string, cal: string): Promise<string | null> {
  const [byPayload] = await sql.query<{ subscription_id: string }>(
    `select subscription_id from payments where payer_tg = $1 and invoice_payload = $2 and auto_renew order by created_at limit 1`,
    [payerTg, payload],
  );
  if (byPayload) return byPayload.subscription_id;
  if (!payload.startsWith('v1|')) return null;
  const [old] = await sql.query<{ subscription_id: string }>(
    `select subscription_id from payments where calendar_id = $1 and payer_tg = $2 and auto_renew order by created_at desc limit 1`,
    [cal, payerTg],
  );
  return old?.subscription_id ?? null;
}

async function recordPayment(sql: Sql, deps: WebhookDeps, msg: NonNullable<Update['message']>): Promise<void> {
  const sp = msg.successful_payment!;
  const p = parse(sp.invoice_payload);
  if (!p || !msg.from) {
    console.error('webhook: оплата с непонятным счётом', sp.telegram_payment_charge_id);
    return;
  }
  const now = deps.now;
  const plan = PLANS[p.plan];
  const payerTg = String(msg.from.id);
  const payer = await userByTg(sql, msg.from.id);
  const renewal = !!sp.is_recurring && !sp.is_first_recurring;
  const orphan = await sql.tx(async (tx) => {
    const exists = (await tx.query('select 1 from calendars where id = $1 for update', [p.cal])).length > 0;
    const subscription = (renewal && (await subscriptionOf(tx, payerTg, sp.invoice_payload, p.cal))) || sp.telegram_payment_charge_id;
    // Продление за удалённый календарь или после ухода плательщика: срок не продлеваем, подписку отменяем.
    const stray = renewal && (!exists || !(await isMember(tx, p.cal, payer)));
    const inserted = await tx.query(
      `insert into payments (id, calendar_id, payer_id, payer_tg, plan, stars, days, auto_renew, subscription_id, created_at, invoice_payload, subscription_until)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, to_timestamp($10), $11, to_timestamp($12)) on conflict (id) do nothing returning id`,
      [sp.telegram_payment_charge_id, exists ? p.cal : null, payer, payerTg, p.plan, sp.total_amount, plan.days, plan.renews, subscription, now,
        sp.invoice_payload, sp.subscription_expiration_date ?? null],
    );
    if (!inserted.length) return null; // повтор того же платежа
    if (stray) return subscription;
    if (!exists) return null; // разовый платёж за календарь, удалённый между счётом и оплатой
    if (renewal)
      await tx.query('update payments set canceled_at = null where subscription_id = $1 and refunded_at is null', [subscription]);
    // Новый срок — от конца текущего: оплаченного или пробного (оставшиеся пробные дни не сгорают).
    await tx.query(
      `update calendars set paid_until = greatest(paid_until, trial_until, to_timestamp($2)) + make_interval(days => $3), paid_by = $4
        where id = $1`,
      [p.cal, now, plan.days, payer],
    );
    await tx.query('update payments set period_end = (select paid_until from calendars where id = $2) where id = $1', [sp.telegram_payment_charge_id, p.cal]);
    return null;
  });
  if (orphan) {
    console.error('webhook: продление без календаря или плательщика, отменяем', orphan);
    await cancelOne(sql, deps.bot, { subscriptionId: orphan, payerTg }, now);
  }
}

/** Отмена, повторное включение или неудачное списание подписки в Telegram. */
async function subscriptionUpdated(sql: Sql, deps: WebhookDeps, u: NonNullable<Update['subscription']>): Promise<void> {
  const payerTg = String(u.user.id);
  const [row] = await sql.query<{ subscription_id: string; calendar_id: string | null }>(
    `select subscription_id, calendar_id from payments where payer_tg = $1 and invoice_payload = $2 and auto_renew order by created_at limit 1`,
    [payerTg, u.invoice_payload],
  );
  if (!row) return;
  if (u.state !== 'active') {
    await sql.query('update payments set canceled_at = to_timestamp($2) where subscription_id = $1 and canceled_at is null', [row.subscription_id, deps.now]);
    return;
  }
  const p = parse(u.invoice_payload);
  const cal = row.calendar_id ?? p?.cal ?? null;
  const live = !!cal && (await sql.query('select 1 from calendars where id = $1', [cal])).length > 0 && (await isMember(sql, cal, await userByTg(sql, u.user.id)));
  if (!live) return void (await cancelOne(sql, deps.bot, { subscriptionId: row.subscription_id, payerTg }, deps.now));
  await sql.query('update payments set canceled_at = null where subscription_id = $1 and refunded_at is null', [row.subscription_id]);
}

type PayRow = { calendar_id: string | null; payer_tg: string; auto_renew: boolean; subscription_id: string; refunded_at: unknown; canceled_at: unknown };

/**
 * Возврат администратором. Пометка и срез срока — в одной транзакции с вызовом Telegram: если Telegram
 * отказал, ничего не меняется; два одновременных /refund не срежут срок дважды. Срезается только
 * неизрасходованный остаток этого платежа (до period_end), а не срок, оплаченный позже.
 */
async function refund(sql: Sql, deps: WebhookDeps, chatId: number, chargeId: string): Promise<void> {
  const say = (t: string) => deps.bot.sendMessage(chatId, t);
  const select = 'select calendar_id, payer_tg, auto_renew, subscription_id, refunded_at, canceled_at from payments where id = $1';
  const [pay] = await sql.query<PayRow>(select, [chargeId]);
  if (!pay) return void (await say('Платёж не найден'));
  const cancelAfter = async (): Promise<boolean> =>
    !pay.auto_renew || pay.canceled_at !== null || (await cancelOne(sql, deps.bot, { subscriptionId: pay.subscription_id, payerTg: pay.payer_tg }, deps.now));
  if (pay.refunded_at !== null) {
    if (!pay.auto_renew || pay.canceled_at !== null) return void (await say('Уже возвращён'));
    return void (await say((await cancelAfter()) ? 'Уже возвращён, автопродление отменено' : 'Уже возвращён, но автопродление отменить не удалось. Повторите /refund позже'));
  }
  let telegramError: string | null = null;
  let done = false;
  try {
    await sql.tx(async (tx) => {
      const claimed = await tx.query<{ calendar_id: string | null }>(
        `update payments set refunded_at = to_timestamp($2) where id = $1 and refunded_at is null returning calendar_id`,
        [chargeId, deps.now],
      );
      if (!claimed.length) return; // уже вернул параллельный /refund
      if (pay.calendar_id)
        await tx.query(
          `update calendars c set paid_until = c.paid_until - least(make_interval(days => p.days),
              greatest(interval '0', coalesce(p.period_end, c.paid_until) - to_timestamp($3)))
             from payments p where c.id = $1 and p.id = $2 and c.paid_until is not null`,
          [pay.calendar_id, chargeId, deps.now],
        );
      try {
        await deps.bot.refund(pay.payer_tg, chargeId);
      } catch (e) {
        const m = e instanceof Error ? e.message : 'ошибка';
        if (!m.includes('CHARGE_ALREADY_REFUNDED')) {
          telegramError = m;
          throw e; // откат: в базе ничего не меняется
        }
      }
      done = true;
    });
  } catch (e) {
    if (telegramError === null) throw e;
  }
  if (telegramError !== null) return void (await say(`Telegram не сделал возврат: ${telegramError}`));
  if (!done) return void (await say('Уже возвращён'));
  await say((await cancelAfter()) ? 'Возврат сделан' : 'Возврат сделан, но автопродление отменить не удалось. Повторите /refund позже');
}

const stars = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, '\u00a0');

const terms = (support: string) =>
  [
    'Условия платной версии.',
    `• Месяц — ${stars(PLANS.month.stars)} ⭐, продлевается сам каждые 30 дней, пока вы его не отмените: Настройки → Платная версия → «Отменить автопродление». Оплаченный срок после отмены остаётся.`,
    `• Год — ${stars(PLANS.year.stars)} ⭐, разовый платёж без продления.`,
    '• Платная версия действует для всего календаря и всех его участников.',
    `• Вопросы и возвраты — /paysupport${support ? ` или ${support}` : ''}.`,
  ].join('\n');

const paySupport = (support: string) =>
  `Вопросы об оплате: ${support || 'напишите в этот чат'}. Укажите дату платежа и что случилось — ответим в течение двух рабочих дней. ` +
  'Неизрасходованный срок можно вернуть.';

export async function handleUpdate(sql: Sql, deps: WebhookDeps, update: Update): Promise<void> {
  const q = update.pre_checkout_query;
  if (q) {
    const error = await checkoutError(sql, q, deps.now);
    await deps.bot.answerPreCheckout(q.id, error === null ? true : { error });
    return;
  }
  if (update.subscription) return subscriptionUpdated(sql, deps, update.subscription);
  const msg = update.message;
  if (!msg || msg.chat.type !== 'private' || !msg.from) return;
  if (msg.successful_payment) return recordPayment(sql, deps, msg);

  // Человек написал боту — значит, бот может ему писать (описание, 5.8).
  const user = await userByTg(sql, msg.from.id);
  if (user) await sql.query('update users set bot_allowed = true where id = $1 and not bot_allowed', [user]);
  const text = (msg.text ?? '').trim();
  const refundCmd = /^\/refund(?:@\w+)?\s+(\S+)$/.exec(text);
  if (refundCmd) {
    if (deps.adminIds.includes(String(msg.from.id))) await refund(sql, deps, msg.chat.id, refundCmd[1]);
    return;
  }
  if (/^\/paysupport\b/.test(text)) return void (await deps.bot.sendMessage(msg.chat.id, paySupport(deps.support)));
  if (/^\/terms\b/.test(text)) return void (await deps.bot.sendMessage(msg.chat.id, terms(deps.support)));
  if (/^\/start\b/.test(text)) return void (await deps.bot.sendMessage(msg.chat.id, 'Календарь расходов открывается кнопкой ниже.', `https://t.me/${deps.botUsername}?startapp`));
  if (user && text && !text.startsWith('/') && msg.message_id !== undefined) await quickFact(sql, deps, user, msg.chat.id, msg.message_id, text);
}
