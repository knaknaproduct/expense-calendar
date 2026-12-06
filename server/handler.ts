import { verifyInitData } from './auth';
import { getBilling, postCancel, postInvoice, postTrial } from './billing';
import type { BotApi } from './botApi';
import { handleUpdate } from './webhook';
import { HttpError, json, routeOf } from './http';
import type { Sql } from './sql';
import { createExpense, deleteExpense, patchExpense, putHidden, setPaid } from './expenses';
import { deleteMe, postConsent } from './account';
import { postExport } from './export';
import { createFact, deleteFact, patchFact } from './facts';
import { acceptInvite, createInvite, listInvites, previewInvite, revokeInvite } from './invites';
import { deleteCalendar, deleteMember, postCalendar, putOwner } from './members';
import { categoriesRoute, patchCalendar, peopleRoute, putSavings } from './lists';
import { patchMe, profile, putReminders } from './reminderSettings';
import { ensureUser, loadState, type Ctx } from './state';

export type Deps = {
  /** Даёт доступ к базе на время одного запроса. */
  withSql: <T>(fn: (sql: Sql) => Promise<T>) => Promise<T>;
  botToken: string;
  /** Имя бота без @, для ссылок t.me. */
  botUsername: string;
  /** Текущее время, секунды. */
  now: () => number;
  bot: BotApi;
  /** Секрет вебхука (заголовок X-Telegram-Bot-Api-Secret-Token); пустой — вебхук закрыт. */
  webhookSecret: string;
  /** Номера Telegram, которым доступна команда /refund. */
  adminIds: string[];
  /** Контакт для вопросов об оплате (/paysupport), например @имя. */
  support?: string;
};

async function health(deps: Deps): Promise<Response> {
  try {
    await deps.withSql((sql) => sql.query('select 1'));
    return json(200, { ok: true, db: true });
  } catch (e) {
    console.error('health: база недоступна', e);
    return json(503, { ok: false, db: false });
  }
}

function sameSecret(a: string, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function webhook(req: Request, deps: Deps): Promise<Response> {
  if (!sameSecret(deps.webhookSecret, req.headers.get('x-telegram-bot-api-secret-token') ?? '')) return json(401, { error: 'Нет авторизации' });
  const update = await req.json().catch(() => null);
  if (!update || typeof update !== 'object') return json(200, {});
  try {
    await deps.withSql((sql) => handleUpdate(sql, { bot: deps.bot, botUsername: deps.botUsername, adminIds: deps.adminIds, support: deps.support ?? '', now: deps.now() }, update));
    return json(200, {});
  } catch (e) {
    console.error('webhook: ошибка, Telegram повторит', e instanceof Error ? e.message : 'unknown');
    return json(500, { error: 'Внутренняя ошибка' });
  }
}

async function route(ctx: Ctx, req: Request, r: string[], deps: Deps): Promise<Response> {
  const { sql, userId } = ctx;
  if (r.length === 1 && r[0] === 'me' && req.method === 'GET') return json(200, await profile(sql, userId));
  if (r.length === 1 && r[0] === 'me' && req.method === 'PATCH') return json(200, await patchMe(ctx, req));
  if (r.length === 1 && r[0] === 'me' && req.method === 'DELETE') return (await deleteMe(ctx, deps.bot), new Response(null, { status: 204 }));
  if (r.length === 2 && r[0] === 'me' && r[1] === 'consent' && req.method === 'POST') return json(200, await postConsent(ctx, req));
  if (r[0] === 'invites' && r.length === 2 && req.method === 'GET') return json(200, await previewInvite(ctx, r[1]));
  if (r[0] === 'invites' && r.length === 3 && r[2] === 'accept' && req.method === 'POST') return json(200, await acceptInvite(ctx, r[1]));
  if (r[0] === 'calendars' && r[2] === 'invites') {
    if (r.length === 3 && req.method === 'POST') return json(201, await createInvite(ctx, r[1], req, deps.botUsername));
    if (r.length === 3 && req.method === 'GET') return json(200, await listInvites(ctx, r[1]));
    if (r.length === 4 && req.method === 'DELETE') return (await revokeInvite(ctx, r[1], r[3]), new Response(null, { status: 204 }));
  }
  if (r[0] === 'calendars' && r.length === 1 && req.method === 'POST') return json(201, await postCalendar(ctx, req));
  if (r[0] === 'calendars' && r.length === 2 && req.method === 'DELETE') return (await deleteCalendar(ctx, r[1], deps.bot), new Response(null, { status: 204 }));
  if (r[0] === 'calendars' && r.length === 4 && r[2] === 'members' && req.method === 'DELETE') {
    const s = await deleteMember(ctx, r[1], r[3], deps.bot);
    return s ? json(200, s) : new Response(null, { status: 204 });
  }
  if (r[0] === 'calendars' && r.length === 3 && r[2] === 'owner' && req.method === 'PUT') return json(200, await putOwner(ctx, r[1], req));
  if (r[0] === 'calendars' && r.length >= 2) {
    const [, cal, part, id, sub, m, last] = r;
    const m_ = req.method;
    if (r.length === 2 && m_ === 'GET') return json(200, await loadState(sql, userId, cal, ctx.now));
    if (r.length === 2 && m_ === 'PATCH') return json(200, await patchCalendar(ctx, cal, req));
    if (r.length === 3 && part === 'billing' && m_ === 'GET') return json(200, await getBilling(ctx, cal));
    if (r.length === 3 && part === 'trial' && m_ === 'POST') return json(200, await postTrial(ctx, cal));
    if (r.length === 3 && part === 'invoice' && m_ === 'POST') return json(200, await postInvoice(ctx, cal, req, deps.bot));
    if (r.length === 4 && part === 'subscription' && id === 'cancel' && m_ === 'POST') return json(200, await postCancel(ctx, cal, deps.bot));
    if (r.length === 3 && part === 'reminders' && m_ === 'PUT') return json(200, await putReminders(ctx, cal, req));
    if (r.length === 3 && part === 'savings' && m_ === 'PUT') return json(200, await putSavings(ctx, cal, req));
    if (part === 'categories' && r.length <= 4) return json(200, await categoriesRoute(ctx, cal, req, id));
    if (part === 'people' && r.length <= 4) return json(200, await peopleRoute(ctx, cal, req, id));
    if (r.length === 3 && part === 'export' && m_ === 'POST') return json(200, await postExport(ctx, cal, deps.bot));
    if (part === 'facts') {
      if (r.length === 3 && m_ === 'POST') return json(200, await createFact(ctx, cal, req));
      if (r.length === 4 && m_ === 'PATCH') return json(200, await patchFact(ctx, cal, id, req));
      if (r.length === 4 && m_ === 'DELETE') return json(200, await deleteFact(ctx, cal, id));
    }
    if (part === 'expenses') {
      if (r.length === 3 && m_ === 'POST') return json(200, await createExpense(ctx, cal, req));
      if (r.length === 4 && m_ === 'PATCH') return json(200, await patchExpense(ctx, cal, id, req));
      if (r.length === 4 && m_ === 'DELETE') return json(200, await deleteExpense(ctx, cal, id, req));
      if (r.length === 5 && sub === 'hidden' && m_ === 'PUT') return json(200, await putHidden(ctx, cal, id, req));
      if (r.length === 7 && sub === 'months' && last === 'paid' && m_ === 'PUT') return json(200, await setPaid(ctx, cal, id, m, req));
    }
  }
  throw new HttpError(404, 'Не найдено');
}

export function makeHandler(deps: Deps): (req: Request) => Promise<Response> {
  return async (req) => {
    try {
      const path = routeOf(req).join('/');
      if (req.method === 'GET' && path === 'health') return await health(deps);
      if (req.method === 'POST' && path === 'bot/webhook') return await webhook(req, deps);

      const tg = await verifyInitData(req.headers.get('x-init-data') ?? '', deps.botToken, deps.now());
      if (!tg) throw new HttpError(401, 'Нет авторизации');
      return await deps.withSql(async (sql) => {
        const ctx: Ctx = { sql, userId: await ensureUser(sql, { ...tg, timeZone: req.headers.get('x-tz') ?? undefined }), now: deps.now() };
        return route(ctx, req, routeOf(req), deps);
      });
    } catch (e) {
      if (e instanceof HttpError) return json(e.status, { error: e.message });
      console.error(e);
      return json(500, { error: 'Внутренняя ошибка' });
    }
  };
}
