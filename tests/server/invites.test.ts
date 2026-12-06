// @vitest-environment node
import type { CalendarState } from '../../shared/types';
import { NOW, setup } from './setup';

let ctx: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ctx = await setup();
}, 60_000);
afterAll(() => ctx.db.close());
afterEach(() => {
  ctx.clock.now = NOW;
});

let nextUser = 7000;
const userId = async (tgId: number) =>
  (await ctx.db.query<{ user_id: string }>("select user_id from user_logins where provider = 'telegram' and external_id = $1", [String(tgId)]))[0].user_id;

async function owner() {
  const tg = ++nextUser;
  const call = ctx.as(tg);
  const cal = (await call('GET', '/api/me')).data.calendars[0].id as string;
  return { call, tg, cal, base: `/api/calendars/${cal}`, id: await userId(tg) };
}
async function invite(o: Awaited<ReturnType<typeof owner>>, hiddenExpenseIds: string[] = []) {
  const r = await o.call('POST', `${o.base}/invites`, { hiddenExpenseIds });
  expect(r.status).toBe(201);
  return { ...r.data, code: (r.data.link as string).split('inv_')[1] } as { id: string; link: string; expiresAt: string; code: string };
}
/** Новый человек, открывший ссылку. */
const guest = (code: string) => ctx.as(++nextUser, { startParam: `inv_${code}` });

const USED = 'Эту ссылку уже использовали. Попросите новую.';

test('ссылка: формат, хеш в базе, срок 3 дня', async () => {
  const o = await owner();
  const inv = await invite(o);
  expect(inv.link).toMatch(/^https:\/\/t\.me\/test_bot\?startapp=inv_[A-Za-z0-9_-]{22}$/);
  expect(inv.expiresAt).toBe(new Date((NOW + 3 * 86400) * 1000).toISOString());
  const [row] = await ctx.db.query<{ code_hash: string }>('select code_hash from invites where id = $1', [inv.id]);
  expect(row.code_hash).toMatch(/^[0-9a-f]{64}$/);
  expect(row.code_hash).not.toContain(inv.code);
});

test('новый человек по ссылке: без своего календаря, просмотр, вступление', async () => {
  const o = await owner();
  const inv = await invite(o);
  const g = guest(inv.code);
  expect((await g('GET', '/api/me')).data.calendars).toEqual([]);
  expect((await g('GET', `/api/invites/${inv.code}`)).data).toEqual({
    calendarId: o.cal, calendarName: 'Мой календарь', inviterName: `U${o.tg}`, alreadyMember: false,
  });
  expect((await g('POST', `/api/invites/${inv.code}/accept`)).data).toEqual({ calendarId: o.cal });
  expect((await g('GET', '/api/me')).data.calendars).toEqual([{ id: o.cal, name: 'Мой календарь', role: 'editor' }]);
});

test('отмеченные при приглашении траты скрыты с первого запроса', async () => {
  const o = await owner();
  const s: CalendarState = (await o.call('GET', o.base)).data;
  const e = {
    id: crypto.randomUUID(), kind: 'gift', categoryId: s.categories[0].id, personId: null, title: 'Подарок ей',
    firstMonth: '2026-12', day: 20, every: 12, lastMonth: null, remindDays: [], amount: 5000,
  };
  await o.call('POST', `${o.base}/expenses`, e);
  expect((await o.call('POST', `${o.base}/invites`, { hiddenExpenseIds: [crypto.randomUUID()] })).status).toBe(400);
  const inv = await invite(o, [e.id]);
  const g = guest(inv.code);
  await g('POST', `/api/invites/${inv.code}/accept`);
  expect(((await g('GET', o.base)).data as CalendarState).expenses).toEqual([]);
});

test('одновременно двое: вступает ровно один', async () => {
  const o = await owner();
  const inv = await invite(o);
  const [a, b] = await Promise.all([guest(inv.code)('POST', `/api/invites/${inv.code}/accept`), guest(inv.code)('POST', `/api/invites/${inv.code}/accept`)]);
  expect([a.status, b.status].sort()).toEqual([200, 410]);
  expect([a, b].find((x) => x.status === 410)!.data).toEqual({ error: USED });
  expect(((await o.call('GET', o.base)).data as CalendarState).members).toHaveLength(2);
});

test('уже участник: ссылка не тратится', async () => {
  const o = await owner();
  const inv = await invite(o);
  expect((await o.call('GET', `/api/invites/${inv.code}`)).data.alreadyMember).toBe(true);
  expect((await o.call('POST', `/api/invites/${inv.code}/accept`)).data).toEqual({ calendarId: o.cal });
  expect((await guest(inv.code)('POST', `/api/invites/${inv.code}/accept`)).status).toBe(200);
});

test('просроченная, отозванная, использованная и неизвестная ссылки', async () => {
  const o = await owner();
  const old = await invite(o);
  const revoked = await invite(o);
  expect((await o.call('GET', `${o.base}/invites`)).data.map((x: { id: string }) => x.id).sort()).toEqual([old.id, revoked.id].sort());
  expect((await o.call('DELETE', `${o.base}/invites/${revoked.id}`)).status).toBe(204);
  expect(await guest(revoked.code)('POST', `/api/invites/${revoked.code}/accept`)).toEqual({ status: 410, data: { error: 'Ссылку отозвали. Попросите новую.' } });
  ctx.clock.now = NOW + 3 * 86400 + 1;
  expect(await guest(old.code)('GET', `/api/invites/${old.code}`)).toEqual({ status: 410, data: { error: 'Срок ссылки истёк. Попросите новую.' } });
  expect((await o.call('GET', `${o.base}/invites`)).data).toEqual([]);
  expect(await guest('x'.repeat(22))('GET', `/api/invites/${'x'.repeat(22)}`)).toEqual({ status: 404, data: { error: 'Ссылка не найдена. Попросите новую.' } });
});

test('использованная ссылка', async () => {
  const o = await owner();
  const inv = await invite(o);
  await guest(inv.code)('POST', `/api/invites/${inv.code}/accept`);
  expect(await guest(inv.code)('GET', `/api/invites/${inv.code}`)).toEqual({ status: 410, data: { error: USED } });
});

test('лимит участников: ни новой ссылки, ни вступления по старой', async () => {
  const o = await owner();
  const early = await invite(o);
  const first = await invite(o);
  await guest(first.code)('POST', `/api/invites/${first.code}/accept`);
  expect((await o.call('POST', `${o.base}/invites`, { hiddenExpenseIds: [] })).data).toEqual({ error: 'В календаре уже 2 участника' });
  expect(await guest(early.code)('POST', `/api/invites/${early.code}/accept`)).toEqual({ status: 409, data: { error: 'В календаре уже 2 участника' } });
  const [row] = await ctx.db.query<{ used_by: string | null }>('select used_by from invites where id = $1', [early.id]);
  expect(row.used_by).toBeNull();
});

test('участник не управляет приглашениями', async () => {
  const o = await owner();
  const inv = await invite(o);
  const g = guest(inv.code);
  await g('POST', `/api/invites/${inv.code}/accept`);
  expect((await g('POST', `${o.base}/invites`, { hiddenExpenseIds: [] })).status).toBe(403);
  expect((await g('GET', `${o.base}/invites`)).status).toBe(403);
  expect((await g('DELETE', `${o.base}/invites/${inv.id}`)).status).toBe(403);
});
