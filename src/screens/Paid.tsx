// Экран «Платная версия» (описание, 5.13): что входит, покупка звёздами, пробный период, отмена автопродления.
import { useCallback, useEffect, useRef, useState } from 'react';
import { FREE_AHEAD_MONTHS, LIMITS, PAID_AHEAD_MONTHS } from '../../shared/limits';
import { monthOf } from '../../shared/months';
import type { Billing, CalendarState } from '../../shared/types';
import { Sheet } from '../components/Sheet';
import { Toast } from '../components/Toast';
import { api } from '../lib/api';
import { dateText } from '../lib/format';
import { tg } from '../lib/telegram';
import { back } from '../lib/router';
import type { CalendarApi } from '../state/useCalendar';

/** Ожидание подтверждения оплаты от бота: каждые 2 с, до 15 раз. Меняется в тестах. */
export const poll = { ms: 2000, tries: 15 };

type Cal = CalendarApi & { state: CalendarState };

const dayText = (iso: string) => {
  const d = new Date(iso);
  return dateText(monthOf(d), d.getDate());
};
const fullDate = (iso: string) => `${dayText(iso)} ${new Date(iso).getFullYear()}`;
const stars = (n: number) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0')} ⭐`;
const future = (iso: string | null): iso is string => iso !== null && new Date(iso).getTime() > Date.now();

/** Когда кончается доступ и за счёт чего; null — бесплатная версия. */
function active(b: Billing): { until: string; trial: boolean } | null {
  const paid = future(b.paidUntil) ? b.paidUntil : null;
  const trial = future(b.trialUntil) ? b.trialUntil : null;
  if (trial && (!paid || trial > paid)) return { until: trial, trial: true };
  return paid ? { until: paid, trial: false } : null;
}

function useBilling(id: string) {
  const [billing, setBilling] = useState<Billing | null>(null);
  const load = useCallback(async () => {
    const b = await api<Billing>(`/api/calendars/${id}/billing`);
    setBilling(b);
    return b;
  }, [id]);
  return { billing, setBilling, load };
}

/** Строка в настройках: «Платная версия · до 12 января» или «не подключена». */
export function PaidRow({ cal, onOpen }: { cal: Cal; onOpen(): void }) {
  const { billing, load } = useBilling(cal.state.id);
  const [failed, setFailed] = useState(false);
  const paidNow = cal.state.entitlements.paid.length;
  useEffect(() => void load().then(() => setFailed(false), () => setFailed(true)), [load, paidNow]);
  const a = billing && active(billing);
  return (
    <button className="row" onClick={onOpen}>
      Платная версия
      <span className="amt dim">{billing ? (a ? `до ${dayText(a.until)}` : 'не подключена') : failed ? 'не удалось загрузить' : ''}</span>
    </button>
  );
}

export function Paid({ cal }: { cal: Cal }) {
  const { billing, setBilling, load } = useBilling(cal.state.id);
  const [phase, setPhase] = useState<'idle' | 'processing' | 'later'>('idle');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const clearToast = useCallback(() => setToast(null), []);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true; // StrictMode монтирует эффекты дважды
    return () => void (alive.current = false);
  }, []);
  useEffect(() => void load().catch((e: Error) => setToast(e.message)), [load]);

  /** Бот подтверждает оплату отдельно: ждём, пока сервер увидит новый срок. */
  const waitForPayment = async (before: string | null) => {
    setPhase('processing');
    for (let i = 0; i < poll.tries && alive.current; i++) {
      const b = await load().catch(() => null);
      if (b && b.paidUntil !== before) {
        await cal.reload();
        if (alive.current) setPhase('idle');
        return;
      }
      await new Promise((r) => setTimeout(r, poll.ms));
    }
    if (alive.current) setPhase('later');
  };

  const buy = async (plan: 'month' | 'year') => {
    if (!billing) return;
    setBusy(true);
    try {
      const { url } = await api<{ url: string }>(`/api/calendars/${cal.state.id}/invoice`, { method: 'POST', body: JSON.stringify({ plan }) });
      const status = await tg.openInvoice(url);
      if (status === 'paid' || status === 'pending') await waitForPayment(billing.paidUntil);
      else if (status === 'failed') setToast('Оплата не прошла');
    } catch (e) {
      setToast((e as Error).message || 'Не удалось открыть оплату');
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const run = async (p: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await p();
    } catch (e) {
      setToast((e as Error).message || 'Не удалось сохранить');
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  const startTrial = () => run(async () => (await cal.mutate('POST', '/trial'), await load()));
  const cancel = () =>
    run(async () => {
      setConfirm(false);
      setBilling(await api<Billing>(`/api/calendars/${cal.state.id}/subscription/cancel`, { method: 'POST' }));
    });

  const a = billing && active(billing);
  return (
    <main className="home">
      <BackLink />
      <h1 className="screen-title">Платная версия</h1>
      {a && (
        <p className="paid-status">
          {a.trial ? `Пробный период до ${fullDate(a.until)}` : `Оплачено до ${fullDate(a.until)}${billing.paidByName ? ` · оплатил(а) ${billing.paidByName}` : ''}`}
        </p>
      )}
      <div className="sec">Что входит</div>
      <div className="list">
        <div className="row">{`${PAID_AHEAD_MONTHS} месяца вперёд вместо ${FREE_AHEAD_MONTHS}`}</div>
        <div className="row">{`До ${LIMITS.members} участников`}</div>
        <div className="row">Учёт трат: план и факт</div>
      </div>

      {billing &&
        (billing.renewing ? (
          <>
            <div className="sec">Оплата</div>
            <div className="list">
              <div className="row">Автопродление включено</div>
              {billing.renewingMine && (
                <button className="row link danger" disabled={busy} onClick={() => setConfirm(true)}>
                  Отменить автопродление
                </button>
              )}
            </div>
            <p className="dim paid-note">
              {billing.renewingMine
                ? 'Чтобы купить год, сначала отмените автопродление'
                : `Автопродление оплачивает ${billing.paidByName ?? 'другой участник'}. Купить другой тариф можно после его отмены`}
            </p>
          </>
        ) : (
          <div className="paid-buy">
            <button className="btn" disabled={busy || phase === 'processing'} onClick={() => void buy('month')}>
              {`${stars(billing.prices.month.stars)} в месяц, автопродление`}
            </button>
            <button className="btn" disabled={busy || phase === 'processing'} onClick={() => void buy('year')}>
              {`${stars(billing.prices.year.stars)} за год`}
            </button>
          </div>
        ))}
      {billing?.trialAvailable && (
        <button className="btn ghost" disabled={busy} onClick={() => void startTrial()}>
          Попробовать 14 дней бесплатно
        </button>
      )}
      {phase === 'processing' && <p className="dim paid-note">Оплата обрабатывается</p>}
      {phase === 'later' && <p className="dim paid-note">Оплата обрабатывается. Загляните позже</p>}

      {confirm && billing && (
        <Sheet title="Отменить автопродление?" onClose={() => setConfirm(false)}>
          {billing.paidUntil && <p className="dim">{`Оплаченный срок останется до ${fullDate(billing.paidUntil)}.`}</p>}
          <div className="sheet-actions">
            <button className="btn danger-fill" onClick={() => void cancel()}>
              Отменить
            </button>
          </div>
        </Sheet>
      )}
      {toast && <Toast text={toast} onDone={clearToast} />}
    </main>
  );
}

/** Вне Telegram системной кнопки «назад» нет — показываем свою. */
export function BackLink() {
  if (tg.inTelegram) return null;
  return (
    <button className="link back-link" onClick={back}>
      Назад
    </button>
  );
}
