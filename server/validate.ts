// Проверка тел запросов. Ошибка — HttpError 400 с понятным текстом.
import { MAX_AMOUNT, MIN_AMOUNT } from '../shared/limits';
import { MONTH_RE } from '../shared/months';
import type { Every, ExpenseInput, Kind, Month } from '../shared/types';
import { bad, UUID } from './http';

export function int(v: unknown, field: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw bad(`${field}: целое число от ${min} до ${max}`);
  return v;
}

export const amount = (v: unknown, field = 'Сумма') => int(v, field, MIN_AMOUNT, MAX_AMOUNT);

export function month(v: unknown, field = 'Месяц'): Month {
  if (typeof v !== 'string' || !MONTH_RE.test(v)) throw bad(`${field}: ожидается ГГГГ-ММ`);
  return v;
}

export function uuid(v: unknown, field: string): string {
  if (typeof v !== 'string' || !UUID.test(v)) throw bad(`${field}: некорректный номер`);
  return v.toLowerCase();
}

export function bool(v: unknown, field: string): boolean {
  if (typeof v !== 'boolean') throw bad(`${field}: ожидается да или нет`);
  return v;
}

const KINDS: Kind[] = ['gift', 'payment', 'one_off', 'income'];
const EVERY: Every[] = [1, 3, 6, 12, null];

/** Поля траты; проверяет сочетания вида, повтора, категории и человека. */
export function expenseInput(b: Record<string, unknown>): ExpenseInput {
  const kind = b.kind as Kind;
  if (!KINDS.includes(kind)) throw bad('Неизвестный вид траты');
  const title = typeof b.title === 'string' ? b.title.trim() : '';
  if ([...title].length < 1 || [...title].length > 60) throw bad('Название: от 1 до 60 символов');
  const firstMonth = month(b.firstMonth, 'Первый месяц');
  const day = b.day === null ? null : int(b.day, 'Число', 1, 31);
  if (!EVERY.includes(b.every as Every)) throw bad('Повтор: каждый 1, 3, 6 или 12 месяцев либо разово');
  const every = b.every as Every;
  const lastMonth = b.lastMonth === null || b.lastMonth === undefined ? null : month(b.lastMonth, 'Последний месяц');
  if (lastMonth !== null && lastMonth < firstMonth) throw bad('Последний месяц раньше первого');
  if (!Array.isArray(b.remindDays) || b.remindDays.length > 5) throw bad('Напоминания: не больше 5');
  const remindDays = [...new Set(b.remindDays.map((d) => int(d, 'Напомнить за дней', 0, 60)))].sort((x, y) => y - x);
  const categoryId = b.categoryId === null ? null : uuid(b.categoryId, 'Категория');
  const personId = b.personId === null || b.personId === undefined ? null : uuid(b.personId, 'Человек');

  if (kind === 'income') {
    if (categoryId !== null || personId !== null) throw bad('У дохода нет категории и человека');
    if (remindDays.length) throw bad('У дохода нет напоминаний');
  } else if (categoryId === null) throw bad('Выберите категорию');
  if (kind === 'one_off' && every !== null) throw bad('Разовая трата не повторяется');
  if (kind === 'payment' && every === null) throw bad('Укажите, как часто платёж');
  if (kind === 'gift' && day === null) throw bad('Укажите дату');
  return { kind, categoryId, personId, title, firstMonth, day, every, lastMonth, remindDays, amount: amount(b.amount) };
}
