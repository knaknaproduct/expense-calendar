import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import type { CalendarApi } from '../state/useCalendar';

type Preview = { calendarId: string; calendarName: string; inviterName: string; alreadyMember: boolean };

/** Вступление по ссылке (описание, 5.1): показываем, куда зовут и кто, человек подтверждает. */
export function Join({ code, cal, onDone }: { code: string; cal: CalendarApi; onDone(): void }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    api<Preview>(`/api/invites/${encodeURIComponent(code)}`).then(
      async (p) => {
        if (!live) return;
        if (p.alreadyMember) {
          await cal.switchTo(p.calendarId);
          onDone();
        } else setPreview(p);
      },
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
  }, [code]); // eslint-disable-line react-hooks/exhaustive-deps

  const accept = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { calendarId } = await api<{ calendarId: string }>(`/api/invites/${encodeURIComponent(code)}/accept`, { method: 'POST' });
      await cal.switchTo(calendarId);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось вступить');
    } finally {
      setBusy(false);
    }
  };

  if (error)
    return (
      <main className="status">
        <p>{error}</p>
        <button className="btn" onClick={onDone}>
          Понятно
        </button>
      </main>
    );
  if (!preview)
    return (
      <main className="status">
        <p className="dim">Открываем приглашение…</p>
      </main>
    );
  return (
    <main className="status join">
      <h1>Вас пригласили в календарь «{preview.calendarName}»</h1>
      {preview.inviterName && <p className="dim">Пригласил(а): {preview.inviterName}</p>}
      <p className="dim">Вы будете видеть и вести общие траты, дни рождения и платежи.</p>
      <button className="btn" disabled={busy} onClick={() => void accept()}>
        Вступить
      </button>
      <button className="btn ghost" onClick={onDone}>
        Не сейчас
      </button>
    </main>
  );
}
