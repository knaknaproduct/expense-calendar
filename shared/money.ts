// Деньги по-русски: неразрывный пробел между тысячами и перед знаком валюты. Общие для приложения и бота.
import type { Currency } from './types';

const NB = '\u00a0';
const SIGN: Record<Currency, string> = { RUB: '₽', BYN: 'Br', KZT: '₸', UZS: 'сум', USD: '$', EUR: '€' };

export function money(n: number, c: Currency): string {
  const digits = String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, NB);
  return `${n < 0 ? '−' : ''}${digits}${NB}${SIGN[c]}`;
}
