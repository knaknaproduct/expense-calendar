-- Платная версия (описание, 5.13, 5.15, 6.3, 6.4.1).

alter table calendars
  add column paid_until timestamptz,
  add column trial_until timestamptz,
  add column paid_by uuid references users (id) on delete set null,
  -- Конец срока, о котором бот уже предупредил.
  add column expiry_warned_until timestamptz;

-- Платежи Telegram Stars; номер платежа Telegram уникален, повтор ничего не меняет.
create table payments (
  id text primary key,
  calendar_id uuid references calendars (id) on delete set null,
  payer_id uuid references users (id) on delete set null,
  payer_tg text not null,
  plan text not null check (plan in ('month', 'year')),
  stars integer not null,
  days integer not null,
  auto_renew boolean not null,
  -- Номер первого платежа подписки: по нему Telegram отменяет автопродление.
  subscription_id text not null,
  canceled_at timestamptz,
  refunded_at timestamptz,
  created_at timestamptz not null default now()
);
create index payments_calendar_idx on payments (calendar_id);
create index payments_subscription_idx on payments (subscription_id);

-- Пробный период: один раз на человека.
create table trials (
  user_id uuid primary key references users (id) on delete cascade,
  calendar_id uuid references calendars (id) on delete set null,
  started_at timestamptz not null
);

create table facts (
  id uuid primary key,
  calendar_id uuid not null references calendars (id) on delete cascade,
  category_id uuid not null,
  date date not null,
  amount integer not null check (amount between 1 and 1000000000),
  comment text not null default '' check (char_length(comment) <= 200),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (calendar_id, category_id) references categories (calendar_id, id)
);
create index facts_calendar_date_idx on facts (calendar_id, date);

alter table payments enable row level security;
alter table trials enable row level security;
alter table facts enable row level security;
