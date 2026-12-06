// Счета, пробный период и автопродление (описание, 5.13, 6.4.1).
import type { Billing, CalendarState } from '../shared/types';
import type { BotApi } from './botApi';
import { body, HttpError } from './http';
import { isPlan, PLANS, TRIAL_DAYS, type PlanId } from './plans';
import type { Sql } from './sql';
import { loadState, requireMember, type Ctx } from './state';

const DAY = 86400;
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string).toISOString());
const TITLE: Record<PlanId, string> = { month: 'Платная версия · месяц', year: 'Платная версия · год' };

export type { Billing };

export type Subscription = { subscriptionId: string; payerId: string | null; payerTg: string };

/** Подписка календаря: номер первого платежа (по нему Telegram отменяет) и плательщик. */
const SUBS = `select subscription_id, (array_agg(payer_id order by created_at desc))[1] as payer_id, min(payer_tg) as payer_tg
     from payments where calendar_id = $1 and auto_renew
    group by subscription_id
   having bool_and(canceled_at is null) and bool_and(refunded_at is null)`;
type SubRow = { subscription_id: string; payer_id: string | null; payer_tg: string };
const toSub = (r: SubRow): Subscription => ({ subscriptionId: r.subscription_id, payerId: r.payer_id, payerTg: r.payer_tg });

/**
 * Включённые автопродления календаря, новые первыми: не отменены (у нас или в Telegram — update subscription),
 * не возвращены и оплачены не раньше чем сутки назад (после неудачного списания подписка гаснет сама).
 */
export async function renewingSubscriptions(sql: Sql, cal: string, nowSec: number): Promise<Subscription[]> {
  const rows = await sql.query<SubRow>(
    `${SUBS} and max(coalesce(subscription_until, created_at + make_interval(days => days))) > to_timestamp($2 - ${DAY})
      order by max(created_at) desc`,
    [cal, nowSec],
  );
  return rows.map(toSub);
}

export async function renewingSubscription(sql: Sql, cal: string, nowSec: number): Promise<Subscription | null> {
  return (await renewingSubscriptions(sql, cal, nowSec))[0] ?? null;
}

/** Отменить у Telegram одну подписку и отметить её платежи; false — Telegram не ответил. */
export async function cancelOne(sql: Sql, bot: BotApi, sub: Pick<Subscription, 'subscriptionId' | 'payerTg'>, nowSec: number): Promise<boolean> {
  try {
    await bot.cancelSubscription(sub.payerTg, sub.subscriptionId);
  } catch (e) {
    console.error('billing: отмена автопродления не удалась', sub.subscriptionId, e instanceof Error ? e.message : 'unknown');
    return false;
  }
  await sql.query('update payments set canceled_at = to_timestamp($2) where subscription_id = $1 and canceled_at is null', [sub.subscriptionId, nowSec]);
  return true;
}

/**
 * Отменить автопродления календаря: все или только одного плательщика.
 * Без strict берутся все неотменённые подписки без условия на срок — Telegram может продлить подписку
 * и после неудачного списания, когда плательщик пополнит баланс. Ошибка Telegram только пишется в журнал.
 * strict (кнопка «Отменить автопродление») — только включённые, ошибка уходит дальше (502).
 */
export async function cancelRenewal(sql: Sql, bot: BotApi, cal: string, nowSec: number, opts: { payerId?: string; strict?: boolean } = {}): Promise<void> {
  const subs = opts.strict
    ? await renewingSubscriptions(sql, cal, nowSec)
    : (await sql.query<SubRow>(SUBS, [cal])).map(toSub);
  for (const sub of subs.filter((x) => opts.payerId === undefined || x.payerId === opts.payerId)) {
    if (!(await cancelOne(sql, bot, sub, nowSec)) && opts.strict) throw new HttpError(502, 'Telegram не ответил. Попробуйте позже.');
  }
}

async function everPaid(sql: Sql, cal: string): Promise<boolean> {
  const [row] = await sql.query<{ paid: boolean }>(
    `select paid_until is not null or trial_until is not null or exists (select 1 from payments where calendar_id = $1) as paid
       from calendars where id = $1`,
    [cal],
  );
  return row.paid;
}

export async function getBilling(ctx: Ctx, cal: string): Promise<Billing> {
  const role = await requireMember(ctx.sql, ctx.userId, cal);
  const [c] = await ctx.sql.query<{ paid_until: unknown; trial_until: unknown; payer: string | null }>(
    'select c.paid_until, c.trial_until, u.name as payer from calendars c left join users u on u.id = c.paid_by where c.id = $1',
    [cal],
  );
  const subs = await renewingSubscriptions(ctx.sql, cal, ctx.now);
  const [trial] = await ctx.sql.query('select 1 from trials where user_id = $1', [ctx.userId]);
  return {
    prices: { month: { ...PLANS.month }, year: { ...PLANS.year } },
    paidUntil: iso(c.paid_until),
    trialUntil: iso(c.trial_until),
    paidByName: c.payer,
    renewing: subs.length > 0,
    renewingMine: subs.some((x) => x.payerId === ctx.userId),
    trialAvailable: role === 'owner' && !trial && !(await everPaid(ctx.sql, cal)),
  };
}

export async function postTrial(ctx: Ctx, cal: string): Promise<CalendarState> {
  if ((await requireMember(ctx.sql, ctx.userId, cal)) !== 'owner') throw new HttpError(403, 'Пробный период включает владелец');
  await ctx.sql.tx(async (tx) => {
    await tx.query('select 1 from users where id = $1 for update', [ctx.userId]);
    await tx.query('select 1 from calendars where id = $1 for update', [cal]);
    if ((await tx.query('select 1 from trials where user_id = $1', [ctx.userId])).length) throw new HttpError(409, 'Пробный период уже использован');
    if (await everPaid(tx, cal)) throw new HttpError(409, 'Календарь уже был платным');
    await tx.query('update calendars set trial_until = to_timestamp($2) where id = $1', [cal, ctx.now + TRIAL_DAYS * DAY]);
    await tx.query('insert into trials (user_id, calendar_id, started_at) values ($1, $2, to_timestamp($3))', [ctx.userId, cal, ctx.now]);
  });
  return loadState(ctx.sql, ctx.userId, cal, ctx.now);
}

export async function postInvoice(ctx: Ctx, cal: string, req: Request, bot: BotApi): Promise<{ url: string }> {
  await requireMember(ctx.sql, ctx.userId, cal);
  const plan = (await body(req)).plan;
  if (!isPlan(plan)) throw new HttpError(400, 'Тариф: month или year');
  if (await renewingSubscription(ctx.sql, cal, ctx.now)) throw new HttpError(409, 'Сначала отмените автопродление');
  const [c] = await ctx.sql.query<{ name: string }>('select name from calendars where id = $1', [cal]);
  const url = await bot.createInvoiceLink({
    title: TITLE[plan],
    description: `Календарь «${c.name}»: 24 месяца вперёд, до 10 участников, учёт трат`,
    // Своя метка у каждого счёта: продления и обновления подписки находят именно её (до 128 байт).
    payload: `v2|${cal}|${plan}|${ctx.userId}|${[...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, '0')).join('')}`,
    stars: PLANS[plan].stars,
    subscription: PLANS[plan].renews,
  });
  return { url };
}

export async function postCancel(ctx: Ctx, cal: string, bot: BotApi): Promise<Billing> {
  await requireMember(ctx.sql, ctx.userId, cal);
  const subs = await renewingSubscriptions(ctx.sql, cal, ctx.now);
  if (!subs.some((x) => x.payerId === ctx.userId)) throw new HttpError(403, 'Отменить может тот, кто оплатил');
  await cancelRenewal(ctx.sql, bot, cal, ctx.now, { payerId: ctx.userId, strict: true });
  return getBilling(ctx, cal);
}
