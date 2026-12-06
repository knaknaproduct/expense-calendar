// @vitest-environment node
import { setup, type Call } from './setup';

let ctx: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ctx = await setup();
}, 60_000);
afterAll(() => ctx.db.close());

let nextUser = 100;
/** Новый пользователь со своим календарём. */
async function fresh() {
  const call = ctx.as(++nextUser);
  const cal = (await call('GET', '/api/me')).data.calendars[0].id as string;
  const state = (await call('GET', `/api/calendars/${cal}`)).data;
  return { call, cal, base: `/api/calendars/${cal}`, cats: state.categories as { id: string; name: string }[] };
}
const payment = (categoryId: string) => ({
  id: crypto.randomUUID(), kind: 'payment', categoryId, personId: null, title: 'Ипотека',
  firstMonth: '2026-12', day: 5, every: 1, lastMonth: null, remindDays: [3], amount: 25000,
});

test('чужой человек получает 404 на каждый маршрут', async () => {
  const { call, base, cats } = await fresh();
  const stranger: Call = ctx.as(++nextUser);
  const calls: [string, string, unknown?][] = [
    ['PATCH', base, { hintEnabled: false }],
    ['PUT', `${base}/savings`, { amount: 1 }],
    ['POST', `${base}/categories`, { name: 'Х', color: '#000000' }],
    ['PATCH', `${base}/categories/${cats[0].id}`, { name: 'Х' }],
    ['DELETE', `${base}/categories/${cats[0].id}`],
    ['POST', `${base}/people`, { name: 'Х' }],
  ];
  for (const [m, p, b] of calls) expect((await stranger(m, p, b)).status, `${m} ${p}`).toBe(404);
  // те же запросы владельца проходят: 404 выше — из-за чужого, а не из-за неизвестного маршрута
  for (const [m, p, b] of calls.slice(0, 4)) expect((await call(m, p, b)).status, `владелец ${m} ${p}`).toBe(200);
});

test('«Отложено»: 0 можно, отрицательное, дробное и слишком большое нельзя', async () => {
  const { call, base } = await fresh();
  const ok = await call('PUT', `${base}/savings`, { amount: 0 });
  expect(ok.status).toBe(200);
  expect(ok.data).toMatchObject({ savings: 0 });
  expect(ok.data.savingsUpdatedAt).toBe(new Date(1_796_300_000 * 1000).toISOString());
  for (const amount of [-1, 1.5, 1_000_000_001, '5', null]) {
    expect((await call('PUT', `${base}/savings`, { amount })).status, String(amount)).toBe(400);
  }
});

test('настройки календаря: подсказка, валюта, название', async () => {
  const { call, base } = await fresh();
  const r = await call('PATCH', base, { hintEnabled: false, currency: 'KZT', name: '  Семья  ' });
  expect(r.data).toMatchObject({ hintEnabled: false, currency: 'KZT', name: 'Семья' });
  expect((await call('PATCH', base, { currency: 'GBP' })).status).toBe(400);
  expect((await call('PATCH', base, { name: '' })).status).toBe(400);
});

test('смена валюты не меняет суммы', async () => {
  const { call, base, cats } = await fresh();
  await call('POST', `${base}/expenses`, payment(cats[1].id));
  const r = await call('PATCH', base, { currency: 'USD' });
  expect(r.data.expenses[0].amounts).toEqual([{ fromMonth: '2026-12', amount: 25000 }]);
});

test('категории: добавить, переименовать, сменить цвет', async () => {
  const { call, base } = await fresh();
  const added = await call('POST', `${base}/categories`, { name: 'Машина', color: '#123abc' });
  expect(added.status).toBe(200);
  const car = added.data.categories.at(-1);
  expect(car).toMatchObject({ name: 'Машина', color: '#123abc', sort: 4 });
  const r = await call('PATCH', `${base}/categories/${car.id}`, { name: 'Авто', color: '#000000' });
  expect(r.data.categories.at(-1)).toMatchObject({ name: 'Авто', color: '#000000' });
  expect((await call('POST', `${base}/categories`, { name: 'Цвет', color: 'red' })).status).toBe(400);
});

test('удаление категории с тратами переносит их', async () => {
  const { call, base, cats } = await fresh();
  await call('POST', `${base}/expenses`, payment(cats[1].id));
  expect((await call('DELETE', `${base}/categories/${cats[1].id}`)).status).toBe(409);
  const r = await call('DELETE', `${base}/categories/${cats[1].id}?to=${cats[2].id}`);
  expect(r.status).toBe(200);
  expect(r.data.categories.map((c: { id: string }) => c.id)).not.toContain(cats[1].id);
  expect(r.data.expenses[0].categoryId).toBe(cats[2].id);
});

test('перенос в категорию чужого календаря или в саму себя не проходит', async () => {
  const a = await fresh();
  const b = await fresh();
  await a.call('POST', `${a.base}/expenses`, payment(a.cats[1].id));
  expect((await a.call('DELETE', `${a.base}/categories/${a.cats[1].id}?to=${b.cats[0].id}`)).status).toBe(400);
  expect((await a.call('DELETE', `${a.base}/categories/${a.cats[1].id}?to=${a.cats[1].id}`)).status).toBe(400);
});

test('последнюю категорию удалить нельзя', async () => {
  const { call, base, cats } = await fresh();
  for (const c of cats.slice(1)) await call('DELETE', `${base}/categories/${c.id}`);
  expect((await call('DELETE', `${base}/categories/${cats[0].id}`)).status).toBe(409);
});

test('51-я категория не создаётся', async () => {
  const { call, base } = await fresh();
  for (let i = 4; i < 50; i++) await call('POST', `${base}/categories`, { name: `К${i}`, color: '#000000' });
  expect((await call('POST', `${base}/categories`, { name: 'Лишняя', color: '#000000' })).status).toBe(409);
});

test('люди: добавить, переименовать, удалить вместе с подарками', async () => {
  const { call, base, cats } = await fresh();
  const mama = (await call('POST', `${base}/people`, { name: 'Мама' })).data.people[0];
  expect((await call('PATCH', `${base}/people/${mama.id}`, { name: 'Мамочка' })).data.people[0].name).toBe('Мамочка');
  await call('POST', `${base}/expenses`, {
    ...payment(cats[0].id), kind: 'gift', personId: mama.id, title: 'День рождения', firstMonth: '2027-03', day: 12, every: 12,
  });
  const r = await call('DELETE', `${base}/people/${mama.id}`);
  expect(r.data).toMatchObject({ people: [], expenses: [] });
});

test('201-й человек не создаётся', async () => {
  const { call, base } = await fresh();
  for (let i = 0; i < 200; i++) await call('POST', `${base}/people`, { name: `Ч${i}` });
  expect((await call('POST', `${base}/people`, { name: 'Лишний' })).status).toBe(409);
}, 60_000);
