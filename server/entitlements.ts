// Что доступно календарю сейчас (описание, 5.13, 6.4). Все проверки тарифа идут через эту функцию.
// Тариф вычисляется из «оплачено до» и «пробный до»: истёкший срок не требует действий по расписанию.
import type { Entitlements } from '../shared/types';
import { FREE, PAID } from './plans';
import type { Sql } from './sql';

export async function entitlements(sql: Sql, calendarId: string, nowSec: number): Promise<Entitlements> {
  const [row] = await sql.query<{ paid: boolean }>(
    `select coalesce(greatest(paid_until, trial_until) > to_timestamp($2), false) as paid from calendars where id = $1`,
    [calendarId, nowSec],
  );
  return row?.paid ? { members: PAID.members, aheadMonths: PAID.aheadMonths, paid: [...PAID.features] } : { ...FREE, paid: [] };
}
