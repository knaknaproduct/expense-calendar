import '@testing-library/jest-dom/vitest';

// Node 25+ объявляет свой глобальный localStorage (без --localstorage-file он undefined) и тем
// перекрывает хранилище jsdom. Для тестов — простое хранилище в памяти.
if (typeof window !== 'undefined' && typeof globalThis.localStorage === 'undefined') {
  const data = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, String(v)),
  };
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
}
