// Единственное место, которое знает о Cloudflare.
import type { Fetcher } from '@cloudflare/workers-types';
import { makeHandler } from '../server/handler';
import { withPg } from '../server/sql.pg';

export interface Env {
  ASSETS: Fetcher;
  BOT_TOKEN: string;
  DATABASE_URL: string;
  /** Имя бота без @ (переменная в wrangler.jsonc). */
  BOT_USERNAME: string;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (!new URL(req.url).pathname.startsWith('/api/')) return (await env.ASSETS.fetch(req as never)) as unknown as Response;
    const handle = makeHandler({
      withSql: (fn) => withPg(env.DATABASE_URL, fn),
      botToken: env.BOT_TOKEN,
      botUsername: env.BOT_USERNAME,
      now: () => Math.floor(Date.now() / 1000),
    });
    return handle(req);
  },
};
