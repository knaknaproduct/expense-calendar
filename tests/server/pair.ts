// Календарь владельца со вторым участником (добавлен прямо в базу) — для серверных тестов.
import type { CalendarState } from '../../shared/types';
import type { Call, setup } from './setup';

type Ctx = Awaited<ReturnType<typeof setup>>;
let nextUser = 7000;

export const userIdOf = async (ctx: Ctx, tgId: number) =>
  (await ctx.db.query<{ user_id: string }>("select user_id from user_logins where provider = 'telegram' and external_id = $1", [String(tgId)]))[0].user_id;

export async function pair(ctx: Ctx, opts: { tz?: string; allowsWrite?: boolean } = {}) {
  const ownerTg = ++nextUser;
  const memberTg = ++nextUser;
  const owner = ctx.as(ownerTg, opts);
  const member = ctx.as(memberTg, opts);
  const cal = (await owner('GET', '/api/me')).data.calendars[0].id as string;
  await member('GET', '/api/me');
  const ownerId = await userIdOf(ctx, ownerTg);
  const memberId = await userIdOf(ctx, memberTg);
  await ctx.db.query("insert into members (calendar_id, user_id, role) values ($1, $2, 'editor')", [cal, memberId]);
  const s: CalendarState = (await owner('GET', `/api/calendars/${cal}`)).data;
  const [gifts, credits, home] = s.categories.map((c) => c.id);
  return { owner, member, ownerTg, memberTg, ownerId, memberId, cal, base: `/api/calendars/${cal}`, gifts, credits, home };
}
export type Pair = Awaited<ReturnType<typeof pair>>;

export const payment = (p: Pair, over: Record<string, unknown> = {}) => ({
  id: crypto.randomUUID(), kind: 'payment', categoryId: p.home, personId: null, title: 'Коммуналка',
  firstMonth: '2026-12', day: 10, every: 1, lastMonth: null, remindDays: [3], amount: 8000, ...over,
});
export const get = async (c: Call, base: string): Promise<CalendarState> => (await c('GET', base)).data;
