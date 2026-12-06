// Настройки календаря, «Отложено», категории и люди.
import { CURRENCIES, LIMITS } from '../shared/limits';
import type { CalendarState, Currency } from '../shared/types';
import { bad, body, HttpError, str, UUID } from './http';
import { visibleTo } from './hidden';
import { loadState, requireMember, type Ctx } from './state';
import { bool, int, uuid } from './validate';

const COLOR = /^#[0-9a-f]{6}$/;
const notFound = () => new HttpError(404, 'Не найдено');
const color = (v: unknown) => {
  if (typeof v !== 'string' || !COLOR.test(v.toLowerCase())) throw bad('Цвет: ожидается #rrggbb');
  return v.toLowerCase();
};

export async function patchCalendar(ctx: Ctx, cal: string, req: Request): Promise<CalendarState> {
  const role = await requireMember(ctx.sql, ctx.userId, cal);
  const b = await body(req);
  if (b.name !== undefined) {
    if (role !== 'owner') throw new HttpError(403, 'Переименовать календарь может только владелец');
    await ctx.sql.query('update calendars set name = $2 where id = $1', [cal, str(b.name, 'Название', 1, 60)]);
  }
  if (b.currency !== undefined) {
    if (!CURRENCIES.includes(b.currency as Currency)) throw bad('Неизвестная валюта');
    await ctx.sql.query('update calendars set currency = $2 where id = $1', [cal, b.currency]);
  }
  if (b.hintEnabled !== undefined) {
    await ctx.sql.query('update calendars set hint_enabled = $2 where id = $1', [cal, bool(b.hintEnabled, 'Подсказка')]);
  }
  return loadState(ctx.sql, ctx.userId, cal, ctx.now);
}

export async function putSavings(ctx: Ctx, cal: string, req: Request): Promise<CalendarState> {
  await requireMember(ctx.sql, ctx.userId, cal);
  const value = int((await body(req)).amount, 'Отложено', 0, 1_000_000_000);
  await ctx.sql.query('update calendars set savings = $2, savings_updated_at = to_timestamp($3), savings_updated_by = $4 where id = $1', [
    cal, value, ctx.now, ctx.userId,
  ]);
  return loadState(ctx.sql, ctx.userId, cal, ctx.now);
}

async function count(ctx: Ctx, table: 'categories' | 'people' | 'expenses', cal: string): Promise<number> {
  const [r] = await ctx.sql.query<{ n: number }>(`select count(*)::int as n from ${table} where calendar_id = $1`, [cal]);
  return r.n;
}

export async function categoriesRoute(ctx: Ctx, cal: string, req: Request, id: string | undefined): Promise<CalendarState> {
  await requireMember(ctx.sql, ctx.userId, cal);
  const { sql } = ctx;
  if (req.method === 'POST' && id === undefined) {
    const b = await body(req);
    const name = str(b.name, 'Название', 1, 40);
    const c = color(b.color);
    await sql.tx(async (tx) => {
      await tx.query('select 1 from calendars where id = $1 for update', [cal]); // счётчик не обходится параллельными запросами
      if ((await count({ ...ctx, sql: tx }, 'categories', cal)) >= LIMITS.categories) throw new HttpError(409, `Не больше ${LIMITS.categories} категорий`);
      await tx.query(
        'insert into categories (calendar_id, name, color, sort) select $1, $2, $3, coalesce(max(sort) + 1, 0) from categories where calendar_id = $1',
        [cal, name, c],
      );
    });
    return loadState(sql, ctx.userId, cal, ctx.now);
  }
  if (id === undefined || !UUID.test(id)) throw notFound();
  const [row] = await sql.query('select 1 from categories where id = $1 and calendar_id = $2', [id, cal]);
  if (!row) throw notFound();

  if (req.method === 'PATCH') {
    const b = await body(req);
    if (b.name !== undefined) await sql.query('update categories set name = $2 where id = $1', [id, str(b.name, 'Название', 1, 40)]);
    if (b.color !== undefined) await sql.query('update categories set color = $2 where id = $1', [id, color(b.color)]);
    return loadState(sql, ctx.userId, cal, ctx.now);
  }
  if (req.method === 'DELETE') {
    const toRaw = new URL(req.url).searchParams.get('to');
    await sql.tx(async (tx) => {
      if ((await count({ ...ctx, sql: tx }, 'categories', cal)) <= 1) throw new HttpError(409, 'Последнюю категорию удалить нельзя');
      const [used] = await tx.query<{ n: number }>(
        'select ((select count(*) from expenses where category_id = $1) + (select count(*) from facts where category_id = $1))::int as n',
        [id],
      );
      if (used.n > 0) {
        if (toRaw === null) throw new HttpError(409, 'Выберите, куда перенести траты');
        const to = uuid(toRaw, 'Куда перенести');
        if (to === id) throw bad('Нельзя перенести траты в удаляемую категорию');
        const [target] = await tx.query('select 1 from categories where id = $1 and calendar_id = $2', [to, cal]);
        if (!target) throw bad('Категория для переноса не найдена');
        await tx.query('update expenses set category_id = $2, version = version + 1 where category_id = $1', [id, to]);
        await tx.query('update facts set category_id = $2 where category_id = $1', [id, to]);
      }
      await tx.query('delete from categories where id = $1', [id]);
    });
    return loadState(sql, ctx.userId, cal, ctx.now);
  }
  throw notFound();
}

export async function peopleRoute(ctx: Ctx, cal: string, req: Request, id: string | undefined): Promise<CalendarState> {
  await requireMember(ctx.sql, ctx.userId, cal);
  const { sql } = ctx;
  if (req.method === 'POST' && id === undefined) {
    const name = str((await body(req)).name, 'Имя', 1, 40);
    await sql.tx(async (tx) => {
      await tx.query('select 1 from calendars where id = $1 for update', [cal]);
      if ((await count({ ...ctx, sql: tx }, 'people', cal)) >= LIMITS.people) throw new HttpError(409, `Не больше ${LIMITS.people} человек`);
      await tx.query('insert into people (calendar_id, name, created_at) values ($1, $2, clock_timestamp())', [cal, name]);
    });
    return loadState(sql, ctx.userId, cal, ctx.now);
  }
  if (id === undefined || !UUID.test(id)) throw notFound();
  const [row] = await sql.query('select 1 from people where id = $1 and calendar_id = $2', [id, cal]);
  if (!row) throw notFound();
  if (req.method === 'PATCH') {
    await sql.query('update people set name = $2 where id = $1', [id, str((await body(req)).name, 'Имя', 1, 40)]);
    return loadState(sql, ctx.userId, cal, ctx.now);
  }
  if (req.method === 'DELETE') {
    // Удаляются только видимые удаляющему траты; карточка остаётся, пока у человека есть скрытые от него (описание, 5.7).
    await sql.tx(async (tx) => {
      await tx.query(`delete from expenses e where e.person_id = $1 and ${visibleTo('e', '$2')}`, [id, ctx.userId]);
      await tx.query('delete from people p where p.id = $1 and not exists (select 1 from expenses e where e.person_id = p.id)', [id]);
    });
    return loadState(sql, ctx.userId, cal, ctx.now);
  }
  throw notFound();
}

export { count };
