// @vitest-environment node
import { monthSummary, personYear } from '../../shared/calc';
import type { CalendarState } from '../../shared/types';
import { setup, type Call } from './setup';

let ctx: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ctx = await setup();
}, 60_000);
afterAll(() => ctx.db.close());

let nextUser = 3000;
const userId = async (tgId: number) =>
  (await ctx.db.query<{ user_id: string }>("select user_id from user_logins where provider = 'telegram' and external_id = $1", [String(tgId)]))[0].user_id;

/** Календарь владельца и второй участник (добавлен прямо в базу). */
async function pair() {
  const ownerTg = ++nextUser;
  const memberTg = ++nextUser;
  const owner = ctx.as(ownerTg);
  const member = ctx.as(memberTg);
  const cal = (await owner('GET', '/api/me')).data.calendars[0].id as string;
  await member('GET', '/api/me');
  const ownerId = await userId(ownerTg);
  const memberId = await userId(memberTg);
  await ctx.db.query("insert into members (calendar_id, user_id, role) values ($1, $2, 'editor')", [cal, memberId]);
  const s: CalendarState = (await owner('GET', `/api/calendars/${cal}`)).data;
  const [gifts, credits, home] = s.categories.map((c) => c.id);
  return { owner, member, ownerId, memberId, base: `/api/calendars/${cal}`, gifts, credits, home };
}
type Pair = Awaited<ReturnType<typeof pair>>;

const payment = (p: Pair, over: Record<string, unknown> = {}) => ({
  id: crypto.randomUUID(), kind: 'payment', categoryId: p.home, personId: null, title: 'Коммуналка',
  firstMonth: '2026-12', day: 10, every: 1, lastMonth: null, remindDays: [3], amount: 8000, ...over,
});
const gift = (p: Pair, over: Record<string, unknown> = {}) => ({
  id: crypto.randomUUID(), kind: 'gift', categoryId: p.gifts, personId: null, title: 'День рождения',
  firstMonth: '2026-12', day: 20, every: 12, lastMonth: null, remindDays: [14, 3], amount: 7000, ...over,
});
const get = async (c: Call, base: string): Promise<CalendarState> => (await c('GET', base)).data;

test('состояние содержит меня и участников', async () => {
  const p = await pair();
  const s = await get(p.owner, p.base);
  expect(s.me).toBe(p.ownerId);
  expect(s.members.map((m) => [m.userId, m.role])).toEqual([[p.ownerId, 'owner'], [p.memberId, 'editor']]);
  expect(s.members[1].name).toMatch(/^U\d+$/);
  expect((await get(p.member, p.base)).me).toBe(p.memberId);
});

test('скрытая трата видна автору и не видна участнику, суммы сходятся', async () => {
  const p = await pair();
  const people = (await p.owner('POST', `${p.base}/people`, { name: 'Аня' })).data.people as { id: string }[];
  const anya = people[0].id;
  await p.owner('POST', `${p.base}/expenses`, payment(p));
  await p.owner('POST', `${p.base}/expenses`, gift(p, { personId: anya, amount: 3000 }));
  const hidden = gift(p, { personId: anya, title: 'Сюрприз', hiddenFrom: [p.memberId] });
  const r = await p.owner('POST', `${p.base}/expenses`, hidden);
  expect(r.status).toBe(200);

  const mine = await get(p.owner, p.base);
  const theirs = await get(p.member, p.base);
  const own = mine.expenses.find((e) => e.id === hidden.id)!;
  expect(own.hiddenFrom).toEqual([p.memberId]);
  expect(own.createdBy).toBe(p.ownerId);
  expect(theirs.expenses.find((e) => e.id === hidden.id)).toBeUndefined();

  for (const s of [mine, theirs]) {
    const sum = monthSummary(s, '2026-12');
    expect(sum.total).toBe(sum.categories.reduce((a, c) => a + c.total, 0));
    for (const c of sum.categories) expect(c.total).toBe(c.items.reduce((a, o) => a + o.amount, 0));
  }
  expect(monthSummary(mine, '2026-12').total - monthSummary(theirs, '2026-12').total).toBe(7000);
  expect(personYear(theirs, anya, '2026-12').total).toBe(3000);
});

test('скрытая трата для участника как несуществующая', async () => {
  const p = await pair();
  const hidden = payment(p, { hiddenFrom: [p.memberId] });
  await p.owner('POST', `${p.base}/expenses`, hidden);
  const id = hidden.id;
  const random = crypto.randomUUID();
  for (const eid of [id, random]) {
    const calls = [
      await p.member('PATCH', `${p.base}/expenses/${eid}`, { scope: 'month', month: '2026-12', version: 1, amount: 1 }),
      await p.member('DELETE', `${p.base}/expenses/${eid}?scope=all`),
      await p.member('PUT', `${p.base}/expenses/${eid}/months/2026-12/paid`, { paid: true, fromSavings: false }),
      await p.member('PUT', `${p.base}/expenses/${eid}/hidden`, { userIds: [] }),
    ];
    for (const c of calls) expect(c).toEqual({ status: 404, data: { error: 'Не найдено' } });
  }
  expect((await get(p.owner, p.base)).expenses).toHaveLength(1);
});

test('скрыть от автора и от чужого нельзя', async () => {
  const p = await pair();
  expect((await p.owner('POST', `${p.base}/expenses`, payment(p, { hiddenFrom: [p.ownerId] }))).data).toEqual({ error: 'Нельзя скрыть запись от её автора' });
  const stranger = crypto.randomUUID();
  expect((await p.owner('POST', `${p.base}/expenses`, payment(p, { hiddenFrom: [stranger] }))).status).toBe(400);
  const e = payment(p);
  await p.owner('POST', `${p.base}/expenses`, e);
  expect((await p.owner('PUT', `${p.base}/expenses/${e.id}/hidden`, { userIds: [p.ownerId] })).status).toBe(400);
});

test('список «скрыть от» меняет только автор', async () => {
  const p = await pair();
  const e = payment(p);
  await p.member('POST', `${p.base}/expenses`, e);
  expect(await p.owner('PUT', `${p.base}/expenses/${e.id}/hidden`, { userIds: [] })).toEqual({
    status: 403, data: { error: 'Скрытие меняет только автор записи' },
  });
  const r = await p.member('PUT', `${p.base}/expenses/${e.id}/hidden`, { userIds: [p.ownerId] });
  expect(r.status).toBe(200);
  expect((await get(p.owner, p.base)).expenses).toHaveLength(0);
});

test('оплата скрытой записи не списывает отложенное', async () => {
  const p = await pair();
  await p.owner('PUT', `${p.base}/savings`, { amount: 50000 });
  const e = gift(p, { hiddenFrom: [p.memberId] });
  await p.owner('POST', `${p.base}/expenses`, e);
  const s: CalendarState = (await p.owner('PUT', `${p.base}/expenses/${e.id}/months/2026-12/paid`, { paid: true, fromSavings: true })).data;
  expect(s.savings).toBe(50000);
  expect(s.expenses[0].months[0]).toMatchObject({ paid: true, fromSavings: 0 });
});

test('удаление категории переносит и скрытые траты', async () => {
  const p = await pair();
  const e = payment(p, { hiddenFrom: [p.memberId] });
  await p.owner('POST', `${p.base}/expenses`, e);
  await p.member('POST', `${p.base}/expenses`, payment(p));
  expect((await p.member('DELETE', `${p.base}/categories/${p.home}?to=${p.credits}`)).status).toBe(200);
  const own = (await get(p.owner, p.base)).expenses.find((x) => x.id === e.id)!;
  expect(own.categoryId).toBe(p.credits);
  expect((await get(p.member, p.base)).expenses.map((x) => x.id)).not.toContain(e.id);
});

test('удаление человека участником убирает только видимое ему', async () => {
  const p = await pair();
  const anya = ((await p.owner('POST', `${p.base}/people`, { name: 'Аня' })).data.people as { id: string }[])[0].id;
  const seen = gift(p, { personId: anya, title: '8 Марта' });
  const secret = gift(p, { personId: anya, hiddenFrom: [p.memberId] });
  await p.owner('POST', `${p.base}/expenses`, seen);
  await p.owner('POST', `${p.base}/expenses`, secret);
  expect((await p.member('DELETE', `${p.base}/people/${anya}`)).status).toBe(200);
  const mine = await get(p.owner, p.base);
  expect(mine.expenses.map((x) => x.id)).toEqual([secret.id]);
  expect(mine.people.map((x) => x.id)).toEqual([anya]);
  // без скрытых трат карточка удаляется
  expect((await p.owner('DELETE', `${p.base}/people/${anya}`)).status).toBe(200);
  expect((await get(p.owner, p.base)).people).toEqual([]);
});

test('деление траты «с этого месяца» сохраняет скрытие', async () => {
  const p = await pair();
  const e = payment(p, { hiddenFrom: [p.memberId] });
  await p.owner('POST', `${p.base}/expenses`, e);
  const { id: _id, hiddenFrom: _h, ...rest } = e as Record<string, unknown>; // eslint-disable-line @typescript-eslint/no-unused-vars
  const s: CalendarState = (await p.owner('PATCH', `${p.base}/expenses/${e.id}`, { ...rest, scope: 'following', month: '2027-02', version: 1, day: 15 })).data;
  expect(s.expenses).toHaveLength(2);
  for (const x of s.expenses) expect(x.hiddenFrom).toEqual([p.memberId]);
  expect((await get(p.member, p.base)).expenses).toHaveLength(0);
});
