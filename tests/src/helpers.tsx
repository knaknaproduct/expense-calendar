import { cleanup, render } from '@testing-library/react';
import { vi } from 'vitest';
import { App } from '../../src/App';
import { resetRouter } from '../../src/lib/router';
import type { CalendarState } from '../../shared/types';

export type Calls = { method: string; path: string; body: unknown }[];
type Reply = unknown | ((body: unknown, url: URL) => unknown);

/**
 * Приложение с поддельным сервером и часами. По умолчанию сегодня 3 декабря 2026.
 * Изменения отвечают текущим состоянием (или `routes`), `{ __status }` даёт ошибку.
 */
export function renderApp(state: CalendarState, opts: { now?: string; routes?: Record<string, Reply>; fail?: boolean } = {}) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(opts.now ?? '2026-12-03T12:00:00'));
  window.Telegram = { WebApp: { initData: 'x', ready: vi.fn(), expand: vi.fn() } } as never;
  resetRouter();

  const calls: Calls = [];
  const server = { state, fail: opts.fail ?? false };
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
      if (opts.routes && key in opts.routes) {
        const h = opts.routes[key];
        v = typeof h === 'function' ? (h as (b: unknown, u: URL) => unknown)(body, url) : h;
      } else if (key === 'GET /api/me') v = { name: 'Ник', calendars: [{ id: server.state.id, name: server.state.name, role: server.state.role }] };
      else v = server.state;
      if (v && typeof v === 'object' && '__status' in v) {
        const { __status, error } = v as { __status: number; error?: string };
        return new Response(JSON.stringify({ error }), { status: __status });
      }
      return new Response(JSON.stringify(v));
    }),
  );
  const view = render(<App />);
  return { ...view, calls, server, mutations: () => calls.filter((c) => c.method !== 'GET') };
}

export function cleanupApp() {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete window.Telegram;
}
