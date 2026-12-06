import { makeHandler } from '../../server/handler';
import { pgliteSql } from '../../server/sql.pglite';
import { signInitData } from '../helpers';
import { fakeBot } from './fakeBot';

export const TOKEN = '1:test';
export const NOW = 1_796_300_000; // 3 декабря 2026
export const WEBHOOK_SECRET = 'test-webhook-secret';
export const ADMIN_TG = '999';

export type Call = (method: string, path: string, body?: unknown) => Promise<{ status: number; data: any }>; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * Свежая база со всеми миграциями и вызов API от имени пользователя Telegram с номером id.
 * `clock.now` можно переставить: и сервер, и подпись берут время оттуда.
 */
export async function setup() {
  const db = await pgliteSql();
  const clock = { now: NOW };
  const bot = fakeBot();
  const handle = makeHandler({ withSql: (fn) => fn(db), botToken: TOKEN, botUsername: 'test_bot', now: () => clock.now, bot: bot.api, webhookSecret: WEBHOOK_SECRET, adminIds: [ADMIN_TG] });
  const as =
    (id: number, opts: { startParam?: string; tz?: string; allowsWrite?: boolean } = {}): Call =>
    async (method, path, body) => {
      const extra: Record<string, string> = opts.startParam ? { start_param: opts.startParam } : {};
      const user = opts.allowsWrite === undefined ? { id, first_name: `U${id}` } : { id, first_name: `U${id}`, allows_write_to_pm: opts.allowsWrite };
      const headers: Record<string, string> = { 'x-init-data': await signInitData(TOKEN, user, clock.now, extra) };
      if (opts.tz !== undefined) headers['x-tz'] = opts.tz;
      if (body !== undefined) headers['content-type'] = 'application/json';
      const res = await handle(new Request(`http://x${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
      const text = await res.text();
      return { status: res.status, data: text ? JSON.parse(text) : null };
    };
  return { db, as, handle, clock, bot };
}
