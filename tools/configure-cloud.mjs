// Active les comptes magasins : écrit l'adresse Supabase et la clé PUBLIQUE dans js/config.js,
// et autorise cette adresse (et elle seule) dans la politique de sécurité du contenu (index.html).
// Usage : node tools/configure-cloud.mjs https://xxxx.supabase.co <clé publique anon/publishable>
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const [url, key] = process.argv.slice(2);
const u = (() => { try { return new URL(url); } catch { return null; } })();
if (!u || u.protocol !== 'https:' || u.pathname.replace(/\/+$/, '') !== '' || !key) {
  console.error('Usage : node tools/configure-cloud.mjs https://<projet>.supabase.co <clé publique>');
  process.exit(1);
}
// Refuse une clé secrète : une clé « service_role » donnerait accès à TOUS les magasins.
const looksSecret = /^sb_secret_/.test(key) || (() => {
  try { return JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString()).role === 'service_role'; } catch { return false; }
})();
if (looksSecret) {
  console.error('REFUSÉ : ceci est la clé SECRÈTE (service_role). Utilisez la clé publique (anon / publishable).');
  process.exit(1);
}
if (!/^[A-Za-z0-9._-]+$/.test(key)) { console.error('Clé publique au format inattendu.'); process.exit(1); }

const cfgPath = root + 'js/config.js';
const cfg = readFileSync(cfgPath, 'utf8')
  .replace(/export const CLOUD_URL = '.*';/, `export const CLOUD_URL = '${u.origin}';`)
  .replace(/export const CLOUD_KEY = '.*';/, `export const CLOUD_KEY = '${key}';`);
writeFileSync(cfgPath, cfg);

const htmlPath = root + 'index.html';
const html = readFileSync(htmlPath, 'utf8').replace(/connect-src [^;]*;/, `connect-src 'self' ${u.origin};`);
writeFileSync(htmlPath, html);
console.log(`Comptes magasins activés pour ${u.origin}.`);
