// Записать или изменить фактическую трату (описание, 5.13). После конца платного срока — только удалить.
import { useState } from 'react';
import type { CalendarState, Fact } from '../../shared/types';
import { amountText, parseAmount } from '../lib/parseAmount';
import { uuid } from '../lib/uuid';
import type { CalendarApi } from '../state/useCalendar';
import { Sheet } from './Sheet';

/** Сегодня по часам устройства, ГГГГ-ММ-ДД. */
export const todayDay = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const canRecord = (s: CalendarState) => s.entitlements.paid.includes('facts');

export function FactSheet({ cal, fact, onClose }: { cal: CalendarApi & { state: CalendarState }; fact: Fact | null; onClose(): void }) {
  const s = cal.state;
  const cats = [...s.categories].sort((a, b) => a.sort - b.sort);
  const today = todayDay();
  const editable = canRecord(s);
  const [amount, setAmount] = useState(fact ? amountText(fact.amount) : '');
  const [categoryId, setCategoryId] = useState(fact?.categoryId ?? cats[0]?.id ?? '');
  const [date, setDate] = useState(fact?.date ?? today);
  const [comment, setComment] = useState(fact?.comment ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const value = parseAmount(amount);

  const run = async (p: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await p();
      onClose();
    } catch (e) {
      setError((e as Error).message || 'Не удалось сохранить');
      setBusy(false);
    }
  };
  const save = () => {
    const body = { categoryId, date, amount: value, comment: comment.trim() };
    return run(() => (fact ? cal.mutate('PATCH', `/facts/${fact.id}`, body) : cal.mutate('POST', '/facts', { id: uuid(), ...body })));
  };

  return (
    <Sheet title={fact ? 'Запись' : 'Записать трату'} onClose={onClose}>
      <div className="fields">
        <label className="field">
          <span>Сумма</span>
          <input inputMode="numeric" placeholder="0" value={amount} disabled={!editable} onChange={(e) => setAmount(e.target.value)} autoFocus={!fact} />
        </label>
        <label className="field">
          <span>Категория</span>
          <select value={categoryId} disabled={!editable} onChange={(e) => setCategoryId(e.target.value)}>
            {cats.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Дата</span>
          <input type="date" value={date} max={today} disabled={!editable} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="field">
          <span>Комментарий</span>
          <input value={comment} maxLength={200} disabled={!editable} onChange={(e) => setComment(e.target.value)} />
        </label>
      </div>
      {!editable && <p className="dim">Изменять записи можно в платной версии</p>}
      {error && <p className="warn">{error}</p>}
      <div className="sheet-actions">
        {editable && (
          <button className="btn" disabled={busy || value === null || !date || date > today || !categoryId} onClick={() => void save()}>
            Сохранить
          </button>
        )}
        {fact && (
          <button className="btn ghost danger" disabled={busy} onClick={() => void run(() => cal.mutate('DELETE', `/facts/${fact.id}`))}>
            Удалить
          </button>
        )}
      </div>
    </Sheet>
  );
}
