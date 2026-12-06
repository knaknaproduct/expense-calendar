// Отправка сообщений ботом через Bot API (по образцу habit-tracker/server/bot.ts).

export type SendResult = 'ok' | 'blocked';
export type Send = (chatId: number, text: string, buttonUrl: string) => Promise<SendResult>;

/**
 * Сообщение с кнопкой-ссылкой, открывающей мини-приложение.
 * 403 (бот заблокирован) и 400 «chat not found» (человек не запускал бота) → 'blocked'; прочие ошибки — исключение.
 */
export function telegramSender(botToken: string): Send {
  return async (chatId, text, buttonUrl) => {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        reply_markup: { inline_keyboard: [[{ text: 'Открыть календарь', url: buttonUrl }]] },
      }),
    });
    if (res.ok) return 'ok';
    const err = (await res.json().catch(() => null)) as { description?: string } | null;
    if (res.status === 403 || (res.status === 400 && /chat not found/i.test(err?.description ?? ''))) return 'blocked';
    throw new Error(`Telegram ${res.status}`);
  };
}
