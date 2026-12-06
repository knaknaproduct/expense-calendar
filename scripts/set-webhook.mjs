// Подключает вебхук бота: Telegram будет присылать оплаты и сообщения на <адрес>/api/bot/webhook.
// Токен и секрет вводятся в терминале и никуда не записываются. Запуск: npm run set-webhook
import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline/promises';

/** Вопрос со скрытым вводом (для токена и секрета). */
function askHidden(question) {
  return new Promise((resolve) => {
    stdout.write(question);
    let value = '';
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const onData = (ch) => {
      if (ch === '\r' || ch === '\n') {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.off('data', onData);
        stdout.write('\n');
        resolve(value.trim());
      } else if (ch === '\u0003') {
        process.exit(1);
      } else if (ch === '\u007f') {
        value = value.slice(0, -1);
      } else {
        value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

const rl = createInterface({ input: stdin, output: stdout });
const app = (await rl.question('Адрес приложения (https://…workers.dev): ')).trim().replace(/\/+$/, '');
rl.close();
const token = await askHidden('Токен бота (не отображается): ');
const secret = await askHidden('WEBHOOK_SECRET (тот же, что в wrangler secret put): ');

if (!/^https:\/\//.test(app) || !token || !/^[A-Za-z0-9_-]{1,256}$/.test(secret)) {
  console.error('Нужны адрес https://…, токен и секрет из латинских букв, цифр, _ и -.');
  process.exit(1);
}
const res = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ url: `${app}/api/bot/webhook`, secret_token: secret, allowed_updates: ['message', 'pre_checkout_query', 'subscription'] }),
});
const j = await res.json().catch(() => null);
if (j?.ok) console.log('Готово: вебхук подключён.');
else {
  console.error(`Не получилось: ${j?.description ?? res.status}`);
  process.exit(1);
}
