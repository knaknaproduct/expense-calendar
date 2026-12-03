/** Минимальный доступ к PostgreSQL. Реализации: sql.pg.ts (сервер) и sql.pglite.ts (тесты и npm run dev). */
export interface Sql {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
  /** Всё внутри fn выполняется одной транзакцией; исключение откатывает её. Вложенный tx входит в уже открытую. */
  tx<T>(fn: (sql: Sql) => Promise<T>): Promise<T>;
}
