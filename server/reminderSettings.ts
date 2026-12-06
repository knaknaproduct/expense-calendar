// Настройки напоминаний (описание, 5.8): час и разрешение — у человека, «Мои напоминания» — в каждом календаре.
import { HttpError, body } from './http';
import type { Sql } from './sql';
import { listCalendars, loadState, requireMember, type Ctx } from './state';
import { bool, int } from './validate';

export async function profile(sql: Sql, userId: string) {
  const [u] = await sql.query<{ name: string; remind_hour: number; bot_allowed: boolean; consent_version: number | null }>(
    'select name, remind_hour, bot_allowed, consent_version from users where id = $1',
    [userId],
  );
  return {
    name: u.name, calendars: await listCalendars(sql, userId), remindHour: u.remind_hour, botAllowed: u.bot_allowed, consentVersion: u.consent_version,
  };
}

/** Час напоминаний и «бот может писать» (только включить: отключает ответ бота «заблокирован»). */
export async function patchMe(ctx: Ctx, req: Request) {
  const b = await body(req);
  if (b.botAllowed !== undefined && b.botAllowed !== true) throw new HttpError(400, 'Разрешение отключается только в Telegram');
  const hour = b.remindHour === undefined ? null : int(b.remindHour, 'Час напоминаний', 0, 23);
  if (hour !== null) await ctx.sql.query('update users set remind_hour = $2, reminders_checked_on = null where id = $1', [ctx.userId, hour]);
  if (b.botAllowed === true) await ctx.sql.query('update users set bot_allowed = true where id = $1', [ctx.userId]);
  return profile(ctx.sql, ctx.userId);
}

export async function putReminders(ctx: Ctx, cal: string, req: Request) {
  await requireMember(ctx.sql, ctx.userId, cal);
  const on = bool((await body(req)).on, 'Мои напоминания');
  await ctx.sql.query('update members set reminders = $3 where calendar_id = $1 and user_id = $2', [cal, ctx.userId, on]);
  if (on) await ctx.sql.query('update users set reminders_checked_on = null where id = $1', [ctx.userId]);
  return loadState(ctx.sql, ctx.userId, cal, ctx.now);
}

/** Траты календаря изменились: рассылка пересчитает всех его участников. */
export async function resetChecked(sql: Sql, calendarId: string): Promise<void> {
  await sql.query('update users set reminders_checked_on = null where id in (select user_id from members where calendar_id = $1)', [calendarId]);
}
