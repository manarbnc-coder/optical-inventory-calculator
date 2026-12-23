-- Minimal stand-in for the parts of Supabase used by schema.sql (TEST ONLY, never run on Supabase).
drop schema if exists public cascade; create schema public;
drop schema if exists auth cascade; create schema auth;
drop schema if exists extensions cascade; create schema extensions;
drop extension if exists unaccent;
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
end $$;
grant usage on schema public, extensions to anon, authenticated;
create table auth.users (id uuid primary key default gen_random_uuid(), email text unique not null, raw_user_meta_data jsonb);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
