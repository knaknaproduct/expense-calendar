import { useLayoutEffect, useRef } from 'react';
import type { MonthSummary } from '../../shared/calc';
import type { Currency, Month } from '../../shared/types';
import { money, monthShort, monthTitle } from '../lib/format';

const HEIGHT = 118;

/** Подпись столбика: 950, 68к, 12м. */
const short = (n: number) => (n >= 1_000_000 ? `${Math.round(n / 1_000_000)}м` : n >= 1000 ? `${Math.round(n / 1000)}к` : String(n));

/** Лента месяцев: столбики из цветов категорий. Сначала видны текущий и пять следующих. */
export function MonthBars(props: {
  months: { month: Month; summary: MonthSummary }[];
  current: Month;
  selected: Month;
  currency: Currency;
  onSelect(m: Month): void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const max = Math.max(1, ...props.months.map((m) => m.summary.total));

  useLayoutEffect(() => {
    const el = strip.current?.querySelector<HTMLElement>(`[data-month="${props.current}"]`);
    if (strip.current && el) strip.current.scrollLeft = el.offsetLeft - strip.current.offsetLeft;
  }, [props.current]);

  return (
    <div className="bars" ref={strip}>
      {props.months.map(({ month, summary }) => (
        <button
          key={month}
          data-month={month}
          className="bar"
          aria-pressed={month === props.selected}
          aria-label={`${monthTitle(month)}: ${money(summary.total, props.currency)}`}
          onClick={() => props.onSelect(month)}
        >
          <span className="bar-k">{short(summary.total)}</span>
          <span className="stack">
            {[...summary.categories].reverse().map((c) => (
              <i key={c.category.id} style={{ height: Math.max(2, (c.total / max) * HEIGHT), background: c.category.color }} />
            ))}
          </span>
          <span className={month === props.current ? 'bar-m now' : 'bar-m'}>{monthShort(month)}</span>
        </button>
      ))}
    </div>
  );
}
