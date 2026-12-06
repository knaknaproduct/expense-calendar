import { expect, test } from 'vitest';
import { addDays, dayDiff, dayOfMonth, localClock, monthOfDay, validTimeZone } from '../../shared/days';

test('addDays и dayDiff через границу года', () => {
  expect(addDays('2026-12-25', 14)).toBe('2027-01-08');
  expect(addDays('2027-01-02', -14)).toBe('2026-12-19');
  expect(dayDiff('2026-12-19', '2027-01-02')).toBe(14);
  expect(monthOfDay('2027-01-02')).toBe('2027-01');
});

test('dayOfMonth: 31-е в феврале → 28-е, 29.02 в високосный', () => {
  expect(dayOfMonth('2027-02', 31)).toBe('2027-02-28');
  expect(dayOfMonth('2028-02', 29)).toBe('2028-02-29');
  expect(dayOfMonth('2027-04', 1)).toBe('2027-04-01');
});

test('localClock: Москва, Калькутта (+5:30), Катманду (+5:45), Лос-Анджелес', () => {
  const at = new Date('2026-12-06T04:40:00Z');
  expect(localClock('Europe/Moscow', at)).toEqual({ day: '2026-12-06', hour: 7 });
  expect(localClock('Asia/Kolkata', at)).toEqual({ day: '2026-12-06', hour: 10 });
  expect(localClock('Asia/Kathmandu', at)).toEqual({ day: '2026-12-06', hour: 10 });
  expect(localClock('America/Los_Angeles', at)).toEqual({ day: '2026-12-05', hour: 20 });
  expect(localClock('Mars/Base', at)).toBeNull();
});

test('validTimeZone', () => {
  expect(validTimeZone('Asia/Almaty')).toBe(true);
  expect(validTimeZone('Mars/Base')).toBe(false);
  expect(validTimeZone('')).toBe(false);
});
