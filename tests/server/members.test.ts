// @vitest-environment node
import type { CalendarState } from '../../shared/types';
import { setup } from './setup';

let ctx: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ctx = await setup();
}, 60_000);
afterAll(() => ctx.db.close());

let nextUser = 5000;
const userId = async (tgId: number) =>
  (await ctx.db.query<{ user_id: string }>("select user_id from user_logins where provider = 'telegram' and external_id = $1", [String(tgId)]))[0].user_id;
const join = (cal: string, user: string) => ctx.db.query("insert into members (calendar_id, user_id, role) values ($1, $2, 'editor')", [cal, user]);

async function person() {
  const tg = ++nextUser;
  const call = ctx.as(tg);
  const me = (await call('GET', '/api/me')).data;
  return { call, id: await userId(tg), cal: me.calendars[0].id as string };
}
async function pair() {
  const o = await person();
  const m = await person();
  await join(o.cal, m.id);
  return { o, m, base: `/api/calendars/${o.cal}` };
}
const gift = (categoryId: string, over: Record<string, unknown> = {}) => ({
  id: crypto.randomUUID(), kind: 'gift', categoryId, personId: null, title: 'Сюрприз',
  firstMonth: '2026-12', day: 20, every: 12, lastMonth: null, remindDays: [], amount: 5000, ...over,
});
const firstCategory = async (call: Awaited<ReturnType<typeof person>>['call'], base: string) =>
  ((await call('GET', base)).data as CalendarState).categories[0].id;

test('свои календари: не больше двух; список по дате вступления с ролью', async () => {
  const a = await person();
  const r = await a.call('POST', '/api/calendars', { name: 'Семья' });
  expect(r.status).toBe(201);
  expect(r.data.id).toMatch(/^[0-9a-f-]{36}$/);
  expect((await a.call('POST', '/api/calendars', { name: 'Третий' })).data).toEqual({ error: 'Своих календарей не больше 2' });
  const me = (await a.call('GET', '/api/me')).data;
  expect(me.calendars.map((c: { name: string; role: string }) => [c.name, c.role])).toEqual([['Мой календарь', 'owner'], ['Семья', 'owner']]);
  expect((await a.call('POST', '/api/calendars', { name: '' })).status).toBe(400);
});

test('всего календарей у человека не больше 10', async () => {
  const a = await person();
  for (let i = 0; i < 9; i++) await join((await person()).cal, a.id);
  expect((await a.call('POST', '/api/calendars', { name: 'Ещё' })).data).toEqual({ error: 'Календарей не больше 10' });
});

test('участник не может удалить календарь, убрать другого, передать права', async () => {
  const { o, m, base } = await pair();
  expect((await m.call('DELETE', base)).status).toBe(403);
  expect((await m.call('DELETE', `${base}/members/${o.id}`)).status).toBe(403);
  expect((await m.call('PUT', `${base}/owner`, { userId: m.id })).status).toBe(403);
});

test('владелец убирает участника', async () => {
  const { o, m, base } = await pair();
  const s: CalendarState = (await o.call('DELETE', `${base}/members/${m.id}`)).data;
  expect(s.members.map((x) => x.userId)).toEqual([o.id]);
  expect((await m.call('GET', base)).status).toBe(404);
});

test('участник выходит сам, его записи остаются', async () => {
  const { o, m, base } = await pair();
  const e = gift(await firstCategory(m.call, base));
  await m.call('POST', `${base}/expenses`, e);
  expect((await m.call('DELETE', `${base}/members/me`)).status).toBe(204);
  const s: CalendarState = (await o.call('GET', base)).data;
  expect(s.expenses.map((x) => [x.id, x.createdBy])).toEqual([[e.id, m.id]]);
});

test('владелец выходит только после передачи прав', async () => {
  const { o, m, base } = await pair();
  expect((await o.call('DELETE', `${base}/members/me`)).data).toEqual({ error: 'Сначала передайте права другому участнику' });
  expect((await o.call('PUT', `${base}/owner`, { userId: crypto.randomUUID() })).status).toBe(400);
  const s: CalendarState = (await o.call('PUT', `${base}/owner`, { userId: m.id })).data;
  expect(s.members.map((x) => [x.userId, x.role])).toEqual([[o.id, 'editor'], [m.id, 'owner']]);
  expect((await o.call('DELETE', `${base}/members/me`)).status).toBe(204);
  expect(((await m.call('GET', base)).data as CalendarState).members).toHaveLength(1);
});

test('единственный участник не выходит, а удаляет календарь', async () => {
  const a = await person();
  expect((await a.call('DELETE', `/api/calendars/${a.cal}/members/me`)).data).toEqual({ error: 'Вы единственный участник. Удалите календарь в настройках.' });
});

test('после выхода запись, которую никто не видит, удаляется', async () => {
  const { o, m, base } = await pair();
  const secret = gift(await firstCategory(o.call, base), { hiddenFrom: [m.id] });
  const open = gift(await firstCategory(o.call, base), { title: 'Видно всем' });
  await o.call('POST', `${base}/expenses`, secret);
  await o.call('POST', `${base}/expenses`, open);
  await o.call('PUT', `${base}/owner`, { userId: m.id });
  await o.call('DELETE', `${base}/members/me`);
  expect(((await m.call('GET', base)).data as CalendarState).expenses.map((x) => x.id)).toEqual([open.id]);
  expect(await ctx.db.query('select 1 from expenses where id = $1', [secret.id])).toEqual([]);
});

test('после выхода автора скрытие меняет любой, кто видит запись', async () => {
  const o = await person();
  const m = await person();
  const t = await person();
  await join(o.cal, m.id);
  await join(o.cal, t.id);
  const base = `/api/calendars/${o.cal}`;
  const e = gift(await firstCategory(m.call, base), { hiddenFrom: [t.id] });
  await m.call('POST', `${base}/expenses`, e);
  expect((await o.call('PUT', `${base}/expenses/${e.id}/hidden`, { userIds: [] })).status).toBe(403);
  await m.call('DELETE', `${base}/members/me`);
  expect((await o.call('PUT', `${base}/expenses/${e.id}/hidden`, { userIds: [] })).status).toBe(200);
});

test('удаление календаря удаляет его траты', async () => {
  const a = await person();
  const base = `/api/calendars/${a.cal}`;
  await a.call('POST', `${base}/expenses`, gift(await firstCategory(a.call, base)));
  const r = await a.call('DELETE', base);
  expect(r.status).toBe(204);
  expect(await ctx.db.query('select 1 from expenses where calendar_id = $1', [a.cal])).toEqual([]);
  expect((await a.call('GET', '/api/me')).data.calendars).toEqual([]);
});
