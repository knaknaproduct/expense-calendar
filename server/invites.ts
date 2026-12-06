// Приглашения по ссылке (описание, 5.1, 6.4): в базе только хеш кода, использование одноразовое.
import { LIMITS } from '../shared/limits';
import { entitlements } from './entitlements';
import { visibleTo } from './hidden';
import { body, HttpError, UUID } from './http';
import type { Sql } from './sql';
import { requireMember, type Ctx } from './state';

const DAYS = 3;
const CODE = /^[A-Za-z0-9_-]{1,64}$/;
const GONE = {
  used: 'Эту ссылку уже использовали. Попросите новую.',
  expired: 'Срок ссылки истёк. Попросите новую.',
  revoked: 'Ссылку отозвали. Попросите новую.',
} as const;
const notFound = () => new HttpError(404, 'Ссылка не найдена. Попросите новую.');

const plural = (n: number, one: string, few: string, many: string) =>
  n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many;
export const fullText = (n: number) => `В календаре уже ${n} ${plural(n, 'участник', 'участника', 'участников')}`;

async function hash(code: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function newCode(): string {
  const b = crypto.getRandomValues(new Uint8Array(16)); // 128 бит
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function requireOwner(ctx: Ctx, cal: string) {
  if ((await requireMember(ctx.sql, ctx.userId, cal)) !== 'owner') throw new HttpError(403, 'Приглашать может только владелец');
}
const memberCount = async (sql: Sql, cal: string) =>
  (await sql.query<{ n: number }>('select count(*)::int as n from members where calendar_id = $1', [cal]))[0].n;

export async function createInvite(ctx: Ctx, cal: string, req: Request, botUsername: string) {
  await requireOwner(ctx, cal);
  const ids = (await body(req)).hiddenExpenseIds ?? [];
  if (!Array.isArray(ids) || ids.length > 500 || ids.some((x) => typeof x !== 'string' || !UUID.test(x))) throw new HttpError(400, 'Список записей для скрытия');
  const unique = [...new Set((ids as string[]).map((x) => x.toLowerCase()))];
  const code = newCode();
  const expires = new Date((ctx.now + DAYS * 86400) * 1000);
  const id = await ctx.sql.tx(async (tx) => {
    await tx.query('select 1 from calendars where id = $1 for update', [cal]);
    const limit = (await entitlements(tx, cal, ctx.now)).members;
    if ((await memberCount(tx, cal)) >= limit) throw new HttpError(409, fullText(limit));
    if (unique.length) {
      const seen = await tx.query(`select 1 from expenses e where e.calendar_id = $1 and e.id = any($2::uuid[]) and ${visibleTo('e', '$3')}`, [cal, unique, ctx.userId]);
      if (seen.length !== unique.length) throw new HttpError(400, 'Записи для скрытия не найдены');
    }
    const [row] = await tx.query<{ id: string }>(
      'insert into invites (calendar_id, code_hash, created_by, created_at, expires_at) values ($1, $2, $3, to_timestamp($4), $5) returning id',
      [cal, await hash(code), ctx.userId, ctx.now, expires.toISOString()],
    );
    if (unique.length) await tx.query('insert into invite_hidden (invite_id, expense_id) select $1, unnest($2::uuid[])', [row.id, unique]);
    return row.id;
  });
  return { id, link: `https://t.me/${botUsername}?startapp=inv_${code}`, expiresAt: expires.toISOString() };
}

export async function listInvites(ctx: Ctx, cal: string) {
  await requireOwner(ctx, cal);
  const rows = await ctx.sql.query<{ id: string; created_at: unknown; expires_at: unknown }>(
    `select id, created_at, expires_at from invites
      where calendar_id = $1 and used_by is null and revoked_at is null and expires_at > to_timestamp($2) order by created_at`,
    [cal, ctx.now],
  );
  return rows.map((r) => ({ id: r.id, createdAt: new Date(r.created_at as string).toISOString(), expiresAt: new Date(r.expires_at as string).toISOString() }));
}

export async function revokeInvite(ctx: Ctx, cal: string, id: string): Promise<void> {
  await requireOwner(ctx, cal);
  if (!UUID.test(id)) throw new HttpError(404, 'Не найдено');
  await ctx.sql.query('update invites set revoked_at = to_timestamp($3) where id = $1 and calendar_id = $2 and revoked_at is null', [id, cal, ctx.now]);
}

type InviteRow = { id: string; calendar_id: string; used_by: string | null; revoked_at: unknown; expires_at: unknown; created_by: string | null };

async function find(sql: Sql, code: string, forUpdate: boolean): Promise<InviteRow> {
  if (!CODE.test(code)) throw notFound();
  const [row] = await sql.query<InviteRow>(
    `select id, calendar_id, used_by, revoked_at, expires_at, created_by from invites where code_hash = $1${forUpdate ? ' for update' : ''}`,
    [await hash(code)],
  );
  if (!row) throw notFound();
  return row;
}
const isMember = async (sql: Sql, cal: string, user: string) =>
  (await sql.query('select 1 from members where calendar_id = $1 and user_id = $2', [cal, user])).length > 0;

function checkUsable(row: InviteRow, nowSec: number) {
  if (row.revoked_at !== null) throw new HttpError(410, GONE.revoked);
  if (row.used_by !== null) throw new HttpError(410, GONE.used);
  if (new Date(row.expires_at as string).getTime() <= nowSec * 1000) throw new HttpError(410, GONE.expired);
}

export async function previewInvite(ctx: Ctx, code: string) {
  const row = await find(ctx.sql, code, false);
  const alreadyMember = await isMember(ctx.sql, row.calendar_id, ctx.userId);
  if (!alreadyMember) checkUsable(row, ctx.now);
  const [info] = await ctx.sql.query<{ name: string; inviter: string | null }>(
    'select c.name, u.name as inviter from calendars c left join users u on u.id = $2 where c.id = $1',
    [row.calendar_id, row.created_by],
  );
  return { calendarId: row.calendar_id, calendarName: info.name, inviterName: info.inviter ?? '', alreadyMember };
}

export async function acceptInvite(ctx: Ctx, code: string): Promise<{ calendarId: string }> {
  return ctx.sql.tx(async (tx) => {
    const row = await find(tx, code, true); // одновременные вступления ждут друг друга здесь
    const cal = row.calendar_id;
    if (await isMember(tx, cal, ctx.userId)) return { calendarId: cal };
    checkUsable(row, ctx.now);
    await tx.query('select 1 from calendars where id = $1 for update', [cal]);
    const limit = (await entitlements(tx, cal, ctx.now)).members;
    if ((await memberCount(tx, cal)) >= limit) throw new HttpError(409, fullText(limit));
    const [mine] = await tx.query<{ n: number }>('select count(*)::int as n from members where user_id = $1', [ctx.userId]);
    if (mine.n >= LIMITS.calendars) throw new HttpError(409, `Календарей не больше ${LIMITS.calendars}`);
    await tx.query("insert into members (calendar_id, user_id, role, joined_at) values ($1, $2, 'editor', clock_timestamp())", [cal, ctx.userId]);
    // Скрыть отмеченные записи раньше, чем человек впервые откроет календарь.
    await tx.query('insert into expense_hidden (expense_id, user_id) select expense_id, $2 from invite_hidden where invite_id = $1 on conflict do nothing', [row.id, ctx.userId]);
    await tx.query('update invites set used_by = $2, used_at = to_timestamp($3) where id = $1', [row.id, ctx.userId, ctx.now]);
    return { calendarId: cal };
  });
}
