-- Совместный календарь: скрытые записи и приглашения (описание, 5.1, 5.7, 6.3).

create table expense_hidden (
  expense_id uuid not null references expenses (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  primary key (expense_id, user_id)
);
create index expense_hidden_user_idx on expense_hidden (user_id);

-- В базе только хеш кода приглашения.
create table invites (
  id uuid primary key default gen_random_uuid(),
  calendar_id uuid not null references calendars (id) on delete cascade,
  code_hash text not null unique,
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_by uuid references users (id) on delete set null,
  used_at timestamptz,
  revoked_at timestamptz
);
create index invites_calendar_idx on invites (calendar_id);

-- Какие записи скрыть от того, кто вступит по приглашению.
create table invite_hidden (
  invite_id uuid not null references invites (id) on delete cascade,
  expense_id uuid not null references expenses (id) on delete cascade,
  primary key (invite_id, expense_id)
);

alter table expense_hidden enable row level security;
alter table invites enable row level security;
alter table invite_hidden enable row level security;
