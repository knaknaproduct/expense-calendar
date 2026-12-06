import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { Billing } from '../../shared/types';
import { poll } from '../../src/screens/Paid';
import { demoState } from '../shared/fixtures';
import { cleanupApp, renderApp } from './helpers';

const FREE: Billing = {
  prices: { month: { stars: 200, days: 30, renews: true }, year: { stars: 1800, days: 365, renews: false } },
  paidUntil: null,
  trialUntil: null,
  paidByName: null,
  renewing: false,
  renewingMine: false,
  trialAvailable: false,
};
const PAID: Billing = { ...FREE, paidUntil: '2027-01-12T10:00:00.000Z', paidByName: 'Аня' };

beforeEach(() => Object.assign(poll, { ms: 5, tries: 15 }));
afterEach(cleanupApp);

async function openPaid() {
  fireEvent.click(await screen.findByRole('button', { name: 'Настройки' }));
  fireEvent.click(await screen.findByRole('button', { name: /^Платная версия/ }));
  await screen.findByRole('heading', { name: 'Платная версия' });
}
/** Тысячи через неразрывный пробел, как в суммах. */
const YEAR = '1\u00a0800 ⭐ за год';
const calGets = (calls: { method: string; path: string }[]) => calls.filter((c) => c.method === 'GET' && c.path === '/api/calendars/cal').length;

test('из настроек открывается экран: обе цены и что входит', async () => {
  renderApp(demoState(), { billing: FREE });
  fireEvent.click(await screen.findByRole('button', { name: 'Настройки' }));
  expect(await screen.findByRole('button', { name: 'Платная версия не подключена' })).toBeInTheDocument();
  await openPaid();
  for (const t of ['24 месяца вперёд вместо 6', 'До 10 участников', 'Учёт трат: план и факт']) expect(screen.getByText(t)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '200 ⭐ в месяц, автопродление' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: YEAR })).toBeInTheDocument();
  expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
});

test('строка в настройках показывает срок', async () => {
  renderApp(demoState(), { billing: PAID });
  fireEvent.click(await screen.findByRole('button', { name: 'Настройки' }));
  expect(await screen.findByRole('button', { name: 'Платная версия до 12 января' })).toBeInTheDocument();
});

test('с главного: «Ещё 18 месяцев — в платной версии» открывает экран', async () => {
  renderApp(demoState(), { billing: FREE });
  fireEvent.click(await screen.findByRole('button', { name: 'Ещё 18 месяцев — в платной версии' }));
  expect(await screen.findByRole('heading', { name: 'Платная версия' })).toBeInTheDocument();
});

test('в платной версии кнопки на главном нет', async () => {
  renderApp({ ...demoState(), entitlements: { members: 10, aheadMonths: 24, paid: ['facts'] } }, { billing: PAID });
  await screen.findByTestId('month-sum');
  expect(screen.queryByRole('button', { name: /в платной версии/ })).not.toBeInTheDocument();
});

test('покупка месяца: POST …/invoice { plan: "month" }, openInvoice(url); paid → перезагрузка, «Оплачено до…»', async () => {
  let billing = FREE;
  const { calls, mutations, openInvoice } = renderApp(demoState(), {
    routes: {
      'GET /api/calendars/cal/billing': () => billing,
      'POST /api/calendars/cal/invoice': { url: 'https://t.me/$inv1' },
    },
    openInvoice: () => ((billing = PAID), 'paid'),
  });
  await openPaid();
  const before = calGets(calls);
  fireEvent.click(screen.getByRole('button', { name: '200 ⭐ в месяц, автопродление' }));
  expect(await screen.findByText('Оплачено до 12 января 2027 · оплатил(а) Аня')).toBeInTheDocument();
  expect(mutations()).toEqual([{ method: 'POST', path: '/api/calendars/cal/invoice', body: { plan: 'month' } }]);
  expect(openInvoice).toHaveBeenCalledWith('https://t.me/$inv1', expect.any(Function));
  expect(calGets(calls)).toBeGreaterThan(before);
});

test('подтверждение запаздывает: «Оплата обрабатывается», затем срок появляется', async () => {
  let paid = false;
  let after = 0;
  renderApp(demoState(), {
    routes: {
      'GET /api/calendars/cal/billing': () => (paid && ++after > 3 ? PAID : FREE),
      'POST /api/calendars/cal/invoice': { url: 'https://t.me/$inv1' },
    },
    openInvoice: () => ((paid = true), 'paid'),
  });
  poll.ms = 30;
  await openPaid();
  fireEvent.click(screen.getByRole('button', { name: YEAR }));
  expect(await screen.findByText('Оплата обрабатывается')).toBeInTheDocument();
  expect(await screen.findByText('Оплачено до 12 января 2027 · оплатил(а) Аня')).toBeInTheDocument();
  expect(screen.queryByText('Оплата обрабатывается')).not.toBeInTheDocument();
});

test('подтверждения нет совсем: «Загляните позже»', async () => {
  poll.tries = 3;
  renderApp(demoState(), {
    routes: { 'GET /api/calendars/cal/billing': FREE, 'POST /api/calendars/cal/invoice': { url: 'https://t.me/$inv1' } },
    openInvoice: () => 'paid',
  });
  await openPaid();
  fireEvent.click(screen.getByRole('button', { name: YEAR }));
  expect(await screen.findByText('Оплата обрабатывается. Загляните позже')).toBeInTheDocument();
});

test('отмена в окне оплаты — без сообщений и запросов', async () => {
  const { mutations, calls } = renderApp(demoState(), {
    routes: { 'GET /api/calendars/cal/billing': FREE, 'POST /api/calendars/cal/invoice': { url: 'https://t.me/$inv1' } },
    openInvoice: () => 'cancelled',
  });
  await openPaid();
  const n = calls.length;
  fireEvent.click(screen.getByRole('button', { name: '200 ⭐ в месяц, автопродление' }));
  await waitFor(() => expect(calls.length).toBe(n + 1));
  await new Promise((r) => setTimeout(r, 30));
  expect(calls.length).toBe(n + 1);
  expect(mutations()).toHaveLength(1);
  expect(screen.queryByText(/Оплата/)).not.toBeInTheDocument();
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
});

test('вне Telegram оплата не открывается: сообщение', async () => {
  renderApp(demoState(), {
    routes: { 'GET /api/calendars/cal/billing': FREE, 'POST /api/calendars/cal/invoice': { url: 'https://t.me/$inv1' } },
    openInvoice: () => 'failed',
  });
  await openPaid();
  fireEvent.click(screen.getByRole('button', { name: '200 ⭐ в месяц, автопродление' }));
  expect(await screen.findByText('Оплата не прошла')).toBeInTheDocument();
});

test('автопродление включено: покупки нет, у плательщика «Отменить автопродление» → POST …/subscription/cancel', async () => {
  const renewing: Billing = { ...PAID, paidByName: 'Ник', renewing: true, renewingMine: true };
  const { mutations } = renderApp(demoState(), {
    routes: { 'GET /api/calendars/cal/billing': renewing, 'POST /api/calendars/cal/subscription/cancel': { ...renewing, renewing: false, renewingMine: false } },
  });
  await openPaid();
  expect(screen.getByText('Автопродление включено')).toBeInTheDocument();
  expect(screen.getByText('Чтобы купить год, сначала отмените автопродление')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /⭐/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Отменить автопродление' }));
  const sheet = screen.getByRole('dialog', { name: 'Отменить автопродление?' });
  expect(within(sheet).getByText('Оплаченный срок останется до 12 января 2027.')).toBeInTheDocument();
  fireEvent.click(within(sheet).getByRole('button', { name: 'Отменить' }));
  await waitFor(() => expect(mutations()).toEqual([{ method: 'POST', path: '/api/calendars/cal/subscription/cancel', body: undefined }]));
  expect(await screen.findByRole('button', { name: YEAR })).toBeInTheDocument();
  expect(screen.queryByText('Автопродление включено')).not.toBeInTheDocument();
});

test('автопродление у другого участника: кнопки отмены нет', async () => {
  renderApp(demoState(), { billing: { ...PAID, renewing: true, renewingMine: false } });
  await openPaid();
  expect(screen.getByText('Автопродление включено')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Отменить автопродление' })).not.toBeInTheDocument();
});

test('пробный: кнопка у владельца → POST …/trial, кнопка исчезает', async () => {
  let billing: Billing = { ...FREE, trialAvailable: true };
  const { mutations } = renderApp(demoState(), {
    routes: {
      'GET /api/calendars/cal/billing': () => billing,
      'POST /api/calendars/cal/trial': () => ((billing = { ...FREE, trialUntil: '2026-12-17T12:00:00.000Z' }), { ...demoState(), entitlements: { members: 10, aheadMonths: 24, paid: ['facts'] } }),
    },
  });
  await openPaid();
  fireEvent.click(screen.getByRole('button', { name: 'Попробовать 14 дней бесплатно' }));
  await waitFor(() => expect(mutations()).toEqual([{ method: 'POST', path: '/api/calendars/cal/trial', body: undefined }]));
  expect(await screen.findByText('Пробный период до 17 декабря 2026')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Попробовать 14 дней бесплатно' })).not.toBeInTheDocument();
});

test('StrictMode: после пробного кнопки покупки снова доступны', async () => {
  let billing: Billing = { ...FREE, trialAvailable: true };
  renderApp(demoState(), {
    strict: true,
    routes: {
      'GET /api/calendars/cal/billing': () => billing,
      'POST /api/calendars/cal/trial': () => ((billing = { ...FREE, trialUntil: '2026-12-17T12:00:00.000Z' }), demoState()),
    },
  });
  await openPaid();
  fireEvent.click(screen.getByRole('button', { name: 'Попробовать 14 дней бесплатно' }));
  await screen.findByText('Пробный период до 17 декабря 2026');
  await waitFor(() => expect(screen.getByRole('button', { name: YEAR })).toBeEnabled());
});

test('автопродление у другого: объяснение, кто может отменить', async () => {
  renderApp(demoState(), { billing: { ...PAID, renewing: true, renewingMine: false } });
  await openPaid();
  expect(screen.getByText('Автопродление оплачивает Аня. Купить другой тариф можно после его отмены')).toBeInTheDocument();
  expect(screen.queryByText('Чтобы купить год, сначала отмените автопродление')).not.toBeInTheDocument();
});

test('строка в настройках: сервер не ответил — «не удалось загрузить»', async () => {
  renderApp(demoState(), { routes: { 'GET /api/calendars/cal/billing': { __status: 503, error: 'нет' } } });
  fireEvent.click(await screen.findByRole('button', { name: 'Настройки' }));
  expect(await screen.findByRole('button', { name: 'Платная версия не удалось загрузить' })).toBeInTheDocument();
});

test('вне Telegram на экране есть «Назад»', async () => {
  renderApp(demoState(), { billing: FREE });
  window.Telegram!.WebApp!.initData = '';
  await openPaid();
  fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
  expect(await screen.findByRole('heading', { name: 'Настройки' })).toBeInTheDocument();
});

test('в Telegram своей кнопки «Назад» нет', async () => {
  renderApp(demoState(), { billing: FREE });
  await openPaid();
  expect(screen.queryByRole('button', { name: 'Назад' })).not.toBeInTheDocument();
});
