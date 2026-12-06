import { useSyncExternalStore } from 'react';
import type { Month } from '../../shared/types';
import { tg } from './telegram';

export type Tab = 'home' | 'people' | 'settings';
/** Форма траты: изменить, новая, новый подарок человеку. */
export type ExpenseTarget = { id: string; month: Month } | 'new' | { person: string };
/** Экраны: вкладки, форма траты и «Платная версия» поверх них. */
export type Route = { tab: Tab; expense?: ExpenseTarget; paid?: true; facts?: Month };

let current: Route = { tab: 'home' };
const listeners = new Set<() => void>();

function set(next: Route) {
  current = next;
  tg.backButton(next.expense || next.paid || next.facts ? back : null); // «назад» Telegram только у экрана поверх вкладки
  listeners.forEach((l) => l());
}

export function back() {
  if (current.expense || current.paid || current.facts) set({ tab: current.tab });
}

export const go = (r: Route) => set(r);

/** Для тестов. */
export function resetRouter() {
  current = { tab: 'home' };
  tg.backButton(null);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export const useRoute = (): Route => useSyncExternalStore(subscribe, () => current);
