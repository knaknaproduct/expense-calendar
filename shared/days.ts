// Календарные дни 'YYYY-MM-DD' и местное время в часовом поясе. Счёт в UTC, без пояса устройства.
import { dayIn } from './months';
import type { Month } from './types';

export type Day = string;

const toMs = (d: Day) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
const fromMs = (ms: number): Day => new Date(ms).toISOString().slice(0, 10);

export const addDays = (d: Day, n: number): Day => fromMs(toMs(d) + n * 86400000);
/** b − a в днях. */
export const dayDiff = (a: Day, b: Day): number => Math.round((toMs(b) - toMs(a)) / 86400000);
export const monthOfDay = (d: Day): Month => d.slice(0, 7);
/** День месяца с учётом его длины: 31-е в феврале — 28-е. */
export const dayOfMonth = (m: Month, day: number): Day => `${m}-${String(dayIn(m, day)).padStart(2, '0')}`;

/** Местные дата и час (0–23) в часовом поясе; null — пояс неизвестен. */
export function localClock(timeZone: string, at: Date): { day: Day; hour: number } | null {
  if (!timeZone) return null;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
    }).formatToParts(at);
    const p = (t: string) => parts.find((x) => x.type === t)?.value ?? '';
    return { day: `${p('year')}-${p('month')}-${p('day')}`, hour: Number(p('hour')) };
  } catch {
    return null;
  }
}

export const validTimeZone = (tz: string): boolean => tz.length > 0 && tz.length <= 64 && localClock(tz, new Date(0)) !== null;
