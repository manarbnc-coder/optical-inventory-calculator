-- Données existantes AVANT la migration (même forme que celles du magasin)
\set ON_ERROR_STOP on
insert into auth.users (id, email, raw_user_meta_data) values
  ('33333333-3333-3333-3333-333333333333', 'mig@example.com', '{"store_name":"Migration","store_city":"Test"}');
insert into public.records (store_id, kind, id, data) values
  ('33333333-3333-3333-3333-333333333333', 'settings', 'settings', '{"shopName":"M","targets":["Homme"],"types":["Médical"]}'),
  ('33333333-3333-3333-3333-333333333333', 'brands', 'b1', '{"id":"b1","name":"Ray-Ban"}'),
  ('33333333-3333-3333-3333-333333333333', 'sessions', 's1', '{"id":"s1","title":"Inv"}'),
  ('33333333-3333-3333-3333-333333333333', 'progress', 's1|l1', '{"sessionId":"s1","locationId":"l1","status":"completed"}'),
  ('33333333-3333-3333-3333-333333333333', 'entries', 'e1', '{"id":"e1","qty":12}');
create table before_snapshot as select store_id, kind, id, data, deleted, updated_at from public.records;
