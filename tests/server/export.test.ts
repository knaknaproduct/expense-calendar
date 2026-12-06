// @vitest-environment node
import { pair, type Pair } from './pair';
import { NOW, setup } from './setup';

let ctx: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ctx = await setup();
}, 60_000);
afterAll(() => ctx.db.close());
afterEach(() => {
  ctx.bot.calls.length = 0;
  ctx.bot.state.blockDocument = false;
});

const DAY = 86400;
const opts = { allowsWrite: true };
const paid = (p: Pair) => ctx.db.query('update calendars set paid_until = to_timestamp($2) where id = $1', [p.cal, NOW + 20 * DAY]);
const fact = (p: Pair, over: Record<string, unknown>) =>
  p.owner('POST', `${p.base}/facts`, { id: crypto.randomUUID(), categoryId: p.home, date: '2026-12-02', amount: 1500, ...over });

test('бесплатный — 403', async () => {
  const p = await pair(ctx, opts);
  expect(await p.owner('POST', `${p.base}/export`)).toMatchObject({ status: 403, data: { error: 'Доступно в платной версии' } });
});

test('выгрузка: файл в чат с ботом, по дате, с защитой от формул', async () => {
  const p = await pair(ctx, opts);
  await paid(p);
  await fact(p, { date: '2026-12-02', amount: 1500, comment: '=1+1' });
  await fact(p, { date: '2026-11-20', amount: 300, comment: 'кафе; "у дома"' });
  const r = await p.member('POST', `${p.base}/export`);
  expect(r).toMatchObject({ status: 200, data: { sent: true } });
  const [call] = ctx.bot.of('sendDocument');
  const [chatId, fileName, content] = call.args as [number, string, string];
  expect(chatId).toBe(p.memberTg);
  expect(fileName).toBe('zapisi-2026-12-03.csv');
  expect(content.split('\r\n')).toEqual([
    '﻿Дата;Категория;Сумма;Комментарий;Кто записал',
    `2026-11-20;Дом;300;"кафе; ""у дома""";${await name(p)}`,
    `2026-12-02;Дом;1500;'=1+1;${await name(p)}`,
    '',
  ]);
});

const name = async (p: Pair) => (await ctx.db.query<{ name: string }>('select name from users where id = $1', [p.ownerId]))[0].name;

test('нет записей — 409', async () => {
  const p = await pair(ctx, opts);
  await paid(p);
  expect(await p.owner('POST', `${p.base}/export`)).toMatchObject({ status: 409, data: { error: 'Записей пока нет' } });
});

test('боту нельзя писать — 409 с подсказкой', async () => {
  const p = await pair(ctx);
  await paid(p);
  await fact(p, {});
  await ctx.db.query('update users set bot_allowed = false where id = $1', [p.ownerId]);
  expect(await p.owner('POST', `${p.base}/export`)).toMatchObject({ status: 409, data: { error: 'Разрешите боту писать вам: Настройки → Напоминания' } });
  expect(ctx.bot.of('sendDocument')).toHaveLength(0);
});

test('бот заблокирован — 409, разрешение снимается', async () => {
  const p = await pair(ctx, opts);
  await paid(p);
  await fact(p, {});
  ctx.bot.state.blockDocument = true;
  expect((await p.owner('POST', `${p.base}/export`)).status).toBe(409);
  expect((await ctx.db.query<{ bot_allowed: boolean }>('select bot_allowed from users where id = $1', [p.ownerId]))[0].bot_allowed).toBe(false);
});
