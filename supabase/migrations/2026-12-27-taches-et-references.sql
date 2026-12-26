-- OptiStock v1.9 — autorise les tâches (v1.8) ET les références de lunettes des clients (v1.9).
-- À coller UNE fois dans Supabase : SQL Editor → New query → Run. Remplace le script des tâches :
-- si vous ne l'avez pas encore lancé, lancez seulement celui-ci.
-- N'efface et ne modifie AUCUNE donnée. Supabase peut avertir d'une « opération destructive » à cause du mot
-- « drop constraint » : seule la règle de contrôle est remplacée, pas les données. Peut être relancé sans danger.
alter table public.records drop constraint if exists records_kind_check;
alter table public.records add constraint records_kind_check check (kind in (
  'settings', 'brands', 'locations', 'sessions', 'progress', 'entries',
  'products', 'movements', 'customers', 'orders', 'payments', 'tasks', 'glasses'));
