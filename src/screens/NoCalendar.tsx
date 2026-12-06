import { useState } from 'react';
import type { CalendarApi } from '../state/useCalendar';

/** Календарей нет: человек вошёл по ссылке и не вступил, или вышел отовсюду. */
export function NoCalendar({ cal }: { cal: CalendarApi }) {
  const [name, setName] = useState('Мой календарь');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const create = () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    cal.createCalendar(name.trim()).catch((e: Error) => (setErr(e.message), setBusy(false)));
  };
  return (
    <main className="form">
      <h1>Создайте свой календарь</h1>
      <p className="dim">Впишите дни рождения, праздники и обязательные платежи — и увидите, сколько денег нужно в каждом месяце.</p>
      <div className="fields">
        <label className="field">
          <span>Название</span>
          <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </label>
      </div>
      {err && <p className="problem">{err}</p>}
      <button className="btn" disabled={!name.trim() || busy} onClick={create}>
        Создать
      </button>
    </main>
  );
}
