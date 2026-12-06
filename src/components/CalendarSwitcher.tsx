import { useState } from 'react';
import { LIMITS } from '../../shared/limits';
import type { CalendarApi } from '../state/useCalendar';
import { Sheet } from './Sheet';

/** Список календарей и создание нового (описание, 5.1, 5.9). */
export function CalendarSwitcher({ cal, onClose }: { cal: CalendarApi; onClose(): void }) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const own = cal.calendars.filter((c) => c.role === 'owner').length;
  const full = own >= LIMITS.ownCalendars || cal.calendars.length >= LIMITS.calendars;

  const create = () => {
    if (!name.trim()) return;
    cal.createCalendar(name.trim()).then(onClose, (e: Error) => setErr(e.message));
  };

  return (
    <Sheet title="Календари" onClose={onClose}>
      <div className="list">
        {cal.calendars.map((c) => (
          <button
            key={c.id}
            className="row"
            aria-current={c.id === cal.state?.id ? 'true' : undefined}
            onClick={() => (onClose(), void cal.switchTo(c.id))}
          >
            {c.name}
            <span className="amt dim">{c.id === cal.state?.id ? '✓' : c.role === 'owner' ? 'свой' : 'общий'}</span>
          </button>
        ))}
      </div>
      {creating ? (
        <>
          <label className="field">
            <span>Название нового календаря</span>
            <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} autoFocus />
          </label>
          {err && <p className="warn">{err}</p>}
          <button className="btn" disabled={!name.trim()} onClick={create}>
            Создать
          </button>
        </>
      ) : (
        <>
          <button className="btn ghost" disabled={full} onClick={() => setCreating(true)}>
            Создать календарь
          </button>
          {full && <p className="dim">{own >= LIMITS.ownCalendars ? `Своих календарей не больше ${LIMITS.ownCalendars}` : `Календарей не больше ${LIMITS.calendars}`}</p>}
        </>
      )}
    </Sheet>
  );
}
