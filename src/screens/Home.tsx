import { useCallback, useEffect, useMemo, useState } from 'react';
import { monthSummary, type Occurrence } from '../../shared/calc';
import { planVsFact } from '../../shared/facts';
import { canRecord } from '../components/FactSheet';
import { PAID_AHEAD_MONTHS, plural } from '../../shared/limits';
import { addMonths } from '../../shared/months';
import type { CalendarState, Month } from '../../shared/types';
import { HintCard } from '../components/HintCard';
import { MonthBars } from '../components/MonthBars';
import { SavingsSheet } from '../components/SavingsSheet';
import { Sheet } from '../components/Sheet';
import { Toast } from '../components/Toast';
import { dateText, money, monthName, monthTitle } from '../lib/format';
import type { CalendarApi } from '../state/useCalendar';

/** Месяцев в ленте до и после текущего (бесплатный обзор, описание 5.13). */
export const BACK_MONTHS = 12;

const itemTitle = (s: CalendarState, o: Occurrence) => {
  const person = o.expense.personId && s.people.find((p) => p.id === o.expense.personId);
  return person ? `${person.name}, ${o.expense.title}` : o.expense.title;
};

export function Home(props: { cal: CalendarApi & { state: CalendarState }; onAdd(): void; onOpen(id: string, month: Month): void; onUpgrade(): void; onFacts(month: Month): void; onRecord(): void }) {
  const { cal, onAdd, onOpen } = props;
  const { state: s, current } = cal;
  const [selected, setSelected] = useState(current);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [ask, setAsk] = useState<Occurrence | null>(null);
  const [editSavings, setEditSavings] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const clearToast = useCallback(() => setToast(null), []);

  useEffect(() => setSelected(current), [current]);

  const months = useMemo(
    () =>
      Array.from({ length: BACK_MONTHS + 1 + s.entitlements.aheadMonths }, (_, i) => addMonths(current, i - BACK_MONTHS)).map((month) => ({
        month,
        summary: monthSummary(s, month),
      })),
    [s, current],
  );
  const sum = months.find((m) => m.month === selected)?.summary ?? monthSummary(s, selected);
  const c = s.currency;

  const run = (p: Promise<unknown>) => p.catch((e: Error) => setToast(e.message || 'Не удалось сохранить'));
  const sendPaid = (o: Occurrence, paid: boolean, fromSavings: boolean) =>
    run(cal.mutate('PUT', `/expenses/${o.expense.id}/months/${o.month}/paid`, { paid, fromSavings }));

  const toggle = (o: Occurrence) => {
    if (o.paid) return void sendPaid(o, false, false);
    // Для скрытых записей списание не предлагаем: изменение общей суммы выдало бы запись (описание, 5.6).
    const canTake = o.expense.every !== 1 && s.hintEnabled && s.savings !== null && s.savings > 0 && o.expense.hiddenFrom.length === 0;
    if (canTake) setAsk(o);
    else void sendPaid(o, true, false);
  };

  const flip = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const isCurrent = selected === current;
  const more = PAID_AHEAD_MONTHS - s.entitlements.aheadMonths;
  // «План и факт» — в платной версии или если в месяце уже есть записи (после конца срока они видны).
  const monthFacts = s.facts.filter((f) => f.date.startsWith(selected)).length;
  const showFacts = s.entitlements.paid.includes('facts') || monthFacts > 0;
  const rows = showFacts ? planVsFact(s, selected) : [];
  const pvf = new Map(rows.map((r) => [r.categoryId, r]));
  // Категории, где есть только записи без плана.
  const factOnly = rows
    .filter((r) => !sum.categories.some((x) => x.category.id === r.categoryId))
    .map((r) => ({ r, category: s.categories.find((x) => x.id === r.categoryId)! }))
    .filter((x) => x.category);
  const monthPlan = rows.reduce((a, r) => a + r.plan, 0);
  const monthSpent = rows.reduce((a, r) => a + r.spent, 0);
  return (
    <main className="home">
      <div className="dim">{monthTitle(selected)}</div>
      {isCurrent && <div>Осталось оплатить</div>}
      <div className="sum" data-testid="month-sum">
        {money(isCurrent ? sum.left : sum.total, c)}
      </div>
      <div className="dim">{isCurrent ? `из ${money(sum.total, c)} за месяц` : selected < current ? 'было за месяц' : 'предстоит за месяц'}</div>
      {sum.free !== null && (
        <div className="income" data-testid="income-line">
          Доходы {money(sum.income, c)} · Обязательные {money(sum.total, c)} ·{' '}
          {sum.free >= 0 ? `Свободно ${money(sum.free, c)}` : <span className="warn">Не хватает {money(-sum.free, c)}</span>}
        </div>
      )}

      {rows.length > 0 && (
        <PlanLine r={{ plan: monthPlan, spent: monthSpent, over: Math.max(0, monthSpent - monthPlan) }} c={c} testId="month-pvf" />
      )}

      <MonthBars months={months} current={current} selected={selected} currency={c} onSelect={setSelected} />
      {more > 0 && (
        <button className="upsell link" onClick={props.onUpgrade}>
          Ещё {more} {plural(more, 'месяц', 'месяца', 'месяцев')} — в платной версии
        </button>
      )}

      <HintCard
        state={s}
        current={current}
        selected={selected}
        onEditSavings={() => setEditSavings(true)}
        onHide={() => void run(cal.mutate('PATCH', '', { hintEnabled: false }))}
      />

      {s.expenses.length === 0 ? (
        <div className="empty">
          <p>Добавьте первую трату</p>
          <p className="dim">Дни рождения, праздники, ипотека, коммуналка — всё, что ждёт впереди.</p>
          <button className="btn" onClick={onAdd}>
            Добавить трату
          </button>
          {canRecord(s) && (
            <button className="btn ghost" onClick={props.onRecord}>
              Записать трату
            </button>
          )}
        </div>
      ) : sum.categories.length === 0 && sum.incomes.length === 0 && factOnly.length === 0 ? (
        <p className="dim nothing">В этом месяце трат нет</p>
      ) : (
        <div className="list">
          {sum.categories.map(({ category, total, items }) => (
            <details key={category.id} data-testid="category" open={open.has(category.id)}>
              <summary
                onClick={(e) => {
                  e.preventDefault();
                  flip(category.id);
                }}
              >
                <span className="dot" style={{ background: category.color }} />
                {category.name}
                <span className="amt">{money(total, c)}</span>
              </summary>
              {open.has(category.id) && pvf.has(category.id) && <PlanLine r={pvf.get(category.id)!} c={c} />}
              {open.has(category.id) &&
                items.map((o) => (
                  <div className={o.paid ? 'item paid' : 'item'} key={o.expense.id}>
                    <input type="checkbox" className="tick" checked={o.paid} aria-label={`${o.expense.title} оплачено`} onChange={() => toggle(o)} />
                    <button className="item-body" onClick={() => onOpen(o.expense.id, o.month)}>
                      <span className="nm">{itemTitle(s, o)}</span>
                      <span className="dim">{dateText(o.month, o.day)}</span>
                    </button>
                    <span className="amt">{money(o.amount, c)}</span>
                  </div>
                ))}
            </details>
          ))}
          {factOnly.map(({ r, category }) => (
            <details key={category.id} data-testid="category" open={open.has(category.id)}>
              <summary
                onClick={(e) => {
                  e.preventDefault();
                  flip(category.id);
                }}
              >
                <span className="dot" style={{ background: category.color }} />
                {category.name}
                <span className="amt dim">{money(0, c)}</span>
              </summary>
              {open.has(category.id) && <PlanLine r={r} c={c} />}
            </details>
          ))}
          {sum.incomes.length > 0 && (
            <details data-testid="incomes" open={open.has('incomes')}>
              <summary
                onClick={(e) => {
                  e.preventDefault();
                  flip('incomes');
                }}
              >
                <span className="dot income-dot" />
                Доходы
                <span className="amt">{money(sum.income, c)}</span>
              </summary>
              {open.has('incomes') &&
                sum.incomes.map((o) => (
                  <div className="item" key={o.expense.id}>
                    <span className="tick-gap" />
                    <button className="item-body" onClick={() => onOpen(o.expense.id, o.month)}>
                      <span className="nm">{o.expense.title}</span>
                      <span className="dim">{dateText(o.month, o.day)}</span>
                    </button>
                    <span className="amt">{money(o.amount, c)}</span>
                  </div>
                ))}
            </details>
          )}
        </div>
      )}

      {showFacts && (
        <div className="list facts-link">
          <button className="row" onClick={() => props.onFacts(selected)}>
            Записи за {monthName(selected)}
            <span className="amt dim">{monthFacts}</span>
          </button>
        </div>
      )}

      {ask && (
        <Sheet title="Списать из отложенного?" onClose={() => setAsk(null)}>
          <p className="dim">
            {itemTitle(s, ask)}: {money(ask.amount, c)}. Отложено {money(s.savings ?? 0, c)}, спишем не больше этого.
          </p>
          <div className="sheet-actions">
            <button className="btn" onClick={() => (setAsk(null), void sendPaid(ask, true, true))}>
              Списать
            </button>
            <button className="btn ghost" onClick={() => (setAsk(null), void sendPaid(ask, true, false))}>
              Не списывать
            </button>
          </div>
        </Sheet>
      )}
      {editSavings && (
        <SavingsSheet
          initial={s.savings}
          onClose={() => setEditSavings(false)}
          onSave={(amount) => run(cal.mutate('PUT', '/savings', { amount }).then(() => setEditSavings(false)))}
        />
      )}
      {toast && <Toast text={toast} onDone={clearToast} />}
    </main>
  );
}

function PlanLine({ r, c, testId = 'pvf' }: { r: { plan: number; spent: number; over: number }; c: CalendarState['currency']; testId?: string }) {
  return (
    <div className={testId === 'pvf' ? 'pvf dim' : 'pvf month dim'} data-testid={testId}>
      План {money(r.plan, c)} · Потрачено {money(r.spent, c)}
      {r.over > 0 && (
        <>
          {' · '}
          <span className="over">Сверх плана {money(r.over, c)}</span>
        </>
      )}
    </div>
  );
}
