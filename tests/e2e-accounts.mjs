// Tests navigateur — comptes magasins et synchronisation entre plusieurs « téléphones »,
// avec un faux serveur Supabase (tests/mock-supabase.mjs).
// L'application doit être servie AVEC une configuration de test :
//   cp -r . /tmp/app && node /tmp/app/tools/configure-cloud.mjs https://demo-project.supabase.co sb_publishable_TESTKEY
//   (cd /tmp/app && python3 -m http.server 8767)   puis   APP_URL=http://localhost:8767/ node tests/e2e-accounts.mjs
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
const foreign = [];
let stepNo = 0;
const devices = [];
async function step(name, fn) {
  stepNo++;
  try { await fn(); results.push(['PASS', name]); } catch (e) {
    results.push(['FAIL', name, e.message.split('\n').slice(0, 6).join(' ')]);
    for (const d of devices) if (!d.page.isClosed()) await d.page.screenshot({ path: `${OUT}/fail-${stepNo}-${d.name}.png` }).catch(() => {});
  }
}
async function newDevice(name) {
  const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, acceptDownloads: true, serviceWorkers: 'block' });
  ctx.setDefaultTimeout(8000);
  await ctx.route(`${CLOUD}/**`, (r) => mock.handle(r, name));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  page.on('request', (r) => { const u = new globalThis.URL(r.url()); if (u.origin !== new globalThis.URL(URL).origin && u.origin !== CLOUD) foreign.push(r.url()); });
  const d = { ctx, page, name };
  devices.push(d);
  return d;
}
const num = async (page, sel) => Number((await page.locator(sel).textContent()).replace(/\D/g, ''));
const okDialog = (page) => page.locator('dialog .row.end .btn').last().click();
const dialogText = (page) => page.locator('dialog').textContent();
const STORE = { name: 'Optissimo', city: 'Tunis', email: 'contact@optissimo.tn', key: 'cle-secrete-1' };
const NEW_KEY = 'nouvelle-cle-2';

/** Après connexion : le tableau de bord s'affiche. */
const atDashboard = (page) => page.waitForSelector('#flow-total');
async function homeTotal(page) {
  await page.goto(URL + '#/history');   // force un nouvel affichage de l'accueil
  await page.waitForSelector('h1');
  await page.goto(URL + '#/');
  await page.waitForSelector('#home-total');
  return num(page, '#home-total');
}
async function syncNow(page) {
  await page.goto(URL + '#/account');
  await page.click('#sync-now');
  await page.waitForFunction(() => /^Synchronisé$/.test(document.querySelector('#acc-status')?.textContent || ''), null, { timeout: 8000 });
}
async function login(page, { name, city, key }) {
  await page.goto(URL + '#/account/login');
  await page.fill('#login-name', name);
  await page.fill('#login-city', city);
  await page.fill('#login-key', key);
  await page.click('#login-submit');
}
// Appelle directement les fonctions de l'application (le texte est évalué par le navigateur de test, pas par la page).
const evalStore = (page, fn, arg) => page.evaluate(
  `(async () => { const store = await import('./js/store.js'); return (${fn.toString()})(store, ${JSON.stringify(arg ?? null)}); })()`);

// ---------------------------------------------------------------- téléphone A : données existantes (version 1.2)
const A = await newDevice('A');
await step('Mise à jour depuis la version 1.2 : les données existantes sont conservées', async () => {
  await A.page.goto(URL + 'manifest.webmanifest');
  await A.page.evaluate(() => new Promise((resolve, reject) => {
    const r = indexedDB.open('optical-inventory', 1);
    r.onupgradeneeded = () => {
      const db = r.result;
      for (const n of ['meta', 'brands', 'locations', 'sessions']) db.createObjectStore(n, { keyPath: n === 'meta' ? 'key' : 'id' });
      const p = db.createObjectStore('progress', { keyPath: ['sessionId', 'locationId'] }); p.createIndex('session', 'sessionId');
      const en = db.createObjectStore('entries', { keyPath: 'id' });
      en.createIndex('session', 'sessionId'); en.createIndex('sessionLocation', ['sessionId', 'locationId']);
      en.createIndex('brand', 'brandId'); en.createIndex('location', 'locationId');
      const t = r.transaction;
      t.objectStore('meta').put({ key: 'settings', value: { shopName: 'Optique A', targets: ['Homme', 'Femme', 'Enfant', 'Unisexe'], types: ['Médical', 'Solaire'], setupDone: true } });
      t.objectStore('brands').put({ id: 'b1', name: 'Ray-Ban', archived: false, createdAt: 1 });
      t.objectStore('brands').put({ id: 'b2', name: 'Prada', archived: false, createdAt: 2 });
      ['E1', 'E2', 'E3'].forEach((c, i) => t.objectStore('locations').put({ id: 'l' + (i + 1), code: c, group: 'Exposition', capacity: 40, order: i, archived: false }));
      t.objectStore('sessions').put({ id: 's1', title: 'Inventaire décembre', date: '2026-12-20', status: 'open', locationIds: ['l1', 'l2', 'l3'], createdAt: 1 });
      t.objectStore('progress').put({ sessionId: 's1', locationId: 'l1', status: 'completed' });
      t.objectStore('entries').put({ id: 'e1', sessionId: 's1', locationId: 'l1', brandId: 'b1', target: 'Homme', type: 'Médical', qty: 12, createdAt: 1 });
      t.objectStore('entries').put({ id: 'e2', sessionId: 's1', locationId: 'l1', brandId: 'b2', target: 'Femme', type: 'Solaire', qty: 8, createdAt: 2 });
    };
    r.onsuccess = () => { r.result.close(); resolve(); };
    r.onerror = () => reject(r.error);
  }));
  // Personne n'est connecté : la page d'accueil s'affiche, et les données de l'appareil sont intactes.
  await A.page.goto(URL);
  await A.page.waitForSelector('#welcome');
  assert.match(await A.page.locator('#welcome').textContent(), /Bienvenue sur OptiStock – Votre magasin d’optique, organisé en un seul endroit\./);
  assert.equal(await A.page.locator('#tabs').isVisible(), false, 'menu caché');
  for (const hsh of ['#/', '#/stock', '#/history', '#/settings', '#/count', '#/dashboard']) {
    await A.page.goto(URL + hsh);
    await A.page.waitForSelector('#welcome');
  }
  const kept = await evalStore(A.page, async (store) => { const d = await store.getSessionData('s1'); return d.entries.reduce((a, e) => a + e.qty, 0); });
  assert.equal(kept, 20, 'inventaire conservé sur l’appareil');
  assert.equal(mock.requests.length, 0, 'aucun envoi sans compte');
});

await step('Créer le compte du magasin (nom + ville) : les données existantes sont déplacées dans le magasin', async () => {
  const p = A.page;
  await p.goto(URL + '#/welcome');
  await p.click('#welcome-signup');
  await p.fill('#su-name', STORE.name);
  await p.fill('#su-city', STORE.city);
  await p.fill('#su-email', STORE.email);
  await p.fill('#su-key', STORE.key);
  await p.fill('#su-key2', STORE.key);
  await p.click('#su-submit');
  assert.match(await dialogText(p), /Déplacer les données/);
  await okDialog(p);
  // v1.8 : juste après la création du compte, les informations du magasin (pré-remplies)
  await p.waitForSelector('#si-save');
  assert.equal(await p.inputValue('#si-name'), 'Optique A', 'nom déjà utilisé sur le tableau de bord gardé (séparé du nom de connexion)');
  assert.equal(await p.inputValue('#si-email'), STORE.email);
  await p.fill('#si-owner', 'Responsable Test');
  await p.click('#si-save');
  await atDashboard(p);
  assert.match(await p.locator('#shop-owner').textContent(), /Responsable Test/);
  assert.equal(await homeTotal(p), 20);
  await p.waitForFunction(() => /Synchronisé/.test(document.querySelector('#sync')?.textContent || ''));
  const uid = mock.userByStore('Optissimo', 'Tunis').id;
  const kinds = mock.storeRows(uid).map((r) => r.kind);
  assert.equal(kinds.filter((k) => k === 'entries').length, 2);
  assert.ok(kinds.includes('settings') && kinds.includes('sessions') && kinds.includes('progress'));
});

await step('Clé trop courte, clés différentes, e-mail incorrect : refusés avant tout envoi', async () => {
  const B = await newDevice('B0');
  await B.page.goto(URL + '#/account/signup');
  await B.page.fill('#su-name', 'Test');
  await B.page.fill('#su-city', 'Tunis');
  await B.page.fill('#su-email', 'pas-un-email');
  await B.page.fill('#su-key', 'court');
  await B.page.fill('#su-key2', 'autre');
  const before = mock.requests.length;
  await B.page.click('#su-submit');
  const txt = await B.page.locator('#su-submit').locator('..').textContent();
  assert.match(txt, /Adresse e-mail incorrecte/);
  assert.match(txt, /au moins 8 caractères/);
  assert.equal(mock.requests.length, before);
  await B.ctx.close();
});

const B = await newDevice('B');
await step('Un magasin = un seul compte : « optissimo » / « TUNIS » refusé', async () => {
  const p = B.page;
  await p.goto(URL + '#/account/signup');
  await p.fill('#su-name', '  optissimo ');
  await p.fill('#su-city', 'TUNIS');
  await p.fill('#su-email', 'autre@example.com');
  await p.fill('#su-key', 'abcdefgh1');
  await p.fill('#su-key2', 'abcdefgh1');
  await p.click('#su-submit');
  await p.waitForSelector('text=Un compte existe déjà');
  assert.equal(mock.users.size, 1);
});

await step('Mauvaise clé refusée', async () => {
  await login(B.page, { ...STORE, key: 'mauvaise-cle' });
  assert.match(await dialogText(B.page), /incorrects/);
  await okDialog(B.page);
});

await step('Téléphone B (nouveau) : connexion → mêmes données que A', async () => {
  await login(B.page, { name: 'OPTISSIMO', city: 'tunis', key: STORE.key });
  await atDashboard(B.page);
  assert.equal(await homeTotal(B.page), 20);
  assert.match(await B.page.locator('#sync').textContent(), /Optissimo – Tunis/);
});

await step('B compte SANS Internet pendant que A compte en ligne → après synchronisation, les deux ont 32', async () => {
  mock.offline.add('B');
  await evalStore(B.page, async (store) => {
    await store.addEntry({ sessionId: 's1', locationId: 'l2', brandId: 'b1', target: 'Homme', type: 'Médical', qty: 5 });
    await store.finishLocation('s1', 'l2');
  });
  await B.page.waitForFunction(() => /Hors ligne|attente/.test(document.querySelector('#sync')?.textContent || ''), null, { timeout: 10000 });
  assert.equal(await homeTotal(B.page), 25, 'B voit son comptage tout de suite');
  // A compte E3 en ligne avec l'écran normal
  await A.page.goto(URL + '#/count');
  await A.page.locator('.tile[data-code="E3"]').click();
  await A.page.selectOption('#brand', { label: 'Prada' });
  await A.page.locator('.segment label', { hasText: /^Femme$/ }).click();
  await A.page.locator('.segment label', { hasText: /^Solaire$/ }).click();
  await A.page.fill('#qty', '7');
  await A.page.click('form.entry-form button[type=submit]');
  await A.page.waitForTimeout(150);
  await A.page.click('#finish');
  await A.page.waitForSelector('.tiles');
  await A.page.waitForFunction(() => /Synchronisé/.test(document.querySelector('#sync')?.textContent || ''), null, { timeout: 10000 });
  mock.offline.delete('B');
  await syncNow(B.page);
  assert.equal(await homeTotal(B.page), 32);
  await syncNow(A.page);
  assert.equal(await homeTotal(A.page), 32);
});

await step('Suppression d’une ligne sur A → supprimée aussi sur B', async () => {
  await evalStore(A.page, async (store) => {
    await store.reopenLocation('s1', 'l1');
    await store.deleteEntry('e2');
    await store.finishLocation('s1', 'l1');
  });
  await syncNow(A.page);
  await syncNow(B.page);
  assert.equal(await homeTotal(B.page), 24);
  assert.equal(await homeTotal(A.page), 24);
});

await step('Les deux téléphones changent la même ligne : la dernière modification envoyée gagne, sans doublon', async () => {
  await evalStore(A.page, async (store) => { await store.reopenLocation('s1', 'l1'); await store.updateEntry('e1', { brandId: 'b1', target: 'Homme', type: 'Médical', qty: 13 }); });
  await syncNow(A.page);
  await evalStore(B.page, async (store) => { await store.reopenLocation('s1', 'l1'); await store.updateEntry('e1', { brandId: 'b1', target: 'Homme', type: 'Médical', qty: 15 }); await store.finishLocation('s1', 'l1'); });
  await syncNow(B.page);
  await syncNow(A.page);
  assert.equal(await homeTotal(A.page), 27);
  assert.equal(await homeTotal(B.page), 27);
});

const C = await newDevice('C');
await step('Autre magasin (Optique du Centre – Sfax) : ne voit rien d’Optissimo et ne peut rien y écrire', async () => {
  const p = C.page;
  await p.goto(URL + '#/account/signup');
  await p.fill('#su-name', 'Optique du Centre');
  await p.fill('#su-city', 'Sfax');
  await p.fill('#su-email', 'centre@example.com');
  await p.fill('#su-key', 'centre-cle-1');
  await p.fill('#su-key2', 'centre-cle-1');
  await p.click('#su-submit');
  await p.waitForSelector('#si-save');
  await p.fill('#si-owner', 'Gérant Centre');
  await p.click('#si-save');
  await p.waitForSelector('#finish-setup');
  await p.click('#finish-setup');
  await p.waitForSelector('text=Aucun inventaire en cours');
  const brands = await evalStore(p, async (store) => (await store.listBrands()).map((b) => b.name));
  assert.ok(!brands.includes('Ray-Ban'));
  const optissimo = mock.userByStore('Optissimo', 'Tunis').id;
  const status = await p.evaluate(async ([cloud, sid]) => {
    const acc = (await import('./js/sync.js')).getAccount();
    const { CLOUD_KEY } = await import('./js/config.js');
    const r = await fetch(cloud + '/rest/v1/records', { method: 'POST', headers: { apikey: CLOUD_KEY, Authorization: 'Bearer ' + acc.accessToken, 'Content-Type': 'application/json' }, body: JSON.stringify([{ store_id: sid, kind: 'entries', id: 'pirate', data: {}, deleted: false }]) });
    return r.status;
  }, [CLOUD, optissimo]);
  assert.equal(status, 403);
  assert.ok(!mock.storeRows(optissimo).some((r) => r.id === 'pirate'));
});

await step('Déconnexion de B : données retirées du téléphone, puis retrouvées à la reconnexion', async () => {
  const p = B.page;
  await p.goto(URL + '#/account');
  await p.click('#logout');
  assert.match(await dialogText(p), /retirées de cet appareil/);
  await okDialog(p);
  await p.waitForSelector('#welcome');
  const n = await evalStore(p, async (store) => (await store.listSessions()).length);
  assert.equal(n, 0);
  assert.equal(await p.locator('#sync').isHidden(), true);
  await login(p, STORE);
  await atDashboard(p);
  assert.equal(await homeTotal(p), 27);
});

const D = await newDevice('D');
await step('Clé oubliée : lien envoyé à l’e-mail du magasin, nouvelle clé, connexion', async () => {
  const p = D.page;
  await p.goto(URL + '#/account/login');
  await p.click('#forgot-link');
  await p.fill('#fg-name', 'Optissimo');
  await p.fill('#fg-city', 'Tunis');
  await p.click('#fg-submit');
  await p.waitForSelector('#fg-done:not([hidden])');
  assert.match(await p.locator('#fg-done').textContent(), /co\*\*\*@optissimo\.tn/);
  assert.equal(mock.recoveries.at(-1).email, STORE.email);
  assert.equal(mock.recoveries.at(-1).redirect, URL);
  const s = mock.sessionFor(mock.userByStore('Optissimo', 'Tunis').id);
  await p.goto(`${URL}#access_token=${s.access_token}&expires_in=3600&refresh_token=${s.refresh_token}&token_type=bearer&type=recovery`);
  await p.waitForSelector('#rs-key');
  assert.ok(!p.url().includes('access_token'), 'les jetons sont retirés de l’adresse');
  await p.fill('#rs-key', NEW_KEY);
  await p.fill('#rs-key2', NEW_KEY);
  await p.click('#rs-submit');
  await atDashboard(p);
  assert.equal(await homeTotal(p), 27);
  assert.equal(mock.userByStore('Optissimo', 'Tunis').password, NEW_KEY);
});

await step('Connexion expirée sur A : changements gardés, reconnexion avec la nouvelle clé, puis envoyés', async () => {
  const p = A.page;
  mock.expireAll(); mock.revokeRefresh();
  await evalStore(p, async (store) => store.addBrand('Gucci'));
  await p.goto(URL + '#/account');
  await p.click('#sync-now');
  await p.waitForSelector('#relogin-key');
  assert.match(await p.locator('#sync').textContent(), /Reconnexion nécessaire/);
  await p.fill('#relogin-key', STORE.key);
  await p.click('#relogin-key >> xpath=ancestor::form//button[@type="submit"]');
  assert.match(await dialogText(p), /incorrects/, 'l’ancienne clé ne marche plus');
  await okDialog(p);
  await p.fill('#relogin-key', NEW_KEY);
  await p.click('#relogin-key >> xpath=ancestor::form//button[@type="submit"]');
  await p.waitForFunction(() => /Synchronisé/.test(document.querySelector('#acc-status')?.textContent || ''), null, { timeout: 10000 });
  const uid = mock.userByStore('Optissimo', 'Tunis').id;
  assert.ok(mock.storeRows(uid).some((r) => r.kind === 'brands' && r.data?.name === 'Gucci'));
});

const F = await newDevice('F');
await step('Téléphone qui a déjà ses propres données : sauvegarde obligatoire + REMPLACER avant la connexion', async () => {
  const p = F.page;
  await p.goto(URL);
  await p.waitForSelector('#welcome');
  // Données créées sur ce téléphone avec une ancienne version (sans compte)
  await evalStore(p, async (store) => { await store.saveSettings({ shopName: 'Magasin F', setupDone: true }); await store.addBrands(['Oakley']); });
  await login(p, { ...STORE, key: NEW_KEY });
  assert.match(await dialogText(p), /REMPLACÉES/);
  await okDialog(p);
  await p.waitForSelector('#dl-save');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#dl-save')]);
  assert.match(dl.suggestedFilename(), /^sauvegarde-avant-connexion_.*\.json$/);
  await dl.saveAs(`${OUT}/avant-connexion.json`);
  await p.fill('#confirm-word', 'remplacer');
  await p.click('dialog button[type=submit]');
  await atDashboard(p);
  assert.equal(await homeTotal(p), 27);
  const brands = await evalStore(p, async (store) => (await store.listBrands()).map((b) => b.name));
  assert.ok(!brands.includes('Oakley'), 'les données locales sont remplacées, pas mélangées');
});

const G = await newDevice('G');
await step('Confirmation de l’e-mail exigée : connexion refusée avant, acceptée après le lien', async () => {
  mock.confirmEmails = true;
  const p = G.page;
  await p.goto(URL + '#/account/signup');
  await p.fill('#su-name', 'Vision Plus');
  await p.fill('#su-city', 'Sousse');
  await p.fill('#su-email', 'vision@example.com');
  await p.fill('#su-key', 'vision-cle-1');
  await p.fill('#su-key2', 'vision-cle-1');
  await p.click('#su-submit');
  await p.waitForSelector('#su-done:not([hidden])');
  assert.match(await p.locator('#su-done').textContent(), /vision@example\.com/);
  await login(p, { name: 'Vision Plus', city: 'Sousse', key: 'vision-cle-1' });
  assert.match(await dialogText(p), /pas encore confirmée/);
  await okDialog(p);
  const u = mock.userByStore('Vision Plus', 'Sousse');
  u.confirmed = true;
  const s = mock.sessionFor(u.id);
  await p.goto(`${URL}#access_token=${s.access_token}&refresh_token=${s.refresh_token}&expires_in=3600&type=signup`);
  await p.waitForSelector('#login-name');
  await login(p, { name: 'Vision Plus', city: 'Sousse', key: 'vision-cle-1' });
  await p.waitForSelector('#finish-setup');
  assert.match(await p.locator('#sync').textContent(), /Vision Plus – Sousse/);
});

await step('Connecté : la page d’accueil renvoie au tableau de bord ; captures de la page d’accueil', async () => {
  await A.page.goto(URL + '#/welcome');
  await A.page.waitForSelector('#flow-total');
  assert.equal(await A.page.locator('#tabs').isVisible(), true);
  const W = await newDevice('W');
  await W.page.goto(URL);
  await W.page.waitForSelector('#welcome');
  await W.page.screenshot({ path: `${OUT}/welcome-phone.png` });
  await W.page.goto(URL + '#/account/login');
  await W.page.waitForSelector('#login-name');
  assert.match(await W.page.locator('#view').textContent(), /Mot de passe oublié \?/);
  await W.page.screenshot({ path: `${OUT}/login-phone.png` });
  await W.page.setViewportSize({ width: 1280, height: 800 });
  await W.page.goto(URL + '#/welcome');
  await W.page.waitForSelector('#welcome');
  assert.equal(await W.page.locator('#tabs').isVisible(), false, 'pas de menu sur ordinateur non plus');
  assert.equal(await W.page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
  await W.page.screenshot({ path: `${OUT}/welcome-desktop.png` });
});

await step('Aucune autre adresse contactée, aucune erreur JavaScript', async () => {
  assert.deepEqual(foreign, []);
  assert.deepEqual(errors, []);
});

await browser.close();
for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL').length;
console.log(failed ? `${failed} test(s) en échec` : 'Tous les tests passent');
process.exit(failed ? 1 : 0);
