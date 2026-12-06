import { cleanup, render } from '@testing-library/react';
import { StrictMode } from 'react';
import { vi } from 'vitest';
import { App } from '../../src/App';
import { resetRouter } from '../../src/lib/router';
import type { Billing, CalendarState, Role } from '../../shared/types';

export type Calls = { method: string; path: string; body: unknown }[];
export type Profile = { remindHour: number; botAllowed: boolean; consentVersion?: number | null };
type Reply = unknown | ((body: unknown, url: URL) => unknown);
type Listed = { id: string; name: string; role: Role };

/**
 * Приложение с поддельным сервером и часами. По умолчанию сегодня 3 декабря 2026.
 * `GET /api/calendars/:id` отдаёт `state` или календарь из `others`, иначе 404.
 * Изменения отвечают текущим состоянием (или `routes`), `{ __status }` даёт ошибку.
 */
export const FREE_BILLING: Billing = {
  prices: { month: { stars: 200, days: 30, renews: true }, year: { stars: 1800, days: 365, renews: false } },
  paidUntil: null,
  trialUntil: null,
  paidByName: null,
  renewing: false,
  renewingMine: false,
  trialAvailable: false,
};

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
    /** Ответ сервера о напоминаниях; по умолчанию бот может писать. */
    profile?: Profile;
    /** Что ответит Telegram на requestWriteAccess. */
    writeAccess?: boolean;
    /** Ответ GET …/billing; по умолчанию бесплатная версия. */
    billing?: Billing;
    /** Что ответит Telegram на openInvoice. */
    openInvoice?: (url: string) => string;
    /** Как в main.tsx: эффекты монтируются дважды. */
    strict?: boolean;
  } = {},
) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(opts.now ?? '2026-12-03T12:00:00'));
  const openTelegramLink = vi.fn(opts.shareLink ?? (() => undefined));
  const requestWriteAccess = vi.fn((cb?: (ok: boolean) => void) => cb?.(opts.writeAccess ?? false));
  const openInvoice = vi.fn((url: string, cb?: (status: string) => void) => cb?.((opts.openInvoice ?? (() => 'cancelled'))(url)));
  window.Telegram = {
    WebApp: { initData: 'x', initDataUnsafe: { start_param: opts.startParam }, ready: vi.fn(), expand: vi.fn(), openTelegramLink, requestWriteAccess, openInvoice },
  } as never;
  resetRouter();

  const calls: Calls = [];
  /** Заголовок x-tz каждого запроса, по порядку. */
  const tzs: (string | null)[] = [];
  const server = {
    state,
    others: { ...(opts.others ?? {}) },
    calendars: opts.calendars ?? [{ id: state.id, name: state.name, role: state.role }],
    fail: opts.fail ?? false,
    profile: { consentVersion: 1, ...(opts.profile ?? { remindHour: 10, botAllowed: true }) } as Profile,
    billing: opts.billing ?? FREE_BILLING,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input), 'http://x');
      const method = init.method ?? 'GET';
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ method, path: url.pathname + url.search, body });
      tzs.push(new Headers(init.headers).get('x-tz'));
      if (server.fail) return new Response(JSON.stringify({ error: 'Сервер недоступен' }), { status: 503 });
      const key = `${method} ${url.pathname}`;
      let v: unknown;
      const cal = /^\/api\/calendars\/([^/]+)$/.exec(url.pathname)?.[1];
      if (opts.routes && key in opts.routes) {
        const h = opts.routes[key];
        v = typeof h === 'function' ? (h as (b: unknown, u: URL) => unknown)(body, url) : h;
      } else if (key === 'GET /api/me') v = { name: 'Ник', calendars: server.calendars, ...server.profile };
      else if (key === 'PATCH /api/me') {
        Object.assign(server.profile, body);
        v = { name: 'Ник', calendars: server.calendars, ...server.profile };
      } else if (key === 'POST /api/me/consent') {
        server.profile.consentVersion = (body as { version: number }).version;
        v = { name: 'Ник', calendars: server.calendars, ...server.profile };
      } else if (key === 'DELETE /api/me') v = null;
      else if (method === 'PUT' && url.pathname.endsWith('/reminders')) {
        server.state = { ...server.state, myReminders: (body as { on: boolean }).on };
        v = server.state;
      }
      else if (method === 'GET' && url.pathname.endsWith('/invites')) v = [];
      else if (method === 'GET' && url.pathname.endsWith('/billing')) v = server.billing;
      else if (method === 'GET' && cal) v = cal === server.state.id ? server.state : (server.others[cal] ?? { __status: 404, error: 'Не найдено' });
      else v = server.state;
      if (v && typeof v === 'object' && '__status' in v) {
        const { __status, error } = v as { __status: number; error?: string };
        return new Response(JSON.stringify({ error }), { status: __status });
      }
      return v === null ? new Response(null, { status: 204 }) : new Response(JSON.stringify(v), { status: method === 'POST' && url.pathname === '/api/calendars' ? 201 : 200 });
    }),
  );
  const view = render(opts.strict ? <StrictMode><App /></StrictMode> : <App />);
  return { ...view, calls, tzs, server, openTelegramLink, requestWriteAccess, openInvoice, mutations: () => calls.filter((c) => c.method !== 'GET') };
}

export function cleanupApp() {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
  delete window.Telegram;
}
