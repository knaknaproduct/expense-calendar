import { factsByDay, planVsFact } from '../../shared/facts';
import type { CalendarState, Fact } from '../../shared/types';
import { demoState, exp } from './fixtures';

let n = 0;
const fact = (over: Partial<Fact>): Fact => ({ id: `f${++n}`, categoryId: 'c-basic', date: '2026-12-02', amount: 1000, comment: '', createdBy: 'u-me', ...over });
const base = (over: Partial<CalendarState>): CalendarState => ({ ...demoState(), expenses: [], facts: [], ...over });

test('план 20 000, факты 3 400 + оплаченная трата 20 000 → spent 23 400, over 3 400', () => {
  const s = base({
    expenses: [exp({ categoryId: 'c-basic', amount: 20000, months: [{ month: '2026-12', amount: null, skipped: false, paid: true, fromSavings: 0 }] })],
    facts: [fact({ amount: 3000 }), fact({ amount: 400, date: '2026-12-01' })],
  });
  expect(planVsFact(s, '2026-12')).toEqual([{ categoryId: 'c-basic', plan: 20000, spent: 23400, over: 3400 }]);
});

test('категория с фактом без плана — plan 0', () => {
  const s = base({ expenses: [exp({ categoryId: 'c-home', amount: 8000 })], facts: [fact({ categoryId: 'c-gift', amount: 500 })] });
  expect(planVsFact(s, '2026-12')).toEqual([
    { categoryId: 'c-gift', plan: 0, spent: 500, over: 500 },
    { categoryId: 'c-home', plan: 8000, spent: 0, over: 0 },
  ]);
});

test('неоплаченная трата — только план; доходы не входят', () => {
  const s = base({
    expenses: [exp({ categoryId: 'c-home', amount: 8000 }), exp({ kind: 'income', categoryId: null, amount: 90000, months: [{ month: '2026-12', amount: null, skipped: false, paid: true, fromSavings: 0 }] })],
  });
  expect(planVsFact(s, '2026-12')).toEqual([{ categoryId: 'c-home', plan: 8000, spent: 0, over: 0 }]);
});

test('факты другого месяца не считаются', () => {
  const s = base({ facts: [fact({ date: '2026-11-30' }), fact({ date: '2027-01-01' })] });
  expect(planVsFact(s, '2026-12')).toEqual([]);
});

test('factsByDay: только месяц, по убыванию даты', () => {
  const a = fact({ date: '2026-12-01' });
  const b = fact({ date: '2026-12-03' });
  const c = fact({ date: '2026-12-01' });
  const s = base({ facts: [a, b, c, fact({ date: '2026-11-30' })] });
  expect(factsByDay(s, '2026-12')).toEqual([
    { date: '2026-12-03', items: [b] },
    { date: '2026-12-01', items: [a, c] },
  ]);
});
