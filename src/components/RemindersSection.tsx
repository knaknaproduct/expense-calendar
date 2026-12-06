// «Мои напоминания», час и разрешение боту писать (описание, 5.8). Строки внутри списка «Этот календарь».
import type { CalendarState } from '../../shared/types';
import { tg } from '../lib/telegram';
import type { CalendarApi } from '../state/useCalendar';

const HOURS = Array.from({ length: 24 }, (_, h) => h);

export function RemindersSection({ cal, onError }: { cal: CalendarApi & { state: CalendarState }; onError: (text: string) => void }) {
  const s = cal.state;
  const p = cal.profile;
  const fail = (e: unknown) => onError(e instanceof Error && e.message ? e.message : 'Не удалось сохранить');
  const allow = async () => {
    if (await tg.requestWriteAccess()) await cal.updateProfile({ botAllowed: true }).catch(fail);
  };

  return (
    <>
      <button className="row" role="switch" aria-checked={s.myReminders} onClick={() => void cal.mutate('PUT', '/reminders', { on: !s.myReminders }).catch(fail)}>
        Мои напоминания<span className="sw" aria-hidden="true" />
      </button>
      {p && s.myReminders && (
        <label className="row">
          <span>
            Время напоминаний
            <span className="dim note">Для всех ваших календарей</span>
          </span>
          <select className="amt" aria-label="Время напоминаний" value={p.remindHour} onChange={(e) => void cal.updateProfile({ remindHour: Number(e.target.value) }).catch(fail)}>
            {HOURS.map((h) => (
              <option key={h} value={h}>{`${String(h).padStart(2, '0')}:00`}</option>
            ))}
          </select>
        </label>
      )}
      {p && !p.botAllowed && (
        <div className="row remind-off">
          <span className="dim">Напоминания не приходят: бот не может вам писать</span>
          <button className="link amt" onClick={() => void allow()}>
            Разрешить
          </button>
        </div>
      )}
    </>
  );
}
