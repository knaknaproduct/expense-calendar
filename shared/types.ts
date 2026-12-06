// Типы, общие для сервера и приложения.

/** Месяц в виде 'YYYY-MM'. */
export type Month = string;
export type Kind = 'gift' | 'payment' | 'one_off' | 'income';
/** Шаг повтора в месяцах; null — разовая. */
export type Every = 1 | 3 | 6 | 12 | null;
export type Currency = 'RUB' | 'BYN' | 'KZT' | 'UZS' | 'USD' | 'EUR';
export type Role = 'owner' | 'editor';

export interface Category {
  id: string;
  name: string;
  color: string;
  sort: number;
}

export interface Person {
  id: string;
  name: string;
}

/** Отличия конкретного месяца от общих правил траты. */
export interface ExpenseMonth {
  month: Month;
  /** Особая сумма этого месяца; null — обычная. */
  amount: number | null;
  skipped: boolean;
  paid: boolean;
  /** Сколько списано из «Отложено» при отметке «оплачено». */
  fromSavings: number;
}

export interface Expense {
  id: string;
  kind: Kind;
  /** null только у дохода. */
  categoryId: string | null;
  personId: string | null;
  title: string;
  firstMonth: Month;
  day: number | null;
  every: Every;
  lastMonth: Month | null;
  remindDays: number[];
  version: number;
  /** Сумма с указанного месяца; действует последняя запись с fromMonth не позже нужного месяца. */
  amounts: { fromMonth: Month; amount: number }[];
  months: ExpenseMonth[];
  /** Автор; null, если удалил свои данные. */
  createdBy: string | null;
  /** От кого скрыта (видно только тем, кто её видит). */
  hiddenFrom: string[];
}

/** Платные функции (описание, 5.13). */
export type Feature = 'facts';

/** Что доступно календарю сейчас; приходит с сервера, приложение только прячет или показывает кнопки. */
export interface Entitlements {
  /** Сколько участников может быть в календаре. */
  members: number;
  /** Сколько месяцев после текущего видно. */
  aheadMonths: number;
  paid: Feature[];
}

export interface Member {
  userId: string;
  name: string;
  role: Role;
}

export interface CalendarState {
  /** Мой внутренний номер. */
  me: string;
  /** Участники по дате вступления. */
  members: Member[];
  entitlements: Entitlements;
  /** «Мои напоминания» в этом календаре. */
  myReminders: boolean;
  id: string;
  name: string;
  currency: Currency;
  role: Role;
  hintEnabled: boolean;
  /** Сколько уже отложено; null — не вписано. */
  savings: number | null;
  /** ISO-время последнего изменения «Отложено». */
  savingsUpdatedAt: string | null;
  categories: Category[];
  people: Person[];
  expenses: Expense[];
  /** Записанные траты с начала месяца год назад (только в платной версии их можно добавлять). */
  facts: Fact[];
}

/** Поля траты при создании и при изменении «этот и следующие». */
export interface ExpenseInput {
  kind: Kind;
  categoryId: string | null;
  personId: string | null;
  title: string;
  firstMonth: Month;
  day: number | null;
  every: Every;
  lastMonth: Month | null;
  remindDays: number[];
  amount: number;
  /** Только при создании; дальше — PUT …/hidden. */
  hiddenFrom?: string[];
}

export type ExpensePatch =
  | { scope: 'month'; month: Month; version: number; amount: number }
  | ({ scope: 'following'; month: Month; version: number } & ExpenseInput);

/** GET /api/calendars/:id/billing — экран «Платная версия». */
export interface Billing {
  prices: Record<'month' | 'year', { stars: number; days: number; renews: boolean }>;
  paidUntil: string | null;
  trialUntil: string | null;
  paidByName: string | null;
  /** Включено автопродление (покупка закрыта до отмены). */
  renewing: boolean;
  /** Автопродление оплачивает этот человек — он может его отменить. */
  renewingMine: boolean;
  /** Владелец может включить 14 дней бесплатно. */
  trialAvailable: boolean;
}

/** Записанная трата (факт). date — ГГГГ-ММ-ДД. */
export interface Fact {
  id: string;
  categoryId: string;
  date: string;
  amount: number;
  comment: string;
  /** Кто записал; null, если удалил свои данные. */
  createdBy: string | null;
}
