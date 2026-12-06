import { MAX_AMOUNT, MIN_AMOUNT } from '../../shared/limits';

/** Сумма из поля ввода: пробелы и знак ₽ допустимы, копейки и ноль — нет. */
export function parseAmount(text: string): number | null {
  const raw = text.replace(/[\s ₽]/g, '');
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return n >= MIN_AMOUNT && n <= MAX_AMOUNT ? n : null;
}

/** 25000 → «25 000» для поля ввода. */
export const amountText = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
