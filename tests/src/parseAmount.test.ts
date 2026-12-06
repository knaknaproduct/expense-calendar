import { parseAmount } from '../../src/lib/parseAmount';

test.each([
  ['7000', 7000], ['7 000', 7000], ['7 000 ₽', 7000], ['7 000', 7000], ['1000000000', 1_000_000_000],
  ['7000,50', null], ['7000.5', null], ['0', null], ['', null], ['1000000001', null], ['-5', null], ['abc', null],
])('%s', (text, n) => expect(parseAmount(text)).toBe(n));
