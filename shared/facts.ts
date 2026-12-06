// «План и факт» (описание, 5.13): план — наступления месяца, потрачено — оплаченные наступления и записанные траты.
import { occurrences } from './calc';
import type { CalendarState, Fact, Month } from './types';

export interface PlanVsFact {
  categoryId: string;
  plan: number;
  spent: number;
  /** Сколько потрачено сверх плана; 0, если не больше плана. */
  over: number;
}

const inMonth = (f: Fact, m: Month) => f.date.slice(0, 7) === m;

/** По категориям в их порядке; только категории с планом или тратами. */
export function planVsFact(s: CalendarState, m: Month): PlanVsFact[] {
  const spend = occurrences(s, m).filter((o) => o.expense.kind !== 'income');
  const facts = s.facts.filter((f) => inMonth(f, m));
  return [...s.categories]
    .sort((a, b) => a.sort - b.sort)
    .map((c) => {
      const mine = spend.filter((o) => o.expense.categoryId === c.id);
      const plan = mine.reduce((a, o) => a + o.amount, 0);
      const spent =
        mine.filter((o) => o.paid).reduce((a, o) => a + o.amount, 0) + facts.filter((f) => f.categoryId === c.id).reduce((a, f) => a + f.amount, 0);
      return { categoryId: c.id, plan, spent, over: Math.max(0, spent - plan), any: mine.length > 0 || facts.some((f) => f.categoryId === c.id) };
    })
    .filter((r) => r.any)
    .map(({ any: _, ...r }) => r);
}

/** Записанные траты месяца по дням, новые дни сверху; внутри дня — как пришли с сервера. */
export function factsByDay(s: CalendarState, m: Month): { date: string; items: Fact[] }[] {
  const days = new Map<string, Fact[]>();
  for (const f of s.facts.filter((x) => inMonth(x, m))) days.set(f.date, [...(days.get(f.date) ?? []), f]);
  return [...days.entries()].sort(([a], [b]) => (a < b ? 1 : -1)).map(([date, items]) => ({ date, items }));
}
