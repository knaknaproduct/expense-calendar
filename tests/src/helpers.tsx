import { cleanup, render } from '@testing-library/react';
import { vi } from 'vitest';
import { App } from '../../src/App';
import { resetRouter } from '../../src/lib/router';
import type { CalendarState, Role } from '../../shared/types';

export type Calls = { method: string; path: string; body: unknown }[];
type Reply = unknown | ((body: unknown, url: URL) => unknown);
type Listed = { id: string; name: string; role: Role };

/**
 * Приложение с поддельным сервером и часами. По умолчанию сегодня 3 декабря 2026.
 * `GET /api/calendars/:id` отдаёт `state` или календарь из `others`, иначе 404.
 * Изменения отвечают текущим состоянием (или `routes`), `{ __status }` даёт ошибку.
 */
export function renderApp(
  state: CalendarState,
  opts: {
    now?: string;
    routes?: Record<string, Reply>;
    fail?: boolean;
    calendars?: Listed[];
    others?: Record<string, CalendarState>;
    startParam?: string;
    shareLink?: (url: string) => void;
  } = {},
) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(opts.now ?? '2026-12-03T12:00:00'));
  const openTelegramLink = vi.fn(opts.shareLink ?? (() => undefined));
  window.Telegram = {
    WebApp: { initData: 'x', initDataUnsafe: { start_param: opts.startParam }, ready: vi.fn(), expand: vi.fn(), openTelegramLink },
  } as never;
  resetRouter();

  const calls: Calls = [];
  const server = {
    state,
    others: { ...(opts.others ?? {}) },
    calendars: opts.calendars ?? [{ id: state.id, name: state.name, role: state.role }],
    fail: opts.fail ?? false,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input), 'http://x');
      const method = init.method ?? 'GET';
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ method, path: url.pathname + url.search, body });
      if (server.fail) return new Response(JSON.stringify({ error: 'Сервер недоступен' }), { status: 503 });
      const key = `${method} ${url.pathname}`;
      let v: unknown;
      const cal = /^\/api\/calendars\/([^/]+)$/.exec(url.pathname)?.[1];
      if (opts.routes && key in opts.routes) {
        const h = opts.routes[key];
        v = typeof h === 'function' ? (h as (b: unknown, u: URL) => unknown)(body, url) : h;
      } else if (key === 'GET /api/me') v = { name: 'Ник', calendars: server.calendars };
      else if (method === 'GET' && url.pathname.endsWith('/invites')) v = [];
      else if (method === 'GET' && cal) v = cal === server.state.id ? server.state : (server.others[cal] ?? { __status: 404, error: 'Не найдено' });
      else v = server.state;
      if (v && typeof v === 'object' && '__status' in v) {
        const { __status, error } = v as { __status: number; error?: string };
        return new Response(JSON.stringify({ error }), { status: __status });
      }
      return v === null ? new Response(null, { status: 204 }) : new Response(JSON.stringify(v), { status: method === 'POST' && url.pathname === '/api/calendars' ? 201 : 200 });
    }),
  );
  const view = render(<App />);
  return { ...view, calls, server, openTelegramLink, mutations: () => calls.filter((c) => c.method !== 'GET') };
}

export function cleanupApp() {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
  delete window.Telegram;
}
