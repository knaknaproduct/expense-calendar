// @vitest-environment node
import { verifyInitData } from '../../server/auth';
import { signInitData } from '../helpers';

const TOKEN = '1:test';
const NOW = 1_796_000_000;
const user = { id: 7, first_name: 'Ника', username: 'nick' };

test('верная подпись даёт номер и имя, ник не берём', async () => {
  expect(await verifyInitData(await signInitData(TOKEN, user, NOW), TOKEN, NOW)).toEqual({ id: 7, first_name: 'Ника' });
});
test('start_param возвращается вместе с пользователем', async () => {
  const data = await signInitData(TOKEN, user, NOW, { start_param: 'inv_x' });
  expect(await verifyInitData(data, TOKEN, NOW)).toEqual({ id: 7, first_name: 'Ника', startParam: 'inv_x' });
});
test('изменённое имя отклоняется', async () => {
  const p = new URLSearchParams(await signInitData(TOKEN, user, NOW));
  p.set('user', JSON.stringify({ ...user, first_name: 'Другой' }));
  expect(await verifyInitData(p.toString(), TOKEN, NOW)).toBeNull();
});
test('подпись чужим токеном отклоняется', async () => {
  expect(await verifyInitData(await signInitData('2:other', user, NOW), TOKEN, NOW)).toBeNull();
});
test('пустой токен сервера не пускает никого', async () => {
  expect(await verifyInitData(await signInitData(TOKEN, user, NOW), '', NOW)).toBeNull();
});
test('подпись живёт ровно сутки', async () => {
  const data = await signInitData(TOKEN, user, NOW);
  expect(await verifyInitData(data, TOKEN, NOW + 86_400)).not.toBeNull();
  expect(await verifyInitData(data, TOKEN, NOW + 86_401)).toBeNull();
});
test('мусор вместо подписи не роняет сервер', async () => {
  expect(await verifyInitData('hash=zz&user=%7B', TOKEN, NOW)).toBeNull();
});
