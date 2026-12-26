// Tests navigateur — compte du magasin supprimé dans Supabase alors que deux appareils y sont connectés :
// les données restent, le téléphone crée un nouveau compte qui reçoit TOUTES ses données (rien d'effacé),
// le deuxième appareil se connecte au nouveau compte avec les protections existantes.
// Lancer comme tests/e2e-accounts.mjs (copie configurée sur https://demo-project.supabase.co).
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createMock } from './mock-supabase.mjs';
let pw;
try { pw = await import('playwright'); } catch { pw = createRequire(execSync('npm root -g').toString().trim() + '/')('playwright'); }
const { chromium } = pw;
const URL = process.env.APP_URL || 'http://localhost:8767/';
const CLOUD = 'https://demo-project.supabase.co';
const OUT = 'tests/output';
mkdirSync(OUT, { recursive: true });
const mock = createMock({ origin: CLOUD });
const browser = await chromium.launch();
const results = [];
const errors = [];
async function step(name, fn) {
  try { await fn(); results.push(['PASS', name]); } catch (e) {
    results.push(['FAIL', name, e.message.split('\n').slice(0, 6).join(' ')]);
    if (process.env.DEBUG) for (const d of [P, T]) console.log('--', d.name, d.page.url(), (await d.page.locator('#view').textContent().catch(() => '')).replace(/\s+/g, ' ').slice(0, 500));
  }
}
async function newDevice(name) {
  const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, serviceWorkers: 'block', acceptDownloads: true });
  ctx.setDefaultTimeout(8000);
  await ctx.route(`${CLOUD}/**`, (r) => mock.handle(r, name));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  return { ctx, page, name };
}
const ev = (d, code) => d.page.evaluate(code);
const okDialog = (p) => p.locator('dialog[open] .row.end .btn').last().click();
const dialogText = async (p) => { await p.waitForSelector('dialog[open]'); return p.locator('dialog[open]').textContent(); };
const syncNow = (d) => ev(d, `(async () => { try { await (await import('./js/sync.js')).syncNow(); } catch {} })()`);
const fingerprint = (d) => ev(d, `(async () => {
  const st = await import('./js/store.js'); const data = await st.exportData();
  const out = {};
  for (const k of ['brands', 'locations', 'sessions', 'progress', 'entries', 'products', 'movements', 'customers', 'orders', 'tasks', 'glasses'])
    out[k] = data[k].map((r) => JSON.stringify(r)).sort();
  return out;
})()`);
const stock = (d, pid) => ev(d, `(async () => (await (await import('./js/shop.js')).getProduct(${JSON.stringify(pid)})).stock)()`);
async function login(d, s) {
  await d.page.goto(URL + '#/account/login');
  await d.page.waitForSelector('#login-name');
  await d.page.fill('#login-name', s.name); await d.page.fill('#login-city', s.city); await d.page.fill('#login-key', s.key);
  await d.page.click('#login-submit');
}

const OLD = { name: 'Optique Manar', city: 'Sousse', email: 'old@example.com', key: 'ancien-mdp-1' };
const NEW = { name: 'Optique Manar', city: 'Sousse', email: 'contact@manar.tn', key: 'nouveau-mdp-2' };
const uid = mock.addUser({ name: OLD.name, city: OLD.city }, OLD.email, OLD.key);
const P = await newDevice('P'); // téléphone : toutes les données
const T = await newDevice('T'); // deuxième appareil
let before, pid;

await step('Avant : téléphone et deuxième appareil connectés au même magasin, données synchronisées', async () => {
  for (const d of [P, T]) {
    await login(d, OLD);
    await d.page.waitForSelector('#finish-setup, #flow-total, #si-save');
    if (await d.page.locator('#finish-setup').count()) await d.page.click('#finish-setup');
  }
  pid = await ev(P, `(async () => {
    const st = await import('./js/store.js'); const shop = await import('./js/shop.js');
    await st.addBrands(['Ray-Ban', 'Gucci']); const rb = (await st.listBrands()).find((b) => b.name === 'Ray-Ban').id;
    const ses = await st.startSession({ title: 'Inventaire réel', date: '2026-12-01' });
    await st.addEntry({ sessionId: ses.id, locationId: ses.locationIds[0], brandId: rb, target: 'Homme', type: 'Médical', qty: 25 });
    await st.finishLocation(ses.id, ses.locationIds[0]); await shop.applyInventory(ses.id);
    const p = 'grp:' + rb + ':Homme:Médical';
    await shop.recordMovement({ productId: p, reason: 'sale', qty: 3, sign: -1 });
    const o = await shop.addSimpleOrder({ customerName: 'Client réel', phone: '22 111 222', description: 'Verres progressifs' });
    await shop.addGlasses(o.customerId, { brandId: rb, ref: 'RB5154 2000 51', orderId: o.id });
    await shop.addTask({ title: 'Appeler le fournisseur' });
    return p;
  })()`);
  await syncNow(P); await syncNow(T);
  assert.equal(await stock(P, pid), 22);
  assert.equal(await stock(T, pid), 22);
  assert.ok(mock.storeRows(uid).length > 30);
});

await step('Le compte est supprimé dans Supabase (magasin et lignes en ligne supprimés)', async () => {
  // Pendant ce temps, une vente faite sur le téléphone n'a pas encore été envoyée.
  mock.users.delete(uid);
  for (const [k, r] of mock.records) if (r.store_id === uid) mock.records.delete(k);
  mock.expireAll(); mock.revokeRefresh();
  await ev(P, `(async () => (await import('./js/shop.js')).recordMovement({ productId: ${JSON.stringify(pid)}, reason: 'sale', qty: 1, sign: -1 }))()`);
  for (const d of [P, T]) await syncNow(d);
  assert.equal(await stock(P, pid), 21, 'vente faite après la suppression, gardée sur le téléphone');
  before = await fingerprint(P);
});

await step('Téléphone : données intactes ; la page du compte dit que le magasin n’existe plus et propose le nouveau compte', async () => {
  await P.page.goto(URL + '#/account');
  await P.page.waitForSelector('#dead-shop');
  assert.match(await P.page.locator('#dead-shop').textContent(), /n’existe plus en ligne.*intactes/s);
  assert.deepEqual(await fingerprint(P), before);
});

await step('« Se reconnecter » avec l’ancien mot de passe : refus clair, rien d’effacé', async () => {
  await P.page.fill('#relogin-key', OLD.key);
  await P.page.click('#relogin-key >> xpath=ancestor::form//button');
  assert.match(await dialogText(P.page), /n’existe plus en ligne/);
  await okDialog(P.page);
  assert.deepEqual(await fingerprint(P), before);
});

await step('Détacher l’ancien compte : confirmation, « Annuler » ne change rien', async () => {
  await P.page.click('#dead-shop-continue');
  assert.match(await dialogText(P.page), /garde TOUTES ses données/);
  await P.page.locator('dialog[open] .btn').first().click();
  await P.page.waitForSelector('dialog[open]', { state: 'detached' });
  assert.ok(await ev(P, `(async () => !!(await import('./js/sync.js')).getAccount())()`), 'toujours relié');
});

await step('Détacher puis créer le nouveau compte : « Déplacer les données » ; tout arrive dans le nouveau magasin', async () => {
  await P.page.click('#dead-shop-continue');
  await dialogText(P.page);
  await okDialog(P.page);
  await P.page.waitForSelector('#su-name');
  assert.deepEqual(await fingerprint(P), before, 'rien d’effacé en se détachant');
  await P.page.fill('#su-name', NEW.name); await P.page.fill('#su-city', NEW.city); await P.page.fill('#su-email', NEW.email);
  await P.page.fill('#su-key', NEW.key); await P.page.fill('#su-key2', NEW.key);
  await P.page.click('#su-submit');
  assert.match(await dialogText(P.page), /Déplacer les données/);
  await okDialog(P.page);
  await P.page.waitForSelector('#si-save');
  await P.page.fill('#si-owner', 'Manar');
  await P.page.click('#si-save');
  await P.page.waitForSelector('#flow-total');
  assert.equal(await P.page.locator('#flow-total').textContent(), '21');
  await syncNow(P);
  assert.match(await P.page.locator('#sync').textContent(), /Synchronisé/);
  const nid = mock.userByStore(NEW.name, NEW.city).id;
  const kinds = mock.storeRows(nid).map((r) => r.kind);
  for (const k of ['sessions', 'entries', 'movements', 'customers', 'orders', 'glasses', 'tasks']) assert.ok(kinds.includes(k), `${k} envoyé`);
  const after = await fingerprint(P);
  for (const k of Object.keys(before)) assert.deepEqual(after[k], before[k], `${k} identique`);
});

await step('Deuxième appareil : « Se reconnecter » avec le NOUVEAU mot de passe → détaché sans effacer, puis sauvegarde + REMPLACER → reçoit les données', async () => {
  await T.page.goto(URL + '#/account');
  await T.page.waitForSelector('#relogin-key');
  const tBefore = await fingerprint(T);
  await T.page.fill('#relogin-key', NEW.key);
  await T.page.click('#relogin-key >> xpath=ancestor::form//button');
  assert.match(await dialogText(T.page), /REMPLACÉES/);
  await T.page.locator('dialog[open] .btn').first().click(); // Annuler : rien ne doit être effacé
  await T.page.waitForTimeout(300);
  assert.deepEqual(await fingerprint(T), tBefore, 'annuler : données du deuxième appareil intactes');
  await login(T, NEW); // l'appareil est maintenant « non connecté » avec ses données
  assert.match(await dialogText(T.page), /REMPLACÉES/);
  await okDialog(T.page);
  await T.page.waitForSelector('#dl-save');
  const [dl] = await Promise.all([T.page.waitForEvent('download'), T.page.click('#dl-save')]);
  assert.match(dl.suggestedFilename(), /^sauvegarde-avant-connexion_.*\.json$/);
  await T.page.fill('#confirm-word', 'remplacer');
  await T.page.click('dialog button[type=submit]');
  await T.page.waitForSelector('#flow-total, #si-save, #finish-setup');
  await syncNow(T);
  assert.equal(await stock(T, pid), 21, 'le deuxième appareil a la vente faite après la suppression');
  const t = await fingerprint(T);
  for (const k of ['sessions', 'entries', 'movements', 'customers', 'orders', 'glasses', 'tasks']) assert.deepEqual(t[k], before[k], `${k} identique sur le deuxième appareil`);
});

await step('Le détachement est refusé si le magasin existe encore (appareil normalement connecté)', async () => {
  const r = await ev(P, `(async () => { try { await (await import('./js/sync.js')).forgetDeadAccount(); return 'ok'; } catch (e) { return e.message; } })()`);
  assert.match(r, /n’attend pas de reconnexion/);
  assert.ok(await ev(P, `(async () => !!(await import('./js/sync.js')).getAccount())()`));
});

await step('Aucune erreur JavaScript', async () => assert.deepEqual(errors, []));
await browser.close();
for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL').length;
console.log(failed ? `${failed} test(s) en échec` : 'Tous les tests passent');
process.exit(failed ? 1 : 0);
