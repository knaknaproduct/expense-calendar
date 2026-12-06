import { useCallback, useEffect, useState } from 'react';
import { FREE_MEMBERS } from '../../shared/limits';
import type { CalendarState, Member } from '../../shared/types';
import { api } from '../lib/api';
import { dateText } from '../lib/format';
import { monthOf } from '../../shared/months';
import type { CalendarApi } from '../state/useCalendar';
import { InviteSheet } from './InviteSheet';
import { Sheet } from './Sheet';

type Invite = { id: string; createdAt: string; expiresAt: string };
const ROLE = { owner: 'владелец', editor: 'участник' } as const;

/** Участники, приглашения, выход и удаление календаря (описание, 5.1). */
export function MembersSection({ cal, onError }: { cal: CalendarApi & { state: CalendarState }; onError(text: string): void }) {
  const s = cal.state;
  const owner = s.role === 'owner';
  const [invites, setInvites] = useState<Invite[]>([]);
  const [inviting, setInviting] = useState(false);
  const [picked, setPicked] = useState<Member | null>(null);
  const [confirm, setConfirm] = useState<'remove' | 'owner' | 'leave' | 'delete' | null>(null);
  const [typed, setTyped] = useState('');
  const full = s.members.length >= FREE_MEMBERS;
  const fail = (e: unknown) => onError(e instanceof Error ? e.message : 'Не удалось');

  const loadInvites = useCallback(() => {
    if (!owner) return;
    api<Invite[]>(`/api/calendars/${s.id}/invites`).then((x) => setInvites(Array.isArray(x) ? x : []), () => setInvites([]));
  }, [owner, s.id]);
  useEffect(loadInvites, [loadInvites]);

  const close = () => (setConfirm(null), setPicked(null), setTyped(''));
  const run = (p: Promise<unknown>) => p.then(close, (e) => (close(), fail(e)));
  const revoke = (id: string) => api(`/api/calendars/${s.id}/invites/${id}`, { method: 'DELETE' }).then(loadInvites, fail);
  const leave = () => run(api(`/api/calendars/${s.id}/members/me`, { method: 'DELETE' }).then(() => cal.switchTo('')));
  const remove = () => run(api(`/api/calendars/${s.id}`, { method: 'DELETE' }).then(() => cal.switchTo('')));
  const expires = (iso: string) => {
    const d = new Date(iso);
    return dateText(monthOf(d), d.getDate());
  };

  return (
    <>
      <div className="sec">Участники</div>
      <div className="list">
        {s.members.map((m) => {
          const label = m.userId === s.me ? 'Вы' : m.name;
          const inner = (
            <>
              {label}
              <span className="amt dim">{ROLE[m.role]}</span>
            </>
          );
          return owner && m.userId !== s.me ? (
            <button key={m.userId} className="row" data-testid="member" aria-label={m.name} onClick={() => setPicked(m)}>
              {inner}
            </button>
          ) : (
            <div key={m.userId} className="row" data-testid="member">
              {inner}
            </div>
          );
        })}
        {owner &&
          (full ? (
            <div className="row dim">В календаре уже {FREE_MEMBERS} участника</div>
          ) : (
            <button className="row link" onClick={() => setInviting(true)}>
              Пригласить по ссылке
            </button>
          ))}
        {invites.map((i) => (
          <div key={i.id} className="row">
            <span className="dim">Ссылка действует до {expires(i.expiresAt)}</span>
            <button className="amt link" onClick={() => void revoke(i.id)}>
              Отозвать
            </button>
          </div>
        ))}
      </div>

      {inviting && <InviteSheet state={s} onClose={() => setInviting(false)} onCreated={loadInvites} />}
      {picked && !confirm && (
        <Sheet title={picked.name} onClose={close}>
          <div className="sheet-actions">
            <button className="btn ghost" onClick={() => setConfirm('owner')}>
              Передать права
            </button>
            <button className="btn ghost danger" onClick={() => setConfirm('remove')}>
              Убрать из календаря
            </button>
          </div>
        </Sheet>
      )}
      {picked && confirm === 'remove' && (
        <Sheet title={`Убрать «${picked.name}»?`} onClose={close}>
          <p className="dim">Записи этого человека останутся в календаре.</p>
          <button className="btn danger-fill" onClick={() => void run(cal.mutate('DELETE', `/members/${picked.userId}`))}>
            Убрать
          </button>
        </Sheet>
      )}
      {picked && confirm === 'owner' && (
        <Sheet title={`Передать права «${picked.name}»?`} onClose={close}>
          <p className="dim">Вы станете участником.</p>
          <button className="btn" onClick={() => void run(cal.mutate('PUT', '/owner', { userId: picked.userId }))}>
            Передать
          </button>
        </Sheet>
      )}

      <div className="list danger-zone">
        <button className="row danger" onClick={() => setConfirm('leave')}>
          Выйти из календаря
        </button>
        {owner && (
          <button className="row danger" onClick={() => setConfirm('delete')}>
            Удалить календарь
          </button>
        )}
      </div>
      {!picked && confirm === 'leave' && (
        <Sheet title="Выйти из календаря?" onClose={close}>
          {owner ? (
            <p className="dim">{s.members.length > 1 ? 'Сначала передайте права другому участнику' : 'Вы единственный участник. Удалите календарь, если он не нужен.'}</p>
          ) : (
            <>
              <p className="dim">Ваши записи останутся в календаре. Вернуться можно только по новой ссылке.</p>
              <button className="btn danger-fill" onClick={() => void leave()}>
                Выйти
              </button>
            </>
          )}
        </Sheet>
      )}
      {!picked && confirm === 'delete' && (
        <Sheet title="Удалить календарь?" onClose={close}>
          <p className="dim">Удалятся все траты, люди и категории, у всех участников. Чтобы подтвердить, введите название: {s.name}</p>
          <label className="field">
            <span>Название календаря</span>
            <input value={typed} onChange={(e) => setTyped(e.target.value)} />
          </label>
          <button className="btn danger-fill" disabled={typed.trim() !== s.name} onClick={() => void remove()}>
            Удалить
          </button>
        </Sheet>
      )}
    </>
  );
}
