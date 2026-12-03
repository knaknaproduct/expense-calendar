// PostgreSQL внутри процесса: для тестов и `npm run dev`. В сборку сервера не входит.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import type { Sql } from './sql';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '../db/migrations');

/** Пустая база со всеми миграциями, применёнными по порядку имён. */
export async function pgliteSql(): Promise<Sql & { close(): Promise<void> }> {
  const db = new PGlite();
  for (const f of readdirSync(DIR).filter((n) => n.endsWith('.sql')).sort()) {
    await db.exec(readFileSync(join(DIR, f), 'utf8'));
  }
  return {
    query: async <T>(text: string, params?: unknown[]) => (await db.query<T>(text, params)).rows,
    tx: <T>(fn: (sql: Sql) => Promise<T>) =>
      db.transaction((t) => {
        const inTx: Sql = {
          query: async <R>(text: string, params?: unknown[]) => (await t.query<R>(text, params)).rows,
          tx: (f) => f(inTx),
        };
        return fn(inTx);
      }) as Promise<T>,
    close: () => db.close(),
  };
}
