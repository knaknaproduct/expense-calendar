import { useCallback, useState } from 'react';
import { CURRENCIES } from '../../shared/limits';
import type { CalendarState, Category, Currency } from '../../shared/types';
import { SavingsSheet } from '../components/SavingsSheet';
import { Sheet } from '../components/Sheet';
import { MembersSection } from '../components/MembersSection';
import { RemindersSection } from '../components/RemindersSection';
import { Toast } from '../components/Toast';
import { dateText, money } from '../lib/format';
import { monthOf } from '../../shared/months';
import type { CalendarApi } from '../state/useCalendar';
import { NameSheet } from './People';
import { PaidRow } from './Paid';

export const COLORS = ['#d4523f', '#3566b8', '#23907f', '#b98516', '#8e5bc4', '#d16a9a', '#5f7d8c', '#4a9d4f'];
const CURRENCY_NAMES: Record<Currency, string> = { RUB: 'Рубль ₽', BYN: 'Белорусский рубль Br', KZT: 'Тенге ₸', UZS: 'Сум', USD: 'Доллар $', EUR: 'Евро €' };

export function Settings({ cal, onPaid }: { cal: CalendarApi & { state: CalendarState }; onPaid(): void }) {
  const s = cal.state;
  const [rename, setRename] = useState(false);
  const [savings, setSavings] = useState(false);
  const [currency, setCurrency] = useState<Currency | null>(null);
  const [category, setCategory] = useState<Category | 'new' | null>(null);
  const [wipe, setWipe] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const clearToast = useCallback(() => setToast(null), []);
  const run = (p: Promise<unknown>) => p.catch((e: Error) => setToast(e.message || 'Не удалось сохранить'));
  const patch = (body: object) => run(cal.mutate('PATCH', '', body));
  const cats = [...s.categories].sort((a, b) => a.sort - b.sort);
  const updated = s.savingsUpdatedAt && new Date(s.savingsUpdatedAt);

  return (
    <main className="home">
      <h1 className="screen-title">Настройки</h1>
      <MembersSection cal={cal} onError={setToast} />
      <div className="sec">Этот календарь</div>
      <div className="list">
        <PaidRow cal={cal} onOpen={onPaid} />
        {s.role === 'owner' && (
          <button className="row" onClick={() => setRename(true)}>
            Название<span className="amt dim">{s.name}</span>
          </button>
        )}
        <button className="row" role="switch" aria-checked={s.hintEnabled} onClick={() => void patch({ hintEnabled: !s.hintEnabled })}>
          Подсказка, сколько откладывать<span className="sw" aria-hidden="true" />
        </button>
        {s.hintEnabled && (
          <button className="row" data-testid="savings-row" onClick={() => setSavings(true)}>
            Отложено
            <span className="amt dim">
              {s.savings === null ? 'не вписано' : `${money(s.savings, s.currency)}${updated ? ` · обновлено ${dateText(monthOf(updated), updated.getDate())}` : ''}`}
            </span>
          </button>
        )}
        <RemindersSection cal={cal} onError={setToast} />
        <label className="row">
          Валюта
          <select className="amt" value={s.currency} onChange={(e) => setCurrency(e.target.value as Currency)}>
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {CURRENCY_NAMES[c]}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="sec">Категории</div>
      <div className="list">
        {cats.map((c) => (
          <button key={c.id} className="row" onClick={() => setCategory(c)}>
            <span className="dot" style={{ background: c.color }} />
            {c.name}
          </button>
        ))}
        <button className="row link" onClick={() => setCategory('new')}>
          Добавить категорию
        </button>
      </div>

      <div className="sec">Мои данные</div>
      <div className="list">
        <button className="row link danger" onClick={() => setWipe(true)}>
          Удалить мои данные
        </button>
      </div>

      {wipe && (
        <Sheet title="Удалить мои данные?" onClose={() => setWipe(false)}>
          <p className="dim">
            Удалим профиль, настройки и календари, где вы один. В общих календарях вас не станет среди участников, записи останутся без автора; если вы
            владелец, права перейдут самому давнему участнику. Автопродление, которое вы оплачиваете, отменится. Вернуть данные нельзя.
          </p>
          <div className="sheet-actions">
            <button className="btn danger-fill" onClick={() => void run(cal.deleteMe())}>
              Удалить
            </button>
          </div>
        </Sheet>
      )}
      {rename && (
        <NameSheet
          title="Переименовать календарь"
          label="Название календаря"
          max={60}
          initial={s.name}
          onClose={() => setRename(false)}
          onSave={(name) => void run(cal.mutate('PATCH', '', { name }).then(() => setRename(false)))}
        />
      )}
      {savings && (
        <SavingsSheet
          initial={s.savings}
          onClose={() => setSavings(false)}
          onSave={(amount) => void run(cal.mutate('PUT', '/savings', { amount }).then(() => setSavings(false)))}
        />
      )}
      {currency && (
        <Sheet title="Сменить валюту?" onClose={() => setCurrency(null)}>
          <p className="dim">
            Суммы не пересчитываются: {money(25000, s.currency)} станет {money(25000, currency)}.
          </p>
          <div className="sheet-actions">
            <button className="btn" onClick={() => (setCurrency(null), void patch({ currency }))}>
              Сменить
            </button>
          </div>
        </Sheet>
      )}
      {category && (
        <CategorySheet
          state={s}
          category={category === 'new' ? null : category}
          onClose={() => setCategory(null)}
          onSave={(body) =>
            void run(
              (category === 'new' ? cal.mutate('POST', '/categories', body) : cal.mutate('PATCH', `/categories/${category.id}`, body)).then(() => setCategory(null)),
            )
          }
          onDelete={(to) =>
            void run(cal.mutate('DELETE', `/categories/${(category as Category).id}${to ? `?to=${to}` : ''}`).then(() => setCategory(null)))
          }
        />
      )}
      {toast && <Toast text={toast} onDone={clearToast} />}
    </main>
  );
}

function CategorySheet(props: {
  state: CalendarState;
  category: Category | null;
  onClose(): void;
  onSave(body: { name: string; color: string }): void;
  onDelete(to: string | null): void;
}) {
  const { state: s, category } = props;
  const [name, setName] = useState(category?.name ?? '');
  const [color, setColor] = useState(category?.color ?? COLORS[4]);
  const [deleting, setDeleting] = useState(false);
  const others = s.categories.filter((c) => c.id !== category?.id).sort((a, b) => a.sort - b.sort);
  const [to, setTo] = useState(others[0]?.id ?? '');
  const used = category ? s.expenses.filter((e) => e.categoryId === category.id).length : 0;

  if (deleting && category)
    return (
      <Sheet title={`Удалить «${category.name}»?`} onClose={props.onClose}>
        {used > 0 && (
          <>
            <p className="dim">В категории траты: {used}. Куда их перенести?</p>
            <label className="field">
              <span>Перенести траты в</span>
              <select value={to} onChange={(e) => setTo(e.target.value)}>
                {others.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        <div className="sheet-actions">
          <button className="btn danger-fill" onClick={() => props.onDelete(used > 0 ? to : null)}>
            Удалить
          </button>
        </div>
      </Sheet>
    );

  return (
    <Sheet title={category ? 'Категория' : 'Новая категория'} onClose={props.onClose}>
      <label className="field">
        <span>Название категории</span>
        <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} autoFocus />
      </label>
      <div className="colors" role="radiogroup" aria-label="Цвет">
        {COLORS.map((c) => (
          <input key={c} type="radio" name="color" aria-label={`Цвет ${c}`} checked={color === c} onChange={() => setColor(c)} style={{ background: c }} />
        ))}
      </div>
      <div className="sheet-actions">
        <button className="btn" disabled={!name.trim()} onClick={() => props.onSave({ name: name.trim(), color })}>
          Сохранить
        </button>
        {category && s.categories.length > 1 && (
          <button className="btn ghost danger" onClick={() => setDeleting(true)}>
            Удалить
          </button>
        )}
      </div>
    </Sheet>
  );
}
