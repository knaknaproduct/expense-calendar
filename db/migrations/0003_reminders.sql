-- Напоминания от бота (описание, 5.8, 6.3, 6.6).

alter table users
  add column timezone text,
  add column remind_hour smallint not null default 10 check (remind_hour between 0 and 23),
  add column bot_allowed boolean not null default false,
  -- Местная дата, за которую человек уже обработан рассылкой; сбрасывается при изменении трат.
  add column reminders_checked_on date;

-- «Мои напоминания» — у каждого участника в каждом календаре.
alter table members add column reminders boolean not null default true;

create table sent_reminders (
  expense_id uuid not null references expenses (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  occurs_on date not null,
  days smallint not null,
  sent_at timestamptz not null default now(),
  primary key (expense_id, user_id, occurs_on, days)
);
create index sent_reminders_user_idx on sent_reminders (user_id);

alter table sent_reminders enable row level security;
