// Пользователь, участие в календаре и чтение календаря целиком.
import { validTimeZone } from '../shared/days';
import { entitlements } from './entitlements';
import { DEFAULT_CATEGORIES } from '../shared/limits';
import { visibleTo } from './hidden';
import { addMonths } from '../shared/months';
import type { CalendarState, Currency, Every, Expense, Fact, Kind, Member, Role } from '../shared/types';
import { HttpError, UUID } from './http';
import type { Sql } from './sql';

/** Контекст запроса после входа. */
export type Ctx = { sql: Sql; userId: string; now: number };

const notFound = () => new HttpError(404, 'Не найдено');

/** Создаёт календарь с готовыми категориями; создатель — владелец. */
export async function createCalendar(sql: Sql, userId: string, name: string): Promise<string> {
  const [cal] = await sql.query<{ id: string }>('insert into calendars (name) values ($1) returning id', [name]);
  await sql.query("insert into members (calendar_id, user_id, role) values ($1, $2, 'owner')", [cal.id, userId]);
  for (const [i, c] of DEFAULT_CATEGORIES.entries()) {
    await sql.query('insert into categories (calendar_id, name, color, sort) values ($1, $2, $3, $4)', [cal.id, c.name, c.color, i]);
  }
  return cal.id;
}

/**
 * Внутренний номер пользователя по входу через Telegram. При первом входе создаёт пользователя и календарь.
 * Одновременные первые запросы: вставка входа проигравшего ждёт победителя и ничего не вставляет,
 * его транзакция откатывается, и он читает номер победителя.
 */
export async function ensureUser(
  sql: Sql,
  tg: { id: number; first_name: string; startParam?: string; allowsWrite?: boolean; timeZone?: string },
): Promise<string> {
  const existing = await findUser(sql, tg.id);
  if (existing) await sql.query('update users set name = $2 where id = $1 and name <> $2', [existing, cleanName(tg.first_name)]);
  // allows_write_to_pm учитываем только при первом входе: Telegram присылает его и после блокировки бота,
  // а тогда в настройках не было бы видно, что напоминания не приходят (описание, 5.8). Дальше — кнопка «Разрешить».
  const id = existing ?? (await createUser(sql, tg));
  if (tg.timeZone && validTimeZone(tg.timeZone))
    await sql.query('update users set timezone = $2 where id = $1 and timezone is distinct from $2', [id, tg.timeZone]);
  return id;
}

const cleanName = (name: string) => [...name.trim()].slice(0, 60).join('');

async function findUser(sql: Sql, tgId: number): Promise<string | undefined> {
  const [row] = await sql.query<{ user_id: string }>(
    "select user_id from user_logins where provider = 'telegram' and external_id = $1",
    [String(tgId)],
  );
  return row?.user_id;
}

async function createUser(sql: Sql, tg: { id: number; first_name: string; startParam?: string; allowsWrite?: boolean }): Promise<string> {
  const LOST = Symbol('lost');
  try {
    return await sql.tx(async (tx) => {
      const [user] = await tx.query<{ id: string }>('insert into users (name, bot_allowed) values ($1, $2) returning id', [
        cleanName(tg.first_name),
        tg.allowsWrite === true,
      ]);
      const won = await tx.query(
        "insert into user_logins (provider, external_id, user_id) values ('telegram', $1, $2) on conflict do nothing returning user_id",
        [String(tg.id), user.id],
      );
      if (won.length === 0) throw LOST;
      // По приглашению свой календарь не создаём (описание, 5.1): человек вступит в общий или создаст сам.
      if (!tg.startParam?.startsWith('inv_')) await createCalendar(tx, user.id, 'Мой календарь');
      return user.id;
    });
  } catch (e) {
    if (e !== LOST) throw e;
    const winner = await findUser(sql, tg.id);
    if (!winner) throw new Error('ensureUser: вход не найден после конфликта');
    return winner;
  }
}

/** Роль пользователя в календаре; 404, если он не участник или номер некорректен. */
export async function requireMember(sql: Sql, userId: string, calendarId: string): Promise<Role> {
  if (!UUID.test(calendarId)) throw notFound();
  const [row] = await sql.query<{ role: Role }>('select role from members where calendar_id = $1 and user_id = $2', [calendarId, userId]);
  if (!row) throw notFound();
  return row.role;
}

export async function listCalendars(sql: Sql, userId: string) {
  return sql.query<{ id: string; name: string; role: Role }>(
    'select c.id, c.name, m.role from members m join calendars c on c.id = m.calendar_id where m.user_id = $1 order by m.joined_at, c.id',
    [userId],
  );
}

const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string).toISOString());

/** Календарь целиком, как его видит пользователь. */
/** С какого дня записи попадают в состояние: 1-е число месяца 12 месяцев назад, по UTC. */
export const factsSince = (nowSec: number) => `${addMonths(new Date(nowSec * 1000).toISOString().slice(0, 7), -12)}-01`;

export async function loadState(sql: Sql, userId: string, calendarId: string, nowSec: number): Promise<CalendarState> {
  const role = await requireMember(sql, userId, calendarId);
  const [mine] = await sql.query<{ reminders: boolean }>('select reminders from members where calendar_id = $1 and user_id = $2', [calendarId, userId]);
  const [cal] = await sql.query<{ name: string; currency: Currency; hint_enabled: boolean; savings: number | null; savings_updated_at: unknown }>(
    'select name, currency, hint_enabled, savings, savings_updated_at from calendars where id = $1',
    [calendarId],
  );
  const categories = await sql.query<{ id: string; name: string; color: string; sort: number }>(
    'select id, name, color, sort from categories where calendar_id = $1 order by sort, name, id',
    [calendarId],
  );
  const people = await sql.query<{ id: string; name: string }>(
    'select id, name from people where calendar_id = $1 order by created_at, id',
    [calendarId],
  );
  const rows = await sql.query<{
    id: string; kind: Kind; category_id: string | null; person_id: string | null; title: string; first_month: string;
    day: number | null; every: Every; last_month: string | null; remind_days: number[]; version: number; created_by: string | null;
  }>(
    `select id, kind, category_id, person_id, title, first_month, day, every, last_month, remind_days, version, created_by
       from expenses e where calendar_id = $1 and ${visibleTo('e', '$2')} order by created_at, id`,
    [calendarId, userId],
  );
  const members = await sql.query<Member>(
    'select m.user_id as "userId", u.name, m.role from members m join users u on u.id = m.user_id where m.calendar_id = $1 order by m.joined_at, m.user_id',
    [calendarId],
  );
  const hidden = await sql.query<{ expense_id: string; user_id: string }>(
    'select h.expense_id, h.user_id from expense_hidden h join expenses e on e.id = h.expense_id where e.calendar_id = $1 order by h.user_id',
    [calendarId],
  );
  const amounts = await sql.query<{ expense_id: string; from_month: string; amount: number }>(
    `select a.expense_id, a.from_month, a.amount from expense_amounts a join expenses e on e.id = a.expense_id
      where e.calendar_id = $1 order by a.from_month`,
    [calendarId],
  );
  const months = await sql.query<{ expense_id: string; month: string; amount: number | null; skipped: boolean; paid_at: unknown; from_savings: number }>(
    `select m.expense_id, m.month, m.amount, m.skipped, m.paid_at, m.from_savings from expense_months m
       join expenses e on e.id = m.expense_id where e.calendar_id = $1 order by m.month`,
    [calendarId],
  );

  const since = factsSince(nowSec);
  const facts = await sql.query<Fact>(
    `select id, category_id as "categoryId", to_char(date, 'YYYY-MM-DD') as date, amount, comment, created_by as "createdBy"
       from facts where calendar_id = $1 and date >= $2::date order by date desc, created_at desc, id`,
    [calendarId, since],
  );

  const byExpense = new Map<string, Expense>();
  const expenses = rows.map((r) => {
    const e: Expense = {
      id: r.id, kind: r.kind, categoryId: r.category_id, personId: r.person_id, title: r.title,
      firstMonth: r.first_month, day: r.day, every: r.every, lastMonth: r.last_month,
      remindDays: r.remind_days.map(Number), version: r.version, amounts: [], months: [], createdBy: r.created_by, hiddenFrom: [],
    };
    byExpense.set(e.id, e);
    return e;
  });
  for (const h of hidden) byExpense.get(h.expense_id)?.hiddenFrom.push(h.user_id);
  for (const a of amounts) byExpense.get(a.expense_id)?.amounts.push({ fromMonth: a.from_month, amount: a.amount });
  for (const m of months) {
    byExpense.get(m.expense_id)?.months.push({ month: m.month, amount: m.amount, skipped: m.skipped, paid: m.paid_at !== null, fromSavings: m.from_savings });
  }

  return {
    id: calendarId, me: userId, members, myReminders: mine.reminders, entitlements: await entitlements(sql, calendarId, nowSec), name: cal.name, currency: cal.currency, role, hintEnabled: cal.hint_enabled,
    savings: cal.savings, savingsUpdatedAt: iso(cal.savings_updated_at), categories, people, expenses, facts,
  };
}
