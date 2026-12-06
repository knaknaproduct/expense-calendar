import { expect, test } from 'vitest';
import { dueReminders } from '../../shared/reminders';
import { exp } from './fixtures';

const created = () => '2026-11-01';
const mark = (month: string, x: { paid?: boolean; skipped?: boolean; amount?: number | null }) => ({
  month, amount: x.amount ?? null, skipped: x.skipped ?? false, paid: x.paid ?? false, fromSavings: 0,
});

test('подарок 12 декабря, за 14 и 3 дня: 28 ноября — срок 14', () => {
  const e = exp({ kind: 'gift', firstMonth: '2026-12', day: 12, every: 12, remindDays: [14, 3], amount: 7000 });
  expect(dueReminders([e], '2026-11-28', created)).toEqual([{ expense: e, date: '2026-12-12', amount: 7000, days: [14] }]);
  // Что уже отправлено, отсекает рассылка по sent_reminders; функция отдаёт все наступившие сроки.
  expect(dueReminders([e], '2026-12-09', created)[0].days).toEqual([14, 3]);
  expect(dueReminders([e], '2026-11-27', created)).toEqual([]);
});

test('пропущенные сроки догоняются до дня события включительно, одной строкой', () => {
  const e = exp({ kind: 'gift', firstMonth: '2026-12', day: 12, every: 12, remindDays: [14, 3] });
  expect(dueReminders([e], '2026-12-10', created)[0].days).toEqual([14, 3]);
  expect(dueReminders([e], '2026-12-12', created)).toHaveLength(1);
  expect(dueReminders([e], '2026-12-13', created)).toEqual([]);
});

test('смена года: событие 2 января, за 14 дней → 19 декабря', () => {
  const e = exp({ kind: 'gift', firstMonth: '2027-01', day: 2, every: 12, remindDays: [14] });
  expect(dueReminders([e], '2026-12-19', created)[0].date).toBe('2027-01-02');
  expect(dueReminders([e], '2026-12-18', created)).toEqual([]);
});

test('ежемесячный на 31-е: в феврале 28-е, за 3 дня → 25 февраля', () => {
  const e = exp({ kind: 'payment', firstMonth: '2027-01', day: 31, every: 1, remindDays: [3] });
  expect(dueReminders([e], '2027-02-25', created)[0].date).toBe('2027-02-28');
});

test('без числа: разовая от 1-го, ежемесячная — никогда, раз в 3 месяца — от 1-го', () => {
  const once = exp({ kind: 'one_off', firstMonth: '2027-04', day: null, every: null, remindDays: [14] });
  const monthly = exp({ kind: 'payment', firstMonth: '2026-12', day: null, every: 1, remindDays: [3] });
  const quarterly = exp({ kind: 'payment', firstMonth: '2027-01', day: null, every: 3, remindDays: [3] });
  expect(dueReminders([once], '2027-03-18', created)[0].date).toBe('2027-04-01');
  expect(dueReminders([monthly], '2026-12-29', created)).toEqual([]);
  expect(dueReminders([quarterly], '2026-12-29', created)[0].date).toBe('2027-01-01');
});

test('оплаченное, пропущенное и доход не напоминаем', () => {
  const paid = exp({ kind: 'payment', firstMonth: '2026-12', day: 10, every: 1, remindDays: [3], months: [mark('2026-12', { paid: true })] });
  const skipped = exp({ kind: 'payment', firstMonth: '2026-12', day: 10, every: 1, remindDays: [3], months: [mark('2026-12', { skipped: true })] });
  const income = exp({ kind: 'income', categoryId: null, firstMonth: '2026-12', day: 10, every: 1, remindDays: [] });
  expect(dueReminders([paid, skipped, income], '2026-12-07', created)).toEqual([]);
});

test('трату добавили после срока: этот срок не шлём, следующий шлём', () => {
  const e = exp({ kind: 'gift', firstMonth: '2026-12', day: 12, every: 12, remindDays: [14, 3] });
  const late = () => '2026-12-01';
  expect(dueReminders([e], '2026-12-01', late)).toEqual([]);
  expect(dueReminders([e], '2026-12-09', late)[0].days).toEqual([3]);
});

test('сумма месяца — особая, если задана', () => {
  const e = exp({ kind: 'payment', firstMonth: '2026-12', day: 10, every: 1, remindDays: [3], amount: 8000, months: [mark('2026-12', { amount: 9500 })] });
  expect(dueReminders([e], '2026-12-07', created)[0].amount).toBe(9500);
});

test('порядок: по дате, затем по названию', () => {
  const b = exp({ title: 'Б', kind: 'payment', firstMonth: '2026-12', day: 10, every: 1, remindDays: [3] });
  const a = exp({ title: 'А', kind: 'payment', firstMonth: '2026-12', day: 10, every: 1, remindDays: [3] });
  const early = exp({ title: 'Я', kind: 'payment', firstMonth: '2026-12', day: 8, every: 1, remindDays: [3] });
  expect(dueReminders([b, a, early], '2026-12-07', created).map((d) => d.expense.title)).toEqual(['Я', 'А', 'Б']);
});
