// Календари и состав участников (описание, 5.1, 5.7).
import { LIMITS } from '../shared/limits';
import type { CalendarState } from '../shared/types';
import { cancelRenewal, renewingSubscription } from './billing';
import type { BotApi } from './botApi';
import { visibleTo } from './hidden';
import { body, HttpError, str, UUID } from './http';
import type { Sql } from './sql';
import { createCalendar, loadState, requireMember, type Ctx } from './state';

const forbidden = (text: string) => new HttpError(403, text);
const lock = (sql: Sql, cal: string) => sql.query('select 1 from calendars where id = $1 for update', [cal]);

export async function postCalendar(ctx: Ctx, req: Request): Promise<{ id: string }> {
  const name = str((await body(req)).name, 'Название', 1, 60);
  return ctx.sql.tx(async (tx) => {
    await tx.query('select 1 from users where id = $1 for update', [ctx.userId]); // счётчики не обходятся параллельными запросами
    const [n] = await tx.query<{ own: number; all: number }>(
      "select count(*) filter (where role = 'owner')::int as own, count(*)::int as all from members where user_id = $1",
      [ctx.userId],
    );
    if (n.own >= LIMITS.ownCalendars) throw new HttpError(409, `Своих календарей не больше ${LIMITS.ownCalendars}`);
    if (n.all >= LIMITS.calendars) throw new HttpError(409, `Календарей не больше ${LIMITS.calendars}`);
    return { id: await createCalendar(tx, ctx.userId, name) };
  });
}

export async function deleteCalendar(ctx: Ctx, cal: string, bot: BotApi): Promise<void> {
  if ((await requireMember(ctx.sql, ctx.userId, cal)) !== 'owner') throw forbidden('Удалить календарь может только владелец');
  // Чтобы со звёзд плательщика не списывали за удалённый календарь (описание, 5.13).
  await cancelRenewal(ctx.sql, bot, cal, ctx.now);
  await ctx.sql.query('delete from calendars where id = $1', [cal]);
}

/**
 * Убрать человека из календаря: его отметки «скрыто от» больше не нужны,
 * а записи, которые не видит ни один оставшийся участник, удаляются.
 */
export async function removeMember(sql: Sql, cal: string, userId: string): Promise<void> {
  await sql.query('delete from members where calendar_id = $1 and user_id = $2', [cal, userId]);
  await sql.query('delete from expense_hidden h using expenses e where e.id = h.expense_id and e.calendar_id = $1 and h.user_id = $2', [cal, userId]);
  await sql.query(
    `delete from expenses e where e.calendar_id = $1
       and not exists (select 1 from members m where m.calendar_id = $1 and ${visibleTo('e', 'm.user_id')})`,
    [cal],
  );
}

/** Убрать участника (владелец) или выйти самому (`me`). */
export async function deleteMember(ctx: Ctx, cal: string, who: string, bot: BotApi): Promise<CalendarState | null> {
  const role = await requireMember(ctx.sql, ctx.userId, cal);
  const self = who === 'me' || who === ctx.userId;
  const removed = self ? ctx.userId : who.toLowerCase();
  await ctx.sql.tx(async (tx) => {
    await lock(tx, cal);
    if (self) {
      const [n] = await tx.query<{ n: number }>('select count(*)::int as n from members where calendar_id = $1', [cal]);
      if (n.n <= 1) throw new HttpError(409, 'Вы единственный участник. Удалите календарь в настройках.');
      if (role === 'owner') throw new HttpError(409, 'Сначала передайте права другому участнику');
      await removeMember(tx, cal, ctx.userId);
      return;
    }
    if (role !== 'owner') throw forbidden('Убрать участника может только владелец');
    if (!UUID.test(who)) throw new HttpError(404, 'Не найдено');
    const [m] = await tx.query('select 1 from members where calendar_id = $1 and user_id = $2', [cal, who]);
    if (!m) throw new HttpError(404, 'Не найдено');
    await removeMember(tx, cal, who);
  });
  // Ушёл плательщик — автопродление отменяется, оплаченный срок остаётся (описание, 5.13).
  const sub = await renewingSubscription(ctx.sql, cal, ctx.now);
  if (sub && sub.payerId === removed) await cancelRenewal(ctx.sql, bot, cal, ctx.now);
  return self ? null : loadState(ctx.sql, ctx.userId, cal, ctx.now);
}

export async function putOwner(ctx: Ctx, cal: string, req: Request): Promise<CalendarState> {
  if ((await requireMember(ctx.sql, ctx.userId, cal)) !== 'owner') throw forbidden('Передать права может только владелец');
  const target = (await body(req)).userId;
  await ctx.sql.tx(async (tx) => {
    await lock(tx, cal);
    if (typeof target !== 'string' || !UUID.test(target) || target === ctx.userId) throw new HttpError(400, 'Выберите участника календаря');
    const [m] = await tx.query('select 1 from members where calendar_id = $1 and user_id = $2', [cal, target]);
    if (!m) throw new HttpError(400, 'Выберите участника календаря');
    await tx.query("update members set role = 'editor' where calendar_id = $1 and user_id = $2", [cal, ctx.userId]);
    await tx.query("update members set role = 'owner' where calendar_id = $1 and user_id = $2", [cal, target]);
  });
  return loadState(ctx.sql, ctx.userId, cal, ctx.now);
}
