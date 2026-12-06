import { addMonths, dayIn, monthsBetween } from './months';
import type { CalendarState, Category, Expense, Month } from './types';

export interface Occurrence {
  expense: Expense;
  month: Month;
  day: number | null;
  amount: number;
  paid: boolean;
}

/** Наступает ли трата в этом месяце по своему расписанию (без учёта пропусков). */
function scheduled(e: Expense, m: Month): boolean {
  const since = monthsBetween(e.firstMonth, m);
  if (since < 0 || (e.lastMonth !== null && m > e.lastMonth)) return false;
  return e.every === null ? since === 0 : since % e.every === 0;
}

/** Сумма месяца: особая, иначе последняя действующая из amounts. */
function amountIn(e: Expense, m: Month, override: number | null | undefined): number {
  if (override != null) return override;
  let found = e.amounts[0]?.amount ?? 0;
  for (const a of e.amounts) if (a.fromMonth <= m) found = a.amount;
  return found;
}

/** Трата в конкретном месяце; null — не наступает или пропущена. */
export function occurrence(e: Expense, m: Month): Occurrence | null {
  if (!scheduled(e, m)) return null;
  const mark = e.months.find((x) => x.month === m);
  if (mark?.skipped) return null;
  return { expense: e, month: m, day: dayIn(m, e.day), amount: amountIn(e, m, mark?.amount), paid: mark?.paid ?? false };
}

/** Все наступления месяца, включая доходы: по дню, без числа последними. */
export function occurrences(s: CalendarState, m: Month): Occurrence[] {
  return s.expenses
    .map((e) => occurrence(e, m))
    .filter((o): o is Occurrence => o !== null)
    .sort((a, b) => (a.day ?? 99) - (b.day ?? 99));
}

const sum = (xs: Occurrence[]) => xs.reduce((a, o) => a + o.amount, 0);

export interface MonthSummary {
  /** Все траты месяца, без доходов. */
  total: number;
  /** Неоплаченные траты. */
  left: number;
  income: number;
  /** Доходы минус траты; null, если доходов в месяце нет. */
  free: number | null;
  incomes: Occurrence[];
  categories: { category: Category; total: number; items: Occurrence[] }[];
}

export function monthSummary(s: CalendarState, m: Month): MonthSummary {
  const all = occurrences(s, m);
  const spend = all.filter((o) => o.expense.kind !== 'income');
  const incomes = all.filter((o) => o.expense.kind === 'income');
  const total = sum(spend);
  const income = sum(incomes);
  const categories = [...s.categories]
    .sort((a, b) => a.sort - b.sort)
    .map((category) => {
      const items = spend.filter((o) => o.expense.categoryId === category.id);
      return { category, total: sum(items), items };
    })
    .filter((c) => c.items.length > 0);
  return {
    total,
    left: sum(spend.filter((o) => !o.paid)),
    income,
    free: incomes.length ? income - total : null,
    incomes,
    categories,
  };
}

/** Траты на человека за 12 месяцев начиная с from. */
export function personYear(s: CalendarState, personId: string, from: Month): { total: number; items: Occurrence[] } {
  const items = Array.from({ length: 12 }, (_, i) => occurrences(s, addMonths(from, i)))
    .flat()
    .filter((o) => o.expense.personId === personId && o.expense.kind !== 'income');
  return { total: sum(items), items };
}
