// Траты: создание, изменение, удаление, отметка «оплачено» (описание, 5.4–5.6).
import { resetChecked } from './reminderSettings';
import { occurrence } from '../shared/calc';
import { LIMITS } from '../shared/limits';
import { addMonths } from '../shared/months';
import type { CalendarState, Expense, ExpenseInput, Month } from '../shared/types';
import { bad, body, HttpError, UUID } from './http';
import { checkHidden, copyHidden, setHidden, visibleExpense, canEditHidden } from './hidden';
import { count } from './lists';
import type { Sql } from './sql';
import { loadState, requireMember, type Ctx } from './state';
import { amount, bool, expenseInput, int, month, uuid } from './validate';

const notFound = () => new HttpError(404, 'Не найдено');
const conflict = () => new HttpError(409, 'Запись уже изменили');

/** Категория и человек должны быть из этого календаря. */
async function checkRefs(sql: Sql, cal: string, input: ExpenseInput) {
  if (input.categoryId !== null) {
    const [c] = await sql.query('select 1 from categories where id = $1 and calendar_id = $2', [input.categoryId, cal]);
    if (!c) throw bad('Категория не найдена');
  }
  if (input.personId !== null) {
    const [p] = await sql.query('select 1 from people where id = $1 and calendar_id = $2', [input.personId, cal]);
    if (!p) throw bad('Человек не найден');
  }
}

async function insertExpense(sql: Sql, cal: string, id: string, input: ExpenseInput, userId: string) {
  await sql.query(
    `insert into expenses (id, calendar_id, kind, category_id, person_id, title, first_month, day, every, last_month, remind_days, created_by, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, clock_timestamp())`,
    [id, cal, input.kind, input.categoryId, input.personId, input.title, input.firstMonth, input.day, input.every, input.lastMonth, input.remindDays, userId],
  );
  await sql.query('insert into expense_amounts (expense_id, from_month, amount) values ($1, $2, $3)', [id, input.firstMonth, input.amount]);
}

/** Трата этого календаря в виде, как её видит клиент; 404, если нет. */
async function loadExpense(ctx: Ctx, cal: string, id: string, sql: Sql = ctx.sql): Promise<Expense> {
  await visibleExpense(sql, ctx.userId, cal, id);
  const state = await loadState(sql, ctx.userId, cal, ctx.now);
  return state.expenses.find((e) => e.id === id)!;
}

export async function createExpense(ctx: Ctx, cal: string, req: Request): Promise<CalendarState> {
  await requireMember(ctx.sql, ctx.userId, cal);
  const b = await body(req);
  const id = uuid(b.id, 'Номер траты');
  const input = expenseInput(b);
  await ctx.sql.tx(async (tx) => {
    await tx.query('select 1 from calendars where id = $1 for update', [cal]);
    const [existing] = await tx.query<{ calendar_id: string }>('select calendar_id from expenses where id = $1', [id]);
    if (existing) {
      if (existing.calendar_id !== cal) throw new HttpError(409, 'Номер траты уже занят');
      return; // повтор того же запроса: трата уже создана
    }
    if ((await count({ ...ctx, sql: tx }, 'expenses', cal)) >= LIMITS.expenses) throw new HttpError(409, `Не больше ${LIMITS.expenses} трат`);
    await checkRefs(tx, cal, input);
    const hiddenFrom = b.hiddenFrom === undefined ? [] : await checkHidden(tx, cal, ctx.userId, b.hiddenFrom);
    await insertExpense(tx, cal, id, input, ctx.userId);
    await setHidden(tx, id, hiddenFrom);
  });
  await resetChecked(ctx.sql, cal);
  return loadState(ctx.sql, ctx.userId, cal, ctx.now);
}

const sameSchedule = (e: Expense, i: ExpenseInput) => e.firstMonth === i.firstMonth && e.day === i.day && e.every === i.every;

export async function patchExpense(ctx: Ctx, cal: string, id: string, req: Request): Promise<CalendarState> {
  await requireMember(ctx.sql, ctx.userId, cal);
  const b = await body(req);
  const version = int(b.version, 'Версия', 1, 2 ** 31 - 1);
  const at = month(b.month);
  await ctx.sql.tx(async (tx) => {
    if (UUID.test(id)) await tx.query('select 1 from expenses where id = $1 and calendar_id = $2 for update', [id, cal]); // сначала блокировка, потом версия
    const e = await loadExpense(ctx, cal, id, tx);
    if (e.version !== version) throw conflict();

    if (b.scope === 'month') {
      const value = amount(b.amount);
      if (!occurrence(e, at)) throw notFound();
      await tx.query(
        `insert into expense_months (expense_id, month, amount) values ($1, $2, $3)
         on conflict (expense_id, month) do update set amount = excluded.amount`,
        [id, at, value],
      );
    } else if (b.scope === 'following') {
      const input = expenseInput(b);
      if (input.kind !== e.kind) throw bad('Вид траты менять нельзя');
      if (at < e.firstMonth) throw bad('Месяц раньше начала траты');
      await checkRefs(tx, cal, input);
      if (!sameSchedule(e, input) && at > e.firstMonth && e.every !== null) {
        // Расписание меняется с середины: старая трата заканчивается, новая начинается с теми же отметками.
        const newId = crypto.randomUUID();
        // Новая часть начинается не раньше месяца изменения: форма присылает прежний первый месяц.
        const tail = { ...input, firstMonth: input.firstMonth > at ? input.firstMonth : at };
        if (tail.lastMonth !== null && tail.lastMonth < tail.firstMonth) throw bad('Последний месяц раньше первого');
        await insertExpense(tx, cal, newId, tail, ctx.userId);
        await copyHidden(tx, id, newId);
        await tx.query('update expense_months set expense_id = $2 where expense_id = $1 and month >= $3', [id, newId, at]);
        await tx.query('update expenses set last_month = $2 where id = $1', [id, addMonths(at, -1)]);
        await tx.query('delete from expense_amounts where expense_id = $1 and from_month > $2', [id, addMonths(at, -1)]);
      } else {
        await tx.query(
          `update expenses set category_id = $2, person_id = $3, title = $4, first_month = $5, day = $6, every = $7, last_month = $8, remind_days = $9
           where id = $1`,
          [id, input.categoryId, input.personId, input.title, input.firstMonth, input.day, input.every, input.lastMonth, input.remindDays],
        );
        if (!sameSchedule(e, input)) {
          await tx.query('delete from expense_amounts where expense_id = $1', [id]);
          await tx.query('insert into expense_amounts (expense_id, from_month, amount) values ($1, $2, $3)', [id, input.firstMonth, input.amount]);
        } else {
          await tx.query('delete from expense_amounts where expense_id = $1 and from_month >= $2', [id, at]);
          await tx.query('update expense_months set amount = null where expense_id = $1 and month >= $2', [id, at]);
          const from = at === e.firstMonth ? e.firstMonth : at;
          await tx.query('insert into expense_amounts (expense_id, from_month, amount) values ($1, $2, $3)', [id, from, input.amount]);
        }
      }
    } else throw bad('Укажите: только этот месяц или этот и следующие');
    await tx.query('update expenses set version = version + 1 where id = $1', [id]);
  });
  await resetChecked(ctx.sql, cal);
  return loadState(ctx.sql, ctx.userId, cal, ctx.now);
}

export async function deleteExpense(ctx: Ctx, cal: string, id: string, req: Request): Promise<CalendarState> {
  await requireMember(ctx.sql, ctx.userId, cal);
  const q = new URL(req.url).searchParams;
  const scope = q.get('scope');
  await ctx.sql.tx(async (tx) => {
    const e = await loadExpense(ctx, cal, id, tx);
    if (scope === 'all' || e.every === null) {
      await tx.query('delete from expenses where id = $1', [id]);
      return;
    }
    const at: Month = month(q.get('month'));
    if (scope === 'month') {
      if (!occurrence(e, at)) throw notFound();
      await tx.query(
        `insert into expense_months (expense_id, month, skipped) values ($1, $2, true)
         on conflict (expense_id, month) do update set skipped = true`,
        [id, at],
      );
    } else if (scope === 'following') {
      if (at <= e.firstMonth) {
        await tx.query('delete from expenses where id = $1', [id]);
        return;
      }
      await tx.query('update expenses set last_month = $2 where id = $1', [id, addMonths(at, -1)]);
      await tx.query('delete from expense_months where expense_id = $1 and month >= $2', [id, at]);
    } else throw bad('Укажите, что удалить');
    await tx.query('update expenses set version = version + 1 where id = $1', [id]);
  });
  return loadState(ctx.sql, ctx.userId, cal, ctx.now);
}

/** Отметка «оплачено» передаётся как состояние: повтор ничего не меняет. */
export async function setPaid(ctx: Ctx, cal: string, id: string, rawMonth: string, req: Request): Promise<CalendarState> {
  await requireMember(ctx.sql, ctx.userId, cal);
  const b = await body(req);
  const paid = bool(b.paid, 'Оплачено');
  const fromSavings = bool(b.fromSavings, 'Списать из отложенного');
  if (!/^\d{4}-\d{2}$/.test(rawMonth)) throw notFound();
  const at = month(rawMonth);
  await ctx.sql.tx(async (tx) => {
    const [calRow] = await tx.query<{ savings: number | null; hint_enabled: boolean }>(
      'select savings, hint_enabled from calendars where id = $1 for update',
      [cal],
    );
    const e = await loadExpense(ctx, cal, id, tx);
    if (e.kind === 'income') throw bad('Доход не отмечается оплаченным');
    const occ = occurrence(e, at);
    if (!occ) throw notFound();
    if (occ.paid === paid) return;
    const mark = e.months.find((m) => m.month === at);

    if (paid) {
      // Списание из общей суммы выдало бы скрытую запись (описание, 5.6).
      const canTake = fromSavings && e.every !== 1 && calRow.hint_enabled && calRow.savings !== null && e.hiddenFrom.length === 0;
      const take = canTake ? Math.min(occ.amount, calRow.savings!) : 0;
      await tx.query(
        `insert into expense_months (expense_id, month, paid_at, paid_by, from_savings) values ($1, $2, to_timestamp($3), $4, $5)
         on conflict (expense_id, month) do update set paid_at = excluded.paid_at, paid_by = excluded.paid_by, from_savings = excluded.from_savings`,
        [id, at, ctx.now, ctx.userId, take],
      );
      if (take > 0) await tx.query('update calendars set savings = savings - $2 where id = $1', [cal, take]);
    } else {
      const back = mark?.fromSavings ?? 0;
      await tx.query('update expense_months set paid_at = null, paid_by = null, from_savings = 0 where expense_id = $1 and month = $2', [id, at]);
      if (back > 0) await tx.query('update calendars set savings = least(coalesce(savings, 0) + $2, 1000000000) where id = $1', [cal, back]);
    }
  });
  return loadState(ctx.sql, ctx.userId, cal, ctx.now);
}

/** Список «скрыть от» (описание, 5.7). */
export async function putHidden(ctx: Ctx, cal: string, id: string, req: Request): Promise<CalendarState> {
  await requireMember(ctx.sql, ctx.userId, cal);
  const b = await body(req);
  await ctx.sql.tx(async (tx) => {
    await visibleExpense(tx, ctx.userId, cal, id);
    if (!(await canEditHidden(tx, ctx.userId, cal, id))) throw new HttpError(403, 'Скрытие меняет только автор записи');
    const [row] = await tx.query<{ created_by: string | null }>('select created_by from expenses where id = $1', [id]);
    await setHidden(tx, id, await checkHidden(tx, cal, row.created_by, b.userIds));
  });
  await resetChecked(ctx.sql, cal); // снятое скрытие открывает запись для напоминаний
  return loadState(ctx.sql, ctx.userId, cal, ctx.now);
}
