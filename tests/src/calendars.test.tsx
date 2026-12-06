import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { CalendarState } from '../../shared/types';
import { demoState } from '../shared/fixtures';
import { cleanupApp, renderApp } from './helpers';

afterEach(cleanupApp);

const personal = (): CalendarState => ({ ...demoState(), id: 'cal2', name: 'Личный', expenses: [] });
const two = { calendars: [{ id: 'cal', name: 'Семья', role: 'owner' as const }, { id: 'cal2', name: 'Личный', role: 'editor' as const }], others: { cal2: personal() } };

test('переключение календаря запоминается', async () => {
  const { calls } = renderApp(demoState(), two);
  fireEvent.click(await screen.findByRole('button', { name: 'Календарь: Семья' }));
  const sheet = screen.getByRole('dialog', { name: 'Календари' });
  expect(within(sheet).getByRole('button', { name: /Семья/ })).toHaveAttribute('aria-current', 'true');
  fireEvent.click(within(sheet).getByRole('button', { name: /Личный/ }));
  expect(await screen.findByRole('button', { name: 'Календарь: Личный' })).toBeInTheDocument();
  expect(calls.some((c) => c.path === '/api/calendars/cal2')).toBe(true);
  expect(localStorage.getItem('ec.calendar')).toBe('cal2');

  cleanupApp();
  localStorage.setItem('ec.calendar', 'cal2');
  renderApp(demoState(), two);
  expect(await screen.findByRole('button', { name: 'Календарь: Личный' })).toBeInTheDocument();
});

test('создать календарь', async () => {
  const fresh: CalendarState = { ...demoState(), id: 'cal3', name: 'Дача', expenses: [] };
  const { mutations, server } = renderApp(demoState(), {
    routes: {
      'POST /api/calendars': () => {
        server.calendars = [...server.calendars, { id: 'cal3', name: 'Дача', role: 'owner' }];
        server.others.cal3 = fresh;
        return { id: 'cal3' };
      },
    },
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Календарь: Семья' }));
  fireEvent.click(screen.getByRole('button', { name: 'Создать календарь' }));
  fireEvent.change(screen.getByLabelText('Название нового календаря'), { target: { value: 'Дача' } });
  fireEvent.click(screen.getByRole('button', { name: 'Создать' }));
  await waitFor(() => expect(mutations()).toEqual([{ method: 'POST', path: '/api/calendars', body: { name: 'Дача' } }]));
  expect(await screen.findByRole('button', { name: 'Календарь: Дача' })).toBeInTheDocument();
});

test('при двух своих календарях создать нельзя', async () => {
  renderApp(demoState(), { calendars: [{ id: 'cal', name: 'Семья', role: 'owner' }, { id: 'cal2', name: 'Личный', role: 'owner' }], others: { cal2: personal() } });
  fireEvent.click(await screen.findByRole('button', { name: 'Календарь: Семья' }));
  expect(screen.getByRole('button', { name: 'Создать календарь' })).toBeDisabled();
  expect(screen.getByText('Своих календарей не больше 2')).toBeInTheDocument();
});

test('убрали из календаря: открывается другой и сообщение', async () => {
  localStorage.setItem('ec.calendar', 'gone');
  renderApp(personal(), { calendars: [{ id: 'gone', name: 'Чужой', role: 'editor' }, { id: 'cal2', name: 'Личный', role: 'owner' }] });
  expect(await screen.findByText('Этот календарь вам больше недоступен')).toBeInTheDocument();
  expect(await screen.findByRole('button', { name: 'Календарь: Личный' })).toBeInTheDocument();
  expect(localStorage.getItem('ec.calendar')).toBe('cal2');
});

test('календарей нет: предложение создать свой', async () => {
  const { server, mutations } = renderApp(demoState(), {
    calendars: [],
    routes: {
      'POST /api/calendars': () => {
        server.calendars = [{ id: 'cal', name: 'Мой календарь', role: 'owner' }];
        return { id: 'cal' };
      },
    },
  });
  expect(await screen.findByRole('heading', { name: 'Создайте свой календарь' })).toBeInTheDocument();
  expect(screen.getByLabelText('Название')).toHaveValue('Мой календарь');
  fireEvent.click(screen.getByRole('button', { name: 'Создать' }));
  await waitFor(() => expect(mutations()).toEqual([{ method: 'POST', path: '/api/calendars', body: { name: 'Мой календарь' } }]));
  expect(await screen.findByText('Осталось оплатить')).toBeInTheDocument();
});
