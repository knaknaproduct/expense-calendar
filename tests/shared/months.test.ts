import { addMonths, dayIn, monthOf, monthsBetween, nextYearly } from '../../shared/months';

test('сложение месяцев через год', () => {
  expect(addMonths('2026-12', 1)).toBe('2027-01');
  expect(addMonths('2027-01', -1)).toBe('2026-12');
  expect(addMonths('2026-12', 24)).toBe('2028-12');
});
test('разница месяцев', () => {
  expect(monthsBetween('2026-12', '2027-03')).toBe(3);
  expect(monthsBetween('2027-03', '2026-12')).toBe(-3);
});
test('месяц даты по местному времени', () => {
  expect(monthOf(new Date(2026, 11, 31, 23, 59))).toBe('2026-12');
  expect(monthOf(new Date(2027, 0, 1, 0, 0))).toBe('2027-01');
});
test('короткие месяцы', () => {
  expect(dayIn('2027-02', 31)).toBe(28);
  expect(dayIn('2028-02', 29)).toBe(29);
  expect(dayIn('2027-04', 31)).toBe(30);
  expect(dayIn('2027-04', null)).toBeNull();
});
test('прошедшая в этом году дата переходит на следующий', () => {
  expect(nextYearly(12, 3, new Date(2026, 11, 3))).toBe('2027-03');
  expect(nextYearly(3, 12, new Date(2026, 11, 3))).toBe('2026-12');
  expect(nextYearly(2, 12, new Date(2026, 11, 3))).toBe('2027-12');
});
test('29 февраля в обычный год считается по 28-е', () => {
  expect(nextYearly(29, 2, new Date(2027, 1, 28))).toBe('2027-02');
  expect(nextYearly(29, 2, new Date(2027, 2, 1))).toBe('2028-02');
});
