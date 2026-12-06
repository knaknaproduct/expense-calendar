// @vitest-environment node
import { monthSummary, occurrences } from '../../shared/calc';
import type { CalendarState } from '../../shared/types';
import { setup } from './setup';

let ctx: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ctx = await setup();
}, 60_000);
afterAll(() => ctx.db.close());

let nextUser = 1000;
async function fresh() {
  const call = ctx.as(++nextUser);
  const cal = (await call('GET', '/api/me')).data.calendars[0].id as string;
  const state: CalendarState = (await call('GET', `/api/calendars/${cal}`)).data;
  const [gifts, credits, home] = state.categories.map((c) => c.id);
  return { call, base: `/api/calendars/${cal}`, gifts, credits, home };
}
type Fresh = Awaited<ReturnType<typeof fresh>>;

const mortgage = (f: Fresh) => ({
  id: crypto.randomUUID(), kind: 'payment', categoryId: f.credits, personId: null, title: 'Ипотека',
  firstMonth: '2026-12', day: 5, every: 1, lastMonth: null, remindDays: [3], amount: 25000,
});
const giftTo = (f: Fresh, personId: string | null = null) => ({
  id: crypto.randomUUID(), kind: 'gift', categoryId: f.gifts, personId, title: 'День рождения',
  firstMonth: '2027-03', day: 12, every: 12, lastMonth: null, remindDays: [14, 3], amount: 7000,
});
async function add(f: Fresh, input: Record<string, unknown>) {
  const r = await f.call('POST', `${f.base}/expenses`, input);
  expect(r.status).toBe(200);
  return { state: r.data as CalendarState, e: (r.data as CalendarState).expenses.find((x) => x.id === input.id)! };
}
const following = (input: Record<string, unknown>, month: string, version: number, over: Record<string, unknown> = {}) => {
  const { id: _id, ...rest } = input; // eslint-disable-line @typescript-eslint/no-unused-vars
  return { ...rest, scope: 'following', month, version, ...over };
};

test('трата создаётся с суммой с первого месяца', async () => {
  const f = await fresh();
  const { e } = await add(f, mortgage(f));
  expect(e).toMatchObject({ title: 'Ипотека', day: 5, every: 1, version: 1, amounts: [{ fromMonth: '2026-12', amount: 25000 }], months: [] });
});

test('повтор того же запроса не создаёт вторую трату', async () => {
  const f = await fresh();
  const input = mortgage(f);
  await add(f, input);
  const r = await f.call('POST', `${f.base}/expenses`, input);
  expect(r.status).toBe(200);
  expect(r.data.expenses).toHaveLength(1);
});

test('номер траты из чужого календаря даёт 409 и не раскрывает её', async () => {
  const a = await fresh();
  const b = await fresh();
  const input = mortgage(a);
  await add(a, input);
  const r = await b.call('POST', `${b.base}/expenses`, { ...mortgage(b), id: input.id });
  expect(r.status).toBe(409);
  expect(JSON.stringify(r.data)).not.toContain('Ипотека');
});

test('новая сумма со следующего месяца не меняет прошлое', async () => {
  const f = await fresh();
  const input = mortgage(f);
  const { e } = await add(f, input);
  const s: CalendarState = (await f.call('PATCH', `${f.base}/expenses/${e.id}`, following(input, '2027-02', 1, { amount: 30000 }))).data;
  expect([monthSummary(s, '2027-01').total, monthSummary(s, '2027-02').total, monthSummary(s, '2027-06').total]).toEqual([25000, 30000, 30000]);
});

test('сумма только этого месяца', async () => {
  const f = await fresh();
  const { e } = await add(f, mortgage(f));
  const s: CalendarState = (await f.call('PATCH', `${f.base}/expenses/${e.id}`, { scope: 'month', month: '2027-01', version: 1, amount: 26000 })).data;
  expect([monthSummary(s, '2027-01').total, monthSummary(s, '2027-02').total]).toEqual([26000, 25000]);
  expect(s.expenses[0].version).toBe(2);
});

test('сумма «этот и следующие» сбрасывает особые суммы после этого месяца', async () => {
  const f = await fresh();
  const input = mortgage(f);
  const { e } = await add(f, input);
  await f.call('PATCH', `${f.base}/expenses/${e.id}`, { scope: 'month', month: '2027-04', version: 1, amount: 99000 });
  const s: CalendarState = (await f.call('PATCH', `${f.base}/expenses/${e.id}`, following(input, '2027-02', 2, { amount: 30000 }))).data;
  expect(monthSummary(s, '2027-04').total).toBe(30000);
});

test('новое число платежа делит трату и сохраняет отметки', async () => {
  const f = await fresh();
  const input = mortgage(f);
  const { e } = await add(f, input);
  await f.call('PUT', `${f.base}/expenses/${e.id}/months/2027-02/paid`, { paid: true, fromSavings: false });
  const s: CalendarState = (await f.call('PATCH', `${f.base}/expenses/${e.id}`, following(input, '2027-02', 1, { firstMonth: '2027-02', day: 15 }))).data;
  expect(s.expenses).toHaveLength(2);
  expect(occurrences(s, '2027-01')).toMatchObject([{ day: 5, paid: false }]);
  expect(occurrences(s, '2027-02')).toMatchObject([{ day: 15, paid: true }]);
  expect(occurrences(s, '2027-05')).toMatchObject([{ day: 15, amount: 25000 }]);
});

test('новое число с прежним первым месяцем (как шлёт форма): прошлые месяцы не удваиваются', async () => {
  const f = await fresh();
  const input = mortgage(f);
  const { e } = await add(f, input);
  const s: CalendarState = (await f.call('PATCH', `${f.base}/expenses/${e.id}`, following(input, '2027-02', 1, { day: 15 }))).data;
  expect(s.expenses.map((x) => x.firstMonth).sort()).toEqual(['2026-12', '2027-02']);
  expect(occurrences(s, '2026-12')).toMatchObject([{ day: 5 }]);
  expect(occurrences(s, '2027-01')).toMatchObject([{ day: 5 }]);
  expect(occurrences(s, '2027-02')).toMatchObject([{ day: 15 }]);
});

test('изменение расписания с первого месяца меняет трату на месте', async () => {
  const f = await fresh();
  const input = mortgage(f);
  const { e } = await add(f, input);
  const s: CalendarState = (await f.call('PATCH', `${f.base}/expenses/${e.id}`, following(input, '2026-12', 1, { day: 7 }))).data;
  expect(s.expenses).toMatchObject([{ id: e.id, day: 7, version: 2 }]);
});

test('устаревшая версия даёт 409 и ничего не меняет', async () => {
  const f = await fresh();
  const input = mortgage(f);
  const { e } = await add(f, input);
  await f.call('PATCH', `${f.base}/expenses/${e.id}`, { scope: 'month', month: '2027-01', version: 1, amount: 26000 });
  const r = await f.call('PATCH', `${f.base}/expenses/${e.id}`, following(input, '2026-12', 1, { title: 'Кредит' }));
  expect(r).toMatchObject({ status: 409, data: { error: 'Запись уже изменили' } });
  expect((await f.call('GET', f.base)).data.expenses[0].title).toBe('Ипотека');
});

test('списание из отложенного и возврат', async () => {
  const f = await fresh();
  await f.call('PUT', `${f.base}/savings`, { amount: 5000 });
  const { e } = await add(f, giftTo(f));
  const paid = (p: boolean, fromSavings: boolean) =>
    f.call('PUT', `${f.base}/expenses/${e.id}/months/2027-03/paid`, { paid: p, fromSavings }).then((r) => r.data as CalendarState);
  expect((await paid(true, true)).savings).toBe(0);
  expect((await paid(true, true)).savings).toBe(0);
  const back = await paid(false, false);
  expect(back.savings).toBe(5000);
  expect(occurrences(back, '2027-03')[0].paid).toBe(false);
});

test('ежемесячная трата, скрытая подсказка и невписанное «Отложено» ничего не списывают', async () => {
  const f = await fresh();
  const { e: monthly } = await add(f, mortgage(f));
  const { e: gift } = await add(f, giftTo(f));
  const pay = (id: string, m: string) => f.call('PUT', `${f.base}/expenses/${id}/months/${m}/paid`, { paid: true, fromSavings: true }).then((r) => r.data as CalendarState);
  expect((await pay(gift.id, '2027-03')).savings).toBeNull();
  await f.call('PUT', `${f.base}/savings`, { amount: 5000 });
  expect((await pay(monthly.id, '2026-12')).savings).toBe(5000);
  await f.call('PATCH', f.base, { hintEnabled: false });
  expect((await pay(gift.id, '2028-03')).savings).toBe(5000);
});

test('отметка месяца, где траты нет, даёт 404', async () => {
  const f = await fresh();
  const { e } = await add(f, giftTo(f));
  expect((await f.call('PUT', `${f.base}/expenses/${e.id}/months/2027-04/paid`, { paid: true, fromSavings: false })).status).toBe(404);
});

test('удаление: месяц, этот и следующие, полностью', async () => {
  const f = await fresh();
  const { e } = await add(f, mortgage(f));
  let s: CalendarState = (await f.call('DELETE', `${f.base}/expenses/${e.id}?scope=month&month=2027-01`)).data;
  expect([occurrences(s, '2027-01'), occurrences(s, '2027-02').length]).toEqual([[], 1]);
  s = (await f.call('DELETE', `${f.base}/expenses/${e.id}?scope=following&month=2027-03`)).data;
  expect(s.expenses[0].lastMonth).toBe('2027-02');
  s = (await f.call('DELETE', `${f.base}/expenses/${e.id}?scope=all`)).data;
  expect(s.expenses).toEqual([]);
});

test('«этот и следующие» с первого месяца удаляет трату', async () => {
  const f = await fresh();
  const { e } = await add(f, mortgage(f));
  expect((await f.call('DELETE', `${f.base}/expenses/${e.id}?scope=following&month=2026-12`)).data.expenses).toEqual([]);
});

test('категория или человек чужого календаря дают 400', async () => {
  const a = await fresh();
  const b = await fresh();
  expect((await a.call('POST', `${a.base}/expenses`, { ...mortgage(a), categoryId: b.credits })).status).toBe(400);
  const bob = (await b.call('POST', `${b.base}/people`, { name: 'Боб' })).data.people[0];
  expect((await a.call('POST', `${a.base}/expenses`, giftTo(a, bob.id))).status).toBe(400);
});

test('чужая трата даёт 404', async () => {
  const a = await fresh();
  const b = await fresh();
  const { e } = await add(a, mortgage(a));
  expect((await b.call('PATCH', `${b.base}/expenses/${e.id}`, { scope: 'month', month: '2027-01', version: 1, amount: 1 })).status).toBe(404);
  expect((await b.call('DELETE', `${b.base}/expenses/${e.id}?scope=all`)).status).toBe(404);
  expect((await b.call('PUT', `${b.base}/expenses/${e.id}/months/2027-01/paid`, { paid: true, fromSavings: false })).status).toBe(404);
});

test('доход: без категории, человека и напоминаний; «оплачено» к нему не ставится', async () => {
  const f = await fresh();
  const income = { ...mortgage(f), kind: 'income', categoryId: null, title: 'Зарплата', remindDays: [], amount: 80000 };
  const { e } = await add(f, income);
  expect(e.categoryId).toBeNull();
  expect((await f.call('PUT', `${f.base}/expenses/${e.id}/months/2027-01/paid`, { paid: true, fromSavings: false })).status).toBe(400);
  await add(f, { ...income, id: crypto.randomUUID(), every: null, title: 'Премия' });
});

test.each([
  ['сумма 0', { amount: 0 }],
  ['дробная сумма', { amount: 1.5 }],
  ['число 0', { day: 0 }],
  ['число 32', { day: 32 }],
  ['месяц 13', { firstMonth: '2027-13' }],
  ['последний раньше первого', { lastMonth: '2026-11' }],
  ['платёж без повтора', { every: null }],
  ['повтор 2 месяца', { every: 2 }],
  ['разовая с повтором', { kind: 'one_off', every: 1 }],
  ['подарок без числа', { kind: 'gift', day: null }],
  ['доход с категорией', { kind: 'income' }],
  ['трата без категории', { categoryId: null }],
  ['пустое название', { title: '  ' }],
  ['неизвестный вид', { kind: 'loan' }],
  ['номер не uuid', { id: 'abc' }],
  ['напоминание за −1 день', { remindDays: [-1] }],
])('%s даёт 400', async (_name, over) => {
  const f = await fresh();
  expect((await f.call('POST', `${f.base}/expenses`, { ...mortgage(f), ...over })).status).toBe(400);
});

test('разовый подарок допустим', async () => {
  const f = await fresh();
  await add(f, { ...giftTo(f), every: null, title: 'Свадьба' });
});

test('501-я трата не создаётся', async () => {
  const f = await fresh();
  await ctx.db.query(
    `insert into expenses (calendar_id, kind, category_id, title, first_month, every)
     select $1, 'payment', $2, 'т' || g, '2026-12', 1 from generate_series(1, 500) g`,
    [f.base.split('/').at(-1), f.credits],
  );
  expect((await f.call('POST', `${f.base}/expenses`, mortgage(f))).status).toBe(409);
});
