-- Согласие на обработку данных (описание, 5.10, 6.3): когда и какую версию текста принял человек.
alter table users
  add column consent_at timestamptz,
  add column consent_version integer;
