import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { demoState } from '../shared/fixtures';
import { cleanupApp, renderApp } from './helpers';

afterEach(cleanupApp);

async function openSettings() {
  fireEvent.click(await screen.findByRole('button', { name: 'Настройки' }));
  await screen.findByRole('heading', { name: 'Настройки' });
}
const saved = { savings: 10000, savingsUpdatedAt: '2026-12-01T10:00:00.000Z' };

test('переключатель подсказки', async () => {
  const { mutations } = renderApp({ ...demoState(), ...saved });
  await openSettings();
  const sw = screen.getByRole('switch', { name: 'Подсказка, сколько откладывать' });
  expect(sw).toHaveAttribute('aria-checked', 'true');
  fireEvent.click(sw);
  await waitFor(() => expect(mutations()).toEqual([{ method: 'PATCH', path: '/api/calendars/cal', body: { hintEnabled: false } }]));
});

test('«Отложено» с датой обновления, скрыто при выключенной подсказке', async () => {
  renderApp({ ...demoState(), ...saved });
  await openSettings();
  expect(screen.getByTestId('savings-row')).toHaveTextContent('Отложено10 000 ₽ · обновлено 1 декабря');
  cleanupApp();
  renderApp({ ...demoState(), ...saved, hintEnabled: false });
  await openSettings();
  expect(screen.queryByTestId('savings-row')).toBeNull();
});

test('переименование календаря', async () => {
  const { mutations } = renderApp(demoState());
  await openSettings();
  fireEvent.click(screen.getByRole('button', { name: /^Название/ }));
  fireEvent.change(screen.getByLabelText('Название календаря'), { target: { value: 'Дом и семья' } });
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
  await waitFor(() => expect(mutations()).toEqual([{ method: 'PATCH', path: '/api/calendars/cal', body: { name: 'Дом и семья' } }]));
});

test('смена валюты предупреждает, что суммы не пересчитываются', async () => {
  const { mutations } = renderApp(demoState());
  await openSettings();
  fireEvent.change(screen.getByLabelText('Валюта'), { target: { value: 'USD' } });
  const dialog = await screen.findByRole('dialog', { name: 'Сменить валюту?' });
  expect(within(dialog).getByText(/Суммы не пересчитываются/)).toBeInTheDocument();
  expect(mutations()).toHaveLength(0);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Сменить' }));
  await waitFor(() => expect(mutations()).toEqual([{ method: 'PATCH', path: '/api/calendars/cal', body: { currency: 'USD' } }]));
});

test('добавить категорию', async () => {
  const { mutations } = renderApp(demoState());
  await openSettings();
  fireEvent.click(screen.getByRole('button', { name: 'Добавить категорию' }));
  fireEvent.change(screen.getByLabelText('Название категории'), { target: { value: 'Машина' } });
  fireEvent.click(screen.getByRole('radio', { name: 'Цвет #8e5bc4' }));
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
  await waitFor(() => expect(mutations()).toEqual([{ method: 'POST', path: '/api/calendars/cal/categories', body: { name: 'Машина', color: '#8e5bc4' } }]));
});

test('переименовать категорию и сменить цвет', async () => {
  const { mutations } = renderApp(demoState());
  await openSettings();
  fireEvent.click(screen.getByRole('button', { name: 'Дом' }));
  const dialog = screen.getByRole('dialog', { name: 'Категория' });
  expect(within(dialog).getByRole('radio', { name: 'Цвет #23907f' })).toBeChecked();
  fireEvent.change(within(dialog).getByLabelText('Название категории'), { target: { value: 'Квартира' } });
  fireEvent.click(within(dialog).getByRole('radio', { name: 'Цвет #5f7d8c' }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));
  await waitFor(() => expect(mutations()).toEqual([{ method: 'PATCH', path: '/api/calendars/cal/categories/c-home', body: { name: 'Квартира', color: '#5f7d8c' } }]));
});

test('удаление категории с тратами: выбрать, куда перенести', async () => {
  const { mutations } = renderApp(demoState());
  await openSettings();
  fireEvent.click(screen.getByRole('button', { name: 'Дом' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Удалить' }));
  const dialog = await screen.findByRole('dialog', { name: 'Удалить «Дом»?' });
  expect(within(dialog).getByText('В категории траты: 1. Куда их перенести?')).toBeInTheDocument();
  fireEvent.change(within(dialog).getByLabelText('Перенести траты в'), { target: { value: 'c-basic' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Удалить' }));
  await waitFor(() => expect(mutations()).toEqual([{ method: 'DELETE', path: '/api/calendars/cal/categories/c-home?to=c-basic', body: undefined }]));
});

test('у последней категории нет удаления', async () => {
  const s = demoState();
  s.categories = [s.categories[0]];
  s.expenses = s.expenses.filter((e) => e.categoryId === 'c-gift');
  renderApp(s);
  await openSettings();
  fireEvent.click(screen.getByRole('button', { name: 'Подарки и праздники' }));
  expect(within(screen.getByRole('dialog')).queryByRole('button', { name: 'Удалить' })).toBeNull();
});
