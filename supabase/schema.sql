-- =====================================================================
-- Inventaire Optique — comptes magasins et synchronisation (Supabase)
-- À coller UNE fois dans Supabase : SQL Editor → New query → Run.
-- Le script peut être relancé sans danger (il ne supprime aucune donnée).
-- =====================================================================

create extension if not exists unaccent with schema extensions;

-- Clé normalisée « nom|ville » : majuscules, accents, espaces et ponctuation ignorés.
create or replace function public.store_part_key(p text)
returns text language sql immutable set search_path = public, extensions as $$
  select regexp_replace(lower(extensions.unaccent(coalesce(p, ''))), '[[:space:][:punct:]’`´]+', '', 'g')
$$;

create or replace function public.store_key(p_name text, p_city text)
returns text language sql immutable set search_path = public, extensions as $$
  select public.store_part_key(p_name) || '|' || public.store_part_key(p_city)
$$;

-- ---------------------------------------------------------------- magasins (1 compte = 1 magasin)
create table if not exists public.stores (
  id         uuid primary key references auth.users (id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 80),
  city       text not null check (char_length(city) between 1 and 80),
  name_key   text not null unique,
  created_at timestamptz not null default now(),
  check (name_key ~ '^.+\|.+$')
);
alter table public.stores enable row level security;
drop policy if exists stores_select_own on public.stores;
create policy stores_select_own on public.stores for select to authenticated using (id = auth.uid());
-- Aucune politique insert/update/delete : seul le déclencheur ci-dessous crée un magasin.

-- Création du magasin au moment de l'inscription (le nom + ville doit être libre).
create or replace function public.handle_new_store()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  n text := btrim(new.raw_user_meta_data ->> 'store_name');
  c text := btrim(new.raw_user_meta_data ->> 'store_city');
begin
  if n is null or n = '' or c is null or c = '' then
    raise exception 'store_name and store_city are required';
  end if;
  insert into public.stores (id, name, city, name_key) values (new.id, n, c, public.store_key(n, c));
  return new;
end $$;
drop trigger if exists on_auth_user_created_store on auth.users;
create trigger on_auth_user_created_store after insert on auth.users
  for each row execute function public.handle_new_store();

-- ---------------------------------------------------------------- données synchronisées
create table if not exists public.records (
  store_id   uuid not null references public.stores (id) on delete cascade,
  kind       text not null check (kind in ('settings', 'brands', 'locations', 'sessions', 'progress', 'entries')),
  id         text not null check (char_length(id) between 1 and 200),
  data       jsonb,
  deleted    boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (store_id, kind, id),
  check (deleted or jsonb_typeof(data) = 'object'),
  check (data is null or pg_column_size(data) < 20000)
);
create index if not exists records_store_updated on public.records (store_id, updated_at);
-- Types de données autorisés (v1.4 : gestion du magasin ; v1.8 : tâches ; v1.9 : références de lunettes). Remplacer la règle n'efface et ne modifie aucune ligne ;
-- PostgreSQL vérifie que toutes les lignes existantes respectent la nouvelle règle.
-- Les ordonnances (prescriptions) ne sont PAS autorisées ici : elles restent sur l'ordinateur du magasin.
alter table public.records drop constraint if exists records_kind_check;
alter table public.records add constraint records_kind_check check (kind in (
  'settings', 'brands', 'locations', 'sessions', 'progress', 'entries',
  'products', 'movements', 'customers', 'orders', 'payments', 'tasks', 'glasses'));
alter table public.records enable row level security;
drop policy if exists records_select_own on public.records;
drop policy if exists records_insert_own on public.records;
drop policy if exists records_update_own on public.records;
create policy records_select_own on public.records for select to authenticated using (store_id = auth.uid());
create policy records_insert_own on public.records for insert to authenticated with check (store_id = auth.uid());
create policy records_update_own on public.records for update to authenticated
  using (store_id = auth.uid()) with check (store_id = auth.uid());
-- Pas de suppression réelle : une ligne supprimée devient deleted = true, pour que les autres appareils l'apprennent.

-- L'heure de modification est toujours celle du serveur (un appareil ne peut pas la falsifier).
create or replace function public.records_touch()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists records_touch on public.records;
create trigger records_touch before insert or update on public.records
  for each row execute function public.records_touch();

-- ---------------------------------------------------------------- fonctions publiques (sans connexion)
-- Le nom + ville est-il déjà pris ?
create or replace function public.store_name_taken(p_name text, p_city text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.stores where name_key = public.store_key(p_name, p_city))
$$;

-- Adresse de connexion du magasin (nécessaire pour se connecter avec nom + ville + clé).
create or replace function public.store_login_email(p_name text, p_city text)
returns text language sql stable security definer set search_path = public, auth as $$
  select u.email from public.stores s join auth.users u on u.id = s.id
  where s.name_key = public.store_key(p_name, p_city)
$$;

revoke all on function public.store_name_taken(text, text) from public;
revoke all on function public.store_login_email(text, text) from public;
revoke all on function public.handle_new_store() from public;
grant execute on function public.store_name_taken(text, text) to anon, authenticated;
grant execute on function public.store_login_email(text, text) to anon, authenticated;

grant select on public.stores to authenticated;
grant select, insert, update on public.records to authenticated;
revoke all on public.records from anon;
revoke all on public.stores from anon;
