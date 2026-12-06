import { makeHandler } from '../../server/handler';
import { pgliteSql } from '../../server/sql.pglite';
import { signInitData } from '../helpers';

export const TOKEN = '1:test';
export const NOW = 1_796_300_000; // 3 декабря 2026

export type Call = (method: string, path: string, body?: unknown) => Promise<{ status: number; data: any }>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Свежая база со всеми миграциями и вызов API от имени пользователя Telegram с номером id. */
export async function setup() {
  const db = await pgliteSql();
  const handle = makeHandler({ withSql: (fn) => fn(db), botToken: TOKEN, now: () => NOW });
  const as =
    (id: number): Call =>
    async (method, path, body) => {
      const headers: Record<string, string> = { 'x-init-data': await signInitData(TOKEN, { id, first_name: `U${id}` }, NOW) };
      if (body !== undefined) headers['content-type'] = 'application/json';
      const res = await handle(new Request(`http://x${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
      const text = await res.text();
      return { status: res.status, data: text ? JSON.parse(text) : null };
    };
  return { db, as, handle };
}
