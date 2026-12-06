// Предупреждение за 3 дня до конца платного или пробного срока (описание, 5.13), если автопродление не включено.
import { localClock } from '../shared/days';
import { renewingSubscription } from './billing';
import type { Send } from './bot';
import type { Deps } from './handler';
import { dayLabel } from './reminders';

const DAY = 86400;

export async function runExpiryWarnings(deps: { withSql: Deps['withSql']; send: Send; botUsername: string; now: number }): Promise<{ sent: number }> {
  let sent = 0;
  await deps.withSql(async (sql) => {
    const rows = await sql.query<{ id: string; name: string; ends: unknown; trial: boolean; paid_by: string | null }>(
      `select id, name, greatest(paid_until, trial_until) as ends,
              (trial_until is not null and (paid_until is null or trial_until > paid_until)) as trial, paid_by
         from calendars
        where greatest(paid_until, trial_until) > to_timestamp($1)
          and greatest(paid_until, trial_until) <= to_timestamp($1 + ${3 * DAY})
          and expiry_warned_until is distinct from greatest(paid_until, trial_until)
        order by id`,
      [deps.now],
    );
    for (const c of rows) {
      if (!c.trial && (await renewingSubscription(sql, c.id, deps.now))) continue;
      // Плательщик, если он ещё в календаре; иначе (и для пробного) — владелец.
      const [to] = await sql.query<{ user_id: string; chat: string; timezone: string | null; bot_allowed: boolean }>(
        `select m.user_id, l.external_id as chat, u.timezone, u.bot_allowed
           from members m join users u on u.id = m.user_id
           join user_logins l on l.user_id = m.user_id and l.provider = 'telegram'
          where m.calendar_id = $1 and (m.user_id = $2 or m.role = 'owner')
          order by (m.user_id = $2) desc limit 1`,
        [c.id, c.trial ? null : c.paid_by],
      );
      const ends = new Date(c.ends as string);
      const mark = () => sql.query('update calendars set expiry_warned_until = $2 where id = $1', [c.id, ends.toISOString()]);
      if (!to || !to.bot_allowed) continue;
      const day = localClock(to.timezone ?? 'UTC', ends)?.day ?? ends.toISOString().slice(0, 10);
      const what = c.trial ? 'Пробный период' : 'Платная версия';
      const text = `${what} календаря «${c.name}» закончится ${dayLabel(day)}. Продлить: Настройки → Платная версия.`;
      try {
        const r = await deps.send(Number(to.chat), text, `https://t.me/${deps.botUsername}?startapp`);
        if (r === 'blocked') await sql.query('update users set bot_allowed = false where id = $1', [to.user_id]);
        else sent++;
        await mark();
      } catch (e) {
        console.error('expiry: отправка не удалась', c.id, e instanceof Error ? e.message : 'unknown');
      }
    }
  });
  return { sent };
}
