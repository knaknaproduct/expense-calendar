// Первый запуск (описание, 5.10): «Кого поздравляете?» и «Какие платежи каждый месяц?». Оба шага можно пропустить.
import { useState } from 'react';
import { monthOf, nextYearly } from '../../shared/months';
import type { CalendarState } from '../../shared/types';
import { parseAmount } from '../lib/parseAmount';
import { uuid } from '../lib/uuid';
import type { CalendarApi } from '../state/useCalendar';

type Cal = CalendarApi & { state: CalendarState };
type Person = { name: string; day: string; month: string; amount: string };
type Pick = { title: string; on: boolean; amount: string };

const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const HOLIDAYS: { title: string; day: number; month: number }[] = [
  { title: 'Новый год', day: 31, month: 12 },
  { title: '23 Февраля', day: 23, month: 2 },
  { title: '8 Марта', day: 8, month: 3 },
];
/** Платёж → название категории по умолчанию (shared/limits DEFAULT_CATEGORIES). */
const PAYMENTS: { title: string; category: string }[] = [
  { title: 'Ипотека или кредит', category: 'Кредиты' },
  { title: 'Аренда', category: 'Дом' },
  { title: 'Коммуналка', category: 'Дом' },
  { title: 'Связь', category: 'Дом' },
  { title: 'Продукты', category: 'Базовые потребности' },
];

const blank = (): Person => ({ name: '', day: '', month: '', amount: '' });
const personOk = (p: Person) => (!p.name.trim() && !p.amount) || (p.name.trim() && p.day && p.month && parseAmount(p.amount) !== null);
const pickOk = (p: Pick) => !p.on || parseAmount(p.amount) !== null;

export function Onboarding({ cal, onDone }: { cal: Cal; onDone(): void }) {
  const [step, setStep] = useState<'people' | 'payments'>('people');
  const [people, setPeople] = useState<Person[]>([blank()]);
  const [holidays, setHolidays] = useState<Pick[]>(HOLIDAYS.map((h) => ({ title: h.title, on: false, amount: '' })));
  const [payments, setPayments] = useState<Pick[]>(PAYMENTS.map((p) => ({ title: p.title, on: false, amount: '' })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const catId = (name: string) => {
    const cats = [...cal.state.categories].sort((a, b) => a.sort - b.sort);
    return (cats.find((c) => c.name === name) ?? cats[0]).id;
  };
  const base = { remindDays: [14, 3], lastMonth: null, every: 12 as const };

  const save = async (withPayments: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const gift = catId('Подарки и праздники');
      for (const p of people.filter((x) => x.name.trim())) {
        const name = p.name.trim();
        const before = new Set(cal.state.people.map((x) => x.id));
        const next = await cal.mutate('POST', '/people', { name });
        const personId = next.people.find((x) => !before.has(x.id))?.id ?? next.people.find((x) => x.name === name)?.id ?? null;
        await cal.mutate('POST', '/expenses', {
          id: uuid(), kind: 'gift', categoryId: gift, personId, title: 'День рождения', ...base,
          day: Number(p.day), firstMonth: nextYearly(Number(p.day), Number(p.month), new Date()), amount: parseAmount(p.amount),
        });
      }
      for (const [i, h] of holidays.entries()) {
        if (!h.on) continue;
        const { day, month } = HOLIDAYS[i];
        await cal.mutate('POST', '/expenses', {
          id: uuid(), kind: 'gift', categoryId: gift, personId: null, title: h.title, ...base,
          day, firstMonth: nextYearly(day, month, new Date()), amount: parseAmount(h.amount),
        });
      }
      if (withPayments)
        for (const [i, p] of payments.entries()) {
          if (!p.on) continue;
          await cal.mutate('POST', '/expenses', {
            id: uuid(), kind: 'payment', categoryId: catId(PAYMENTS[i].category), personId: null, title: p.title,
            firstMonth: monthOf(new Date()), day: null, every: 1, lastMonth: null, remindDays: [3], amount: parseAmount(p.amount),
          });
        }
      onDone();
    } catch (e) {
      setError((e as Error).message || 'Не удалось сохранить');
      setBusy(false);
    }
  };

  const put = <T,>(set: (f: (xs: T[]) => T[]) => void, i: number, patch: Partial<T>) => set((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const picks = (list: Pick[], set: typeof setHolidays) =>
    list.map((p, i) => (
      <div className="row onb-pick" key={p.title}>
        <label className="onb-check">
          <input type="checkbox" checked={p.on} onChange={(e) => put(set, i, { on: e.target.checked })} />
          {p.title}
        </label>
        {p.on && (
          <input className="onb-amount" autoFocus inputMode="numeric" placeholder="Сумма" aria-label={`${p.title}, сумма`} value={p.amount} onChange={(e) => put(set, i, { amount: e.target.value })} />
        )}
      </div>
    ));

  if (step === 'people') {
    const ok = people.every(personOk) && holidays.every(pickOk);
    return (
      <main className="home onboarding">
        <h1 className="screen-title">Кого поздравляете?</h1>
        <p className="dim">Имя, дата и сколько обычно тратите на подарок.</p>
        {people.map((p, i) => (
          <div className="fields onb-person" data-testid="onb-person" key={i}>
            <label className="field">
              <span>Имя</span>
              <input value={p.name} maxLength={40} onChange={(e) => put(setPeople, i, { name: e.target.value })} />
            </label>
            <div className="inline">
              <label className="field">
                <span>День</span>
                <select value={p.day} onChange={(e) => put(setPeople, i, { day: e.target.value })}>
                  <option value="">—</option>
                  {Array.from({ length: 31 }, (_, d) => (
                    <option key={d} value={d + 1}>
                      {d + 1}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Месяц</span>
                <select value={p.month} onChange={(e) => put(setPeople, i, { month: e.target.value })}>
                  <option value="">—</option>
                  {MONTHS.map((m, k) => (
                    <option key={m} value={k + 1}>
                      {m}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="field">
              <span>Сумма</span>
              <input inputMode="numeric" placeholder="0" value={p.amount} onChange={(e) => put(setPeople, i, { amount: e.target.value })} />
            </label>
          </div>
        ))}
        {people.length < 10 && (
          <button className="btn ghost" onClick={() => setPeople((xs) => [...xs, blank()])}>
            Ещё человек
          </button>
        )}
        <div className="sec">Праздники</div>
        <div className="list">{picks(holidays, setHolidays)}</div>
        {error && <p className="warn">{error}</p>}
        <div className="consent-actions">
          <button className="btn" disabled={!ok || busy} onClick={() => setStep('payments')}>
            Дальше
          </button>
          <button className="btn ghost" disabled={busy} onClick={() => (setPeople([blank()]), setHolidays((xs) => xs.map((x) => ({ ...x, on: false }))), setStep('payments'))}>
            Пропустить
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="home onboarding">
      <h1 className="screen-title">Какие платежи каждый месяц?</h1>
      <p className="dim">Отметьте и впишите сумму. Остальное можно добавить потом.</p>
      <div className="list">{picks(payments, setPayments)}</div>
      {error && <p className="warn">{error}</p>}
      <div className="consent-actions">
        <button className="btn" disabled={!payments.every(pickOk) || busy} onClick={() => void save(true)}>
          Готово
        </button>
        <button className="btn ghost" disabled={busy} onClick={() => void save(false)}>
          Пропустить
        </button>
      </div>
    </main>
  );
}
