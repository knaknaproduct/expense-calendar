-- Сообщение о перерасходе по категории: одно на человека, категорию и месяц.
create table overspend_sent (
  calendar_id uuid not null references calendars (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  category_id uuid not null,
  month text not null,
  sent_at timestamptz not null default now(),
  primary key (calendar_id, user_id, category_id, month)
);
alter table overspend_sent enable row level security;
