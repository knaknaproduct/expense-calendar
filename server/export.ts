// Выгрузка записанных трат в CSV (платная версия): бот присылает файл в личный чат.
// Разделитель «;» и BOM — так файл открывается в Excel с русскими настройками.
import { HttpError } from './http';
import type { BotApi } from './botApi';
import { entitlements } from './entitlements';
import { today } from './facts';
import { requireMember, type Ctx } from './state';

/** Ячейка CSV: кавычки при необходимости; формулы обезврежены апострофом. */
function cell(v: string | number): string {
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function postExport(ctx: Ctx, cal: string, bot: BotApi): Promise<{ sent: true }> {
  await requireMember(ctx.sql, ctx.userId, cal);
  if (!(await entitlements(ctx.sql, cal, ctx.now)).paid.includes('facts')) throw new HttpError(403, 'Доступно в платной версии');
  const [me] = await ctx.sql.query<{ chat: string; bot_allowed: boolean }>(
    "select l.external_id as chat, u.bot_allowed from users u join user_logins l on l.user_id = u.id and l.provider = 'telegram' where u.id = $1",
    [ctx.userId],
  );
  const noBot = () => new HttpError(409, 'Разрешите боту писать вам: Настройки → Напоминания');
  if (!me?.bot_allowed) throw noBot();
  const rows = await ctx.sql.query<{ date: string; category: string; amount: number; comment: string; who: string | null }>(
    `select to_char(f.date, 'YYYY-MM-DD') as date, c.name as category, f.amount, f.comment, u.name as who
       from facts f join categories c on c.id = f.category_id left join users u on u.id = f.created_by
      where f.calendar_id = $1 order by f.date, f.created_at, f.id`,
    [cal],
  );
  if (!rows.length) throw new HttpError(409, 'Записей пока нет');
  const lines = [['Дата', 'Категория', 'Сумма', 'Комментарий', 'Кто записал'], ...rows.map((r) => [r.date, r.category, r.amount, r.comment, r.who ?? ''])];
  const csv = '﻿' + lines.map((l) => l.map(cell).join(';')).join('\r\n') + '\r\n';
  const [c] = await ctx.sql.query<{ name: string }>('select name from calendars where id = $1', [cal]);
  const res = await bot.sendDocument(Number(me.chat), `zapisi-${await today(ctx.sql, ctx)}.csv`, csv, `Записи календаря «${c.name}»`);
  if (res === 'blocked') {
    await ctx.sql.query('update users set bot_allowed = false where id = $1', [ctx.userId]);
    throw noBot();
  }
  return { sent: true };
}
