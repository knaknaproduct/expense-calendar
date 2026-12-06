import { useState } from 'react';
import { back, go, useRoute } from './lib/router';
import { CalendarSwitcher } from './components/CalendarSwitcher';
import { Toast } from './components/Toast';
import { NoCalendar } from './screens/NoCalendar';
import { Join } from './screens/Join';
import { tg } from './lib/telegram';
import { TabBar } from './components/TabBar';
import { ExpenseForm } from './screens/ExpenseForm';
import { Home } from './screens/Home';
import { People } from './screens/People';
import { FactSheet, canRecord } from './components/FactSheet';
import { MonthFacts } from './screens/MonthFacts';
import { Paid } from './screens/Paid';
import { Consent } from './screens/Consent';
import { Onboarding } from './screens/Onboarding';
import { CONSENT_VERSION } from '../shared/limits';
import { Settings } from './screens/Settings';
import { useCalendar } from './state/useCalendar';

export function App() {
  const cal = useCalendar();
  const route = useRoute();
  const [switcher, setSwitcher] = useState(false);
  const [newFact, setNewFact] = useState(false);
  // Первый запуск: после согласия в этом запуске и только для пустого своего календаря.
  const [onboarding, setOnboarding] = useState(false);
  // Приглашение показываем один раз за запуск.
  const [invite, setInvite] = useState(() => (tg.startParam.startsWith('inv_') ? tg.startParam.slice(4) : null));
  const clearNotice = cal.clearNotice;
  const notice = cal.notice && <Toast text={cal.notice} onDone={clearNotice} />;

  if (cal.deleted)
    return (
      <main className="status">
        <h1 className="screen-title">Данные удалены</h1>
        <p className="dim">Чтобы начать заново, закройте и снова откройте приложение.</p>
      </main>
    );
  if (cal.profile && cal.profile.consentVersion !== CONSENT_VERSION) return <Consent cal={cal} onDone={() => setOnboarding(true)} />;
  if (invite) return <Join code={invite} cal={cal} onDone={() => setInvite(null)} />;
  if (!cal.state && cal.listed && !cal.error && cal.calendars.length === 0)
    return (
      <>
        <NoCalendar cal={cal} />
        {notice}
      </>
    );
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
  if (onboarding && state.role === 'owner' && state.expenses.length === 0) return <Onboarding cal={{ ...cal, state }} onDone={() => setOnboarding(false)} />;
  let screen;
  if (route.paid) screen = <Paid cal={{ ...cal, state }} />;
  else if (route.facts) screen = <MonthFacts cal={{ ...cal, state }} month={route.facts} />;
  else if (route.expense)
    screen = <ExpenseForm key={JSON.stringify(route.expense)} cal={{ ...cal, state }} target={route.expense} onDone={back} />;
  else if (route.tab === 'home')
    screen = (
      <Home
        cal={{ ...cal, state }}
        onAdd={() => go({ tab: 'home', expense: 'new' })}
        onUpgrade={() => go({ tab: 'home', paid: true })}
        onFacts={(month) => go({ tab: 'home', facts: month })}
        onRecord={() => setNewFact(true)}
        onOpen={(id, month) => go({ tab: 'home', expense: { id, month } })}
      />
    );
  else if (route.tab === 'people')
    screen = (
      <People
        cal={{ ...cal, state }}
        onAddFor={(person) => go({ tab: 'people', expense: { person } })}
        onOpen={(id, month) => go({ tab: 'people', expense: { id, month } })}
      />
    );
  else screen = <Settings cal={{ ...cal, state }} onPaid={() => go({ tab: 'settings', paid: true })} />;

  return (
    <div className="screen">
      <header className="top">
        <button className="cal-name" aria-label={`Календарь: ${state.name}`} onClick={() => setSwitcher(true)}>
          <b>{state.name}</b> <span aria-hidden="true">▾</span>
        </button>
      </header>
      {switcher && <CalendarSwitcher cal={cal} onClose={() => setSwitcher(false)} />}
      {notice}
      {screen}
      {newFact && <FactSheet cal={{ ...cal, state }} fact={null} onClose={() => setNewFact(false)} />}
      {!route.expense && !route.paid && !route.facts && (
        <>
          {route.tab === 'home' && state.expenses.length > 0 && (
            <div className="foot two">
              <button className="btn" onClick={() => go({ tab: 'home', expense: 'new' })}>
                Добавить трату
              </button>
              <button className="btn ghost-fill" onClick={() => (canRecord(state) ? setNewFact(true) : go({ tab: 'home', paid: true }))}>
                Записать трату
              </button>
            </div>
          )}
          <TabBar active={route.tab} onSelect={(tab) => go({ tab })} />
        </>
      )}
    </div>
  );
}
