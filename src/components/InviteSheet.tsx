import { useState } from 'react';
import type { CalendarState } from '../../shared/types';
import { api } from '../lib/api';
import { tg } from '../lib/telegram';
import { Sheet } from './Sheet';

/**
 * Приглашение (описание, 5.1, 5.7): можно заранее отметить подарки и праздники,
 * которые новый участник не увидит, — например, подарок ему самому.
 */
export function InviteSheet({ state, onClose, onCreated }: { state: CalendarState; onClose(): void; onCreated(): void }) {
  const [hidden, setHidden] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const gifts = state.expenses.filter((e) => e.kind === 'gift');
  const title = (personId: string | null, t: string) => {
    const p = personId && state.people.find((x) => x.id === personId);
    return p ? `${p.name}, ${t}` : t;
  };

  const create = async () => {
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ link: string }>(`/api/calendars/${state.id}/invites`, { method: 'POST', body: JSON.stringify({ hiddenExpenseIds: hidden }) });
      tg.share(r.link, `Присоединяйтесь к календарю расходов «${state.name}»`);
      onCreated();
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Не удалось создать ссылку');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet title="Приглашение" onClose={onClose}>
      <p className="dim">Ссылка на одного человека, действует 3 дня</p>
      {gifts.length > 0 && (
        <fieldset className="hide-list" aria-label="Скрыть от нового участника">
          <legend>Скрыть от нового участника</legend>
          {gifts.map((e) => (
            <label key={e.id} className="check">
              <input
                type="checkbox"
                checked={hidden.includes(e.id)}
                onChange={(ev) => setHidden(ev.target.checked ? [...hidden, e.id] : hidden.filter((x) => x !== e.id))}
              />
              {title(e.personId, e.title)}
            </label>
          ))}
        </fieldset>
      )}
      {err && <p className="warn">{err}</p>}
      <div className="sheet-actions">
        <button className="btn" disabled={busy} onClick={() => void create()}>
          Создать ссылку
        </button>
      </div>
    </Sheet>
  );
}
