// Запись траты сообщением боту: «продукты 1200 рынок» (платная версия).
// Календарь — первый платный календарь человека; дата — сегодня по его поясу.
import { money } from '../shared/money';
import type { BotApi } from './botApi';
import { entitlements } from './entitlements';
import { HttpError } from './http';
import { input, insertFact, today } from './facts';
import type { Sql } from './sql';

export type QuickFact = { query: string; amount: number; comment: string };

/** «категория сумма [комментарий]» или «сумма категория [комментарий]»; null — не похоже на трату. */
export function parseQuickFact(text: string): QuickFact | null {
  const m = /^(.*?)(?:^|\s)(\d{1,10})\s*(?:₽|р\.?|руб\.?)?(?=\s|$)(.*)$/i.exec(text.trim());
  if (!m) return null;
  const before = m[1].trim();
  const after = m[3].trim();
  const amount = Number(m[2]);
  if (before) return { query: before, amount, comment: after };
  const [first, ...rest] = after.split(/\s+/);
  return first ? { query: first, amount, comment: rest.join(' ') } : null;
}

/** Номер записи из номера сообщения: повтор того же обновления не создаст вторую запись. */
async function idOf(chat: number, messageId: number): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`quickfact:${chat}:${messageId}`)));
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = [...h.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

function findCategory(cats: { id: string; name: string }[], query: string) {
  const q = query.toLowerCase();
  const exact = cats.filter((c) => c.name.toLowerCase() === q);
  if (exact.length === 1) return exact[0];
  const starts = cats.filter((c) => c.name.toLowerCase().startsWith(q));
  if (starts.length === 1) return starts[0];
  if (q.length < 3) return null;
  const words = cats.filter((c) => c.name.toLowerCase().split(/[\s,]+/).some((w) => w.startsWith(q)));
  return words.length === 1 ? words[0] : null;
}

/** Ответ бота на текст от знакомого человека; null — молчать. */
export async function quickFact(
  sql: Sql,
  deps: { bot: BotApi; botUsername: string; now: number },
  user: string,
  chat: number,
  messageId: number,
  text: string,
): Promise<void> {
  const say = (t: string) => deps.bot.sendMessage(chat, t, `https://t.me/${deps.botUsername}?startapp`);
  const parsed = parseQuickFact(text);
  if (!parsed) return void (await say('Чтобы записать трату, напишите, например: продукты 1200 рынок'));
  const cals = await sql.query<{ id: string; name: string }>(
    'select c.id, c.name from members m join calendars c on c.id = m.calendar_id where m.user_id = $1 order by m.joined_at, c.id',
    [user],
  );
  const ctx = { sql, userId: user, now: deps.now };
  let cal: { id: string; name: string } | undefined;
  for (const c of cals) if ((await entitlements(sql, c.id, deps.now)).paid.includes('facts')) (cal ??= c);
  if (!cal) return void (await say('Записывать траты сообщением можно в платной версии.'));
  const cats = await sql.query<{ id: string; name: string }>('select id, name from categories where calendar_id = $1 order by sort, name', [cal.id]);
  const cat = findCategory(cats, parsed.query);
  if (!cat) return void (await say(`Не нашёл категорию «${parsed.query}». Есть: ${cats.map((c) => c.name).join(', ')}.`));
  try {
    const f = await input(ctx, cal.id, { categoryId: cat.id, date: await today(sql, ctx), amount: parsed.amount, comment: parsed.comment.slice(0, 200) });
    await insertFact(ctx, cal.id, await idOf(chat, messageId), f);
    const [{ currency }] = await sql.query<{ currency: Parameters<typeof money>[1] }>('select currency from calendars where id = $1', [cal.id]);
    await say(`Записано в «${cal.name}»: ${cat.name} · ${money(f.amount, currency)}${f.comment ? ` · ${f.comment}` : ''}`);
  } catch (e) {
    if (e instanceof HttpError && e.status < 500) return void (await say(e.message));
    throw e;
  }
}
