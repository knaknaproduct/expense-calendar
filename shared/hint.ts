// Подсказка «сколько откладывать» (описание, 5.6).
import { occurrences } from './calc';
import { addMonths, monthOf, monthsBetween } from './months';
import type { CalendarState, Month } from './types';

/** На сколько месяцев после текущего смотрит подсказка, в любом тарифе. */
export const HINT_MONTHS = 6;

export type Hint =
  | { kind: 'off' }
  | { kind: 'ask' }
  | { kind: 'done' }
  | { kind: 'save'; total: number; parts: { month: Month; missing: number; perMonth: number }[] };

export function savingsHint(s: CalendarState, current: Month): Hint {
  if (!s.hintEnabled) return { kind: 'off' };
  if (s.savings === null) return { kind: 'ask' };

  // Неежемесячные неоплаченные траты по порядку дат (occurrences уже сортирует внутри месяца).
  const upcoming = Array.from({ length: HINT_MONTHS + 1 }, (_, i) => occurrences(s, addMonths(current, i)))
    .flat()
    .filter((o) => o.expense.kind !== 'income' && o.expense.every !== 1 && !o.paid);

  let left = s.savings;
  const missing = new Map<Month, number>();
  for (const o of upcoming) {
    const covered = Math.min(left, o.amount);
    left -= covered;
    if (o.amount > covered && o.month !== current) missing.set(o.month, (missing.get(o.month) ?? 0) + o.amount - covered);
  }
  if (missing.size === 0) return { kind: 'done' };

  const parts = [...missing].map(([month, m]) => ({ month, missing: m, perMonth: Math.ceil(m / monthsBetween(current, month)) }));
  return { kind: 'save', total: parts.reduce((a, p) => a + p.perMonth, 0), parts };
}

/** «Отложено» вписано, но в текущем месяце его ещё не обновляли: взнос может быть завышен. */
export function savingsStale(s: CalendarState, current: Month): boolean {
  return s.savings !== null && s.savingsUpdatedAt !== null && monthOf(new Date(s.savingsUpdatedAt)) < current;
}
