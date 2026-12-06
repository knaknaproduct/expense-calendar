import { dateText, money, monthShort, monthTitle } from '../../src/lib/format';

test('деньги: пробелы между тысячами и знак валюты', () => {
  expect(money(68000, 'RUB')).toBe('68 000 ₽');
  expect(money(1_000_000_000, 'RUB')).toBe('1 000 000 000 ₽');
  expect(money(0, 'USD')).toBe('0 $');
  expect(money(-5000, 'EUR')).toBe('−5 000 €');
});

test('названия месяцев и даты', () => {
  expect(monthTitle('2027-03')).toBe('Март 2027');
  expect(monthShort('2026-12')).toBe('Дек');
  expect(dateText('2027-03', 12)).toBe('12 марта');
  expect(dateText('2027-02', null)).toBe('в течение месяца');
});
