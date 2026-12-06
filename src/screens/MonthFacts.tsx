// «Записи за декабрь»: записанные траты месяца по дням.
import { useCallback, useState } from 'react';
import { Toast } from '../components/Toast';
import { api } from '../lib/api';
import { factsByDay } from '../../shared/facts';
import type { CalendarState, Fact, Month } from '../../shared/types';
import { canRecord, FactSheet } from '../components/FactSheet';
import { dateText, money, monthName } from '../lib/format';
import type { CalendarApi } from '../state/useCalendar';
import { BackLink } from './Paid';

export function MonthFacts({ cal, month }: { cal: CalendarApi & { state: CalendarState }; month: Month }) {
  const s = cal.state;
  const [open, setOpen] = useState<Fact | 'new' | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const clearToast = useCallback(() => setToast(null), []);
  const [busy, setBusy] = useState(false);
  const exportCsv = () => {
    setBusy(true);
    api(`/api/calendars/${s.id}/export`, { method: 'POST' })
      .then(() => setToast('Файл отправлен в чат с ботом'), (e: Error) => setToast(e.message || 'Не удалось выгрузить'))
      .finally(() => setBusy(false));
  };
  const days = factsByDay(s, month);
  const catName = (id: string) => s.categories.find((c) => c.id === id)?.name ?? 'Без категории';

  return (
    <main className="home">
      <BackLink />
      <h1 className="screen-title">Записи за {monthName(month)}</h1>
      {canRecord(s) && (
        <button className="btn" onClick={() => setOpen('new')}>
          Записать трату
        </button>
      )}
      {days.length === 0 && <p className="dim nothing">Записей пока нет</p>}
      {days.map(({ date, items }) => (
        <section key={date}>
          <div className="sec" data-testid="fact-day">
            {dateText(month, Number(date.slice(8, 10)))}
          </div>
          <div className="list">
            {items.map((f) => {
              const label = `${catName(f.categoryId)} · ${money(f.amount, s.currency)}${f.comment ? ` · ${f.comment}` : ''}`;
              return (
                <button key={f.id} className="row" aria-label={label} onClick={() => setOpen(f)}>
                  <span className="fact-name">
                    {catName(f.categoryId)}
                    {f.comment && <span className="note dim">{f.comment}</span>}
                  </span>
                  <span className="amt">{money(f.amount, s.currency)}</span>
                </button>
              );
            })}
          </div>
        </section>
      ))}
      {canRecord(s) && s.facts.length > 0 && (
        <button className="btn ghost" disabled={busy} onClick={exportCsv}>
          Выгрузить в CSV
        </button>
      )}
      {toast && <Toast text={toast} onDone={clearToast} />}
      {open && <FactSheet cal={cal} fact={open === 'new' ? null : open} onClose={() => setOpen(null)} />}
    </main>
  );
}
