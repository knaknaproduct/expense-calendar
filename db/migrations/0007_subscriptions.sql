-- Подписки по данным Telegram (независимая проверка оплаты):
-- invoice_payload — связывает продления и обновления subscription с подпиской без календаря;
-- subscription_until — до какого момента подписка оплачена (subscription_expiration_date);
-- period_end — конец срока календаря после этого платежа: при возврате срезается только неизрасходованное.
alter table payments
  add column invoice_payload text,
  add column subscription_until timestamptz,
  add column period_end timestamptz;
create index payments_payer_payload_idx on payments (payer_tg, invoice_payload);
