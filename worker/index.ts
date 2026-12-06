// Единственное место, которое знает о Cloudflare.
import type { ExecutionContext, Fetcher } from '@cloudflare/workers-types';
import { telegramSender } from '../server/bot';
import { telegramBotApi } from '../server/botApi';
import { makeHandler } from '../server/handler';
import { runExpiryWarnings } from '../server/expiry';
import { runOverspend } from '../server/overspend';
import { runReminders } from '../server/reminders';
import { withPg } from '../server/sql.pg';

export interface Env {
  ASSETS: Fetcher;
  BOT_TOKEN: string;
  DATABASE_URL: string;
  /** Имя бота без @ (переменная в wrangler.jsonc). */
  BOT_USERNAME: string;
  /** Секрет вебхука бота (wrangler secret put WEBHOOK_SECRET). */
  WEBHOOK_SECRET: string;
  /** Номера Telegram администраторов через запятую (vars в wrangler.jsonc). */
  ADMIN_IDS: string;
  /** Контакт для вопросов об оплате (vars в wrangler.jsonc), например @имя. */
  SUPPORT_CONTACT?: string;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (!new URL(req.url).pathname.startsWith('/api/')) return (await env.ASSETS.fetch(req as never)) as unknown as Response;
    const handle = makeHandler({
      withSql: (fn) => withPg(env.DATABASE_URL, fn),
      botToken: env.BOT_TOKEN,
      botUsername: env.BOT_USERNAME,
      now: () => Math.floor(Date.now() / 1000),
      bot: telegramBotApi(env.BOT_TOKEN),
      webhookSecret: env.WEBHOOK_SECRET ?? '',
      support: env.SUPPORT_CONTACT ?? '',
      adminIds: (env.ADMIN_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    });
    return handle(req);
  },

  /** Рассылка напоминаний: расписание в wrangler.jsonc (каждые 10 минут). В журнал — только счётчики. */
  async scheduled(_event: unknown, env: Env, ctx: ExecutionContext): Promise<void> {
    const deps = {
      withSql: <T>(fn: (sql: Parameters<Parameters<typeof withPg>[1]>[0]) => Promise<T>) => withPg(env.DATABASE_URL, fn),
      send: telegramSender(env.BOT_TOKEN),
      botUsername: env.BOT_USERNAME,
      now: Math.floor(Date.now() / 1000),
    };
    // Шаги независимы: сбой одного не отменяет остальные.
    const step = async (name: string, fn: () => Promise<unknown>) => {
      try {
        console.log(name, JSON.stringify(await fn()));
      } catch (e) {
        console.error(name, 'не удалось', e instanceof Error ? e.message : 'unknown');
      }
    };
    ctx.waitUntil(
      (async () => {
        await step('reminders', () => runReminders(deps));
        await step('expiry', () => runExpiryWarnings(deps));
        await step('overspend', () => runOverspend(deps));
      })(),
    );
  },
};
