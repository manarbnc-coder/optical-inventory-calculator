\set ON_ERROR_STOP on
do $$ begin
  if (select count(*) from public.records) <> (select count(*) from before_snapshot) then raise exception 'FAIL row count changed'; end if;
  if exists (select 1 from before_snapshot b left join public.records r using (store_id, kind, id)
             where r.id is null or r.data is distinct from b.data or r.deleted <> b.deleted or r.updated_at <> b.updated_at)
    then raise exception 'FAIL a row changed'; end if;
  raise notice 'PASS migration: every existing row identical (data, deleted, updated_at)';
end $$;
set role authenticated;
set request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
do $$ begin
  insert into public.records (store_id, kind, id, data) values
    ('33333333-3333-3333-3333-333333333333', 'products', 'p1', '{"id":"p1"}'),
    ('33333333-3333-3333-3333-333333333333', 'movements', 'm1', '{"id":"m1"}'),
    ('33333333-3333-3333-3333-333333333333', 'customers', 'c1', '{"id":"c1"}'),
    ('33333333-3333-3333-3333-333333333333', 'orders', 'o1', '{"id":"o1"}'),
    ('33333333-3333-3333-3333-333333333333', 'payments', 'pay1', '{"id":"pay1"}');
  begin
    insert into public.records (store_id, kind, id, data) values ('33333333-3333-3333-3333-333333333333', 'prescriptions', 'rx1', '{"id":"rx1"}');
    raise exception 'FAIL prescriptions accepted by the server';
  exception when check_violation then null; end;
  insert into public.records (store_id, kind, id, data) values ('33333333-3333-3333-3333-333333333333', 'tasks', 't1', '{"id":"t1"}');
  insert into public.records (store_id, kind, id, data) values ('33333333-3333-3333-3333-333333333333', 'glasses', 'g1', '{"id":"g1"}');
  raise notice 'PASS new shop types, tasks (v1.8) and glasses references (v1.9) accepted; prescriptions refused by the server';
end $$;
reset role;
