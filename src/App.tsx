import { back, go, useRoute } from './lib/router';
import { TabBar } from './components/TabBar';
import { ExpenseForm } from './screens/ExpenseForm';
import { Home } from './screens/Home';
import { useCalendar } from './state/useCalendar';

export function App() {
  const cal = useCalendar();
  const route = useRoute();

  if (!cal.state)
    return (
      <main className="status">
        {cal.error ? (
          <>
            <p>{cal.error}</p>
            <button className="btn" onClick={() => void cal.reload()}>
              Повторить
            </button>
          </>
        ) : (
          <p className="dim">Загружаем…</p>
        )}
      </main>
    );

  const state = cal.state;
  let screen;
  if (route.expense)
    screen = <ExpenseForm key={route.expense === 'new' ? 'new' : `${route.expense.id}:${route.expense.month}`} cal={{ ...cal, state }} target={route.expense} onDone={back} />;
  else if (route.tab === 'home')
    screen = (
      <Home
        cal={{ ...cal, state }}
        onAdd={() => go({ tab: 'home', expense: 'new' })}
        onOpen={(id, month) => go({ tab: 'home', expense: { id, month } })}
      />
    );
  else screen = <main className="status dim">Раздел появится в следующей задаче.</main>;

  return (
    <div className="screen">
      <header className="top">
        <b>{state.name}</b>
      </header>
      {screen}
      {!route.expense && (
        <>
          {route.tab === 'home' && state.expenses.length > 0 && (
            <div className="foot">
              <button className="btn" onClick={() => go({ tab: 'home', expense: 'new' })}>
                Добавить трату
              </button>
            </div>
          )}
          <TabBar active={route.tab} onSelect={(tab) => go({ tab })} />
        </>
      )}
    </div>
  );
}
