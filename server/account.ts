// Согласие и «Удалить мои данные» (описание, 5.10, 5.12).
import { cancelRenewal, renewingSubscription } from './billing';
import type { BotApi } from './botApi';
import { body } from './http';
import { profile } from './reminderSettings';
import type { Ctx } from './state';
import { int } from './validate';

export async function postConsent(ctx: Ctx, req: Request) {
  const version = int((await body(req)).version, 'Версия согласия', 1, 1000);
  await ctx.sql.query('update users set consent_at = to_timestamp($2), consent_version = $3 where id = $1', [ctx.userId, ctx.now, version]);
  return profile(ctx.sql, ctx.userId);
}

/**
 * Удаляет профиль и настройки. Календари, где человек один, удаляются целиком; в общих он исчезает из участников,
 * записи остаются без автора, права владельца переходят самому давнему участнику. Его автопродления отменяются
 * (платежи остаются для учёта и возвратов, без ссылки на пользователя).
 */
export async function deleteMe(ctx: Ctx, bot: BotApi): Promise<void> {
  const cals = await ctx.sql.query<{ calendar_id: string; n: number }>(
    `select m.calendar_id, (select count(*)::int from members x where x.calendar_id = m.calendar_id) as n
       from members m where m.user_id = $1`,
    [ctx.userId],
  );
  for (const c of cals) {
    const sub = await renewingSubscription(ctx.sql, c.calendar_id, ctx.now);
    if (sub && (c.n === 1 || sub.payerId === ctx.userId)) await cancelRenewal(ctx.sql, bot, c.calendar_id, ctx.now);
  }
  await ctx.sql.tx(async (tx) => {
    await tx.query('select 1 from users where id = $1 for update', [ctx.userId]);
    const mine = await tx.query<{ calendar_id: string; role: string }>(
      'select calendar_id, role from members where user_id = $1 order by calendar_id for update',
      [ctx.userId],
    );
    for (const m of mine) {
      const [next] = await tx.query<{ user_id: string }>(
        'select user_id from members where calendar_id = $1 and user_id <> $2 order by joined_at, user_id limit 1',
        [m.calendar_id, ctx.userId],
      );
      if (!next) {
        await tx.query('delete from calendars where id = $1', [m.calendar_id]);
        continue;
      }
      await tx.query('delete from members where calendar_id = $1 and user_id = $2', [m.calendar_id, ctx.userId]);
      if (m.role === 'owner') await tx.query("update members set role = 'owner' where calendar_id = $1 and user_id = $2", [m.calendar_id, next.user_id]);
    }
    await tx.query('delete from users where id = $1', [ctx.userId]);
  });
}
