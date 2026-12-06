import { verifyInitData } from './auth';
import { HttpError, json, routeOf } from './http';
import type { Sql } from './sql';
import { ensureUser, listCalendars, loadState, type Ctx } from './state';

export type Deps = {
  /** Даёт доступ к базе на время одного запроса. */
  withSql: <T>(fn: (sql: Sql) => Promise<T>) => Promise<T>;
  botToken: string;
  /** Текущее время, секунды. */
  now: () => number;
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

async function route(ctx: Ctx, req: Request, r: string[]): Promise<Response> {
  const { sql, userId } = ctx;
  if (req.method === 'GET' && r.length === 1 && r[0] === 'me') {
    const [user] = await sql.query<{ name: string }>('select name from users where id = $1', [userId]);
    return json(200, { name: user.name, calendars: await listCalendars(sql, userId) });
  }
  if (r[0] === 'calendars' && r.length === 2 && req.method === 'GET') return json(200, await loadState(sql, userId, r[1]));
  throw new HttpError(404, 'Не найдено');
}

export function makeHandler(deps: Deps): (req: Request) => Promise<Response> {
  return async (req) => {
    try {
      const path = routeOf(req).join('/');
      if (req.method === 'GET' && path === 'health') return await health(deps);

      const tg = await verifyInitData(req.headers.get('x-init-data') ?? '', deps.botToken, deps.now());
      if (!tg) throw new HttpError(401, 'Нет авторизации');
      return await deps.withSql(async (sql) => {
        const ctx: Ctx = { sql, userId: await ensureUser(sql, tg), now: deps.now() };
        return route(ctx, req, routeOf(req));
      });
    } catch (e) {
      if (e instanceof HttpError) return json(e.status, { error: e.message });
      console.error(e);
      return json(500, { error: 'Внутренняя ошибка' });
    }
  };
}
