import { useEffect, useState } from 'react';
import { api } from './lib/api';

// Временный экран для проверки хостинга (задача 2 плана). Главный экран заменит его в задаче 8.
export function App() {
  const [status, setStatus] = useState('Проверяем связь с сервером…');
  useEffect(() => {
    const started = performance.now();
    api<{ ok: boolean }>('/api/health')
      .then(() => setStatus(`Сервер и база отвечают, ${Math.round(performance.now() - started)} мс`))
      .catch(() => setStatus('Сервер или база не отвечает'));
  }, []);
  return (
    <main style={{ font: '16px/1.4 system-ui, sans-serif', padding: 24 }}>
      <h1 style={{ fontSize: 22 }}>Календарь расходов</h1>
      <p>{status}</p>
    </main>
  );
}
