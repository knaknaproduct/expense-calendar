import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { CalendarState } from '../../shared/types';
import { demoState } from '../shared/fixtures';
import { cleanupApp, renderApp } from './helpers';

afterEach(cleanupApp);

const ANYA = { userId: 'u-anya', name: 'Аня', role: 'editor' as const };
const withAnya = (over: Partial<CalendarState> = {}): CalendarState => ({ ...demoState(), members: [...demoState().members, ANYA], ...over });
const asMember = (): CalendarState => ({
  ...demoState(), role: 'editor', me: 'u-anya',
  members: [{ userId: 'u-me', name: 'Ник', role: 'owner' }, ANYA],
});

async function openSettings() {
  fireEvent.click(await screen.findByRole('button', { name: 'Настройки' }));
  await screen.findByRole('heading', { name: 'Настройки' });
}
const dialog = (name: string) => screen.getByRole('dialog', { name });

test('список участников', async () => {
  renderApp(withAnya());
  await openSettings();
  expect(screen.getAllByTestId('member').map((m) => m.textContent)).toEqual(['Вывладелец', 'Аняучастник']);
});

test('приглашение: скрыть записи, создать ссылку и поделиться', async () => {
  const s = demoState();
  const papa = s.expenses.find((e) => e.personId === 'p-papa')!;
  const { mutations, openTelegramLink } = renderApp(s, {
    routes: { 'POST /api/calendars/cal/invites': { id: 'i1', link: 'https://t.me/test_bot?startapp=inv_X', expiresAt: '2026-12-06T12:00:00.000Z' } },
  });
  await openSettings();
  fireEvent.click(screen.getByRole('button', { name: 'Пригласить по ссылке' }));
  const sheet = dialog('Приглашение');
  expect(within(sheet).getByText('Ссылка на одного человека, действует 3 дня')).toBeInTheDocument();
  const group = within(sheet).getByRole('group', { name: 'Скрыть от нового участника' });
  fireEvent.click(within(group).getByRole('checkbox', { name: 'Папа, День рождения' }));
  fireEvent.click(within(sheet).getByRole('button', { name: 'Создать ссылку' }));
  await waitFor(() => expect(mutations()).toEqual([{ method: 'POST', path: '/api/calendars/cal/invites', body: { hiddenExpenseIds: [papa.id] } }]));
  await waitFor(() => expect(openTelegramLink).toHaveBeenCalledTimes(1));
  const url = new URL(openTelegramLink.mock.calls[0][0] as string);
  expect(url.origin + url.pathname).toBe('https://t.me/share/url');
  expect(url.searchParams.get('url')).toBe('https://t.me/test_bot?startapp=inv_X');
  expect(url.searchParams.get('text')).toBe('Присоединяйтесь к календарю расходов «Семья»');
});

test('два участника: пригласить нельзя', async () => {
  renderApp(withAnya());
  await openSettings();
  expect(screen.queryByRole('button', { name: 'Пригласить по ссылке' })).toBeNull();
  expect(screen.getByText('В календаре уже 2 участника')).toBeInTheDocument();
});

test('платный календарь: при двух участниках приглашать можно', async () => {
  renderApp({ ...withAnya(), entitlements: { members: 10, aheadMonths: 24, paid: ['facts'] } });
  await openSettings();
  expect(screen.getByRole('button', { name: 'Пригласить по ссылке' })).toBeInTheDocument();
});

test('платный срок кончился при трёх участниках: «В календаре уже 3 участника»', async () => {
  const s = withAnya();
  renderApp({ ...s, members: [...s.members, { userId: 'u-petya', name: 'Петя', role: 'editor' }] });
  await openSettings();
  expect(screen.queryByRole('button', { name: 'Пригласить по ссылке' })).toBeNull();
  expect(screen.getByText('В календаре уже 3 участника')).toBeInTheDocument();
});

test('действующие ссылки можно отозвать', async () => {
  const { mutations } = renderApp(demoState(), {
    routes: {
      'GET /api/calendars/cal/invites': [{ id: 'i1', createdAt: '2026-12-03T12:00:00.000Z', expiresAt: '2026-12-06T12:00:00.000Z' }],
      'DELETE /api/calendars/cal/invites/i1': null,
    },
  });
  await openSettings();
  expect(await screen.findByText('Ссылка действует до 6 декабря')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Отозвать' }));
  await waitFor(() => expect(mutations()).toEqual([{ method: 'DELETE', path: '/api/calendars/cal/invites/i1', body: undefined }]));
});

test('владелец убирает участника и передаёт права', async () => {
  const { mutations } = renderApp(withAnya());
  await openSettings();
  fireEvent.click(screen.getByRole('button', { name: 'Аня' }));
  fireEvent.click(within(dialog('Аня')).getByRole('button', { name: 'Убрать из календаря' }));
  fireEvent.click(within(dialog('Убрать «Аня»?')).getByRole('button', { name: 'Убрать' }));
  await waitFor(() => expect(mutations()).toEqual([{ method: 'DELETE', path: '/api/calendars/cal/members/u-anya', body: undefined }]));

  fireEvent.click(screen.getByRole('button', { name: 'Аня' }));
  fireEvent.click(within(dialog('Аня')).getByRole('button', { name: 'Передать права' }));
  expect(within(dialog('Передать права «Аня»?')).getByText('Вы станете участником.')).toBeInTheDocument();
  fireEvent.click(within(dialog('Передать права «Аня»?')).getByRole('button', { name: 'Передать' }));
  await waitFor(() => expect(mutations()[1]).toEqual({ method: 'PUT', path: '/api/calendars/cal/owner', body: { userId: 'u-anya' } }));
});

test('удаление календаря с подтверждением названием', async () => {
  const { mutations } = renderApp(demoState(), { routes: { 'DELETE /api/calendars/cal': null } });
  await openSettings();
  fireEvent.click(screen.getByRole('button', { name: 'Удалить календарь' }));
  const d = dialog('Удалить календарь?');
  const confirm = within(d).getByRole('button', { name: 'Удалить' });
  expect(confirm).toBeDisabled();
  fireEvent.change(within(d).getByLabelText('Название календаря'), { target: { value: 'Семья' } });
  fireEvent.click(confirm);
  await waitFor(() => expect(mutations()).toEqual([{ method: 'DELETE', path: '/api/calendars/cal', body: undefined }]));
});

test('участник: нет управления, есть выход', async () => {
  const { mutations, server } = renderApp(asMember(), {
    calendars: [{ id: 'cal', name: 'Семья', role: 'editor' }, { id: 'cal2', name: 'Личный', role: 'owner' }],
    others: { cal2: { ...demoState(), id: 'cal2', name: 'Личный' } },
    routes: {
      'DELETE /api/calendars/cal/members/me': () => {
        server.calendars = server.calendars.filter((c) => c.id !== 'cal');
        return null;
      },
    },
  });
  await openSettings();
  for (const name of ['Пригласить по ссылке', 'Удалить календарь', 'Ник']) expect(screen.queryByRole('button', { name })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Выйти из календаря' }));
  fireEvent.click(within(dialog('Выйти из календаря?')).getByRole('button', { name: 'Выйти' }));
  await waitFor(() => expect(mutations()).toEqual([{ method: 'DELETE', path: '/api/calendars/cal/members/me', body: undefined }]));
  expect(await screen.findByRole('button', { name: 'Календарь: Личный' })).toBeInTheDocument();
});

test('владелец при выходе видит, что нужно передать права', async () => {
  const { mutations } = renderApp(withAnya());
  await openSettings();
  fireEvent.click(screen.getByRole('button', { name: 'Выйти из календаря' }));
  expect(within(dialog('Выйти из календаря?')).getByText('Сначала передайте права другому участнику')).toBeInTheDocument();
  expect(within(dialog('Выйти из календаря?')).queryByRole('button', { name: 'Выйти' })).toBeNull();
  expect(mutations()).toEqual([]);
});
