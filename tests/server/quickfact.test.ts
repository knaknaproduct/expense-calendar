// @vitest-environment node
import { parseQuickFact } from '../../server/quickfact';
import { get, pair, type Pair } from './pair';
import { NOW, setup, WEBHOOK_SECRET } from './setup';

let ctx: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ctx = await setup();
}, 60_000);
afterAll(() => ctx.db.close());
afterEach(() => {
  ctx.bot.calls.length = 0;
});

const DAY = 86400;
let upd = 5000;
const say = (from: number, t: string) =>
  ctx.handle(
    new Request('http://x/api/bot/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': WEBHOOK_SECRET },
      body: JSON.stringify({ update_id: ++upd, message: { message_id: 2, date: NOW, chat: { id: from, type: 'private' }, from: { id: from, first_name: 'X' }, text: t } }),
    }),
  );
const reply = () => ctx.bot.of('sendMessage').at(-1)!.args[1] as string;
const paid = async (p: Pair, name = 'Семья') =>
  ctx.db.query('update calendars set paid_until = to_timestamp($2), name = $3 where id = $1', [p.cal, NOW + 20 * DAY, name]);

test('разбор: категория до или после суммы, комментарий', () => {
  expect(parseQuickFact('продукты 1200 рынок')).toEqual({ query: 'продукты', amount: 1200, comment: 'рынок' });
  expect(parseQuickFact('1200 Продукты')).toEqual({ query: 'Продукты', amount: 1200, comment: '' });
  expect(parseQuickFact('Базовые потребности 350 хлеб и молоко')).toEqual({ query: 'Базовые потребности', amount: 350, comment: 'хлеб и молоко' });
  expect(parseQuickFact('такси 450₽')).toEqual({ query: 'такси', amount: 450, comment: '' });
  expect(parseQuickFact('привет')).toBeNull();
  expect(parseQuickFact('1200')).toBeNull();
});

test('«дом 1500 свет» — запись в платном календаре, ответ с итогом', async () => {
  const p = await pair(ctx);
  await paid(p);
  expect((await say(p.memberTg, 'дом 1500 свет')).status).toBe(200);
  const s = await get(p.member, p.base);
  expect(s.facts).toEqual([expect.objectContaining({ categoryId: p.home, amount: 1500, comment: 'свет', date: '2026-12-03', createdBy: p.memberId })]);
  expect(reply()).toBe('Записано в «Семья»: Дом · 1 500 ₽ · свет');
});

test('категория не найдена — подсказка со списком', async () => {
  const p = await pair(ctx);
  await paid(p);
  await say(p.ownerTg, 'кино 500');
  expect(reply()).toMatch(/^Не нашёл категорию «кино»\. Есть: .*Дом/);
  expect((await get(p.owner, p.base)).facts).toEqual([]);
});

test('бесплатный календарь — объяснение, без записи', async () => {
  const p = await pair(ctx);
  await say(p.ownerTg, 'дом 1500');
  expect(reply()).toBe('Записывать траты сообщением можно в платной версии.');
  expect((await get(p.owner, p.base)).facts).toEqual([]);
});

test('текст без суммы — короткая подсказка; незнакомому — молчим', async () => {
  const p = await pair(ctx);
  await say(p.ownerTg, 'привет');
  expect(reply()).toBe('Чтобы записать трату, напишите, например: продукты 1200 рынок');
  ctx.bot.calls.length = 0;
  await say(999_123, 'дом 100');
  expect(ctx.bot.of('sendMessage')).toHaveLength(0);
});

test('повтор того же сообщения от Telegram — одна запись', async () => {
  const p = await pair(ctx);
  await paid(p);
  const body = JSON.stringify({ update_id: 77_777, message: { message_id: 42, date: NOW, chat: { id: p.ownerTg, type: 'private' }, from: { id: p.ownerTg, first_name: 'X' }, text: 'дом 100' } });
  const send = () =>
    ctx.handle(new Request('http://x/api/bot/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': WEBHOOK_SECRET }, body }));
  await send();
  await send();
  expect((await get(p.owner, p.base)).facts).toHaveLength(1);
});
