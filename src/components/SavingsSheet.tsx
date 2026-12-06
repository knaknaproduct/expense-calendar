import { useState } from 'react';
import { Sheet } from './Sheet';

/** Ввод общей суммы «Отложено»: целое от 0. */
export function SavingsSheet({ initial, onClose, onSave }: { initial: number | null; onClose(): void; onSave(n: number): void }) {
  const [text, setText] = useState(initial === null ? '' : String(initial));
  const [err, setErr] = useState<string | null>(null);
  const submit = () => {
    const raw = text.replace(/[\s ₽]/g, '');
    const n = /^\d+$/.test(raw) ? Number(raw) : NaN;
    if (!(n >= 0 && n <= 1_000_000_000)) return setErr('Введите сумму целым числом');
    onSave(n);
  };
  return (
    <Sheet title="Сколько уже отложено" onClose={onClose}>
      <label className="field">
        <span>Сколько отложено</span>
        <input inputMode="numeric" value={text} onChange={(e) => (setText(e.target.value), setErr(null))} autoFocus />
      </label>
      {err && <p className="warn">{err}</p>}
      <p className="dim">Одна сумма на весь календарь. Видят и меняют все участники.</p>
      <div className="sheet-actions">
        <button className="btn" onClick={submit}>
          Сохранить
        </button>
      </div>
    </Sheet>
  );
}
