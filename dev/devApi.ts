// Только для `npm run dev`: API на PostgreSQL в памяти и тестовая подпись initData,
// чтобы приложение работало в обычном браузере без сервера и Telegram. Данные живут до перезапуска.
// В production-сборку не попадает (apply: 'serve').
import { createHmac } from 'node:crypto';
import type { Plugin } from 'vite';
import type { BotApi } from '../server/botApi';
import { makeHandler } from '../server/handler';
import { runExpiryWarnings } from '../server/expiry';
import { runOverspend } from '../server/overspend';
import { runReminders } from '../server/reminders';
import { pgliteSql } from '../server/sql.pglite';

const DEV_TOKEN = 'dev:local-only-token';

/** Bot API для `npm run dev`: ничего не отправляет, только печатает в консоль. Оплату вне Telegram не открыть. */
const devBot: BotApi = {
  createInvoiceLink: async (p) => (console.log('[bot] счёт', p.title, p.stars), 'https://t.me/$dev-invoice'),
  answerPreCheckout: async () => undefined,
  cancelSubscription: async (u, c) => void console.log('[bot] отмена автопродления', u, c),
  refund: async (u, c) => void console.log('[bot] возврат', u, c),
  sendMessage: async (chatId, text) => (console.log(`[bot] → ${chatId}\n${text}`), 'ok'),
  sendDocument: async (chatId, fileName, content) => (console.log(`[bot] файл → ${chatId}: ${fileName}, ${content.length} символов`), 'ok'),
};

function devInitData(): string {
  const params: Record<string, string> = {
    auth_date: String(Math.floor(Date.now() / 1000)),
    user: JSON.stringify({ id: 1, first_name: 'Dev', allows_write_to_pm: true }),
  };
  const dataCheck = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(DEV_TOKEN).digest();
  const hash = createHmac('sha256', secret).update(dataCheck).digest('hex');
  return new URLSearchParams({ ...params, hash }).toString();
}

export function devApi(): Plugin {
  // База создаётся при первом запросе, а не при сборке и тестах.
  let db: ReturnType<typeof pgliteSql> | undefined;
  const withSql = async <T>(fn: (sql: Awaited<ReturnType<typeof pgliteSql>>) => Promise<T>) => fn(await (db ??= pgliteSql()));
  const handle = makeHandler({
    withSql,
    botToken: DEV_TOKEN,
    botUsername: 'dev_bot',
    now: () => Math.floor(Date.now() / 1000),
    bot: devBot,
    webhookSecret: '',
    adminIds: [],
  });
  return {
    name: 'dev-api',
    apply: 'serve',
    config: () => ({ define: { 'import.meta.env.VITE_DEV_INIT_DATA': JSON.stringify(devInitData()) } }),
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.url === '/__dev/reminders' && req.method === 'POST') {
          // Рассылка «сейчас»: вместо Telegram текст печатается в консоль сервера разработки.
          const run = {
            withSql,
            send: async (chatId: number, text: string, url: string) => (console.log(`[reminders] → ${chatId} (${url})\n${text}`), 'ok' as const),
            botUsername: 'dev_bot',
            now: Math.floor(Date.now() / 1000),
          };
          const result = { ...(await runReminders(run)), expiry: (await runExpiryWarnings(run)).sent, overspend: (await runOverspend(run)).sent };
          res.setHeader('content-type', 'application/json');
          return res.end(JSON.stringify(result));
        }
        if (!req.url?.startsWith('/api/')) return next();
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(c as Buffer);
        const body = chunks.length ? Buffer.concat(chunks) : undefined;
        const response = await handle(
          new Request(`http://localhost${req.url}`, {
            method: req.method,
            headers: req.headers as Record<string, string>,
            body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
          }),
        );
        res.statusCode = response.status;
        response.headers.forEach((v, k) => res.setHeader(k, v));
        res.end(Buffer.from(await response.arrayBuffer()));
      });
    },
  };
}
