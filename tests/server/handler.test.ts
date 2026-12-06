// @vitest-environment node
import { makeHandler, type Deps } from '../../server/handler';
import { pgliteSql } from '../../server/sql.pglite';
import { signInitData } from '../helpers';
import { fakeBot } from './fakeBot';

const NOW = 1_796_000_000;
let db: Awaited<ReturnType<typeof pgliteSql>>;
let deps: Deps;

beforeAll(async () => {
  db = await pgliteSql();
  deps = { withSql: (fn) => fn(db), botToken: '1:test', botUsername: 'test_bot', now: () => NOW, bot: fakeBot().api, webhookSecret: 'x', adminIds: [] };
}, 60_000);
afterAll(() => db.close());

test('health проверяет базу', async () => {
  const res = await makeHandler(deps)(new Request('http://x/api/health'));
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true, db: true });
});

test('health отвечает 503, если база недоступна', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const broken = makeHandler({ ...deps, withSql: async () => { throw new Error('down'); } });
  const res = await broken(new Request('http://x/api/health'));
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ ok: false, db: false });
  log.mockRestore();
});

test('без подписи 401', async () => {
  expect((await makeHandler(deps)(new Request('http://x/api/me'))).status).toBe(401);
});

test('с подписью неизвестный путь даёт 404', async () => {
  const init = await signInitData('1:test', { id: 1, first_name: 'Т' }, NOW);
  const res = await makeHandler(deps)(new Request('http://x/api/nope', { headers: { 'x-init-data': init } }));
  expect(res.status).toBe(404);
});

test('ошибка в транзакции откатывает изменения', async () => {
  await db.query('create table t (n int)');
  await expect(db.tx(async (tx) => {
    await tx.query('insert into t values (1)');
    throw new Error('откат');
  })).rejects.toThrow('откат');
  expect(await db.query('select n from t')).toEqual([]);
  await db.query('drop table t');
});
