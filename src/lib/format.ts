// Деньги, месяцы и даты по-русски. Между тысячами и перед знаком валюты неразрывный пробел.
import type { Currency, Month } from '../../shared/types';

const NB = ' ';
const SIGN: Record<Currency, string> = { RUB: '₽', BYN: 'Br', KZT: '₸', UZS: 'сум', USD: '$', EUR: '€' };
const TITLE = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const PREP = ['январе', 'феврале', 'марте', 'апреле', 'мае', 'июне', 'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре'];

const mon = (m: Month) => Number(m.slice(5, 7)) - 1;

export function money(n: number, c: Currency): string {
  const digits = String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, NB);
  return `${n < 0 ? '−' : ''}${digits}${NB}${SIGN[c]}`;
}

/** «Март 2027» */
export const monthTitle = (m: Month) => `${TITLE[mon(m)]} ${m.slice(0, 4)}`;
/** «Мар» */
export const monthShort = (m: Month) => TITLE[mon(m)].slice(0, 3);
/** «март» — «На март не хватает…» */
export const monthName = (m: Month) => TITLE[mon(m)].toLowerCase();
/** «ноябре» — «обновляли в ноябре» */
export const monthPrep = (m: Month) => PREP[mon(m)];
/** «12 марта» или «в течение месяца» */
export const dateText = (m: Month, day: number | null) => (day === null ? 'в течение месяца' : `${day} ${GEN[mon(m)]}`);
