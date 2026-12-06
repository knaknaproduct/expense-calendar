import { useCallback, useEffect, useRef, useState } from 'react';
import { monthOf } from '../../shared/months';
import type { CalendarState, Month } from '../../shared/types';
import { api } from '../lib/api';

export interface CalendarApi {
  state: CalendarState | null;
  error: string | null;
  /** Текущий месяц по часам устройства; пересчитывается при возврате в приложение. */
  current: Month;
  reload(): Promise<void>;
  /** Запрос к /api/calendars/:id + path; ответ заменяет состояние, ошибка уходит дальше. */
  mutate(method: string, path: string, body?: unknown): Promise<CalendarState>;
}

export function useCalendar(): CalendarApi {
  const [state, setState] = useState<CalendarState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useState<Month>(() => monthOf(new Date()));
  const calId = useRef<string | null>(null);

  const reload = useCallback(async () => {
    setError(null);
    try {
      if (!calId.current) {
        const me = await api<{ calendars: { id: string }[] }>('/api/me');
        calId.current = me.calendars[0]?.id ?? null;
        if (!calId.current) throw new Error('Календарь не найден');
      }
      setState(await api<CalendarState>(`/api/calendars/${calId.current}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось загрузить');
    }
  }, []);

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

  const mutate = useCallback(async (method: string, path: string, body?: unknown) => {
    const next = await api<CalendarState>(`/api/calendars/${calId.current}${path}`, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    setState(next);
    return next;
  }, []);

  return { state, error, current, reload, mutate };
}
