// Рассылка напоминаний по расписанию (описание, 5.8, 6.6).
// Траты берутся через loadState, поэтому скрытые записи отсекаются там же, где и для экранов.
import { dayDiff, localClock, type Day } from '../shared/days';
import { REMINDER_BATCH } from '../shared/limits';
import { money } from '../shared/money';
import { dueReminders, type DueReminder } from '../shared/reminders';
import type { Currency, Person } from '../shared/types';
import type { Send } from './bot';
import type { Deps } from './handler';
import type { Sql } from './sql';
import { loadState } from './state';

const GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const plural = (n: number, one: string, few: string, many: string) =>
  n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many;

/** «12 декабря» */
export const dayLabel = (d: Day) => `${Number(d.slice(8, 10))} ${GEN[Number(d.slice(5, 7)) - 1]}`;

function when(date: Day, today: Day): string {
  const n = dayDiff(today, date);
  if (n === 0) return 'сегодня';
  if (n === 1) return 'завтра';
  return `${dayLabel(date)}, через ${n} ${plural(n, 'день', 'дня', 'дней')}`;
}

export interface ReminderGroup {
  calendar: string;
  currency: Currency;
  items: DueReminder[];
  people: Person[];
}

/** Одно сообщение на все календари человека. Обычный текст, без разметки. */
export function reminderText(groups: ReminderGroup[], today: Day): string {
  const blocks = groups.map((g) => {
    const lines = g.items.map((d) => {
      const person = d.expense.personId ? g.people.find((p) => p.id === d.expense.personId)?.name : undefined;
      const what = person ? `${person}: ${d.expense.title}` : d.expense.title;
      return `• ${when(d.date, today)} — ${what}, ${money(d.amount, g.currency)}`;
    });
    return [`«${g.calendar}»`, ...lines].join('\n');
  });
  return ['Напоминания', ...blocks].join('\n\n');
}

type Candidate = { id: string; timezone: string; remind_hour: number; checked: string | null; chat: string };
type Claim = { expense_id: string; occurs_on: string; days: number };

async function claim(sql: Sql, userId: string, rows: Claim[]): Promise<Claim[]> {
  if (!rows.length) return [];
  return sql.query<Claim>(
    `insert into sent_reminders (expense_id, user_id, occurs_on, days)
     select e, $1, d::date, n from unnest($2::uuid[], $3::text[], $4::smallint[]) as t(e, d, n)
     on conflict do nothing returning expense_id, occurs_on::text as occurs_on, days`,
    [userId, rows.map((r) => r.expense_id), rows.map((r) => r.occurs_on), rows.map((r) => r.days)],
  );
}

async function unclaim(sql: Sql, userId: string, rows: Claim[]): Promise<void> {
  await sql.query(
    `delete from sent_reminders s using unnest($2::uuid[], $3::text[], $4::smallint[]) as t(e, d, n)
      where s.user_id = $1 and s.expense_id = t.e and s.occurs_on = t.d::date and s.days = t.n`,
    [userId, rows.map((r) => r.expense_id), rows.map((r) => r.occurs_on), rows.map((r) => r.days)],
  );
}

/** Что напомнить человеку сегодня, по календарям с включёнными «Моими напоминаниями». */
async function collect(sql: Sql, userId: string, timezone: string, today: Day, nowSec: number): Promise<ReminderGroup[]> {
  const cals = await sql.query<{ calendar_id: string }>(
    'select calendar_id from members where user_id = $1 and reminders order by joined_at, calendar_id',
    [userId],
  );
  const groups: ReminderGroup[] = [];
  for (const { calendar_id } of cals) {
    const s = await loadState(sql, userId, calendar_id, nowSec);
    const rows = await sql.query<{ id: string; created_at: unknown }>('select id, created_at from expenses where calendar_id = $1', [calendar_id]);
    const created = new Map(rows.map((r) => [r.id, localClock(timezone, new Date(r.created_at as string))?.day ?? today]));
    const items = dueReminders(s.expenses, today, (id) => created.get(id) ?? today);
    if (items.length) groups.push({ calendar: s.name, currency: s.currency, items, people: s.people });
  }
  return groups;
}

export async function runReminders(deps: {
  withSql: Deps['withSql'];
  send: Send;
  botUsername: string;
  now: number;
}): Promise<{ sent: number; blocked: number; failed: number }> {
  const result = { sent: 0, blocked: 0, failed: 0 };
  const at = new Date(deps.now * 1000);
  const url = `https://t.me/${deps.botUsername}?startapp`;
  await deps.withSql(async (sql) => {
    const people = await sql.query<Candidate>(
      `select u.id, u.timezone, u.remind_hour, u.reminders_checked_on::text as checked, l.external_id as chat
         from users u join user_logins l on l.user_id = u.id and l.provider = 'telegram'
        where u.bot_allowed and u.timezone is not null
          and exists (select 1 from members m where m.user_id = u.id and m.reminders)
        order by u.id`,
    );
    for (const u of people) {
      if (result.sent + result.blocked + result.failed >= REMINDER_BATCH) break;
      const clock = localClock(u.timezone, at);
      if (!clock || clock.hour < u.remind_hour || (u.checked !== null && u.checked >= clock.day)) continue;
      try {
        const groups = await collect(sql, u.id, u.timezone, clock.day, deps.now);
        const wanted = groups.flatMap((g) => g.items.flatMap((d) => d.days.map((days) => ({ expense_id: d.expense.id, occurs_on: d.date, days }))));
        const got = await claim(sql, u.id, wanted);
        const fresh = new Set(got.map((c) => `${c.expense_id}/${c.occurs_on}`));
        const toSend = groups
          .map((g) => ({ ...g, items: g.items.filter((d) => fresh.has(`${d.expense.id}/${d.date}`)) }))
          .filter((g) => g.items.length);
        if (toSend.length) {
          let outcome: 'ok' | 'blocked';
          try {
            outcome = await deps.send(Number(u.chat), reminderText(toSend, clock.day), url);
          } catch (e) {
            await unclaim(sql, u.id, got);
            throw e;
          }
          if (outcome === 'blocked') {
            await unclaim(sql, u.id, got);
            await sql.query('update users set bot_allowed = false where id = $1', [u.id]);
            result.blocked++;
            continue;
          }
          result.sent++;
        }
        await sql.query('update users set reminders_checked_on = $2::date where id = $1', [u.id, clock.day]);
      } catch (e) {
        // Только номер и причина: названия трат и имена в журнал не пишем.
        console.error('reminders: отправка не удалась', u.id, e instanceof Error ? e.message : 'unknown');
        result.failed++;
      }
    }
  });
  return result;
}
