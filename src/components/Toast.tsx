import { useEffect } from 'react';

/** Короткое сообщение внизу; исчезает через 4 секунды. */
export function Toast({ text, onDone }: { text: string; onDone(): void }) {
  useEffect(() => {
    const t = setTimeout(onDone, 4000);
    return () => clearTimeout(t);
  }, [text, onDone]);
  return (
    <div className="toast" role="status">
      {text}
    </div>
  );
}
