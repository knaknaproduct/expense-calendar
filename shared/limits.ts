import type { Currency } from './types';

/** Ограничения на один календарь (описание, 6.4). */
export const LIMITS = { expenses: 500, people: 200, categories: 50, ownCalendars: 2, calendars: 10, members: 10, factsPerMonth: 500 } as const;

export const plural = (n: number, one: string, few: string, many: string) =>
  n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many;
/** «В календаре уже 2 участника» — и на сервере, и в приложении. */
export const fullText = (n: number) => `В календаре уже ${n} ${plural(n, 'участник', 'участника', 'участников')}`;

/** Месяцев вперёд: бесплатно и в платной версии (описание, 5.13). */
export const FREE_AHEAD_MONTHS = 6;
export const PAID_AHEAD_MONTHS = 24;

/** Версия текста согласия; при изменении текста увеличить — согласие спросят заново. */
export const CONSENT_VERSION = 1;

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
