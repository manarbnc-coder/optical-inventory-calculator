// Adresse du projet Supabase et clé PUBLIQUE (anon / publishable). Ces deux valeurs sont faites pour être
// publiques : la sécurité repose sur les règles d'accès de la base (supabase/schema.sql).
// NE JAMAIS mettre ici la clé « service_role » / secrète.
// Laisser vide = application 100 % locale, sans comptes magasins.
// Pour remplir : node tools/configure-cloud.mjs <URL> <clé publique>
export const CLOUD_URL = 'https://fyswgflxrxplnhgacaox.supabase.co';
export const CLOUD_KEY = 'sb_publishable_lUidphyZf6B96oPypyidhw_Cot7o-mc';
