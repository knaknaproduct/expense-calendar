import { useCallback, useState } from 'react';
import { personYear } from '../../shared/calc';
import type { CalendarState, Month, Person } from '../../shared/types';
import { Sheet } from '../components/Sheet';
import { Toast } from '../components/Toast';
import { dateText, money } from '../lib/format';
import type { CalendarApi } from '../state/useCalendar';

/** Люди и их поводы на 12 месяцев вперёд (описание, 5.3). */
export function People({ cal, onAddFor, onOpen }: { cal: CalendarApi & { state: CalendarState }; onAddFor(person: string): void; onOpen(id: string, month: Month): void }) {
  const s = cal.state;
  const c = s.currency;
  const [open, setOpen] = useState<string | null>(null);
  const [edit, setEdit] = useState<Person | 'new' | null>(null);
  const [remove, setRemove] = useState<Person | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const clearToast = useCallback(() => setToast(null), []);
  const run = (p: Promise<unknown>) => p.catch((e: Error) => setToast(e.message || 'Не удалось сохранить'));

  const rows = s.people
    .map((p, i) => ({ p, i, year: personYear(s, p.id, cal.current) }))
    .sort((a, b) => {
      const x = a.year.items[0];
      const y = b.year.items[0];
      if (!x || !y) return x ? -1 : y ? 1 : a.i - b.i;
      return x.month !== y.month ? (x.month < y.month ? -1 : 1) : (x.day ?? 99) - (y.day ?? 99) || a.i - b.i;
    });
  const total = rows.reduce((a, r) => a + r.year.total, 0);

  return (
    <main className="home">
      <h1 className="screen-title">Люди</h1>
      <div className="dim">На подарки людям за год</div>
      <div className="sum" data-testid="people-total">
        {money(total, c)}
      </div>

      {rows.length === 0 ? (
        <div className="empty">
          <p>Добавьте тех, кого поздравляете</p>
          <p className="dim">У каждого человека будут свои поводы и суммы.</p>
        </div>
      ) : (
        <div className="list">
          {rows.map(({ p, year }) => {
            const next = year.items[0];
            const count = s.expenses.filter((e) => e.personId === p.id).length;
            return (
              <details key={p.id} data-testid="person" open={open === p.id}>
                <summary
                  onClick={(e) => {
                    e.preventDefault();
                    setOpen(open === p.id ? null : p.id);
                  }}
                >
                  <span className="who">
                    <b>{p.name}</b>
                    <span className="dim">{next ? `ближайшее: ${dateText(next.month, next.day)}` : 'поводов нет'}</span>
                  </span>
                  <span className="amt">{money(year.total, c)}</span>
                </summary>
                {open === p.id && (
                  <div className="person-body">
                    {year.items.map((o) => (
                      <button key={`${o.expense.id}:${o.month}`} className="occasion" data-testid="occasion" onClick={() => onOpen(o.expense.id, o.month)}>
                        <span className="nm">{o.expense.title}</span>
                        <span className="dim">{dateText(o.month, o.day)}</span>
                        <span className="amt">{money(o.amount, c)}</span>
                      </button>
                    ))}
                    <div className="row-actions">
                      <button className="link" onClick={() => onAddFor(p.id)}>
                        Добавить повод
                      </button>
                      <button className="link" onClick={() => setEdit(p)}>
                        Переименовать
                      </button>
                      <button className="link danger" onClick={() => setRemove(p)} data-count={count}>
                        Удалить
                      </button>
                    </div>
                  </div>
                )}
              </details>
            );
          })}
        </div>
      )}
      <div className="foot">
        <button className="btn" onClick={() => setEdit('new')}>
          Добавить человека
        </button>
      </div>

      {edit && (
        <NameSheet
          title={edit === 'new' ? 'Новый человек' : 'Имя'}
          initial={edit === 'new' ? '' : edit.name}
          onClose={() => setEdit(null)}
          onSave={(name) =>
            run((edit === 'new' ? cal.mutate('POST', '/people', { name }) : cal.mutate('PATCH', `/people/${edit.id}`, { name })).then(() => setEdit(null)))
          }
        />
      )}
      {remove && (
        <Sheet title={`Удалить «${remove.name}»?`} onClose={() => setRemove(null)}>
          <p className="dim">Вместе с человеком удалятся его траты: {s.expenses.filter((e) => e.personId === remove.id).length}</p>
          <div className="sheet-actions">
            <button className="btn danger-fill" onClick={() => (setRemove(null), void run(cal.mutate('DELETE', `/people/${remove.id}`)))}>
              Удалить
            </button>
          </div>
        </Sheet>
      )}
      {toast && <Toast text={toast} onDone={clearToast} />}
    </main>
  );
}

export function NameSheet(props: { title: string; label?: string; initial: string; max?: number; onClose(): void; onSave(name: string): void }) {
  const [name, setName] = useState(props.initial);
  return (
    <Sheet title={props.title} onClose={props.onClose}>
      <label className="field">
        <span>{props.label ?? 'Имя'}</span>
        <input value={name} maxLength={props.max ?? 40} onChange={(e) => setName(e.target.value)} autoFocus />
      </label>
      <div className="sheet-actions">
        <button className="btn" disabled={!name.trim()} onClick={() => props.onSave(name.trim())}>
          Сохранить
        </button>
      </div>
    </Sheet>
  );
}
