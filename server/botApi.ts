// Вызовы Bot API, которые нужны платной версии и рассылке. В тестах — подделка с журналом вызовов.
import { telegramSender } from './bot';

export interface InvoiceRequest {
  title: string;
  description: string;
  payload: string;
  stars: number;
  /** true — подписка на 30 дней с автопродлением. */
  subscription: boolean;
}

export interface BotApi {
  createInvoiceLink(p: InvoiceRequest): Promise<string>;
  answerPreCheckout(id: string, answer: true | { error: string }): Promise<void>;
  cancelSubscription(userTg: string, chargeId: string): Promise<void>;
  refund(userTg: string, chargeId: string): Promise<void>;
  sendMessage(chatId: number, text: string, buttonUrl?: string): Promise<'ok' | 'blocked'>;
  /** Файл в личный чат; 'blocked' — человек заблокировал бота. */
  sendDocument(chatId: number, fileName: string, content: string, caption: string): Promise<'ok' | 'blocked'>;
}

export function telegramBotApi(token: string): BotApi {
  const call = async <T>(method: string, body: object): Promise<T> => {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const j = (await res.json().catch(() => null)) as { ok?: boolean; result?: T; description?: string } | null;
    if (!res.ok || !j?.ok) throw new Error(`Telegram ${method} ${res.status}: ${j?.description ?? ''}`);
    return j.result as T;
  };
  const send = telegramSender(token);
  return {
    createInvoiceLink: (p) =>
      call<string>('createInvoiceLink', {
        title: p.title,
        description: p.description,
        payload: p.payload,
        provider_token: '',
        currency: 'XTR',
        prices: [{ label: p.title, amount: p.stars }],
        ...(p.subscription ? { subscription_period: 2592000 } : {}),
      }),
    answerPreCheckout: async (id, answer) => {
      await call('answerPreCheckoutQuery', answer === true ? { pre_checkout_query_id: id, ok: true } : { pre_checkout_query_id: id, ok: false, error_message: answer.error });
    },
    cancelSubscription: async (userTg, chargeId) => {
      await call('editUserStarSubscription', { user_id: Number(userTg), telegram_payment_charge_id: chargeId, is_canceled: true });
    },
    refund: async (userTg, chargeId) => {
      await call('refundStarPayment', { user_id: Number(userTg), telegram_payment_charge_id: chargeId });
    },
    sendDocument: async (chatId, fileName, content, caption) => {
      const form = new FormData();
      form.set('chat_id', String(chatId));
      form.set('caption', caption);
      form.set('document', new Blob([content], { type: 'text/csv' }), fileName);
      const res = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, { method: 'POST', body: form });
      if (res.status === 403) return 'blocked';
      const j = (await res.json().catch(() => null)) as { ok?: boolean; description?: string } | null;
      if (!res.ok || !j?.ok) throw new Error(`Telegram sendDocument ${res.status}: ${j?.description ?? ''}`);
      return 'ok';
    },
    sendMessage: async (chatId, text, buttonUrl) => {
      if (buttonUrl) return send(chatId, text, buttonUrl);
      await call('sendMessage', { chat_id: chatId, text });
      return 'ok';
    },
  };
}
