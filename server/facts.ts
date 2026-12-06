// Записанные траты (факт) — только в платной версии; удалить можно всегда (описание, 5.13).
import { localClock } from '../shared/days';
import { LIMITS } from '../shared/limits';
import { addMonths } from '../shared/months';
import type { CalendarState } from '../shared/types';
import { entitlements } from './entitlements';
import { bad, body, HttpError, UUID } from './http';
import { factsSince, loadState, requireMember, type Ctx } from './state';
import type { Sql } from './sql';
import { amount, uuid } from './validate';

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const notFound = () => new HttpError(404, 'Не найдено');

type FactInput = { categoryId: string; date: string; amount: number; comment: string };

/** Сегодня по поясу человека (UTC, если пояс неизвестен). */
export async function today(sql: Sql, ctx: Ctx): Promise<string> {
  const [u] = await sql.query<{ timezone: string | null }>('select timezone from users where id = $1', [ctx.userId]);
  const at = new Date(ctx.now * 1000);
  return localClock(u?.timezone ?? 'UTC', at)?.day ?? at.toISOString().slice(0, 10);
}

export async function input(ctx: Ctx, cal: string, b: Record<string, unknown>): Promise<FactInput> {
  const categoryId = uuid(b.categoryId, 'Категория');
  const date = b.date;
  if (typeof date !== 'string' || !DATE.test(date) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) throw bad('Дата: ожидается ГГГГ-ММ-ДД');
  const now = await today(ctx.sql, ctx);
  if (date > now) throw bad('Нельзя записать трату на будущую дату');
  // Обе границы: по месяцу человека и по окну loadState (UTC) — иначе запись сохранится, но не будет видна.
  if (date.slice(0, 7) < addMonths(now.slice(0, 7), -12) || date < factsSince(ctx.now)) throw bad('Записать можно траты не старше 12 месяцев');
  const comment = b.comment === undefined ? '' : typeof b.comment === 'string' ? b.comment.trim() : null;
  if (comment === null || [...comment].length > 200) throw bad('Комментарий: до 200 символов');
  const [cat] = await ctx.sql.query('select 1 from categories where id = $1 and calendar_id = $2', [categoryId, cal]);
  if (!cat) throw bad('Категория не найдена');
  return { categoryId, date, amount: amount(b.amount), comment };
}

export async function requireFacts(ctx: Ctx, cal: string) {
  await requireMember(ctx.sql, ctx.userId, cal);
  if (!(await entitlements(ctx.sql, cal, ctx.now)).paid.includes('facts')) throw new HttpError(403, 'Доступно в платной версии');
}

async function checkLimit(sql: Sql, cal: string, date: string, except: string | null) {
  const [r] = await sql.query<{ n: number }>(
    `select count(*)::int as n from facts where calendar_id = $1 and date_trunc('month', date) = date_trunc('month', $2::date) and id is distinct from $3`,
    [cal, date, except],
  );
  if (r.n >= LIMITS.factsPerMonth) throw new HttpError(409, `Не больше ${LIMITS.factsPerMonth} записей за месяц`);
}

export async function createFact(ctx: Ctx, cal: string, req: Request): Promise<CalendarState> {
  await requireFacts(ctx, cal);
  const b = await body(req);
  const id = uuid(b.id, 'Номер записи');
  const f = await input(ctx, cal, b);
  await insertFact(ctx, cal, id, f);
  return loadState(ctx.sql, ctx.userId, cal, ctx.now);
}

export async function patchFact(ctx: Ctx, cal: string, id: string, req: Request): Promise<CalendarState> {
  await requireFacts(ctx, cal);
  const f = await input(ctx, cal, await body(req));
  await ctx.sql.tx(async (tx) => {
    await tx.query('select 1 from calendars where id = $1 for update', [cal]);
    if (!UUID.test(id) || !(await tx.query('select 1 from facts where id = $1 and calendar_id = $2', [id, cal])).length) throw notFound();
    await checkLimit(tx, cal, f.date, id);
    await tx.query('update facts set category_id = $2, date = $3, amount = $4, comment = $5 where id = $1', [id, f.categoryId, f.date, f.amount, f.comment]);
  });
  return loadState(ctx.sql, ctx.userId, cal, ctx.now);
}

export async function deleteFact(ctx: Ctx, cal: string, id: string): Promise<CalendarState> {
  await requireMember(ctx.sql, ctx.userId, cal);
  if (!UUID.test(id) || !(await ctx.sql.query('delete from facts where id = $1 and calendar_id = $2 returning id', [id, cal])).length) throw notFound();
  return loadState(ctx.sql, ctx.userId, cal, ctx.now);
}

/** Вставка записи; повтор того же номера безопасен. */
export async function insertFact(ctx: Ctx, cal: string, id: string, f: FactInput): Promise<void> {
  await ctx.sql.tx(async (tx) => {
    await tx.query('select 1 from calendars where id = $1 for update', [cal]);
    const [existing] = await tx.query<{ calendar_id: string }>('select calendar_id from facts where id = $1', [id]);
    if (existing) {
      if (existing.calendar_id !== cal) throw new HttpError(409, 'Номер записи уже занят');
      return; // повтор того же запроса
    }
    await checkLimit(tx, cal, f.date, null);
    await tx.query('insert into facts (id, calendar_id, category_id, date, amount, comment, created_by) values ($1, $2, $3, $4, $5, $6, $7)', [
      id, cal, f.categoryId, f.date, f.amount, f.comment, ctx.userId,
    ]);
  });
}
