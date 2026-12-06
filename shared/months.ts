import type { Month } from './types';

const parse = (m: Month): [number, number] => [Number(m.slice(0, 4)), Number(m.slice(5, 7))];
const make = (y: number, mon: number): Month => `${y}-${String(mon).padStart(2, '0')}`;
const index = (m: Month) => {
  const [y, mon] = parse(m);
  return y * 12 + mon - 1;
};

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function addMonths(m: Month, n: number): Month {
  const i = index(m) + n;
  return make(Math.floor(i / 12), (i % 12) + 1);
}

/** Сколько месяцев от a до b: '2026-12' → '2027-03' даёт 3. */
export function monthsBetween(a: Month, b: Month): number {
  return index(b) - index(a);
}

/** Месяц даты по местному времени устройства. */
export function monthOf(d: Date): Month {
  return make(d.getFullYear(), d.getMonth() + 1);
}

export function daysInMonth(m: Month): number {
  const [y, mon] = parse(m);
  return new Date(y, mon, 0).getDate();
}

/** Число месяца с учётом его длины: 31-е в феврале становится 28-м. */
export function dayIn(m: Month, day: number | null): number | null {
  return day === null ? null : Math.min(day, daysInMonth(m));
}

/** Ближайшее наступление ежегодной даты, сегодня включительно. */
export function nextYearly(day: number, month: number, today: Date): Month {
  const y = today.getFullYear();
  const thisYear = make(y, month);
  const date = new Date(y, month - 1, dayIn(thisYear, day)!);
  const start = new Date(y, today.getMonth(), today.getDate());
  return date >= start ? thisYear : make(y + 1, month);
}
