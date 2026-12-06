// @vitest-environment node
import { ensureUser } from '../../server/state';
import { setup } from './setup';

let ctx: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ctx = await setup();
}, 60_000);
afterAll(() => ctx.db.close());

const firstCalendar = async (id: number) => (await ctx.as(id)('GET', '/api/me')).data.calendars[0].id as string;

test('новый человек получает календарь с готовыми категориями', async () => {
  const me = await ctx.as(1)('GET', '/api/me');
  expect(me.status).toBe(200);
  expect(me.data).toMatchObject({ name: 'U1', calendars: [{ name: 'Мой календарь', role: 'owner' }] });
  const cal = await ctx.as(1)('GET', `/api/calendars/${me.data.calendars[0].id}`);
  expect(cal.data).toMatchObject({ name: 'Мой календарь', currency: 'RUB', role: 'owner', hintEnabled: true, savings: null, savingsUpdatedAt: null, people: [], expenses: [] });
  expect(cal.data.categories.map((c: { name: string }) => c.name)).toEqual(['Подарки и праздники', 'Кредиты', 'Дом', 'Базовые потребности']);
  expect(cal.data.categories.map((c: { sort: number }) => c.sort)).toEqual([0, 1, 2, 3]);
});

test('повторный вход не создаёт второй календарь', async () => {
  await ctx.as(2)('GET', '/api/me');
  await Promise.all([ctx.as(2)('GET', '/api/me'), ctx.as(2)('GET', '/api/me')]);
  expect((await ctx.as(2)('GET', '/api/me')).data.calendars).toHaveLength(1);
});

test('одновременные первые запросы создают одного пользователя', async () => {
  const tg = { id: 3, first_name: 'Т' };
  const [a, b] = await Promise.all([ensureUser(ctx.db, tg), ensureUser(ctx.db, tg)]);
  expect(a).toBe(b);
  expect(await ctx.db.query('select count(*)::int as n from members where user_id = $1', [a])).toEqual([{ n: 1 }]);
});

test('чужой календарь не виден', async () => {
  const id = await firstCalendar(1);
  expect((await ctx.as(4)('GET', `/api/calendars/${id}`)).status).toBe(404);
});

test('некорректный номер календаря даёт 404, а не ошибку сервера', async () => {
  expect((await ctx.as(1)('GET', '/api/calendars/abc')).status).toBe(404);
});

test('новое имя в Telegram обновляет имя пользователя', async () => {
  await ensureUser(ctx.db, { id: 5, first_name: 'Старое' });
  await ensureUser(ctx.db, { id: 5, first_name: 'Новое' });
  expect((await ctx.as(5)('GET', '/api/me')).data.name).toBe('U5');
  expect(await ctx.db.query("select name from users where name in ('Старое', 'Новое')")).toEqual([]);
});

test('база не принимает категорию чужого календаря', async () => {
  const a = await firstCalendar(1);
  const b = await firstCalendar(4);
  const [cat] = await ctx.db.query<{ id: string }>('select id from categories where calendar_id = $1 limit 1', [b]);
  await expect(
    ctx.db.query(
      "insert into expenses (calendar_id, kind, category_id, title, first_month, every) values ($1, 'payment', $2, 'x', '2026-12', 1)",
      [a, cat.id],
    ),
  ).rejects.toThrow();
});

test('доход без категории принимается, трата без категории нет', async () => {
  const a = await firstCalendar(1);
  const ins = (kind: string) =>
    ctx.db.query(`insert into expenses (calendar_id, kind, title, first_month, every) values ($1, $2, 'x', '2026-12', 1)`, [a, kind]);
  await expect(ins('income')).resolves.toBeDefined();
  await expect(ins('payment')).rejects.toThrow();
  await ctx.db.query("delete from expenses where kind = 'income'");
});
