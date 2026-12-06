// Сообщение о перерасходе (платная версия): категория месяца ушла за план. Одно на человека, категорию и месяц.
// План считается так, как его видит получатель: скрытые от него траты не учитываются.
import { localClock } from '../shared/days';
import { planVsFact } from '../shared/facts';
import { money } from '../shared/money';
import { monthPrep } from '../src/lib/format';
import type { Send } from './bot';
import type { Deps } from './handler';
import { loadState } from './state';

const DAY = 86400;

export async function runOverspend(deps: { withSql: Deps['withSql']; send: Send; botUsername: string; now: number }): Promise<{ sent: number }> {
  let sent = 0;
  await deps.withSql(async (sql) => {
    // Платные календари, где за последние двое суток что-то записали.
    const cals = await sql.query<{ id: string }>(
      `select c.id from calendars c
        where greatest(c.paid_until, c.trial_until) > to_timestamp($1)
          and exists (select 1 from facts f where f.calendar_id = c.id and f.created_at > to_timestamp($1 - ${2 * DAY}))
        order by c.id`,
      [deps.now],
    );
    for (const { id: cal } of cals) {
      const people = await sql.query<{ user_id: string; chat: string; timezone: string | null }>(
        `select m.user_id, l.external_id as chat, u.timezone
           from members m join users u on u.id = m.user_id
           join user_logins l on l.user_id = m.user_id and l.provider = 'telegram'
          where m.calendar_id = $1 and m.reminders and u.bot_allowed
          order by m.joined_at, m.user_id`,
        [cal],
      );
      for (const p of people) {
        const today = localClock(p.timezone ?? 'UTC', new Date(deps.now * 1000))?.day ?? new Date(deps.now * 1000).toISOString().slice(0, 10);
        const month = today.slice(0, 7);
        const s = await loadState(sql, p.user_id, cal, deps.now);
        const over = planVsFact(s, month).filter((r) => r.plan > 0 && r.over > 0);
        const claimed: typeof over = [];
        for (const r of over) {
          const won = await sql.query(
            'insert into overspend_sent (calendar_id, user_id, category_id, month) values ($1, $2, $3, $4) on conflict do nothing returning 1',
            [cal, p.user_id, r.categoryId, month],
          );
          if (won.length) claimed.push(r);
        }
        if (!claimed.length) continue;
        const list = claimed.map((r) => `${s.categories.find((c) => c.id === r.categoryId)?.name ?? 'Категория'} — на ${money(r.over, s.currency)}`).join('; ');
        const text = `Календарь «${s.name}»: в ${monthPrep(month)} траты превысили план. ${list}.`;
        try {
          const res = await deps.send(Number(p.chat), text, `https://t.me/${deps.botUsername}?startapp`);
          if (res === 'blocked') await sql.query('update users set bot_allowed = false where id = $1', [p.user_id]);
          else sent++;
        } catch (e) {
          console.error('overspend: отправка не удалась', cal, e instanceof Error ? e.message : 'unknown');
        }
      }
    }
  });
  return { sent };
}
