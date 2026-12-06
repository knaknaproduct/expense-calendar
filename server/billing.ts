// Счета, пробный период и автопродление (описание, 5.13, 6.4.1).
import type { CalendarState } from '../shared/types';
import type { BotApi } from './botApi';
import { body, HttpError } from './http';
import { isPlan, PLANS, TRIAL_DAYS, type PlanId } from './plans';
import type { Sql } from './sql';
import { loadState, requireMember, type Ctx } from './state';

const DAY = 86400;
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string).toISOString());
const TITLE: Record<PlanId, string> = { month: 'Платная версия · месяц', year: 'Платная версия · год' };

export interface Billing {
  prices: Record<PlanId, { stars: number; days: number; renews: boolean }>;
  paidUntil: string | null;
  trialUntil: string | null;
  paidByName: string | null;
  renewing: boolean;
  renewingMine: boolean;
  trialAvailable: boolean;
}

export type Subscription = { subscriptionId: string; payerId: string | null; payerTg: string };

/**
 * Включённое автопродление: неотменённый и невозвращённый платёж-подписка, срок которого истёк не больше суток назад.
 * Отмену в самом Telegram сервер не видит — после неудачного продления подписка перестаёт считаться активной сама.
 */
export async function renewingSubscription(sql: Sql, cal: string, nowSec: number): Promise<Subscription | null> {
  const [row] = await sql.query<{ subscription_id: string; payer_id: string | null; payer_tg: string }>(
    `select p.subscription_id, p.payer_id, p.payer_tg from payments p join calendars c on c.id = p.calendar_id
      where p.calendar_id = $1 and p.auto_renew and p.canceled_at is null and p.refunded_at is null
        and c.paid_until > to_timestamp($2 - ${DAY})
      order by p.created_at desc limit 1`,
    [cal, nowSec],
  );
  return row ? { subscriptionId: row.subscription_id, payerId: row.payer_id, payerTg: row.payer_tg } : null;
}

/**
 * Отменить автопродление у Telegram и отметить платежи подписки. strict — ошибка Telegram уходит дальше (502),
 * иначе только пишется в журнал (выход из календаря и удаление не должны из-за неё ломаться).
 */
export async function cancelRenewal(sql: Sql, bot: BotApi, cal: string, nowSec: number, strict = false): Promise<void> {
  const sub = await renewingSubscription(sql, cal, nowSec);
  if (!sub) return;
  try {
    await bot.cancelSubscription(sub.payerTg, sub.subscriptionId);
  } catch (e) {
    console.error('billing: отмена автопродления не удалась', cal, e instanceof Error ? e.message : 'unknown');
    if (strict) throw new HttpError(502, 'Telegram не ответил. Попробуйте позже.');
    return;
  }
  await sql.query('update payments set canceled_at = to_timestamp($2) where subscription_id = $1 and canceled_at is null', [sub.subscriptionId, nowSec]);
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
  const sub = await renewingSubscription(ctx.sql, cal, ctx.now);
  const [trial] = await ctx.sql.query('select 1 from trials where user_id = $1', [ctx.userId]);
  return {
    prices: { month: { ...PLANS.month }, year: { ...PLANS.year } },
    paidUntil: iso(c.paid_until),
    trialUntil: iso(c.trial_until),
    paidByName: c.payer,
    renewing: sub !== null,
    renewingMine: sub !== null && sub.payerId === ctx.userId,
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
    payload: `v1|${cal}|${plan}|${ctx.userId}`,
    stars: PLANS[plan].stars,
    subscription: PLANS[plan].renews,
  });
  return { url };
}

export async function postCancel(ctx: Ctx, cal: string, bot: BotApi): Promise<Billing> {
  await requireMember(ctx.sql, ctx.userId, cal);
  const sub = await renewingSubscription(ctx.sql, cal, ctx.now);
  if (!sub || sub.payerId !== ctx.userId) throw new HttpError(403, 'Отменить может тот, кто оплатил');
  await cancelRenewal(ctx.sql, bot, cal, ctx.now, true);
  return getBilling(ctx, cal);
}
