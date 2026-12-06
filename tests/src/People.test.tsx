import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { demoState } from '../shared/fixtures';
import { cleanupApp, renderApp } from './helpers';

afterEach(cleanupApp);

async function openPeople() {
  fireEvent.click(await screen.findByRole('button', { name: 'Люди' }));
  await screen.findByRole('heading', { name: 'Люди' });
}
const person = (name: string) => screen.getAllByTestId('person').find((p) => p.querySelector('summary b')!.textContent === name)!;

test('сумма за год и порядок по ближайшему поводу', async () => {
  const s = demoState();
  s.people.push({ id: 'p-lena', name: 'Лена' });
  renderApp(s);
  await openPeople();
  expect(screen.getByTestId('people-total')).toHaveTextContent('25 000 ₽');
  expect(screen.getAllByTestId('person').map((p) => p.querySelector('summary b')!.textContent)).toEqual(['Папа', 'Мама', 'Саша', 'Оля', 'Лена']);
  expect(within(person('Папа')).getByText('ближайшее: 18 февраля')).toBeInTheDocument();
});

test('раскрытие мамы показывает её поводы', async () => {
  renderApp(demoState());
  await openPeople();
  const mama = person('Мама');
  fireEvent.click(within(mama).getByText('Мама'));
  const rows = within(mama).getAllByTestId('occasion').map((r) => r.textContent);
  expect(rows).toEqual(['8 Марта8 марта3 000 ₽', 'День рождения12 марта7 000 ₽'].map((t) => t.replace(/(\d) (?=\d|₽)/g, '$1 ')));
});

test('человек без поводов: «Добавить повод» открывает форму подарка', async () => {
  const s = demoState();
  s.people.push({ id: 'p-lena', name: 'Лена' });
  renderApp(s);
  await openPeople();
  const lena = person('Лена');
  fireEvent.click(within(lena).getByText('Лена'));
  fireEvent.click(within(lena).getByRole('button', { name: 'Добавить повод' }));
  await screen.findByRole('heading', { name: 'Новая трата' });
  expect(screen.getByRole('button', { name: 'Подарок' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByLabelText('Кому')).toHaveValue('p-lena');
});

test('добавить человека', async () => {
  const { mutations } = renderApp(demoState());
  await openPeople();
  fireEvent.click(screen.getByRole('button', { name: 'Добавить человека' }));
  fireEvent.change(screen.getByLabelText('Имя'), { target: { value: 'Лена' } });
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
  await waitFor(() => expect(mutations()).toEqual([{ method: 'POST', path: '/api/calendars/cal/people', body: { name: 'Лена' } }]));
});

test('удаление предупреждает, сколько трат удалится', async () => {
  const { mutations } = renderApp(demoState());
  await openPeople();
  const mama = person('Мама');
  fireEvent.click(within(mama).getByText('Мама'));
  fireEvent.click(within(mama).getByRole('button', { name: 'Удалить' }));
  const dialog = await screen.findByRole('dialog', { name: 'Удалить «Мама»?' });
  expect(within(dialog).getByText('Вместе с человеком удалятся его траты: 2')).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Удалить' }));
  await waitFor(() => expect(mutations()).toEqual([{ method: 'DELETE', path: '/api/calendars/cal/people/p-mama', body: undefined }]));
});
