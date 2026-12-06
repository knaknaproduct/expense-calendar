import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { demoState, noNewYear, withIncome } from '../shared/fixtures';
import { cleanupApp, renderApp } from './helpers';

afterEach(cleanupApp);

const bar = (name: RegExp) => screen.findByRole('button', { name });
/** Деньги на экране пишутся с неразрывными пробелами. */
const nb = (t: string) => t.replace(/(\d) (?=\d|₽)/g, '$1\u00a0').replace(/(\d) (?=\d|₽)/g, '$1\u00a0');

test('текущий месяц: осталось оплатить и шесть столбиков', async () => {
  renderApp(demoState());
  expect(await screen.findByText('Осталось оплатить')).toBeInTheDocument();
  expect(screen.getByTestId('month-sum')).toHaveTextContent('65 000 ₽');
  expect(screen.getByText('из 65 000 ₽ за месяц')).toBeInTheDocument();
  for (const m of ['Декабрь 2026: 65 000 ₽', 'Январь 2027: 53 000 ₽', 'Февраль 2027: 59 000 ₽', 'Март 2027: 68 000 ₽', 'Апрель 2027: 53 000 ₽', 'Май 2027: 57 000 ₽'])
    expect(screen.getByRole('button', { name: nb(m) })).toBeInTheDocument();
  // лента: 12 месяцев назад, текущий и 6 после него
  expect(screen.getAllByRole('button', { name: /^\S+ \d{4}: / })).toHaveLength(19);
  expect(screen.getByRole('button', { name: /^Декабрь 2026/ })).toHaveAttribute('aria-pressed', 'true');
});

test('платный календарь: лента до декабря 2028 (24 месяца после текущего)', async () => {
  renderApp({ ...demoState(), entitlements: { members: 10, aheadMonths: 24, paid: ['facts'] } });
  await screen.findByText('Осталось оплатить');
  const bars = screen.getAllByRole('button', { name: /^\S+ \d{4}: / });
  expect(bars).toHaveLength(37);
  expect(bars[bars.length - 1]).toHaveAccessibleName(/^Декабрь 2028/);
});

test('бесплатный: последний столбик — июнь 2027', async () => {
  renderApp(demoState());
  await screen.findByText('Осталось оплатить');
  const bars = screen.getAllByRole('button', { name: /^\S+ \d{4}: / });
  expect(bars[bars.length - 1]).toHaveAccessibleName(/^Июнь 2027/);
});

test('доходы: строка «Доходы · Обязательные · Свободно»', async () => {
  renderApp(withIncome());
  fireEvent.click(await bar(/^Март 2027/));
  expect(screen.getByTestId('income-line')).toHaveTextContent('Доходы 120 000 ₽ · Обязательные 68 000 ₽ · Свободно 52 000 ₽');
  expect(screen.getByTestId('month-sum')).toHaveTextContent('68 000 ₽'); // доходы не входят в сумму
});

test('доходов меньше трат: «Не хватает» выделено', async () => {
  const s = withIncome();
  s.expenses = s.expenses.filter((e) => e.title !== 'Зарплата'); // аванс 40 000 при тратах 68 000
  renderApp(s);
  fireEvent.click(await bar(/^Март 2027/));
  const warn = within(screen.getByTestId('income-line')).getByText('Не хватает 28 000 ₽');
  expect(warn).toHaveClass('warn');
});

test('без доходов строки нет', async () => {
  renderApp(demoState());
  await screen.findByText('Осталось оплатить');
  expect(screen.queryByTestId('income-line')).toBeNull();
});

test('выбор марта: сумма, категории и раскрытие подарков', async () => {
  renderApp(demoState());
  fireEvent.click(await bar(/^Март 2027/));
  expect(screen.getByText('Март 2027')).toBeInTheDocument();
  expect(screen.getByTestId('month-sum')).toHaveTextContent('68 000 ₽');
  expect(screen.queryByText('Осталось оплатить')).toBeNull();
  const cats = screen.getAllByTestId('category');
  expect(cats.map((c) => c.querySelector('summary')!.textContent)).toEqual(
    ['Подарки и праздники15 000 ₽', 'Кредиты25 000 ₽', 'Дом8 000 ₽', 'Базовые потребности20 000 ₽'].map(nb),
  );
  fireEvent.click(within(cats[0]).getByText('Подарки и праздники'));
  expect(within(cats[0]).getByText('Мама, 8 Марта')).toBeInTheDocument();
  expect(within(cats[0]).getByText('Мама, День рождения')).toBeInTheDocument();
  expect(within(cats[0]).getByText('Саша, День рождения')).toBeInTheDocument();
  expect(within(cats[0]).getByText('12 марта')).toBeInTheDocument();
  expect(within(cats[0]).getByText('20 марта')).toBeInTheDocument();
});

test('«Отложено» не вписано: просьба и «Скрыть»', async () => {
  const { mutations } = renderApp(demoState());
  expect(await screen.findByText('Впишите, сколько уже отложено')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Скрыть' }));
  await waitFor(() => expect(mutations()).toEqual([{ method: 'PATCH', path: '/api/calendars/cal', body: { hintEnabled: false } }]));
});

test('вписать «Отложено»', async () => {
  const { mutations } = renderApp(demoState());
  fireEvent.click(await screen.findByText('Впишите, сколько уже отложено'));
  fireEvent.change(screen.getByLabelText('Сколько отложено'), { target: { value: '10 000' } });
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
  await waitFor(() => expect(mutations()).toEqual([{ method: 'PUT', path: '/api/calendars/cal/savings', body: { amount: 10000 } }]));
});

test('подсказка на текущий и на будущий месяц', async () => {
  const s = { ...noNewYear(), savings: 10000, savingsUpdatedAt: '2026-12-01T10:00:00.000Z' };
  renderApp(s);
  expect(await screen.findByText(/Отложите в этом месяце/)).toHaveTextContent('Отложите в этом месяце 4 467 ₽');
  expect(screen.queryByText(/Проверьте/)).toBeNull();
  fireEvent.click(await bar(/^Март 2027/));
  expect(screen.getByTestId('hint')).toHaveTextContent('На март не хватает 11 000 ₽. Откладывайте по 3 667 ₽ в месяц');
});

test('всё отложено', async () => {
  renderApp({ ...noNewYear(), savings: 25000, savingsUpdatedAt: '2026-12-01T10:00:00.000Z' });
  expect(await screen.findByText('На ближайшие полгода всё отложено')).toBeInTheDocument();
});

test('«Отложено» обновляли в прошлом месяце: просьба проверить', async () => {
  renderApp({ ...noNewYear(), savings: 10000, savingsUpdatedAt: '2026-11-20T10:00:00.000Z' });
  expect(await screen.findByText('Проверьте, сколько отложено: сумму обновляли в ноябре')).toBeInTheDocument();
});

test('отметка ежемесячной траты уходит сразу', async () => {
  const { mutations } = renderApp({ ...demoState(), savings: 5000, savingsUpdatedAt: '2026-12-01T10:00:00.000Z' });
  await screen.findByText('Осталось оплатить');
  const credit = screen.getAllByTestId('category').find((c) => c.textContent!.includes('Кредиты'))!;
  fireEvent.click(within(credit).getByText('Кредиты'));
  fireEvent.click(within(credit).getByRole('checkbox', { name: 'Ипотека оплачено' }));
  await waitFor(() => expect(mutations()).toHaveLength(1));
  expect(mutations()[0]).toMatchObject({ method: 'PUT', body: { paid: true, fromSavings: false } });
  expect(mutations()[0].path).toMatch(/^\/api\/calendars\/cal\/expenses\/e\d+\/months\/2026-12\/paid$/);
});

test('отметка подарка спрашивает «Списать из отложенного?»', async () => {
  const { mutations } = renderApp({ ...demoState(), savings: 5000, savingsUpdatedAt: '2026-12-01T10:00:00.000Z' });
  await screen.findByText('Осталось оплатить');
  const gifts = screen.getAllByTestId('category').find((c) => c.textContent!.includes('Подарки'))!;
  fireEvent.click(within(gifts).getByText('Подарки и праздники'));
  fireEvent.click(within(gifts).getByRole('checkbox', { name: 'Новый год оплачено' }));
  expect(screen.getByText('Списать из отложенного?')).toBeInTheDocument();
  expect(mutations()).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Списать' }));
  await waitFor(() => expect(mutations()).toHaveLength(1));
  expect(mutations()[0].body).toEqual({ paid: true, fromSavings: true });
});

test('после смены даты и возврата в приложение текущим стал январь', async () => {
  const { calls } = renderApp(demoState());
  await screen.findByText('Осталось оплатить');
  const loads = calls.length;
  vi.setSystemTime(new Date('2027-01-01T09:00:00'));
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await waitFor(() => expect(screen.getByRole('button', { name: /^Январь 2027/ })).toHaveAttribute('aria-pressed', 'true'));
  expect(screen.getByText('из 53 000 ₽ за месяц')).toBeInTheDocument();
  expect(calls.length).toBeGreaterThan(loads); // данные перезагружены
});

test('нет трат: приглашение добавить первую', async () => {
  renderApp({ ...demoState(), expenses: [] });
  expect(await screen.findByText('Добавьте первую трату')).toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: 'Добавить трату' }).length).toBeGreaterThan(0);
});

test('ошибка загрузки: текст и «Повторить»', async () => {
  const { server } = renderApp(demoState(), { fail: true });
  expect(await screen.findByText('Сервер недоступен')).toBeInTheDocument();
  server.fail = false;
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  expect(await screen.findByText('Осталось оплатить')).toBeInTheDocument();
});

test('доходы месяца видны списком и открываются для изменения', async () => {
  renderApp(withIncome());
  const incomes = await screen.findByTestId('incomes');
  fireEvent.click(within(incomes).getByText('Доходы'));
  expect(within(incomes).queryByRole('checkbox')).toBeNull();
  fireEvent.click(within(incomes).getByText('Зарплата'));
  expect(await screen.findByRole('heading', { name: 'Изменить трату' })).toBeInTheDocument();
  expect(screen.getByLabelText('Название')).toHaveValue('Зарплата');
});
