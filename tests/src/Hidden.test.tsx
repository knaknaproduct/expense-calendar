import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { CalendarState } from '../../shared/types';
import { demoState } from '../shared/fixtures';
import { cleanupApp, renderApp } from './helpers';

afterEach(cleanupApp);

const ANYA = { userId: 'u-anya', name: 'Аня', role: 'editor' as const };
const PETYA = { userId: 'u-petya', name: 'Петя', role: 'editor' as const };
const shared = (extra = [ANYA]): CalendarState => ({ ...demoState(), members: [...demoState().members, ...extra] });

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
const set = (l: string, v: string) => fireEvent.change(screen.getByLabelText(l), { target: { value: v } });

test('один участник: поля «Скрыть от» нет', async () => {
  renderApp(demoState());
  await openNew();
  expect(screen.queryByRole('group', { name: 'Скрыть от' })).toBeNull();
});

test('новая трата скрыта от Ани', async () => {
  const { mutations } = renderApp(shared());
  await openNew();
  const group = screen.getByRole('group', { name: 'Скрыть от' });
  fireEvent.click(within(group).getByRole('checkbox', { name: 'Аня' }));
  expect(within(group).getByText('Аня не увидит запись и её сумму в итогах')).toBeInTheDocument();
  set('Повод', 'День рождения');
  set('День', '12');
  set('Месяц', '3');
  set('Сумма', '7000');
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
  await waitFor(() => expect(mutations()).toHaveLength(1));
  expect(mutations()[0].body).toMatchObject({ hiddenFrom: ['u-anya'] });
});

test('чужая запись, автор в календаре: «Скрыть от» только для просмотра', async () => {
  const s = shared([ANYA, PETYA]);
  s.expenses[0] = { ...s.expenses[0], createdBy: 'u-anya' }; // Ипотека
  renderApp(s);
  await openExisting('Кредиты', 'Ипотека');
  const group = screen.getByRole('group', { name: 'Скрыть от' });
  expect(within(group).getByRole('checkbox', { name: 'Петя' })).toBeDisabled();
  expect(within(group).queryByRole('checkbox', { name: 'Аня' })).toBeNull(); // от автора скрыть нельзя
  expect(within(group).getByText('Меняет только автор записи')).toBeInTheDocument();
});

test('своя запись: только скрытие — один PUT без вопроса', async () => {
  const s = shared();
  const { mutations } = renderApp(s);
  await openExisting('Кредиты', 'Ипотека');
  fireEvent.click(within(screen.getByRole('group', { name: 'Скрыть от' })).getByRole('checkbox', { name: 'Аня' }));
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
  await waitFor(() => expect(mutations()).toHaveLength(1));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(mutations()[0]).toEqual({ method: 'PUT', path: `/api/calendars/cal/expenses/${s.expenses[0].id}/hidden`, body: { userIds: ['u-anya'] } });
});

test('сумма и скрытие: сначала скрытие, потом сумма', async () => {
  const s = shared();
  const { mutations } = renderApp(s);
  await openExisting('Кредиты', 'Ипотека');
  set('Сумма', '26000');
  fireEvent.click(within(screen.getByRole('group', { name: 'Скрыть от' })).getByRole('checkbox', { name: 'Аня' }));
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
  fireEvent.click(within(await screen.findByRole('dialog', { name: 'Изменить сумму' })).getByRole('button', { name: 'Этот и все следующие' }));
  await waitFor(() => expect(mutations()).toHaveLength(2));
  expect(mutations().map((m) => m.method)).toEqual(['PUT', 'PATCH']);
  expect(mutations()[1].body).toMatchObject({ scope: 'following', amount: 26000 });
});

test('оплата скрытой записи не спрашивает про отложенное', async () => {
  const s = { ...shared(), savings: 50000, savingsUpdatedAt: '2026-12-01T10:00:00.000Z' };
  const ny = s.expenses.find((e) => e.title === 'Новый год')!;
  ny.hiddenFrom = ['u-anya'];
  const { mutations } = renderApp(s);
  const gifts = (await screen.findAllByTestId('category')).find((c) => c.textContent!.includes('Подарки'))!;
  fireEvent.click(within(gifts).getByText('Подарки и праздники'));
  fireEvent.click(within(gifts).getByRole('checkbox', { name: 'Новый год оплачено' }));
  await waitFor(() => expect(mutations()).toHaveLength(1));
  expect(screen.queryByText('Списать из отложенного?')).toBeNull();
  expect(mutations()[0].body).toEqual({ paid: true, fromSavings: false });
});
