import { monthSummary, occurrence, occurrences, personYear } from '../../shared/calc';
import type { CalendarState } from '../../shared/types';
import { byTitle, demoState, exp, withIncome } from './fixtures';

const MONTHS = ['2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05'];
const one = (s: CalendarState, e = s.expenses[0]) => ({ ...s, expenses: [e] });

test('суммы месяцев как на макете', () => {
  expect(MONTHS.map((m) => monthSummary(demoState(), m).total)).toEqual([65000, 53000, 59000, 68000, 53000, 57000]);
});

test('сумма месяца равна сумме категорий, а категории – сумме трат', () => {
  for (const m of MONTHS) {
    const r = monthSummary(demoState(), m);
    expect(r.categories.reduce((a, c) => a + c.total, 0)).toBe(r.total);
    for (const c of r.categories) expect(c.items.reduce((a, i) => a + i.amount, 0)).toBe(c.total);
  }
});

test('категории в своём порядке, пустые не показываются', () => {
  expect(monthSummary(demoState(), '2027-01').categories.map((c) => c.category.name)).toEqual(['Кредиты', 'Дом', 'Базовые потребности']);
  expect(monthSummary(demoState(), '2027-03').categories.map((c) => c.category.name)).toEqual([
    'Подарки и праздники', 'Кредиты', 'Дом', 'Базовые потребности',
  ]);
});

test('траты месяца по дням, без числа последними', () => {
  expect(occurrences(demoState(), '2027-03').map((o) => o.day)).toEqual([5, 8, 10, 12, 20, null]);
});

test('число месяца подстраивается под короткий месяц', () => {
  const s = one(demoState(), exp({ day: 31 }));
  expect(occurrence(s.expenses[0], '2027-02')!.day).toBe(28);
});

test('повтор раз в 3 месяца', () => {
  const e = exp({ every: 3 });
  expect(['2026-12', '2027-01', '2027-02', '2027-03'].map((m) => occurrence(e, m) !== null)).toEqual([true, false, false, true]);
});

test('до первого месяца трат нет', () => {
  expect(occurrence(exp({ firstMonth: '2027-02' }), '2027-01')).toBeNull();
});

test('после последнего платежа трат нет', () => {
  const e = exp({ lastMonth: '2027-02' });
  expect([occurrence(e, '2027-02') !== null, occurrence(e, '2027-03')]).toEqual([true, null]);
});

test('разовая трата только в своём месяце', () => {
  const e = exp({ kind: 'one_off', every: null, firstMonth: '2027-04' });
  expect(['2027-03', '2027-04', '2027-05'].map((m) => occurrence(e, m) !== null)).toEqual([false, true, false]);
});

test('новая сумма с февраля не меняет январь', () => {
  const e = exp({ amounts: [{ fromMonth: '2026-12', amount: 25000 }, { fromMonth: '2027-02', amount: 30000 }] });
  expect(['2027-01', '2027-02', '2027-05'].map((m) => occurrence(e, m)!.amount)).toEqual([25000, 30000, 30000]);
});

test('особая сумма месяца важнее общей', () => {
  const e = exp({ amount: 8000, months: [{ month: '2027-01', amount: 9200, skipped: false, paid: false, fromSavings: 0 }] });
  expect([occurrence(e, '2027-01')!.amount, occurrence(e, '2027-02')!.amount]).toEqual([9200, 8000]);
});

test('пропущенный месяц не считается', () => {
  const e = exp({ months: [{ month: '2027-01', amount: null, skipped: true, paid: false, fromSavings: 0 }] });
  expect(occurrence(e, '2027-01')).toBeNull();
});

test('оплаченное уменьшает «осталось», но не сумму месяца', () => {
  const s = demoState();
  byTitle(s, 'Ипотека').months = [{ month: '2026-12', amount: null, skipped: false, paid: true, fromSavings: 0 }];
  expect(monthSummary(s, '2026-12')).toMatchObject({ total: 65000, left: 40000 });
});

test('подарки маме за 12 месяцев с декабря', () => {
  const r = personYear(demoState(), 'p-mama', '2026-12');
  expect(r.total).toBe(10000);
  expect(r.items.map((o) => o.expense.title)).toEqual(['8 Марта', 'День рождения']);
});

test('ежегодный подарок через год повторяется', () => {
  expect(occurrence(byTitle(demoState(), 'День рождения', 'p-mama'), '2028-03')!.amount).toBe(7000);
});

test('доходы считаются отдельно от трат', () => {
  const r = monthSummary(withIncome(), '2027-03');
  expect(r).toMatchObject({ total: 68000, income: 120000, free: 52000 });
  expect(r.incomes.map((o) => o.expense.title)).toEqual(['Зарплата', 'Аванс']);
  expect(r.categories.flatMap((c) => c.items).some((o) => o.expense.kind === 'income')).toBe(false);
});

test('без доходов «свободно» не считается', () => {
  expect(monthSummary(demoState(), '2027-03')).toMatchObject({ income: 0, free: null, incomes: [] });
});

test('когда трат больше доходов, «свободно» отрицательное', () => {
  const s = demoState();
  s.expenses.push(exp({ kind: 'income', categoryId: null, title: 'Подработка', amount: 10000 }));
  expect(monthSummary(s, '2027-03').free).toBe(-58000);
});
