import { Client } from 'pg';
import type { Sql } from './sql';

/**
 * Одно соединение на запрос: в Worker соединение нельзя переиспользовать между запросами.
 * Общий пул держит сама база (пулер в режиме transaction).
 */
export async function withPg<T>(url: string, fn: (sql: Sql) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 10_000 });
  let closing = false;
  // Без обработчика обрыв соединения уронил бы процесс Node; сам запрос и так получит ошибку.
  // В Worker событие приходит и при штатном закрытии, его не пишем.
  client.on('error', (e) => {
    if (!closing) console.error('Соединение с базой прервано:', e.message);
  });
  await client.connect();
  const query: Sql['query'] = async <T>(text: string, params?: unknown[]) => (await client.query(text, params)).rows as T[];
  const inTx: Sql = { query, tx: (f) => f(inTx) };
  const sql: Sql = {
    query,
    async tx(f) {
      await client.query('begin');
      try {
        const out = await f(inTx);
        await client.query('commit');
        return out;
      } catch (e) {
        await client.query('rollback').catch(() => {}); // важна исходная ошибка
        throw e;
      }
    },
  };
  try {
    return await fn(sql);
  } finally {
    closing = true;
    await client.end().catch(() => {});
  }
}
