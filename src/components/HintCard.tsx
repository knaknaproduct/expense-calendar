import { useState } from 'react';
import { savingsHint, savingsStale } from '../../shared/hint';
import { monthOf } from '../../shared/months';
import type { CalendarState, Month } from '../../shared/types';
import { money, monthName, monthPrep } from '../lib/format';

/** Подсказка «сколько откладывать» (описание, 5.6). */
export function HintCard(props: { state: CalendarState; current: Month; selected: Month; onEditSavings(): void; onHide(): void }) {
  const { state: s, current, selected } = props;
  const [open, setOpen] = useState(false);
  const hint = savingsHint(s, current);
  if (hint.kind === 'off') return null;
  const c = s.currency;

  if (hint.kind === 'ask')
    return (
      <div className="hint" data-testid="hint">
        <button className="hint-main" onClick={props.onEditSavings}>
          Впишите, сколько уже отложено
        </button>
        <span className="hint-sub">Тогда подскажем, сколько откладывать на подарки и редкие платежи.</span>
        <button className="link" onClick={props.onHide}>
          Скрыть
        </button>
      </div>
    );

  const saved = (
    <button className="hint-saved" onClick={props.onEditSavings}>
      Отложено {money(s.savings!, c)} · изменить
    </button>
  );
  const stale = savingsStale(s, current) && (
    <div className="hint-warn">Проверьте, сколько отложено: сумму обновляли в {monthPrep(monthOf(new Date(s.savingsUpdatedAt!)))}</div>
  );

  if (hint.kind === 'done')
    return (
      <div className="hint" data-testid="hint">
        <div className="hint-main">На ближайшие полгода всё отложено</div>
        {saved}
      </div>
    );

  if (selected !== current) {
    const part = hint.parts.find((p) => p.month === selected);
    if (!part) return null;
    return (
      <div className="hint" data-testid="hint">
        <div className="hint-main">
          На {monthName(selected)} не хватает {money(part.missing, c)}. Откладывайте по <b>{money(part.perMonth, c)}</b> в месяц
        </div>
      </div>
    );
  }

  return (
    <div className="hint" data-testid="hint">
      <button className="hint-main" aria-expanded={open} onClick={() => setOpen(!open)}>
        Отложите в этом месяце <b>{money(hint.total, c)}</b>
      </button>
      {open && (
        <ul className="hint-parts">
          {hint.parts.map((p) => (
            <li key={p.month}>
              На {monthName(p.month)}: не хватает {money(p.missing, c)}, по {money(p.perMonth, c)} в месяц
            </li>
          ))}
        </ul>
      )}
      {stale}
      {saved}
    </div>
  );
}
