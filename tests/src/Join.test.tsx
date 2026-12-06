import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { CalendarState } from '../../shared/types';
import { demoState } from '../shared/fixtures';
import { cleanupApp, renderApp } from './helpers';

afterEach(cleanupApp);

const family = (): CalendarState => ({ ...demoState(), id: 'fam', name: 'Семья', role: 'editor' });
const preview = (over: Record<string, unknown> = {}) => ({ calendarId: 'fam', calendarName: 'Семья', inviterName: 'Ник', alreadyMember: false, ...over });

test('приглашение: экран и вступление', async () => {
  const { server, mutations } = renderApp(demoState(), {
    startParam: 'inv_abc',
    others: { fam: family() },
    routes: {
      'GET /api/invites/abc': preview(),
      'POST /api/invites/abc/accept': () => {
        server.calendars = [...server.calendars, { id: 'fam', name: 'Семья', role: 'editor' }];
        return { calendarId: 'fam' };
      },
    },
  });
  expect(await screen.findByRole('heading', { name: 'Вас пригласили в календарь «Семья»' })).toBeInTheDocument();
  expect(screen.getByText('Пригласил(а): Ник')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Не сейчас' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Вступить' }));
  await waitFor(() => expect(mutations()).toEqual([{ method: 'POST', path: '/api/invites/abc/accept', body: undefined }]));
  expect(await screen.findByRole('button', { name: 'Календарь: Семья' })).toBeInTheDocument();
});

test('«Не сейчас» открывает обычный экран и больше не спрашивает', async () => {
  renderApp(demoState(), { startParam: 'inv_abc', routes: { 'GET /api/invites/abc': preview() } });
  fireEvent.click(await screen.findByRole('button', { name: 'Не сейчас' }));
  expect(await screen.findByText('Осталось оплатить')).toBeInTheDocument();
  document.dispatchEvent(new Event('visibilitychange'));
  await new Promise((r) => setTimeout(r, 20));
  expect(screen.queryByRole('heading', { name: /Вас пригласили/ })).toBeNull();
});

test('«Не сейчас» без своих календарей ведёт к созданию', async () => {
  renderApp(demoState(), { calendars: [], startParam: 'inv_abc', routes: { 'GET /api/invites/abc': preview() } });
  fireEvent.click(await screen.findByRole('button', { name: 'Не сейчас' }));
  expect(await screen.findByRole('heading', { name: 'Создайте свой календарь' })).toBeInTheDocument();
});

test('уже участник: сразу этот календарь', async () => {
  renderApp({ ...demoState(), name: 'Дом' }, {
    startParam: 'inv_abc',
    calendars: [{ id: 'cal', name: 'Дом', role: 'owner' }, { id: 'fam', name: 'Семья', role: 'editor' }],
    others: { fam: family() },
    routes: { 'GET /api/invites/abc': preview({ alreadyMember: true }) },
  });
  expect(await screen.findByRole('button', { name: 'Календарь: Семья' })).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: /Вас пригласили/ })).toBeNull();
});

test.each([
  [410, 'Срок ссылки истёк. Попросите новую.'],
  [404, 'Ссылка не найдена. Попросите новую.'],
])('ошибка %i: текст и «Понятно»', async (status, error) => {
  renderApp(demoState(), { startParam: 'inv_abc', routes: { 'GET /api/invites/abc': { __status: status, error } } });
  expect(await screen.findByText(error)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Понятно' }));
  expect(await screen.findByText('Осталось оплатить')).toBeInTheDocument();
});

test('ошибка при вступлении показывается на том же экране', async () => {
  renderApp(demoState(), {
    startParam: 'inv_abc',
    routes: { 'GET /api/invites/abc': preview(), 'POST /api/invites/abc/accept': { __status: 409, error: 'В календаре уже 2 участника' } },
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Вступить' }));
  expect(await screen.findByText('В календаре уже 2 участника')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Понятно' })).toBeInTheDocument();
});

test('другой параметр запуска не показывает экран', async () => {
  const { calls } = renderApp(demoState(), { startParam: 'promo' });
  expect(await screen.findByText('Осталось оплатить')).toBeInTheDocument();
  expect(calls.some((c) => c.path.startsWith('/api/invites'))).toBe(false);
});
