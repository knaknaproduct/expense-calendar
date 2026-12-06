// Скрытые записи (описание, 5.7). Отсекаются здесь и в loadState — больше нигде.
import { HttpError, UUID } from './http';
import type { Sql } from './sql';

const notFound = () => new HttpError(404, 'Не найдено');

/** SQL-условие «трата e видна пользователю $n». */
export const visibleTo = (alias: string, param: string) =>
  `not exists (select 1 from expense_hidden h where h.expense_id = ${alias}.id and h.user_id = ${param})`;

/** 404, если траты нет в календаре или она скрыта от пользователя — ответ одинаковый. */
export async function visibleExpense(sql: Sql, userId: string, calendarId: string, expenseId: string): Promise<void> {
  if (!UUID.test(expenseId)) throw notFound();
  const [row] = await sql.query(`select 1 from expenses e where e.id = $1 and e.calendar_id = $2 and ${visibleTo('e', '$3')}`, [expenseId, calendarId, userId]);
  if (!row) throw notFound();
}

/** Список «скрыть от» меняет автор, а если автор вышел из календаря — любой, кто запись видит. */
export async function canEditHidden(sql: Sql, userId: string, calendarId: string, expenseId: string): Promise<boolean> {
  const [row] = await sql.query<{ created_by: string | null; author_here: boolean }>(
    `select e.created_by, exists (select 1 from members m where m.calendar_id = e.calendar_id and m.user_id = e.created_by) as author_here
       from expenses e where e.id = $1 and e.calendar_id = $2`,
    [expenseId, calendarId],
  );
  return row.created_by === userId || !row.author_here;
}

/** Проверяет список: только участники календаря, не автор записи. */
export async function checkHidden(sql: Sql, calendarId: string, authorId: string | null, userIds: unknown): Promise<string[]> {
  if (!Array.isArray(userIds) || userIds.length > 10 || userIds.some((u) => typeof u !== 'string' || !UUID.test(u)))
    throw new HttpError(400, 'Скрыть от: список участников');
  const ids = [...new Set((userIds as string[]).map((u) => u.toLowerCase()))];
  if (authorId && ids.includes(authorId)) throw new HttpError(400, 'Нельзя скрыть запись от её автора');
  if (ids.length) {
    const rows = await sql.query<{ user_id: string }>('select user_id from members where calendar_id = $1 and user_id = any($2::uuid[])', [calendarId, ids]);
    if (rows.length !== ids.length) throw new HttpError(400, 'Скрыть можно только от участников календаря');
  }
  return ids.sort();
}

export async function setHidden(sql: Sql, expenseId: string, userIds: string[]): Promise<void> {
  await sql.query('delete from expense_hidden where expense_id = $1', [expenseId]);
  if (userIds.length) await sql.query('insert into expense_hidden (expense_id, user_id) select $1, unnest($2::uuid[])', [expenseId, userIds]);
}

/** Скопировать скрытие при делении траты. */
export async function copyHidden(sql: Sql, fromId: string, toId: string): Promise<void> {
  await sql.query('insert into expense_hidden (expense_id, user_id) select $2, user_id from expense_hidden where expense_id = $1', [fromId, toId]);
}
