import type { ReactElement } from 'react';
import type { Tab } from '../lib/router';

const ICONS: Record<Tab, ReactElement> = {
  home: (
    <>
      <rect x="4" y="5" width="16" height="15" rx="2" />
      <path d="M4 10h16M9 3v4M15 3v4" />
    </>
  ),
  people: (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.8c1.8.8 3 2.6 3.5 5.2" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" />
    </>
  ),
};

const TABS: { tab: Tab; label: string }[] = [
  { tab: 'home', label: 'Календарь' },
  { tab: 'people', label: 'Люди' },
  { tab: 'settings', label: 'Настройки' },
];

export function TabBar({ active, onSelect }: { active: Tab; onSelect(tab: Tab): void }) {
  return (
    <nav className="tabs" aria-label="Разделы">
      {TABS.map(({ tab, label }) => (
        <button key={tab} className="tab" aria-current={tab === active ? 'page' : undefined} onClick={() => onSelect(tab)}>
          <svg className="i" viewBox="0 0 24 24" aria-hidden="true">
            {ICONS[tab]}
          </svg>
          {label}
        </button>
      ))}
    </nav>
  );
}
