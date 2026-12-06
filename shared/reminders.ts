// О чём напомнить сегодня (описание, 5.8). Чистая функция: без базы, сети и пояса устройства.
import { occurrence } from './calc';
import { addDays, dayOfMonth, monthOfDay, type Day } from './days';
import { addMonths } from './months';
import type { Expense } from './types';

export interface DueReminder {
  expense: Expense;
  /** Дата события. */
  date: Day;
  amount: number;
  /** Наступившие сроки «за сколько дней», по убыванию. */
  days: number[];
}

/**
 * Наступления, у которых сегодня наступил хотя бы один срок напоминания: срок ≤ сегодня ≤ дата события
 * (пропущенные дни догоняются) и срок не раньше дня, когда трату добавили.
 */
export function dueReminders(expenses: Expense[], today: Day, createdOn: (expenseId: string) => Day): DueReminder[] {
  const out: DueReminder[] = [];
  for (const e of expenses) {
    if (e.kind === 'income' || e.remindDays.length === 0) continue;
    if (e.day === null && e.every === 1) continue; // ежемесячная без числа — без напоминаний
    const created = createdOn(e.id);
    const last = monthOfDay(addDays(today, Math.max(...e.remindDays)));
    for (let m = monthOfDay(today); m <= last; m = addMonths(m, 1)) {
      const o = occurrence(e, m);
      if (!o || o.paid) continue;
      const date = dayOfMonth(m, e.day ?? 1);
      if (date < today) continue;
      const days = [...e.remindDays]
        .sort((a, b) => b - a)
        .filter((r) => {
          const at = addDays(date, -r);
          return at <= today && at >= created;
        });
      if (days.length) out.push({ expense: e, date, amount: o.amount, days });
    }
  }
  return out.sort((a, b) => (a.date === b.date ? a.expense.title.localeCompare(b.expense.title, 'ru') : a.date < b.date ? -1 : 1));
}
