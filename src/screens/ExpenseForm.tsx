import { useRef, useState, type ReactNode } from 'react';
import { occurrence } from '../../shared/calc';
import { nextYearly } from '../../shared/months';
import type { CalendarState, Every, Expense, ExpenseInput, Kind, Month } from '../../shared/types';
import { Sheet } from '../components/Sheet';
import type { ExpenseTarget } from '../lib/router';
import { ApiError } from '../lib/api';
import { amountText, parseAmount } from '../lib/parseAmount';
import { uuid } from '../lib/uuid';
import type { CalendarApi } from '../state/useCalendar';

const KINDS: { kind: Kind; label: string }[] = [
  { kind: 'gift', label: 'Подарок' },
  { kind: 'payment', label: 'Платёж' },
  { kind: 'one_off', label: 'Разовая' },
  { kind: 'income', label: 'Доход' },
];
const REMIND: Record<Kind, number[]> = { gift: [14, 3], payment: [3], one_off: [14], income: [] };
const EVERY: Record<Kind, string> = { gift: '12', payment: '1', one_off: '', income: '1' };
const REMIND_OPTIONS: [number, string][] = [[14, 'за 14 дней'], [7, 'за 7 дней'], [3, 'за 3 дня'], [1, 'за 1 день'], [0, 'в день']];
const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const OCCASIONS = ['День рождения', 'Новый год', '8 Марта', '23 Февраля', 'Годовщина свадьбы'];
const GIFT_CATEGORY = 'Подарки и праздники';
const NEW_PERSON = '__new';

interface Fields {
  kind: Kind;
  personId: string;
  title: string;
  day: string;
  giftMonth: string;
  every: string;
  categoryId: string;
  firstMonth: Month;
  lastMonth: string;
  amount: string;
  remind: number[];
  /** От кого скрыть (описание, 5.7). */
  hidden: string[];
}

function defaultCategory(s: CalendarState, kind: Kind): string {
  const cats = [...s.categories].sort((a, b) => a.sort - b.sort);
  if (kind === 'income') return '';
  const gift = cats.find((c) => c.name === GIFT_CATEGORY);
  if (kind === 'gift') return (gift ?? cats[0])?.id ?? '';
  return (cats.find((c) => c !== gift) ?? cats[0])?.id ?? '';
}

function fromExpense(e: Expense, amount: number): Fields {
  return {
    kind: e.kind,
    personId: e.personId ?? '',
    title: e.title,
    day: e.day === null ? '' : String(e.day),
    giftMonth: String(Number(e.firstMonth.slice(5))),
    every: e.every === null ? '' : String(e.every),
    categoryId: e.categoryId ?? '',
    firstMonth: e.firstMonth,
    lastMonth: e.lastMonth ?? '',
    amount: amountText(amount),
    remind: e.remindDays,
    hidden: [...e.hiddenFrom].sort(),
  };
}

type Built = { input: ExpenseInput } | { error: string };

function build(f: Fields, original: Expense | null): Built {
  const amount = parseAmount(f.amount);
  const title = f.title.trim();
  if (f.kind === 'gift' && f.personId === NEW_PERSON) return { error: 'Добавьте человека или выберите из списка' };
  if (!title) return { error: f.kind === 'gift' ? 'Укажите повод' : 'Укажите название' };
  if (amount === null) return { error: 'Введите сумму целым числом' };
  const day = f.day === '' ? null : Number(f.day);
  const every = (f.every === '' ? null : Number(f.every)) as Every;
  let firstMonth = f.firstMonth;
  if (f.kind === 'gift') {
    if (day === null || f.giftMonth === '') return { error: 'Укажите дату' };
    const same = original && original.day === day && Number(original.firstMonth.slice(5)) === Number(f.giftMonth);
    firstMonth = same ? original.firstMonth : nextYearly(day, Number(f.giftMonth), new Date());
  }
  if (!firstMonth) return { error: 'Укажите месяц' };
  const lastMonth = f.kind === 'payment' && f.lastMonth ? f.lastMonth : null;
  if (lastMonth && lastMonth < firstMonth) return { error: 'Последний месяц раньше первого' };
  const income = f.kind === 'income';
  return {
    input: {
      kind: f.kind,
      categoryId: income ? null : f.categoryId,
      personId: f.kind === 'gift' && f.personId ? f.personId : null,
      title,
      firstMonth,
      day,
      every: f.kind === 'one_off' ? null : every,
      lastMonth,
      remindDays: income ? [] : [...f.remind].sort((a, b) => b - a),
      amount,
    },
  };
}

const sameExceptAmount = (a: ExpenseInput, b: ExpenseInput) => JSON.stringify({ ...a, amount: 0 }) === JSON.stringify({ ...b, amount: 0 });

type Problem = { text: string; retry?: () => Promise<unknown> };

export function ExpenseForm(props: {
  cal: CalendarApi & { state: CalendarState };
  target: ExpenseTarget;
  onDone(): void;
}) {
  const { cal, target, onDone } = props;
  const s = cal.state;
  const editing = typeof target === 'object' && 'id' in target;
  const expense = editing ? (s.expenses.find((e) => e.id === target.id) ?? null) : null;
  const atMonth = editing ? target.month : cal.current;
  const forPerson = typeof target === 'object' && 'person' in target ? target.person : '';
  const author = expense ? expense.createdBy : s.me;
  /** Скрытие меняет автор, а если автор вышел — любой, кто видит запись. */
  const canHide = !expense || author === s.me || !s.members.some((m) => m.userId === author);
  const hideOptions = s.members.filter((m) => m.userId !== s.me && m.userId !== author);
  const newId = useRef(uuid());
  const busy = useRef(false);

  const [original] = useState(() => (expense ? fromExpense(expense, occurrence(expense, atMonth)?.amount ?? expense.amounts.at(-1)!.amount) : null));
  const [f, setF] = useState<Fields>(
    () =>
      original ?? {
        kind: 'gift', personId: forPerson, title: '', day: '', giftMonth: '', every: EVERY.gift, categoryId: defaultCategory(s, 'gift'),
        firstMonth: cal.current, lastMonth: '', amount: '', remind: REMIND.gift, hidden: [],
      },
  );
  const [problem, setProblem] = useState<Problem | null>(null);
  const [askAmount, setAskAmount] = useState<ExpenseInput | null>(null);
  const [askDelete, setAskDelete] = useState(false);
  const [newName, setNewName] = useState('');

  if (editing && !expense)
    return (
      <main className="form">
        <p>Эту трату уже удалили.</p>
        <button className="btn" onClick={onDone}>
          Назад
        </button>
      </main>
    );

  const put = <K extends keyof Fields>(k: K, v: Fields[K]) => (setF((p) => ({ ...p, [k]: v })), setProblem(null));
  const setKind = (kind: Kind) =>
    setF((p) => ({ ...p, kind, every: EVERY[kind], remind: REMIND[kind], categoryId: p.kind === kind ? p.categoryId : defaultCategory(s, kind) }));

  /** Один запрос за раз; ошибки оставляют поля как есть. */
  const send = async (request: () => Promise<unknown>) => {
    if (busy.current) return;
    busy.current = true;
    setProblem(null);
    try {
      await request();
      if (f.kind !== 'income' && f.remind.length > 0) cal.askWriteAccess();
      onDone();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setProblem({ text: e.message });
        void cal.reload();
      } else if (e instanceof ApiError && e.status >= 400 && e.status < 500) setProblem({ text: e.message });
      else setProblem({ text: 'Не удалось сохранить.', retry: request });
    } finally {
      busy.current = false;
    }
  };

  const version = () => cal.state.expenses.find((e) => e.id === expense?.id)?.version ?? expense!.version;
  // Скрытие отправляем раньше правки: деление «с этого месяца» копирует его в новую часть.
  const putHidden = (userIds: string[]) => () => cal.mutate('PUT', `/expenses/${expense!.id}/hidden`, { userIds });
  const withHidden = (request: () => Promise<unknown>) => {
    const ids = [...f.hidden].sort();
    if (!expense || !canHide || ids.join() === original!.hidden.join()) return request;
    return async () => {
      await putHidden(ids)();
      return request();
    };
  };
  const following = (input: ExpenseInput) => () =>
    cal.mutate('PATCH', `/expenses/${expense!.id}`, { scope: 'following', month: atMonth, version: version(), ...input });

  const submit = () => {
    const built = build(f, expense);
    if ('error' in built) return setProblem({ text: built.error });
    const input = built.input;
    const hiddenFrom = [...f.hidden].sort();
    if (!expense) return void send(() => cal.mutate('POST', '/expenses', { id: newId.current, ...input, ...(hiddenFrom.length ? { hiddenFrom } : {}) }));
    const was = build(original!, expense);
    const before = 'input' in was ? was.input : null;
    const hiddenChanged = canHide && hiddenFrom.join() !== original!.hidden.join();
    if (hiddenChanged && before && JSON.stringify(before) === JSON.stringify(input)) return void send(putHidden(hiddenFrom));
    const amountChanged = before !== null && before.amount !== input.amount;
    if (expense.every !== null && amountChanged && sameExceptAmount(before, input)) return setAskAmount(input);
    void send(withHidden(following(input)));
  };

  const addPerson = async () => {
    const name = newName.trim();
    if (!name || busy.current) return;
    busy.current = true;
    try {
      const before = new Set(cal.state.people.map((p) => p.id));
      const next = await cal.mutate('POST', '/people', { name });
      const added = next.people.find((p) => !before.has(p.id)) ?? next.people.find((p) => p.name === name);
      put('personId', added?.id ?? '');
      setNewName('');
    } catch (e) {
      setProblem({ text: e instanceof Error ? e.message : 'Не удалось добавить' });
    } finally {
      busy.current = false;
    }
  };

  const del = (scope: 'month' | 'following' | 'all') => {
    setAskDelete(false);
    const q = scope === 'all' ? 'scope=all' : `scope=${scope}&month=${atMonth}`;
    void send(() => cal.mutate('DELETE', `/expenses/${expense!.id}?${q}`));
  };

  const cats = [...s.categories].sort((a, b) => a.sort - b.sort);
  const category = (
    <Field label="Категория">
      <select value={f.categoryId} onChange={(e) => put('categoryId', e.target.value)}>
        {cats.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
    </Field>
  );
  const dayField = (
    <Field label="Число">
      <select value={f.day} onChange={(e) => put('day', e.target.value)}>
        <option value="">без числа</option>
        {Array.from({ length: 31 }, (_, i) => (
          <option key={i} value={String(i + 1)}>
            {i + 1}
          </option>
        ))}
      </select>
    </Field>
  );
  const title = (
    <Field label="Название">
      <input value={f.title} maxLength={60} onChange={(e) => put('title', e.target.value)} />
    </Field>
  );
  const amount = (
    <Field label="Сумма">
      <input inputMode="numeric" value={f.amount} placeholder="0" onChange={(e) => put('amount', e.target.value)} />
    </Field>
  );
  const repeat = (options: [string, string][]) => (
    <Field label="Повтор">
      <select value={f.every} onChange={(e) => put('every', e.target.value)}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </Field>
  );
  const PERIODS: [string, string][] = [['1', 'каждый месяц'], ['3', 'раз в 3 месяца'], ['6', 'раз в полгода'], ['12', 'раз в год']];

  return (
    <main className="form">
      <h1>{editing ? 'Изменить трату' : 'Новая трата'}</h1>
      {!editing && (
        <div className="seg" role="group" aria-label="Вид">
          {KINDS.map((k) => (
            <button key={k.kind} aria-pressed={f.kind === k.kind} onClick={() => setKind(k.kind)}>
              {k.label}
            </button>
          ))}
        </div>
      )}

      <div className="fields">
        {f.kind === 'gift' && (
          <>
            <Field label="Кому">
              <select value={f.personId} onChange={(e) => put('personId', e.target.value)}>
                <option value="">никому, это праздник</option>
                {s.people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
                <option value={NEW_PERSON}>+ новый человек</option>
              </select>
            </Field>
            {f.personId === NEW_PERSON && (
              <div className="inline">
                <Field label="Имя нового человека">
                  <input value={newName} maxLength={40} onChange={(e) => setNewName(e.target.value)} />
                </Field>
                <button className="btn small" onClick={() => void addPerson()}>
                  Добавить
                </button>
              </div>
            )}
            <Field label="Повод">
              <input value={f.title} list="occasions" maxLength={60} onChange={(e) => put('title', e.target.value)} />
            </Field>
            <datalist id="occasions">
              {OCCASIONS.map((o) => (
                <option key={o} value={o} />
              ))}
            </datalist>
            <div className="inline">
              <Field label="День">
                <select value={f.day} onChange={(e) => put('day', e.target.value)}>
                  <option value="">—</option>
                  {Array.from({ length: 31 }, (_, i) => (
                    <option key={i} value={String(i + 1)}>
                      {i + 1}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Месяц">
                <select value={f.giftMonth} onChange={(e) => put('giftMonth', e.target.value)}>
                  <option value="">—</option>
                  {MONTHS.map((m, i) => (
                    <option key={m} value={String(i + 1)}>
                      {m}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            {amount}
            {repeat([['12', 'каждый год'], ['', 'один раз']])}
            {category}
          </>
        )}
        {f.kind === 'payment' && (
          <>
            {title}
            {category}
            {amount}
            {repeat(PERIODS)}
            {dayField}
            <div className="inline">
              <Field label="Первый месяц">
                <input type="month" value={f.firstMonth} onChange={(e) => put('firstMonth', e.target.value)} />
              </Field>
              <Field label="Последний месяц">
                <input type="month" value={f.lastMonth} onChange={(e) => put('lastMonth', e.target.value)} />
              </Field>
            </div>
          </>
        )}
        {f.kind === 'one_off' && (
          <>
            {title}
            {category}
            {amount}
            <div className="inline">
              <Field label="Месяц">
                <input type="month" value={f.firstMonth} onChange={(e) => put('firstMonth', e.target.value)} />
              </Field>
              {dayField}
            </div>
          </>
        )}
        {f.kind === 'income' && (
          <>
            {title}
            {amount}
            {repeat([...PERIODS, ['', 'один раз']])}
            {dayField}
            <Field label="Первый месяц">
              <input type="month" value={f.firstMonth} onChange={(e) => put('firstMonth', e.target.value)} />
            </Field>
          </>
        )}
        {f.kind !== 'income' && (
          <fieldset className="remind" aria-label="Напомнить">
            <legend>Напомнить</legend>
            {REMIND_OPTIONS.map(([d, l]) => (
              <label key={d} className="chip">
                <input
                  type="checkbox"
                  checked={f.remind.includes(d)}
                  onChange={(e) => put('remind', e.target.checked ? [...f.remind, d] : f.remind.filter((x) => x !== d))}
                />
                {l}
              </label>
            ))}
          </fieldset>
        )}
        {s.members.length > 1 && (
          <fieldset className="remind" aria-label="Скрыть от">
            <legend>Скрыть от</legend>
            {hideOptions.map((m) => (
              <label key={m.userId} className="chip">
                <input
                  type="checkbox"
                  disabled={!canHide}
                  checked={f.hidden.includes(m.userId)}
                  onChange={(e) => put('hidden', e.target.checked ? [...f.hidden, m.userId] : f.hidden.filter((x) => x !== m.userId))}
                />
                {m.name}
              </label>
            ))}
            {!canHide ? (
              <p className="dim note">Меняет только автор записи</p>
            ) : (
              f.hidden.length > 0 && (
                <p className="dim note">
                  {s.members.filter((m) => f.hidden.includes(m.userId)).map((m) => m.name).join(', ')} {f.hidden.length > 1 ? 'не увидят' : 'не увидит'} запись и её сумму в итогах
                </p>
              )
            )}
          </fieldset>
        )}
      </div>

      {problem && (
        <p className="problem" role="alert">
          {problem.text}{' '}
          {problem.retry && (
            <button className="link" onClick={() => void send(problem.retry!)}>
              Повторить
            </button>
          )}
        </p>
      )}

      <div className="form-actions">
        <button className="btn" onClick={submit}>
          Сохранить
        </button>
        {editing && (
          <button className="btn ghost danger" onClick={() => setAskDelete(true)}>
            Удалить
          </button>
        )}
        <button className="btn ghost" onClick={onDone}>
          Отмена
        </button>
      </div>

      {askAmount && (
        <Sheet title="Изменить сумму" onClose={() => setAskAmount(null)}>
          <Choice
            options={[
              ['Только этот месяц', () => send(withHidden(() => cal.mutate('PATCH', `/expenses/${expense!.id}`, { scope: 'month', month: atMonth, version: version(), amount: askAmount.amount })))],
              ['Этот и все следующие', () => send(withHidden(following(askAmount)))],
            ]}
            onPick={() => setAskAmount(null)}
          />
        </Sheet>
      )}
      {askDelete &&
        (expense!.every !== null ? (
          <Sheet title="Удалить трату" onClose={() => setAskDelete(false)}>
            <p className="dim">Прошлые месяцы не изменятся, если не удалить полностью.</p>
            <Choice
              options={[
                ['Только этот месяц', () => del('month')],
                ['Этот и все следующие', () => del('following')],
                ['Удалить полностью', () => del('all')],
              ]}
              onPick={() => undefined}
            />
          </Sheet>
        ) : (
          <Sheet title="Удалить трату?" onClose={() => setAskDelete(false)}>
            <Choice options={[['Удалить', () => del('all')]]} onPick={() => undefined} />
          </Sheet>
        ))}
    </main>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

function Choice({ options, onPick }: { options: [string, () => unknown][]; onPick(): void }) {
  return (
    <div className="sheet-actions">
      {options.map(([label, run]) => (
        <button key={label} className={label.startsWith('Удалить') ? 'btn danger-fill' : 'btn'} onClick={() => (onPick(), void run())}>
          {label}
        </button>
      ))}
    </div>
  );
}
