import { savingsHint, savingsStale } from '../../shared/hint';
import type { CalendarState } from '../../shared/types';
import { byTitle, demoState, exp, noNewYear, withIncome } from './fixtures';

const only = (s: CalendarState, ...e: CalendarState['expenses']) => ({ ...s, savings: 0, expenses: e });

test.each([
  [0, 8800, [['2027-02', 6000, 3000], ['2027-03', 15000, 5000], ['2027-05', 4000, 800]]],
  [10000, 4467, [['2027-03', 11000, 3667], ['2027-05', 4000, 800]]],
] as const)('отложено %i', (savings, total, parts) => {
  expect(savingsHint({ ...noNewYear(), savings }, '2026-12')).toEqual({
    kind: 'save',
    total,
    parts: parts.map(([month, missing, perMonth]) => ({ month, missing, perMonth })),
  });
});

test('всё отложено', () => {
  expect(savingsHint({ ...noNewYear(), savings: 25000 }, '2026-12')).toEqual({ kind: 'done' });
});

test('сумма не вписана', () => {
  expect(savingsHint({ ...noNewYear(), savings: null }, '2026-12')).toEqual({ kind: 'ask' });
});

test('подсказка скрыта', () => {
  expect(savingsHint({ ...noNewYear(), savings: 0, hintEnabled: false }, '2026-12')).toEqual({ kind: 'off' });
});

test('траты текущего месяца забирают отложенное первыми', () => {
  // Новый год 12 000 в декабре: 12 000 из 18 000 уходит на него, 6 000 закрывают февраль
  expect(savingsHint({ ...demoState(), savings: 18000 }, '2026-12')).toMatchObject({ kind: 'save', total: 5800 });
});

test('непокрытое в текущем месяце во взнос не входит', () => {
  expect(savingsHint({ ...demoState(), savings: 0 }, '2026-12')).toMatchObject({ kind: 'save', total: 8800 });
});

test('ежемесячные траты и доходы не входят', () => {
  expect(savingsHint({ ...withIncome(noNewYear()), savings: 0 }, '2026-12')).toMatchObject({ total: 8800 });
});

test('оплаченная и пропущенная траты не входят', () => {
  const s = { ...noNewYear(), savings: 0 };
  byTitle(s, 'День рождения', 'p-papa').months = [{ month: '2027-02', amount: null, skipped: false, paid: true, fromSavings: 0 }];
  byTitle(s, 'День рождения', 'p-olya').months = [{ month: '2027-05', amount: null, skipped: true, paid: false, fromSavings: 0 }];
  expect(savingsHint(s, '2026-12')).toMatchObject({ total: 5000 });
});

test('смотрит на 6 месяцев вперёд, не дальше', () => {
  const at = (firstMonth: string) => exp({ kind: 'one_off', every: null, firstMonth, amount: 6000 });
  expect(savingsHint(only(demoState(), at('2027-06')), '2026-12')).toMatchObject({ total: 1000 });
  expect(savingsHint(only(demoState(), at('2027-07')), '2026-12')).toEqual({ kind: 'done' });
});

test('платёж раз в 3 месяца входит, взнос округляется вверх', () => {
  const e = exp({ every: 3, firstMonth: '2027-02', amount: 1000 });
  expect(savingsHint(only(demoState(), e), '2026-12')).toMatchObject({
    total: 500 + 200,
    parts: [{ month: '2027-02', missing: 1000, perMonth: 500 }, { month: '2027-05', missing: 1000, perMonth: 200 }],
  });
});

test('напоминание проверить сумму, если её не обновляли в этом месяце', () => {
  const s = { ...demoState(), savings: 5000 };
  expect(savingsStale({ ...s, savingsUpdatedAt: '2026-11-30T12:00:00' }, '2026-12')).toBe(true);
  expect(savingsStale({ ...s, savingsUpdatedAt: '2026-12-01T12:00:00' }, '2026-12')).toBe(false);
  expect(savingsStale({ ...s, savings: null, savingsUpdatedAt: null }, '2026-12')).toBe(false);
});
