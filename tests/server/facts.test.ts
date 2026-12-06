// @vitest-environment node
import { planVsFact } from '../../shared/facts';
import { get, pair, payment, type Pair } from './pair';
import { NOW, setup } from './setup';

let ctx: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ctx = await setup();
}, 60_000);
afterAll(() => ctx.db.close());
afterEach(() => {
  ctx.clock.now = NOW;
});

const DAY = 86400;
// NOW — 3 декабря 2026, 12:53 UTC.
const paid = (p: Pair) => ctx.db.query('update calendars set paid_until = to_timestamp($2) where id = $1', [p.cal, NOW + 20 * DAY]);
const fact = (p: Pair, over: Record<string, unknown> = {}) => ({ id: crypto.randomUUID(), categoryId: p.home, date: '2026-12-02', amount: 1500, comment: 'Аптека', ...over });

test('бесплатный календарь: добавить — 403; платный — 200, факт в состоянии', async () => {
  const p = await pair(ctx);
  const f = fact(p);
  expect(await p.member('POST', `${p.base}/facts`, f)).toMatchObject({ status: 403, data: { error: 'Доступно в платной версии' } });
  await paid(p);
  const r = await p.member('POST', `${p.base}/facts`, f);
  expect(r.status).toBe(200);
  expect(r.data.facts).toEqual([{ id: f.id, categoryId: p.home, date: '2026-12-02', amount: 1500, comment: 'Аптека', createdBy: p.memberId }]);
  // повтор того же запроса безопасен
  expect((await p.member('POST', `${p.base}/facts`, f)).data.facts).toHaveLength(1);
  expect((await get(p.owner, p.base)).facts).toHaveLength(1);
});

test('проверка полей: сумма, категория, комментарий', async () => {
  const p = await pair(ctx);
  await paid(p);
  expect((await p.owner('POST', `${p.base}/facts`, fact(p, { amount: 0 }))).status).toBe(400);
  expect((await p.owner('POST', `${p.base}/facts`, fact(p, { categoryId: crypto.randomUUID() }))).status).toBe(400);
  expect((await p.owner('POST', `${p.base}/facts`, fact(p, { comment: 'х'.repeat(201) }))).status).toBe(400);
  expect((await p.owner('POST', `${p.base}/facts`, fact(p, { date: '2026-13-01' }))).status).toBe(400);
  const other = await pair(ctx);
  expect((await p.owner('POST', `${p.base}/facts`, fact(p, { categoryId: other.home }))).status).toBe(400);
});

test('будущая дата по поясу записывающего — 400; сегодня по его поясу — 200', async () => {
  const utc = await pair(ctx);
  await paid(utc);
  expect(await utc.owner('POST', `${utc.base}/facts`, fact(utc, { date: '2026-12-04' }))).toMatchObject({
    status: 400,
    data: { error: 'Нельзя записать трату на будущую дату' },
  });
  expect((await utc.owner('POST', `${utc.base}/facts`, fact(utc, { date: '2026-12-03' }))).status).toBe(200);
  const east = await pair(ctx, { tz: 'Pacific/Kiritimati' }); // там уже 4 декабря
  await paid(east);
  expect((await east.owner('POST', `${east.base}/facts`, fact(east, { date: '2026-12-04' }))).status).toBe(200);
});

test('старше 12 месяцев — 400', async () => {
  const p = await pair(ctx);
  await paid(p);
  expect((await p.owner('POST', `${p.base}/facts`, fact(p, { date: '2025-11-30' }))).status).toBe(400);
  expect((await p.owner('POST', `${p.base}/facts`, fact(p, { date: '2025-12-01' }))).status).toBe(200);
});

test('Гонолулу: в UTC уже январь — запись, не видная в окне, отклоняется', async () => {
  ctx.clock.now = Date.UTC(2027, 0, 1, 5) / 1000; // в Гонолулу ещё 31 декабря 2026
  const p = await pair(ctx, { tz: 'Pacific/Honolulu' });
  await ctx.db.query('update calendars set paid_until = to_timestamp($2) where id = $1', [p.cal, ctx.clock.now + 20 * DAY]);
  expect((await p.owner('POST', `${p.base}/facts`, fact(p, { date: '2025-12-15' }))).status).toBe(400);
  expect((await p.owner('POST', `${p.base}/facts`, fact(p, { date: '2026-01-01' }))).status).toBe(200);
});

test('изменить может любой участник; после конца срока изменить — 403, удалить — 200', async () => {
  const p = await pair(ctx);
  await paid(p);
  const f = fact(p);
  await p.owner('POST', `${p.base}/facts`, f);
  const r = await p.member('PATCH', `${p.base}/facts/${f.id}`, { categoryId: p.gifts, date: '2026-12-01', amount: 2000, comment: '' });
  expect(r.status).toBe(200);
  expect(r.data.facts[0]).toMatchObject({ categoryId: p.gifts, date: '2026-12-01', amount: 2000, comment: '', createdBy: p.ownerId });
  ctx.clock.now = NOW + 21 * DAY;
  expect((await p.member('PATCH', `${p.base}/facts/${f.id}`, { categoryId: p.gifts, date: '2026-12-01', amount: 3000, comment: '' })).status).toBe(403);
  const d = await p.member('DELETE', `${p.base}/facts/${f.id}`);
  expect(d.status).toBe(200);
  expect(d.data.facts).toEqual([]);
  expect((await p.member('DELETE', `${p.base}/facts/${f.id}`)).status).toBe(404);
  expect((await ctx.as(80_002)('DELETE', `${p.base}/facts/${f.id}`)).status).toBe(404);
});

test('удаление категории с фактами: без переноса — 409, с переносом — факты переехали', async () => {
  const p = await pair(ctx);
  await paid(p);
  const f = fact(p, { categoryId: p.gifts });
  await p.owner('POST', `${p.base}/facts`, f);
  expect((await p.owner('DELETE', `${p.base}/categories/${p.gifts}`)).status).toBe(409);
  const r = await p.owner('DELETE', `${p.base}/categories/${p.gifts}?to=${p.home}`);
  expect(r.status).toBe(200);
  expect(r.data.facts[0].categoryId).toBe(p.home);
});

test('скрытая оплаченная трата не входит в «Потрачено» у того, от кого скрыта', async () => {
  const p = await pair(ctx);
  await paid(p);
  const e = payment(p, { amount: 8000 });
  await p.owner('POST', `${p.base}/expenses`, { ...e, hiddenFrom: [p.memberId] });
  await p.owner('PUT', `${p.base}/expenses/${e.id}/months/2026-12/paid`, { paid: true, fromSavings: false });
  await p.owner('POST', `${p.base}/facts`, fact(p, { amount: 500 }));
  expect(planVsFact(await get(p.owner, p.base), '2026-12')).toContainEqual({ categoryId: p.home, plan: 8000, spent: 8500, over: 500 });
  expect(planVsFact(await get(p.member, p.base), '2026-12')).toContainEqual({ categoryId: p.home, plan: 0, spent: 500, over: 500 });
});

test('500 фактов в месяце — 501-й 409', async () => {
  const p = await pair(ctx);
  await paid(p);
  await ctx.db.query(
    "insert into facts (id, calendar_id, category_id, date, amount) select gen_random_uuid(), $1, $2, '2026-11-10', 100 from generate_series(1, 500)",
    [p.cal, p.home],
  );
  expect((await p.owner('POST', `${p.base}/facts`, fact(p, { date: '2026-11-15' }))).status).toBe(409);
  expect((await p.owner('POST', `${p.base}/facts`, fact(p, { date: '2026-12-01' }))).status).toBe(200);
});
