-- Security tests for supabase/schema.sql. Each block raises an error if a rule is broken.
\set ON_ERROR_STOP on
-- Two stores sign up (the trigger creates the stores).
insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'opt@example.com', '{"store_name":"Optissimo","store_city":"Tunis"}'),
  ('22222222-2222-2222-2222-222222222222', 'other@example.com', '{"store_name":"Optique du Centre","store_city":"Sfax"}');

do $$ begin
  -- Same name + city, written differently -> refused (one account per store)
  begin
    insert into auth.users (email, raw_user_meta_data) values ('x@example.com', '{"store_name":" optissimo ","store_city":"TUNIS"}');
    raise exception 'FAIL duplicate store accepted';
  exception when unique_violation then null; end;
  begin
    insert into auth.users (email, raw_user_meta_data) values ('y@example.com', '{"store_name":"Optissimó","store_city":"Tu-nis"}');
    raise exception 'FAIL accented duplicate accepted';
  exception when unique_violation then null; end;
  -- Same name, other city -> allowed
  insert into auth.users (email, raw_user_meta_data) values ('z@example.com', '{"store_name":"Optissimo","store_city":"Sousse"}');
  -- Missing name -> refused
  begin
    insert into auth.users (email, raw_user_meta_data) values ('w@example.com', '{"store_city":"Tunis"}');
    raise exception 'FAIL store without name accepted';
  exception when raise_exception then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;
  raise notice 'PASS store creation and uniqueness';
end $$;

-- Anonymous visitor
set role anon;
do $$ begin
  if not public.store_name_taken('OPTISSIMO', 'tunis') then raise exception 'FAIL name_taken'; end if;
  if public.store_name_taken('Optissimo', 'Bizerte') then raise exception 'FAIL name_taken other city'; end if;
  if public.store_login_email('optissimo', 'Tunis') <> 'opt@example.com' then raise exception 'FAIL login email'; end if;
  if public.store_login_email('nope', 'Tunis') is not null then raise exception 'FAIL login email unknown'; end if;
  begin perform 1 from public.records; raise exception 'FAIL anon can read records';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.stores; raise exception 'FAIL anon can read stores';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS anonymous access limited to name check and login lookup';
end $$;
reset role;

-- Store A writes its data
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
insert into public.records (store_id, kind, id, data) values
  ('11111111-1111-1111-1111-111111111111', 'entries', 'e1', '{"id":"e1","qty":12}'),
  ('11111111-1111-1111-1111-111111111111', 'settings', 'settings', '{"shopName":"Optissimo"}');
do $$ begin
  if (select count(*) from public.records) <> 2 then raise exception 'FAIL A sees own rows'; end if;
  if (select count(*) from public.stores) <> 1 then raise exception 'FAIL A sees only its store'; end if;
  -- A cannot write rows for B
  begin
    insert into public.records (store_id, kind, id, data) values ('22222222-2222-2222-2222-222222222222', 'entries', 'evil', '{"id":"evil"}');
    raise exception 'FAIL A wrote into B';
  exception when insufficient_privilege then null; end;
  -- Unknown kind / non-object data refused
  begin
    insert into public.records (store_id, kind, id, data) values ('11111111-1111-1111-1111-111111111111', 'hack', 'x', '{"a":1}');
    raise exception 'FAIL unknown kind accepted';
  exception when check_violation then null; end;
  begin
    insert into public.records (store_id, kind, id, data) values ('11111111-1111-1111-1111-111111111111', 'entries', 'x', '[1,2]');
    raise exception 'FAIL array data accepted';
  exception when check_violation then null; end;
  -- Real DELETE is not allowed (tombstones only)
  begin
    delete from public.records where id = 'e1';
    raise exception 'FAIL delete allowed';
  exception when insufficient_privilege then null; end;
  if (select count(*) from public.records where id = 'e1') <> 1 then raise exception 'FAIL delete removed a row'; end if;
  raise notice 'PASS store A isolation and validation';
end $$;
-- Upsert as the app does it (merge duplicates), and the server time is used
insert into public.records (store_id, kind, id, data, deleted)
  values ('11111111-1111-1111-1111-111111111111', 'entries', 'e1', null, true)
  on conflict (store_id, kind, id) do update set data = excluded.data, deleted = excluded.deleted;
do $$ begin
  if not (select deleted from public.records where id = 'e1') then raise exception 'FAIL tombstone upsert'; end if;
  raise notice 'PASS upsert and tombstone';
end $$;
reset role;

-- Store B: cannot see or change A's rows
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ declare n int; begin
  if (select count(*) from public.records) <> 0 then raise exception 'FAIL B sees A rows'; end if;
  update public.records set data = '{"id":"e1","qty":999}' where id = 'e1';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL B updated A row'; end if;
  begin
    update public.records set store_id = '22222222-2222-2222-2222-222222222222' where true;
  exception when insufficient_privilege then null; end;
  if (select count(*) from public.stores) <> 1 then raise exception 'FAIL B sees other stores'; end if;
  begin
    insert into public.stores (id, name, city, name_key) values (gen_random_uuid(), 'x', 'y', 'x|y');
    raise exception 'FAIL B created a store directly';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS store B cannot read or modify store A';
end $$;
reset role;
do $$ begin
  if (select (data->>'qty') from public.records where id = 'e1' and store_id = '11111111-1111-1111-1111-111111111111') is not null
     and (select data->>'qty' from public.records where id = 'e1') = '999' then raise exception 'FAIL A data changed by B'; end if;
  raise notice 'PASS all security tests';
end $$;
