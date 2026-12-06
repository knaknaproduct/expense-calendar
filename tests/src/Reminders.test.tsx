import { fireEvent, screen, waitFor } from '@testing-library/react';
import { demoState } from '../shared/fixtures';
import { cleanupApp, renderApp } from './helpers';

afterEach(cleanupApp);

const BLOCKED = 'Напоминания не приходят: бот не может вам писать';
async function openSettings() {
  fireEvent.click(await screen.findByRole('button', { name: 'Настройки' }));
  await screen.findByRole('heading', { name: 'Настройки' });
}
const set = (l: string, v: string) => fireEvent.change(screen.getByLabelText(l), { target: { value: v } });

test('«Мои напоминания» выключаются: PUT …/reminders { on: false }', async () => {
  const { mutations } = renderApp(demoState());
  await openSettings();
  const sw = screen.getByRole('switch', { name: 'Мои напоминания' });
  expect(sw).toHaveAttribute('aria-checked', 'true');
  fireEvent.click(sw);
  await waitFor(() => expect(screen.getByRole('switch', { name: 'Мои напоминания' })).toHaveAttribute('aria-checked', 'false'));
  expect(mutations()).toEqual([expect.objectContaining({ method: 'PUT', path: '/api/calendars/cal/reminders', body: { on: false } })]);
});

test('час 21:00 уходит PATCH /api/me { remindHour: 21 }', async () => {
  const { mutations } = renderApp(demoState());
  await openSettings();
  expect(screen.getByLabelText('Время напоминаний')).toHaveValue('10');
  expect(screen.getByText('Для всех ваших календарей')).toBeInTheDocument();
  set('Время напоминаний', '21');
  await waitFor(() => expect(mutations()).toEqual([expect.objectContaining({ method: 'PATCH', path: '/api/me', body: { remindHour: 21 } })]));
  expect(screen.getByLabelText('Время напоминаний')).toHaveValue('21');
  expect(screen.getByRole('option', { name: '21:00' })).toBeInTheDocument();
});

test('бот не может писать: текст и «Разрешить»; согласие → PATCH { botAllowed: true }, текст пропал', async () => {
  const { mutations, requestWriteAccess } = renderApp(demoState(), { profile: { remindHour: 10, botAllowed: false }, writeAccess: true });
  await openSettings();
  expect(screen.getByText(BLOCKED)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Разрешить' }));
  await waitFor(() => expect(screen.queryByText(BLOCKED)).toBeNull());
  expect(requestWriteAccess).toHaveBeenCalledTimes(1);
  expect(mutations()).toEqual([expect.objectContaining({ method: 'PATCH', path: '/api/me', body: { botAllowed: true } })]);
});

test('отказ в «Разрешить»: PATCH не уходит, текст остаётся', async () => {
  const { mutations, requestWriteAccess } = renderApp(demoState(), { profile: { remindHour: 10, botAllowed: false }, writeAccess: false });
  await openSettings();
  fireEvent.click(screen.getByRole('button', { name: 'Разрешить' }));
  await waitFor(() => expect(requestWriteAccess).toHaveBeenCalledTimes(1));
  expect(mutations()).toEqual([]);
  expect(screen.getByText(BLOCKED)).toBeInTheDocument();
});

async function addPayment(title: string, remind: boolean) {
  fireEvent.click((await screen.findAllByRole('button', { name: 'Добавить трату' }))[0]);
  await screen.findByRole('heading', { name: 'Новая трата' });
  fireEvent.click(screen.getByRole('button', { name: 'Платёж' }));
  set('Название', title);
  set('Сумма', '500');
  if (!remind) for (const c of screen.getAllByRole('checkbox', { checked: true })) fireEvent.click(c);
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
  await screen.findAllByRole('button', { name: 'Добавить трату' });
}

test('первая трата с напоминанием просит разрешение один раз; без напоминаний — не просит', async () => {
  const { requestWriteAccess, mutations } = renderApp(demoState(), { profile: { remindHour: 10, botAllowed: false }, writeAccess: false });
  await addPayment('Без напоминаний', false);
  expect(requestWriteAccess).not.toHaveBeenCalled();
  await addPayment('Интернет', true);
  await waitFor(() => expect(requestWriteAccess).toHaveBeenCalledTimes(1));
  await addPayment('Телефон', true);
  expect(requestWriteAccess).toHaveBeenCalledTimes(1);
  expect(mutations().filter((m) => m.path === '/api/me')).toEqual([]);
});

test('согласие при сохранении траты: PATCH { botAllowed: true }', async () => {
  const { mutations } = renderApp(demoState(), { profile: { remindHour: 10, botAllowed: false }, writeAccess: true });
  await addPayment('Интернет', true);
  await waitFor(() => expect(mutations().filter((m) => m.path === '/api/me')).toEqual([expect.objectContaining({ method: 'PATCH', body: { botAllowed: true } })]));
});

test('бот уже может писать — ни текста, ни запроса', async () => {
  const { requestWriteAccess } = renderApp(demoState());
  await addPayment('Интернет', true);
  await openSettings();
  expect(screen.queryByText(BLOCKED)).toBeNull();
  expect(requestWriteAccess).not.toHaveBeenCalled();
});

test('запросы несут x-tz', async () => {
  const { tzs } = renderApp(demoState());
  await screen.findAllByRole('button', { name: 'Добавить трату' });
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  expect(tzs.length).toBeGreaterThan(0);
  expect(tzs.every((t) => t === tz)).toBe(true);
});
