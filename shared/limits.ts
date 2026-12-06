import type { Currency } from './types';

/** Ограничения на один календарь (описание, 6.4). */
export const LIMITS = { expenses: 500, people: 200, categories: 50, ownCalendars: 2, calendars: 10, members: 10 } as const;

/** Участников в календаре бесплатно (описание, 5.13); сервер проверяет через entitlements(). */
export const FREE_MEMBERS = 2;

export const MIN_AMOUNT = 1;
export const MAX_AMOUNT = 1_000_000_000;

export const CURRENCIES: Currency[] = ['RUB', 'BYN', 'KZT', 'UZS', 'USD', 'EUR'];

/** Категории нового календаря, в этом порядке. Первая — для подарков по умолчанию. */
export const DEFAULT_CATEGORIES = [
  { name: 'Подарки и праздники', color: '#d4523f' },
  { name: 'Кредиты', color: '#3566b8' },
  { name: 'Дом', color: '#23907f' },
  { name: 'Базовые потребности', color: '#b98516' },
] as const;

/** Сколько сообщений бот шлёт за один запуск рассылки: бесплатный Worker — 50 внешних запросов за вызов. */
export const REMINDER_BATCH = 40;
