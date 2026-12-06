import type { CalendarState, Every, Expense, Kind } from '../../shared/types';

let n = 0;
export function exp(over: Partial<Expense> & { amount?: number }): Expense {
  const { amount = 1000, ...rest } = over;
  const firstMonth = rest.firstMonth ?? '2026-12';
  return {
    id: `e${++n}`,
    kind: 'payment' as Kind,
    categoryId: 'c-home',
    personId: null,
    title: 'Трата',
    firstMonth,
    day: null,
    every: 1 as Every,
    lastMonth: null,
    remindDays: [],
    version: 1,
    amounts: [{ fromMonth: firstMonth, amount }],
    months: [],
    createdBy: 'u-me',
    hiddenFrom: [],
    ...rest,
  };
}

const gift = (title: string, personId: string | null, firstMonth: string, day: number, amount: number) =>
  exp({ kind: 'gift', categoryId: 'c-gift', personId, title, firstMonth, day, every: 12, amount, remindDays: [14, 3] });

/** Данные макета главного экрана: декабрь 2026 – май 2027 дают 65, 53, 59, 68, 53, 57 тысяч. */
export function demoState(): CalendarState {
  return {
    id: 'cal',
    me: 'u-me',
    myReminders: true,
    entitlements: { members: 2, aheadMonths: 6, paid: [] },
    members: [{ userId: 'u-me', name: 'Ник', role: 'owner' }],
    name: 'Семья',
    currency: 'RUB',
    role: 'owner',
    hintEnabled: true,
    savings: null,
    savingsUpdatedAt: null,
    facts: [],
    categories: [
      { id: 'c-gift', name: 'Подарки и праздники', color: '#d4523f', sort: 0 },
      { id: 'c-credit', name: 'Кредиты', color: '#3566b8', sort: 1 },
      { id: 'c-home', name: 'Дом', color: '#23907f', sort: 2 },
      { id: 'c-basic', name: 'Базовые потребности', color: '#b98516', sort: 3 },
    ],
    people: [
      { id: 'p-papa', name: 'Папа' },
      { id: 'p-mama', name: 'Мама' },
      { id: 'p-sasha', name: 'Саша' },
      { id: 'p-olya', name: 'Оля' },
    ],
    expenses: [
      exp({ title: 'Ипотека', categoryId: 'c-credit', day: 5, amount: 25000, remindDays: [3] }),
      exp({ title: 'Коммуналка', categoryId: 'c-home', day: 10, amount: 8000, remindDays: [3] }),
      exp({ title: 'Продукты', categoryId: 'c-basic', amount: 20000 }),
      gift('Новый год', null, '2026-12', 31, 12000),
      gift('День рождения', 'p-papa', '2027-02', 18, 6000),
      gift('8 Марта', 'p-mama', '2027-03', 8, 3000),
      gift('День рождения', 'p-mama', '2027-03', 12, 7000),
      gift('День рождения', 'p-sasha', '2027-03', 20, 5000),
      gift('День рождения', 'p-olya', '2027-05', 14, 4000),
    ],
  };
}

/** demoState() с зарплатой 80 000 (5-го) и авансом 40 000 (20-го) каждый месяц. */
export function withIncome(s = demoState()): CalendarState {
  const income = (title: string, day: number, amount: number) =>
    exp({ kind: 'income', categoryId: null, title, day, amount });
  return { ...s, expenses: [...s.expenses, income('Зарплата', 5, 80000), income('Аванс', 20, 40000)] };
}

/** demoState() без Нового года: для примеров подсказки из описания. */
export function noNewYear(): CalendarState {
  const s = demoState();
  return { ...s, expenses: s.expenses.filter((e) => e.title !== 'Новый год') };
}

export const byTitle = (s: CalendarState, title: string, personId?: string) =>
  s.expenses.find((e) => e.title === title && (personId === undefined || e.personId === personId))!;
