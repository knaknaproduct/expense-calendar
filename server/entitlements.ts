// Что доступно календарю сейчас (описание, 5.13, 6.4). Все проверки тарифа идут через эту функцию;
// платная версия (часть 4) добавит сюда оплаченный и пробный срок.
import { FREE_MEMBERS } from '../shared/limits';
import type { Sql } from './sql';

export interface Entitlements {
  /** Сколько участников может быть в календаре. */
  members: number;
  /** Сколько месяцев после текущего видно. */
  aheadMonths: number;
  /** Платные функции, доступные сейчас. */
  paid: string[];
}

export async function entitlements(_sql: Sql, _calendarId: string, _nowSec: number): Promise<Entitlements> {
  return { members: FREE_MEMBERS, aheadMonths: 6, paid: [] };
}
