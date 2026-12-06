import { useCallback, useEffect, useRef, useState } from 'react';
import { monthOf } from '../../shared/months';
import type { CalendarState, Month, Role } from '../../shared/types';
import { api, ApiError } from '../lib/api';
import { tg } from '../lib/telegram';

export type Listed = { id: string; name: string; role: Role };
/** Настройки напоминаний человека (общие для всех календарей). */
export type Profile = { remindHour: number; botAllowed: boolean; consentVersion: number | null };

export interface CalendarApi {
  state: CalendarState | null;
  error: string | null;
  /** Список загружен (может быть пустым). */
  listed: boolean;
  calendars: Listed[];
  /** Сообщение после вынужденного переключения. */
  notice: string | null;
  clearNotice(): void;
  /** Текущий месяц по часам устройства; пересчитывается при возврате в приложение. */
  current: Month;
  reload(): Promise<void>;
  switchTo(id: string): Promise<void>;
  createCalendar(name: string): Promise<void>;
  profile: Profile | null;
  /** PATCH /api/me; ошибка уходит дальше. */
  updateProfile(patch: { remindHour?: number; botAllowed?: true }): Promise<void>;
  /** Один раз за запуск спросить разрешение боту писать, если его ещё нет (описание, 5.8). */
  askWriteAccess(): void;
  /** Принять текст согласия этой версии. */
  giveConsent(version: number): Promise<void>;
  /** «Удалить мои данные»: после успеха deleted = true. */
  deleteMe(): Promise<void>;
  deleted: boolean;
  /** Запрос к /api/calendars/:id + path; ответ заменяет состояние, ошибка уходит дальше. */
  mutate(method: string, path: string, body?: unknown): Promise<CalendarState>;
}

const KEY = 'ec.calendar';
const GONE = 'Этот календарь вам больше недоступен';
const stored = () => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
};
const remember = (id: string | null) => {
  try {
    if (id) localStorage.setItem(KEY, id);
    else localStorage.removeItem(KEY);
  } catch {
    /* хранилище недоступно: выбор просто не запомнится */
  }
};

export function useCalendar(): CalendarApi {
  const [state, setState] = useState<CalendarState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [calendars, setCalendars] = useState<Listed[]>([]);
  const [listed, setListed] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [current, setCurrent] = useState<Month>(() => monthOf(new Date()));
  const calId = useRef<string | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const asked = useRef(false);

  /** Загрузить список и календарь `want` (или запомненный, или первый). */
  const load = useCallback(async (want: string | null) => {
    setError(null);
    try {
      const me = await api<{ calendars: Listed[] } & Profile>('/api/me');
      setProfile({ remindHour: me.remindHour, botAllowed: me.botAllowed, consentVersion: me.consentVersion ?? null });
      let list = me.calendars;
      let id = list.find((c) => c.id === want)?.id ?? list[0]?.id ?? null;
      for (;;) {
        setCalendars(list);
        setListed(true);
        calId.current = id;
        remember(id);
        if (!id) return setState(null);
        try {
          setState(await api<CalendarState>(`/api/calendars/${id}`));
          return;
        } catch (e) {
          if (!(e instanceof ApiError && e.status === 404)) throw e;
          // Убрали из календаря: открываем другой (описание, 6.7).
          setNotice(GONE);
          list = list.filter((c) => c.id !== id);
          id = list[0]?.id ?? null;
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось загрузить');
    }
  }, []);

  const reload = useCallback(() => load(calId.current ?? stored()), [load]);

  useEffect(() => {
    void reload();
    const onShow = () => {
      if (document.visibilityState === 'hidden') return;
      setCurrent(monthOf(new Date()));
      void reload();
    };
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, [reload]);

  const switchTo = useCallback(
    async (id: string) => {
      setState(null);
      await load(id);
    },
    [load],
  );

  const createCalendar = useCallback(
    async (name: string) => {
      const { id } = await api<{ id: string }>('/api/calendars', { method: 'POST', body: JSON.stringify({ name }) });
      await switchTo(id);
    },
    [switchTo],
  );

  const mutate = useCallback(async (method: string, path: string, body?: unknown) => {
    const next = await api<CalendarState>(`/api/calendars/${calId.current}${path}`, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    setState(next);
    return next;
  }, []);

  const updateProfile = useCallback(async (patch: { remindHour?: number; botAllowed?: true }) => {
    const me = await api<Profile>('/api/me', { method: 'PATCH', body: JSON.stringify(patch) });
    setProfile({ remindHour: me.remindHour, botAllowed: me.botAllowed, consentVersion: me.consentVersion ?? null });
  }, []);

  const giveConsent = useCallback(async (version: number) => {
    const me = await api<Profile>('/api/me/consent', { method: 'POST', body: JSON.stringify({ version }) });
    setProfile({ remindHour: me.remindHour, botAllowed: me.botAllowed, consentVersion: me.consentVersion ?? null });
  }, []);

  const [deleted, setDeleted] = useState(false);
  const deleteMe = useCallback(async () => {
    await api('/api/me', { method: 'DELETE' });
    remember(null);
    setDeleted(true);
  }, []);

  const askWriteAccess = useCallback(() => {
    if (asked.current || profile?.botAllowed !== false) return;
    asked.current = true;
    void tg.requestWriteAccess().then((ok) => (ok ? updateProfile({ botAllowed: true }) : undefined)).catch(() => undefined);
  }, [profile, updateProfile]);

  const clearNotice = useCallback(() => setNotice(null), []);
  return {
    state, error, listed, calendars, notice, clearNotice, current, reload, switchTo, createCalendar, mutate, profile, updateProfile, askWriteAccess,
    giveConsent, deleteMe, deleted,
  };
}
