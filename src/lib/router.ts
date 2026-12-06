import { useSyncExternalStore } from 'react';
import type { Month } from '../../shared/types';
import { tg } from './telegram';

export type Tab = 'home' | 'people' | 'settings';
/** Экраны: вкладки и форма траты поверх них (new — без id). */
export type Route = { tab: Tab; expense?: { id: string; month: Month } | 'new' };

let current: Route = { tab: 'home' };
const listeners = new Set<() => void>();

function set(next: Route) {
  current = next;
  tg.backButton(next.expense ? back : null); // «назад» Telegram только у экрана поверх вкладки
  listeners.forEach((l) => l());
}

export function back() {
  if (current.expense) set({ tab: current.tab });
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
