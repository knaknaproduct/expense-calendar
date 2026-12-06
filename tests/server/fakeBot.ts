// Поддельный Bot API для серверных тестов: копит вызовы, отказ отмены включается флагом.
import type { BotApi } from '../../server/botApi';

export type BotCall = { method: string; args: unknown[] };

export function fakeBot() {
  const calls: BotCall[] = [];
  const state = { failCancel: false, blockDocument: false, refundError: null as string | null };
  const log = (method: string, ...args: unknown[]) => calls.push({ method, args });
  const api: BotApi = {
    async createInvoiceLink(p) {
      log('createInvoiceLink', p);
      return `https://t.me/$invoice-${calls.length}`;
    },
    async answerPreCheckout(id, answer) {
      log('answerPreCheckout', id, answer);
    },
    async cancelSubscription(userTg, chargeId) {
      log('cancelSubscription', userTg, chargeId);
      if (state.failCancel) throw new Error('Telegram 500');
    },
    async refund(userTg, chargeId) {
      log('refund', userTg, chargeId);
      if (state.refundError) throw new Error(state.refundError);
    },
    async sendDocument(chatId, fileName, content, caption) {
      log('sendDocument', chatId, fileName, content, caption);
      return state.blockDocument ? 'blocked' : 'ok';
    },
    async sendMessage(chatId, text, buttonUrl) {
      log('sendMessage', chatId, text, buttonUrl);
      return 'ok';
    },
  };
  return { api, calls, state, of: (method: string) => calls.filter((c) => c.method === method) };
}
