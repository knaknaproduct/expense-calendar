-- Календарь расходов: начальная схема (описание, 6.3).
-- Обычный PostgreSQL без расширений. Доступ только с сервера: RLS включён без политик,
-- поэтому публичные роли хостинга (например anon в Supabase) ничего не видят.

create table users (
  id uuid primary key default gen_random_uuid(),
  name text not null default '',
  created_at timestamptz not null default now()
);

-- Способы входа отдельно от пользователя, чтобы позже добавить вход не через Telegram.
create table user_logins (
  provider text not null check (provider in ('telegram')),
  external_id text not null,
  user_id uuid not null references users (id) on delete cascade,
  primary key (provider, external_id)
);
create index user_logins_user_idx on user_logins (user_id);

create table calendars (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  currency text not null default 'RUB' check (currency in ('RUB', 'BYN', 'KZT', 'UZS', 'USD', 'EUR')),
  hint_enabled boolean not null default true,
  savings integer check (savings between 0 and 1000000000),
  savings_updated_at timestamptz,
  savings_updated_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now()
);

create table members (
  calendar_id uuid not null references calendars (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  role text not null check (role in ('owner', 'editor')),
  joined_at timestamptz not null default now(),
  primary key (calendar_id, user_id)
);
create index members_user_idx on members (user_id);
-- Ровно один владелец на календарь.
create unique index members_one_owner on members (calendar_id) where role = 'owner';

create table categories (
  id uuid primary key default gen_random_uuid(),
  calendar_id uuid not null references calendars (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  color text not null check (color ~ '^#[0-9a-f]{6}$'),
  sort integer not null default 0,
  unique (calendar_id, id)
);

create table people (
  id uuid primary key default gen_random_uuid(),
  calendar_id uuid not null references calendars (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  created_at timestamptz not null default now(),
  unique (calendar_id, id)
);

create table expenses (
  id uuid primary key default gen_random_uuid(),
  calendar_id uuid not null references calendars (id) on delete cascade,
  kind text not null check (kind in ('gift', 'payment', 'one_off', 'income')),
  category_id uuid,
  person_id uuid,
  title text not null check (char_length(title) between 1 and 60),
  first_month text not null check (first_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  day smallint check (day between 1 and 31),
  every smallint check (every in (1, 3, 6, 12)),
  last_month text check (last_month ~ '^\d{4}-(0[1-9]|1[0-2])$' and last_month >= first_month),
  remind_days smallint[] not null default '{}',
  version integer not null default 1,
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  -- Категория и человек обязаны быть из того же календаря.
  foreign key (calendar_id, category_id) references categories (calendar_id, id),
  foreign key (calendar_id, person_id) references people (calendar_id, id) on delete cascade,
  check ((kind = 'income') = (category_id is null)),
  check (kind <> 'income' or person_id is null),
  check (kind <> 'one_off' or every is null),
  check (kind <> 'payment' or every is not null),
  check (kind <> 'gift' or (day is not null and every is not null))
);
create index expenses_calendar_idx on expenses (calendar_id);
create index expenses_category_idx on expenses (category_id);
create index expenses_person_idx on expenses (person_id);

create table expense_amounts (
  expense_id uuid not null references expenses (id) on delete cascade,
  from_month text not null check (from_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  amount integer not null check (amount between 1 and 1000000000),
  primary key (expense_id, from_month)
);

create table expense_months (
  expense_id uuid not null references expenses (id) on delete cascade,
  month text not null check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  amount integer check (amount between 1 and 1000000000),
  skipped boolean not null default false,
  paid_at timestamptz,
  paid_by uuid references users (id) on delete set null,
  from_savings integer not null default 0 check (from_savings between 0 and 1000000000),
  primary key (expense_id, month)
);

alter table users enable row level security;
alter table user_logins enable row level security;
alter table calendars enable row level security;
alter table members enable row level security;
alter table categories enable row level security;
alter table people enable row level security;
alter table expenses enable row level security;
alter table expense_amounts enable row level security;
alter table expense_months enable row level security;
