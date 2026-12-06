// Цены и состав тарифов (описание, 5.13) — единственное место. Менять можно без переделки приложения.
import { FREE_AHEAD_MONTHS, LIMITS, PAID_AHEAD_MONTHS } from '../shared/limits';
import type { Feature } from '../shared/types';

export const PLANS = {
  month: { stars: 200, days: 30, renews: true },
  year: { stars: 1800, days: 365, renews: false },
} as const;
export type PlanId = keyof typeof PLANS;
export const isPlan = (v: unknown): v is PlanId => v === 'month' || v === 'year';

export const TRIAL_DAYS = 14;
export const FREE = { members: 2, aheadMonths: FREE_AHEAD_MONTHS } as const;
export const PAID: { members: number; aheadMonths: number; features: Feature[] } = { members: LIMITS.members, aheadMonths: PAID_AHEAD_MONTHS, features: ['facts'] };
