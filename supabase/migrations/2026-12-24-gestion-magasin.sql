-- OptiStock v1.4 — autorise les nouveaux types de données (produits, stock, clients, commandes, paiements).
-- À coller UNE fois dans Supabase : SQL Editor → New query → Run.
-- N'efface et ne modifie AUCUNE donnée. Supabase peut avertir d'une « opération destructive » à cause du mot
-- « drop constraint » : seule la règle de contrôle est remplacée, pas les données. Peut être relancé sans danger.
alter table public.records drop constraint if exists records_kind_check;
alter table public.records add constraint records_kind_check check (kind in (
  'settings', 'brands', 'locations', 'sessions', 'progress', 'entries',
  'products', 'movements', 'customers', 'orders', 'payments'));
