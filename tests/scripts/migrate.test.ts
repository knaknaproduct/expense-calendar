// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
// @ts-expect-error — модуль .mjs без типов
import { migrate } from '../../scripts/migrate-core.mjs';

const DIR = join(__dirname, '../../db/migrations');
const files = readdirSync(DIR).filter((n) => n.endsWith('.sql')).map((name) => ({ name, sql: readFileSync(join(DIR, name), 'utf8') }));
const adapter = (db: PGlite) => ({
  exec: (sql: string) => db.exec(sql),
  query: async (sql: string, params?: unknown[]) => (await db.query(sql, params)).rows,
});

test('чистая база: все миграции по порядку; повторный запуск ничего не делает', async () => {
  const db = new PGlite();
  expect(await migrate(adapter(db), [...files].reverse())).toEqual(files.map((f) => f.name).sort());
  expect(await migrate(adapter(db), files)).toEqual([]);
  expect((await db.query('select 1 from payments limit 0')).rows).toEqual([]);
  await db.close();
});

test('ошибка в миграции: она откатывается, предыдущие остаются, повтор продолжает с неё', async () => {
  const db = new PGlite();
  const bad = [{ name: '0001_a.sql', sql: 'create table a (x int);' }, { name: '0002_b.sql', sql: 'create table b (x int); select nope;' }];
  await expect(migrate(adapter(db), bad)).rejects.toThrow(/^0002_b\.sql:/);
  expect((await db.query("select to_regclass('b') as t")).rows).toEqual([{ t: null }]);
  expect((await db.query('select name from schema_migrations')).rows).toEqual([{ name: '0001_a.sql' }]);
  expect(await migrate(adapter(db), [bad[0], { name: '0002_b.sql', sql: 'create table b (x int);' }])).toEqual(['0002_b.sql']);
  await db.close();
});
