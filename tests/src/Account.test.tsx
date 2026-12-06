import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { CalendarState } from '../../shared/types';
import { demoState } from '../shared/fixtures';
import { cleanupApp, renderApp } from './helpers';

afterEach(cleanupApp);

const empty = (): CalendarState => ({ ...demoState(), expenses: [], people: [] });

test('без согласия — экран согласия; «Согласен» → POST …/consent и главный', async () => {
  const { mutations } = renderApp(demoState(), { profile: { remindHour: 10, botAllowed: true, consentVersion: null } });
  expect(await screen.findByRole('heading', { name: 'Календарь расходов' })).toBeInTheDocument();
  expect(screen.getByText(/Настройки → Удалить мои данные/)).toBeInTheDocument();
  expect(screen.getByText(/за пределами России/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Согласен, продолжить' }));
  await waitFor(() => expect(mutations()).toEqual([{ method: 'POST', path: '/api/me/consent', body: { version: 1 } }]));
  expect(await screen.findByTestId('month-sum')).toBeInTheDocument();
  expect(screen.queryByText('Кого поздравляете?')).not.toBeInTheDocument();
});

test('согласие уже дано — экрана нет', async () => {
  renderApp(demoState());
  expect(await screen.findByTestId('month-sum')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Согласен, продолжить' })).not.toBeInTheDocument();
});

test('первый запуск: человек, праздник и платёж → траты созданы', async () => {
  let s = empty();
  const { mutations } = renderApp(s, {
    profile: { remindHour: 10, botAllowed: true, consentVersion: null },
    routes: {
      'POST /api/calendars/cal/people': (b: unknown) => (s = { ...s, people: [...s.people, { id: 'p-new', name: (b as { name: string }).name }] }),
      'POST /api/calendars/cal/expenses': (b: unknown) => (s = { ...s, expenses: [...s.expenses, { ...(b as Record<string, unknown>), amounts: [], months: [], version: 1, createdBy: 'u-me', hiddenFrom: [] } as never] }),
    },
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Согласен, продолжить' }));
  expect(await screen.findByRole('heading', { name: 'Кого поздравляете?' })).toBeInTheDocument();
  const row = screen.getByTestId('onb-person');
  fireEvent.change(within(row).getByLabelText('Имя'), { target: { value: 'Мама' } });
  fireEvent.change(within(row).getByLabelText('День'), { target: { value: '5' } });
  fireEvent.change(within(row).getByLabelText('Месяц'), { target: { value: '3' } });
  fireEvent.change(within(row).getByLabelText('Сумма'), { target: { value: '3 000' } });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Новый год' }));
  fireEvent.change(screen.getByLabelText('Новый год, сумма'), { target: { value: '5000' } });
  fireEvent.click(screen.getByRole('button', { name: 'Дальше' }));
  expect(await screen.findByRole('heading', { name: 'Какие платежи каждый месяц?' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Коммуналка' }));
  fireEvent.change(screen.getByLabelText('Коммуналка, сумма'), { target: { value: '8000' } });
  fireEvent.click(screen.getByRole('button', { name: 'Готово' }));
  await waitFor(() => expect(mutations()).toHaveLength(5));
  const m = mutations().slice(1);
  expect(m[0]).toEqual({ method: 'POST', path: '/api/calendars/cal/people', body: { name: 'Мама' } });
  expect(m[1].body).toMatchObject({ kind: 'gift', personId: 'p-new', categoryId: 'c-gift', title: 'День рождения', day: 5, firstMonth: '2027-03', every: 12, amount: 3000 });
  expect(m[2].body).toMatchObject({ kind: 'gift', personId: null, categoryId: 'c-gift', title: 'Новый год', day: 31, firstMonth: '2026-12', every: 12, amount: 5000 });
  expect(m[3].body).toMatchObject({ kind: 'payment', categoryId: 'c-home', title: 'Коммуналка', day: null, firstMonth: '2026-12', every: 1, amount: 8000 });
  expect(await screen.findByTestId('month-sum')).toBeInTheDocument();
});

test('первый запуск: оба шага можно пропустить', async () => {
  const { mutations } = renderApp(empty(), { profile: { remindHour: 10, botAllowed: true, consentVersion: null } });
  fireEvent.click(await screen.findByRole('button', { name: 'Согласен, продолжить' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Пропустить' }));
  await screen.findByRole('heading', { name: 'Какие платежи каждый месяц?' });
  fireEvent.click(screen.getByRole('button', { name: 'Пропустить' }));
  expect(await screen.findByText('Добавьте первую трату')).toBeInTheDocument();
  expect(mutations()).toHaveLength(1);
});

test('отмеченный пункт без суммы — «Дальше» недоступна', async () => {
  renderApp(empty(), { profile: { remindHour: 10, botAllowed: true, consentVersion: null } });
  fireEvent.click(await screen.findByRole('button', { name: 'Согласен, продолжить' }));
  await screen.findByRole('heading', { name: 'Кого поздравляете?' });
  fireEvent.click(screen.getByRole('checkbox', { name: '8 Марта' }));
  expect(screen.getByRole('button', { name: 'Дальше' })).toBeDisabled();
});

test('удалить мои данные: подтверждение → DELETE /api/me → «Данные удалены»', async () => {
  const { mutations } = renderApp(demoState());
  fireEvent.click(await screen.findByRole('button', { name: 'Настройки' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Удалить мои данные' }));
  const sheet = screen.getByRole('dialog', { name: 'Удалить мои данные?' });
  expect(within(sheet).getByText(/календари, где вы один/)).toBeInTheDocument();
  fireEvent.click(within(sheet).getByRole('button', { name: 'Удалить' }));
  await waitFor(() => expect(mutations()).toEqual([{ method: 'DELETE', path: '/api/me', body: undefined }]));
  expect(await screen.findByRole('heading', { name: 'Данные удалены' })).toBeInTheDocument();
});
