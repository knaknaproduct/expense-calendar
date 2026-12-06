// Первый экран: что делает приложение и согласие на хранение данных (описание, 5.10, 4.1).
import { useState } from 'react';
import { CONSENT_VERSION } from '../../shared/limits';
import type { CalendarApi } from '../state/useCalendar';

export function Consent({ cal, onDone }: { cal: CalendarApi; onDone(): void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const accept = () => {
    setBusy(true);
    setError(null);
    cal.giveConsent(CONSENT_VERSION).then(onDone, (e: Error) => {
      setError(e.message || 'Не удалось сохранить');
      setBusy(false);
    });
  };
  return (
    <main className="home consent">
      <h1 className="screen-title">Календарь расходов</h1>
      <p>Покажет траты на год вперёд — дни рождения, праздники, кредиты, коммуналку — и подскажет, сколько откладывать.</p>
      <div className="sec">Что мы храним</div>
      <div className="list">
        <div className="row">Ваше имя и номер в Telegram, часовой пояс и всё, что вы впишете в календари.</div>
        <div className="row">Где: в облачной базе Supabase, сервер находится за пределами России.</div>
        <div className="row">Как удалить: Настройки → Удалить мои данные. Удаляется сразу; сведения об оплатах хранятся для учёта.</div>
      </div>
      {error && <p className="warn">{error}</p>}
      <div className="consent-actions">
        <button className="btn" disabled={busy} onClick={accept}>
          Согласен, продолжить
        </button>
      </div>
    </main>
  );
}
