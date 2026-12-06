import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { CalendarState, Fact } from '../../shared/types';
import { demoState } from '../shared/fixtures';
import { cleanupApp, renderApp } from './helpers';

afterEach(cleanupApp);

const PAID = { members: 10, aheadMonths: 24, paid: ['facts' as const] };
const fact = (over: Partial<Fact> = {}): Fact => ({ id: 'f1', categoryId: 'c-basic', date: '2026-12-02', amount: 1200, comment: 'рынок', createdBy: 'u-me', ...over });
const paidState = (over: Partial<CalendarState> = {}): CalendarState => ({ ...demoState(), entitlements: PAID, ...over });

async function openCategory(name: string) {
  const summary = (await screen.findAllByTestId('category')).find((c) => c.textContent?.includes(name))!;
  fireEvent.click(within(summary).getByText(name));
  return summary;
}

test('платный: «Записать трату» → POST …/facts с датой сегодня; строка «План · Потрачено · Сверх плана» обновилась', async () => {
  const { mutations } = renderApp(paidState(), {
    routes: { 'POST /api/calendars/cal/facts': (b: unknown) => paidState({ facts: [{ ...(b as Fact), createdBy: 'u-me' }] }) },
  });
  const cat = await openCategory('Базовые потребности');
  expect(within(cat).getByTestId('pvf')).toHaveTextContent('План 20 000 ₽ · Потрачено 0 ₽');
  fireEvent.click(screen.getByRole('button', { name: 'Записать трату' }));
  const sheet = screen.getByRole('dialog', { name: 'Записать трату' });
  expect(within(sheet).getByLabelText('Дата')).toHaveValue('2026-12-03');
  expect(within(sheet).getByLabelText('Дата')).toHaveAttribute('max', '2026-12-03');
  fireEvent.change(within(sheet).getByLabelText('Сумма'), { target: { value: '1 200' } });
  fireEvent.change(within(sheet).getByLabelText('Категория'), { target: { value: 'c-basic' } });
  fireEvent.change(within(sheet).getByLabelText('Комментарий'), { target: { value: ' рынок ' } });
  fireEvent.click(within(sheet).getByRole('button', { name: 'Сохранить' }));
  await waitFor(() => expect(mutations()).toHaveLength(1));
  expect(mutations()[0]).toMatchObject({
    method: 'POST',
    path: '/api/calendars/cal/facts',
    body: { id: expect.stringMatching(/^[0-9a-f-]{36}$/), categoryId: 'c-basic', date: '2026-12-03', amount: 1200, comment: 'рынок' },
  });
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(within(cat).getByTestId('pvf')).toHaveTextContent('План 20 000 ₽ · Потрачено 1 200 ₽');
});

test('сумма обязательна: без неё «Сохранить» недоступна', async () => {
  renderApp(paidState());
  fireEvent.click(await screen.findByRole('button', { name: 'Записать трату' }));
  expect(screen.getByRole('button', { name: 'Сохранить' })).toBeDisabled();
});

test('бесплатный: «Записать трату» открывает «Платная версия»', async () => {
  renderApp(demoState());
  fireEvent.click(await screen.findByRole('button', { name: 'Записать трату' }));
  expect(await screen.findByRole('heading', { name: 'Платная версия' })).toBeInTheDocument();
});

test('бесплатный без записей: строки «План · Потрачено» нет', async () => {
  renderApp(demoState());
  const cat = await openCategory('Базовые потребности');
  expect(within(cat).queryByTestId('pvf')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Записи за/ })).not.toBeInTheDocument();
});

test('перерасход выделен (класс over)', async () => {
  renderApp(paidState({ facts: [fact({ amount: 25000 })] }));
  const cat = await openCategory('Базовые потребности');
  const line = within(cat).getByTestId('pvf');
  expect(line).toHaveTextContent('План 20 000 ₽ · Потрачено 25 000 ₽ · Сверх плана 5 000 ₽');
  expect(within(line).getByText(/Сверх плана/)).toHaveClass('over');
});

test('записи месяца по дням, изменение и удаление', async () => {
  const facts = [fact(), fact({ id: 'f2', date: '2026-12-01', categoryId: 'c-home', amount: 300, comment: '' })];
  const { mutations } = renderApp(paidState({ facts }), {
    routes: {
      'PATCH /api/calendars/cal/facts/f1': (b: unknown) => paidState({ facts: [{ ...facts[0], ...(b as Partial<Fact>) }, facts[1]] }),
      'DELETE /api/calendars/cal/facts/f2': () => paidState({ facts: [facts[0]] }),
    },
  });
  fireEvent.click(await screen.findByRole('button', { name: /Записи за декабрь/ }));
  expect(await screen.findByRole('heading', { name: 'Записи за декабрь' })).toBeInTheDocument();
  expect(screen.getAllByTestId('fact-day').map((d) => d.textContent)).toEqual(['2 декабря', '1 декабря']);
  expect(screen.getByRole('button', { name: /Базовые потребности · 1\s200\s₽ · рынок/ })).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: /Базовые потребности · 1\s200\s₽/ }));
  let sheet = screen.getByRole('dialog', { name: 'Запись' });
  expect(within(sheet).getByLabelText('Сумма')).toHaveValue('1 200');
  fireEvent.change(within(sheet).getByLabelText('Сумма'), { target: { value: '1500' } });
  fireEvent.click(within(sheet).getByRole('button', { name: 'Сохранить' }));
  await waitFor(() =>
    expect(mutations()).toEqual([{ method: 'PATCH', path: '/api/calendars/cal/facts/f1', body: { categoryId: 'c-basic', date: '2026-12-02', amount: 1500, comment: 'рынок' } }]),
  );
  expect(await screen.findByRole('button', { name: /Базовые потребности · 1\s500\s₽/ })).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: /Дом · 300\s₽/ }));
  sheet = screen.getByRole('dialog', { name: 'Запись' });
  fireEvent.click(within(sheet).getByRole('button', { name: 'Удалить' }));
  await waitFor(() => expect(mutations()[1]).toEqual({ method: 'DELETE', path: '/api/calendars/cal/facts/f2', body: undefined }));
  await waitFor(() => expect(screen.queryByRole('button', { name: /Дом · 300\s₽/ })).not.toBeInTheDocument());
});

test('срок кончился: записи видны, добавить нельзя, удалить можно', async () => {
  const { mutations } = renderApp({ ...demoState(), facts: [fact()] }, {
    routes: { 'DELETE /api/calendars/cal/facts/f1': () => ({ ...demoState(), facts: [] }) },
  });
  fireEvent.click(await screen.findByRole('button', { name: /Записи за декабрь/ }));
  await screen.findByRole('heading', { name: 'Записи за декабрь' });
  expect(screen.queryByRole('button', { name: 'Записать трату' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Базовые потребности · 1\s200\s₽/ }));
  const sheet = screen.getByRole('dialog', { name: 'Запись' });
  expect(within(sheet).getByLabelText('Сумма')).toBeDisabled();
  expect(within(sheet).queryByRole('button', { name: 'Сохранить' })).not.toBeInTheDocument();
  expect(within(sheet).getByText('Изменять записи можно в платной версии')).toBeInTheDocument();
  fireEvent.click(within(sheet).getByRole('button', { name: 'Удалить' }));
  await waitFor(() => expect(mutations()).toEqual([{ method: 'DELETE', path: '/api/calendars/cal/facts/f1', body: undefined }]));
  expect(await screen.findByText('Записей пока нет')).toBeInTheDocument();
});
