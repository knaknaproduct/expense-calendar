import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { CalendarState } from '../../shared/types';
import { demoState, exp } from '../shared/fixtures';
import { cleanupApp, renderApp } from './helpers';

afterEach(cleanupApp);

const UUID = /^[0-9a-f-]{36}$/;
const label = (l: string) => screen.getByLabelText(l);
const set = (l: string, v: string) => fireEvent.change(label(l), { target: { value: v } });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
const kind = (k: string) => fireEvent.click(screen.getByRole('button', { name: k }));

async function openNew() {
  fireEvent.click((await screen.findAllByRole('button', { name: 'Добавить трату' }))[0]);
  await screen.findByRole('heading', { name: 'Новая трата' });
}
async function openExisting(category: string, title: string) {
  const cat = (await screen.findAllByTestId('category')).find((c) => c.textContent!.includes(category))!;
  fireEvent.click(within(cat).getByText(category));
  fireEvent.click(within(cat).getByText(title));
  await screen.findByRole('heading', { name: 'Изменить трату' });
}

test('четыре вида, у каждого свои поля', async () => {
  renderApp(demoState());
  await openNew();
  expect(screen.getByRole('button', { name: 'Подарок' })).toHaveAttribute('aria-pressed', 'true');
  for (const l of ['Кому', 'Повод', 'День', 'Месяц', 'Сумма', 'Повтор', 'Категория']) expect(label(l)).toBeInTheDocument();
  expect(screen.getByRole('group', { name: 'Напомнить' })).toBeInTheDocument();

  kind('Платёж');
  for (const l of ['Название', 'Категория', 'Сумма', 'Повтор', 'Число', 'Первый месяц', 'Последний месяц']) expect(label(l)).toBeInTheDocument();
  expect(screen.queryByLabelText('Кому')).toBeNull();

  kind('Разовая');
  for (const l of ['Название', 'Категория', 'Сумма', 'Месяц', 'Число']) expect(label(l)).toBeInTheDocument();
  expect(screen.queryByLabelText('Повтор')).toBeNull();

  kind('Доход');
  for (const l of ['Название', 'Сумма', 'Повтор', 'Число', 'Первый месяц']) expect(label(l)).toBeInTheDocument();
  for (const l of ['Категория', 'Кому']) expect(screen.queryByLabelText(l)).toBeNull();
  expect(screen.queryByRole('group', { name: 'Напомнить' })).toBeNull();
  expect(screen.queryByText(/Скрыть от/)).toBeNull();
});

test('подарок маме на 12 марта', async () => {
  const { mutations } = renderApp(demoState());
  await openNew();
  set('Кому', 'p-mama');
  set('Повод', 'День рождения');
  set('День', '12');
  set('Месяц', '3');
  set('Сумма', '7 000');
  save();
  await waitFor(() => expect(mutations()).toHaveLength(1));
  const [m] = mutations();
  expect(m).toMatchObject({ method: 'POST', path: '/api/calendars/cal/expenses' });
  expect(m.body).toMatchObject({
    kind: 'gift', personId: 'p-mama', title: 'День рождения', firstMonth: '2027-03', day: 12, every: 12,
    lastMonth: null, remindDays: [14, 3], categoryId: 'c-gift', amount: 7000,
  });
  expect((m.body as { id: string }).id).toMatch(UUID);
  await waitFor(() => expect(screen.queryByRole('heading', { name: 'Новая трата' })).toBeNull());
});

test('праздник без человека и новый человек в «Кому»', async () => {
  const state = demoState();
  const { mutations } = renderApp(state, {
    routes: { 'POST /api/calendars/cal/people': (): CalendarState => ({ ...state, people: [...state.people, { id: 'p-lena', name: 'Лена' }] }) },
  });
  await openNew();
  set('Кому', '__new');
  set('Имя нового человека', 'Лена');
  fireEvent.click(screen.getByRole('button', { name: 'Добавить' }));
  await waitFor(() => expect(label('Кому')).toHaveValue('p-lena'));
  expect(mutations()[0]).toMatchObject({ method: 'POST', path: '/api/calendars/cal/people', body: { name: 'Лена' } });

  set('Кому', '');
  set('Повод', 'Новый год');
  set('День', '31');
  set('Месяц', '12');
  set('Сумма', '12000');
  save();
  await waitFor(() => expect(mutations()).toHaveLength(2));
  expect(mutations()[1].body).toMatchObject({ personId: null, firstMonth: '2026-12', day: 31 });
});

test('платёж по умолчанию ежемесячный, разовая напоминает за 14 дней', async () => {
  const { mutations } = renderApp(demoState());
  await openNew();
  kind('Платёж');
  set('Название', 'Аренда');
  set('Сумма', '30000');
  save();
  await waitFor(() => expect(mutations()).toHaveLength(1));
  expect(mutations()[0].body).toMatchObject({ kind: 'payment', every: 1, remindDays: [3], day: null, firstMonth: '2026-12', lastMonth: null });
  expect((mutations()[0].body as { categoryId: string }).categoryId).not.toBe('c-gift');

  await openNew();
  kind('Разовая');
  set('Название', 'Страховка');
  set('Месяц', '2027-04');
  set('Сумма', '9000');
  save();
  await waitFor(() => expect(mutations()).toHaveLength(2));
  expect(mutations()[1].body).toMatchObject({ kind: 'one_off', every: null, remindDays: [14], firstMonth: '2027-04' });
});

test('двойное нажатие «Сохранить» отправляет один запрос', async () => {
  const { mutations } = renderApp(demoState());
  await openNew();
  kind('Платёж');
  set('Название', 'Аренда');
  set('Сумма', '30000');
  save();
  save();
  await waitFor(() => expect(mutations()).toHaveLength(1));
  await new Promise((r) => setTimeout(r, 20));
  expect(mutations()).toHaveLength(1);
});

test('ошибка связи: поля на месте, повтор с тем же номером', async () => {
  let n = 0;
  const state = demoState();
  const { mutations } = renderApp(state, { routes: { 'POST /api/calendars/cal/expenses': () => (++n === 1 ? { __status: 503, error: 'нет связи' } : state) } });
  await openNew();
  kind('Платёж');
  set('Название', 'Аренда');
  set('Сумма', '30000');
  save();
  expect(await screen.findByText(/Не удалось сохранить/)).toBeInTheDocument();
  expect(label('Название')).toHaveValue('Аренда');
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  await waitFor(() => expect(mutations()).toHaveLength(2));
  expect((mutations()[1].body as { id: string }).id).toBe((mutations()[0].body as { id: string }).id);
});

test('сумма с копейками не принимается', async () => {
  const { mutations } = renderApp(demoState());
  await openNew();
  kind('Платёж');
  set('Название', 'Аренда');
  set('Сумма', '7000,50');
  save();
  expect(await screen.findByText('Введите сумму целым числом')).toBeInTheDocument();
  expect(mutations()).toHaveLength(0);
});

test('изменение суммы повторяющейся траты: только этот месяц', async () => {
  const { mutations } = renderApp(demoState());
  await openExisting('Кредиты', 'Ипотека');
  expect(label('Сумма')).toHaveValue('25 000');
  set('Сумма', '26000');
  save();
  const ask = await screen.findByRole('dialog', { name: 'Изменить сумму' });
  expect(within(ask).getByRole('button', { name: 'Этот и все следующие' })).toBeInTheDocument();
  fireEvent.click(within(ask).getByRole('button', { name: 'Только этот месяц' }));
  await waitFor(() => expect(mutations()).toHaveLength(1));
  expect(mutations()[0].method).toBe('PATCH');
  expect(mutations()[0].path).toMatch(/^\/api\/calendars\/cal\/expenses\/e\d+$/);
  expect(mutations()[0].body).toEqual({ scope: 'month', month: '2026-12', version: 1, amount: 26000 });
});

test('изменение других полей идёт на этот и следующие без вопроса', async () => {
  const { mutations } = renderApp(demoState());
  await openExisting('Кредиты', 'Ипотека');
  set('Название', 'Ипотека Сбер');
  save();
  await waitFor(() => expect(mutations()).toHaveLength(1));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(mutations()[0].body).toMatchObject({
    scope: 'following', month: '2026-12', version: 1, title: 'Ипотека Сбер', kind: 'payment', amount: 25000, day: 5, every: 1, firstMonth: '2026-12',
  });
});

test('удаление повторяющейся: три варианта', async () => {
  const { mutations } = renderApp(demoState());
  await openExisting('Кредиты', 'Ипотека');
  fireEvent.click(screen.getByRole('button', { name: 'Удалить' }));
  const ask = await screen.findByRole('dialog', { name: 'Удалить трату' });
  for (const b of ['Только этот месяц', 'Этот и все следующие']) expect(within(ask).getByRole('button', { name: b })).toBeInTheDocument();
  fireEvent.click(within(ask).getByRole('button', { name: 'Удалить полностью' }));
  await waitFor(() => expect(mutations()).toHaveLength(1));
  expect(mutations()[0]).toMatchObject({ method: 'DELETE' });
  expect(mutations()[0].path).toMatch(/\/expenses\/e\d+\?scope=all$/);
});

test('удаление разовой: одно подтверждение', async () => {
  const s = demoState();
  s.expenses.push(exp({ kind: 'one_off', title: 'Холодильник', categoryId: 'c-home', every: null, amount: 50000 }));
  const { mutations } = renderApp(s);
  await openExisting('Дом', 'Холодильник');
  fireEvent.click(screen.getByRole('button', { name: 'Удалить' }));
  const ask = await screen.findByRole('dialog', { name: 'Удалить трату?' });
  fireEvent.click(within(ask).getByRole('button', { name: 'Удалить' }));
  await waitFor(() => expect(mutations()).toHaveLength(1));
  expect(mutations()[0].path).toMatch(/\?scope=all$/);
});

test('409: «Запись уже изменили», свежие данные, повтор с новой версией', async () => {
  let n = 0;
  const state = demoState();
  const { mutations, server } = renderApp(state, {
    routes: { [`PATCH /api/calendars/cal/expenses/${state.expenses[0].id}`]: () => (++n === 1 ? { __status: 409, error: 'Запись уже изменили' } : server.state) },
  });
  await openExisting('Кредиты', 'Ипотека');
  server.state = { ...state, expenses: state.expenses.map((e, i) => (i === 0 ? { ...e, version: 2 } : e)) };
  set('Название', 'Ипотека Сбер');
  save();
  expect(await screen.findByText('Запись уже изменили')).toBeInTheDocument();
  expect(label('Название')).toHaveValue('Ипотека Сбер');
  await waitFor(() => expect(server).toBeTruthy());
  await new Promise((r) => setTimeout(r, 20)); // свежее состояние загружено
  save();
  await waitFor(() => expect(mutations()).toHaveLength(2));
  expect(mutations()[1].body).toMatchObject({ version: 2, title: 'Ипотека Сбер' });
});

test('«+ новый человек» без добавления не уходит на сервер', async () => {
  const { mutations } = renderApp(demoState());
  await openNew();
  set('Кому', '__new');
  set('Повод', 'День рождения');
  set('День', '12');
  set('Месяц', '3');
  set('Сумма', '7000');
  save();
  expect(await screen.findByText('Добавьте человека или выберите из списка')).toBeInTheDocument();
  expect(mutations()).toHaveLength(0);
});

test('номер новой траты есть и без crypto.randomUUID (старые телефоны)', async () => {
  const { uuid } = await import('../../src/lib/uuid');
  const original = crypto.randomUUID;
  Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
  try {
    expect(uuid()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  } finally {
    Object.defineProperty(crypto, 'randomUUID', { value: original, configurable: true });
  }
});
