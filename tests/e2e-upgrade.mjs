// Mise à jour v1.3 → v1.4 : les données d'inventaire existantes doivent rester IDENTIQUES.
// Servir une copie configurée avec le faux serveur (voir tests/e2e-accounts.mjs), puis :
//   APP_URL=http://localhost:8767/ node tests/e2e-upgrade.mjs
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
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
const results = [], errors = [];
async function step(name, fn) { try { await fn(); results.push(['PASS', name]); } catch (e) { results.push(['FAIL', name, e.message.split('\n').slice(0, 25).join(' / ')]); await page.screenshot({ path: `${OUT}/upgrade-fail.png` }).catch(() => {}); } }
const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, acceptDownloads: true, serviceWorkers: 'block' });
ctx.setDefaultTimeout(10000);
await ctx.route(`${CLOUD}/**`, (r) => mock.handle(r, 'A'));
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(e.message));
const okDialog = () => page.locator('dialog .row.end .btn').last().click();

// Données « réelles » d'un magasin en v1.3
const STORE = { name: 'Optissimo', city: 'Tunis' };
const uid = mock.addUser(STORE, 'contact@optissimo.tn', 'cle-secrete-1');
const sess = mock.sessionFor(uid);
const T = ['Homme', 'Femme', 'Enfant', 'Unisexe'], Y = ['Médical', 'Solaire'];
const data = {
  meta: [
    { key: 'settings', value: { shopName: 'Optissimo – Tunis', targets: T, types: Y, setupDone: true } },
    { key: 'account', value: { storeId: uid, name: STORE.name, city: STORE.city, email: 'contact@optissimo.tn', accessToken: sess.access_token, refreshToken: sess.refresh_token, expiresAt: Date.now() + 3600e3, needsLogin: false } },
    { key: 'syncCursor', value: '2026-12-23T12:00:00.000Z' },
    { key: 'lastBackup', value: 1766400000000 },
  ],
  brands: [{ id: 'b1', name: 'Ray-Ban', archived: false, createdAt: 1 }, { id: 'b2', name: 'Prada', archived: true, createdAt: 2 }],
  locations: Array.from({ length: 6 }, (_, i) => ({ id: 'l' + i, code: 'E' + (i + 1), group: 'Exposition', capacity: 40, order: i, archived: false })),
  sessions: [
    { id: 's1', title: 'Premier inventaire', date: '2026-12-20', status: 'closed', locationIds: ['l0', 'l1', 'l2'], createdAt: 1, closedAt: 9 },
    { id: 's2', title: 'En cours', date: '2026-12-23', status: 'open', locationIds: ['l0', 'l1', 'l2', 'l3', 'l4', 'l5'], createdAt: 10 },
  ],
  progress: [{ sessionId: 's1', locationId: 'l0', status: 'completed', completedAt: 5 }, { sessionId: 's1', locationId: 'l1', status: 'completed' }, { sessionId: 's2', locationId: 'l3', status: 'in_progress' }],
  entries: [],
  outbox: [{ key: 'entries/e-pending', kind: 'entries', id: 'e-pending', seq: 'abc' }],
};
for (let i = 0; i < 300; i++) data.entries.push({ id: 'e' + i, sessionId: i < 200 ? 's1' : 's2', locationId: 'l' + (i % 3), brandId: i % 2 ? 'b1' : 'b2', target: T[i % 4], type: Y[i % 2], qty: (i * 7) % 50, createdAt: i, updatedAt: i });
data.entries.push({ id: 'e-pending', sessionId: 's2', locationId: 'l3', brandId: 'b1', target: 'Homme', type: 'Médical', qty: 4, createdAt: 1 });
const INV = ['brands', 'locations', 'sessions', 'progress', 'entries'];
// Sur le serveur : un client enregistré AVANT le curseur de cet appareil (une v1.3 l'aurait ignoré)
mock.putRecord({ store_id: uid, kind: 'customers', id: 'c-old', data: { id: 'c-old', name: 'Client ancien', phone: '22 000 000', createdAt: 1 }, deleted: false, updated_at: '2026-12-01T10:00:00.000Z' });

const snapshot = () => page.evaluate(async (stores) => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('optical-inventory'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const out = { version: db.version, stores: [...db.objectStoreNames] };
  for (const n of stores) {
    out[n] = await new Promise((res) => { const q = db.transaction(n).objectStore(n).getAll(); q.onsuccess = () => res(q.result); });
  }
  db.close();
  return out;
}, [...INV, 'meta', 'outbox']);
const hash = (x) => createHash('sha256').update(JSON.stringify(x)).digest('hex');

let before;
await step('Préparer un appareil exactement comme en v1.3 (base version 2, compte, 301 lignes, 1 changement en attente)', async () => {
  await page.goto(URL + 'manifest.webmanifest');
  await page.evaluate((d) => new Promise((resolve, reject) => {
    const r = indexedDB.open('optical-inventory', 2);
    r.onupgradeneeded = () => {
      const db = r.result;
      db.createObjectStore('meta', { keyPath: 'key' });
      for (const n of ['brands', 'locations', 'sessions']) db.createObjectStore(n, { keyPath: 'id' });
      const p = db.createObjectStore('progress', { keyPath: ['sessionId', 'locationId'] }); p.createIndex('session', 'sessionId');
      const en = db.createObjectStore('entries', { keyPath: 'id' });
      en.createIndex('session', 'sessionId'); en.createIndex('sessionLocation', ['sessionId', 'locationId']); en.createIndex('brand', 'brandId'); en.createIndex('location', 'locationId');
      db.createObjectStore('outbox', { keyPath: 'key' });
      for (const [n, rows] of Object.entries(d)) for (const row of rows) r.transaction.objectStore(n).put(row);
    };
    r.onsuccess = () => { r.result.close(); resolve(); };
    r.onerror = () => reject(r.error);
  }), data);
  before = await snapshot();
  assert.equal(before.version, 2);
  assert.equal(before.entries.length, 301);
});

let after;
await step('Ouvrir la v1.4 : base passée en version 3, nouvelles zones ajoutées', async () => {
  await page.goto(URL + '#/');
  await page.waitForSelector('#sync');
  await page.waitForFunction(() => /Synchronisé/.test(document.querySelector('#sync')?.textContent || ''), null, { timeout: 15000 });
  after = await snapshot();
  assert.equal(after.version, 3);
  for (const n of ['products', 'movements', 'customers', 'orders', 'payments', 'prescriptions']) assert.ok(after.stores.includes(n), n);
});

await step('Toutes les données d’inventaire sont IDENTIQUES (empreinte SHA-256 de chaque zone)', async () => {
  for (const n of INV) assert.equal(hash(after[n]), hash(before[n]), `${n} a changé`);
  const meta = (s) => Object.fromEntries(s.meta.map((m) => [m.key, m.value]));
  assert.deepEqual(meta(after).settings, meta(before).settings);
  assert.equal(meta(after).lastBackup, meta(before).lastBackup);
  writeFileSync(`${OUT}/upgrade-hashes.txt`, INV.map((n) => `${n} ${before[n].length} ${hash(before[n])}`).join('\n') + '\n');
});

await step('Le changement en attente d’avant la mise à jour a été envoyé', async () => {
  const row = mock.storeRows(uid).find((r) => r.kind === 'entries' && r.id === 'e-pending');
  assert.ok(row && row.data.qty === 4);
  assert.equal(after.outbox.length, 0);
});

await step('Tout est redemandé une fois au serveur : le client créé avant le curseur est reçu', async () => {
  const c = await page.evaluate(async () => { const { tx, req } = await import('./js/db.js'); return tx('customers', 'readonly', (s) => req(s.customers.get('c-old'))); });
  assert.equal(c?.name, 'Client ancien');
  const first = mock.requests.findIndex((r) => r.startsWith('GET /rest/v1/records'));
  assert.ok(first >= 0);
});

await step('Nouvelles données du magasin envoyées ; une ordonnance n’est JAMAIS envoyée', async () => {
  await page.evaluate(async () => {
    const { tx } = await import('./js/db.js');
    await tx(['customers', 'prescriptions'], 'readwrite', (s) => {
      s.customers.put({ id: 'c-new', name: 'Amine', phone: '22 111 222', createdAt: 2 });
      s.prescriptions.put({ id: 'rx1', customerId: 'c-new', date: '2026-12-24', od: { sph: -1.25, cyl: -0.5, axe: 90 }, og: { sph: -1 }, pd: 63, createdAt: 2 });
    });
    const sync = await import('./js/sync.js');
    await new Promise((r) => setTimeout(r, 2500));
    await sync.syncNow();
  });
  assert.ok(mock.storeRows(uid).some((r) => r.kind === 'customers' && r.id === 'c-new'));
  assert.ok(!mock.storeRows(uid).some((r) => r.kind === 'prescriptions'));
  assert.ok(!JSON.stringify([...mock.records.values()]).includes('rx1'));
});

await step('Sauvegarde version 2 : contient l’inventaire, les clients et l’ordonnance', async () => {
  await page.goto(URL + '#/settings');
  await page.click('#backup-plain');
  await page.waitForSelector('#dl-save');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#dl-save')]);
  await dl.saveAs(`${OUT}/upgrade-v2.json`);
  const b = JSON.parse(await (await import('node:fs/promises')).readFile(`${OUT}/upgrade-v2.json`, 'utf8'));
  assert.equal(b.version, 2);
  assert.equal(b.data.entries.length, 301);
  assert.equal(b.data.prescriptions.length, 1);
  assert.ok(b.data.customers.some((c) => c.id === 'c-new'));
});

await step('Déconnexion : les données du magasin quittent l’appareil, l’ordonnance reste', async () => {
  await page.goto(URL + '#/account');
  await page.click('#logout');
  await okDialog();
  await page.waitForSelector('#login-name');
  const s = await snapshot();
  assert.equal(s.entries.length, 0);
  const rx = await page.evaluate(async () => { const { tx, req } = await import('./js/db.js'); return tx('prescriptions', 'readonly', (s) => req(s.prescriptions.count())); });
  assert.equal(rx, 1);
});

await step('Restaurer une ancienne sauvegarde VERSION 1 : acceptée, inventaire complet, ordonnance gardée', async () => {
  const v1data = { settings: { shopName: 'Optissimo – Tunis', targets: T, types: Y }, brands: data.brands, locations: data.locations, sessions: data.sessions, progress: data.progress, entries: data.entries };
  const v1 = { format: 'optical-inventory-backup', version: 1, createdAt: '2026-12-23T10:00:00.000Z', sha256: hash(v1data), data: v1data };
  writeFileSync(`${OUT}/ancienne-v1.json`, JSON.stringify(v1));
  await page.goto(URL);
  await page.waitForSelector('#finish-setup');
  await page.click('#finish-setup');
  await page.waitForSelector('text=Aucun inventaire en cours');
  await page.goto(URL + '#/settings');
  await page.waitForSelector('#backup');
  await page.screenshot({ path: `${OUT}/upgrade-before-restore.png` });
  await page.locator('#restore-file').setInputFiles(`${OUT}/ancienne-v1.json`);
  // Cet ordinateur a une ordonnance : la restauration demande REMPLACER puis une sauvegarde de sécurité.
  await page.waitForSelector('#confirm-word');
  assert.match(await page.locator('dialog').textContent(), /ordonnances déjà enregistrées sur cet ordinateur sont conservées/);
  await page.fill('#confirm-word', 'REMPLACER');
  await page.click('dialog button[type=submit]');
  await page.waitForSelector('#dl-save');
  const [safety] = await Promise.all([page.waitForEvent('download'), page.click('#dl-save')]);
  assert.match(safety.suggestedFilename(), /^sauvegarde-avant-restauration_/);
  const count = () => page.evaluate(async () => { const { tx, req } = await import('./js/db.js'); return tx('entries', 'readonly', (s) => req(s.entries.count())); });
  for (let i = 0; i < 50 && (await count()) !== 301; i++) await page.waitForTimeout(200);
  const s = await snapshot();
  for (const n of INV) assert.deepEqual(s[n], before[n], `${n} différent après restauration`);
  const rx = await page.evaluate(async () => { const { tx, req } = await import('./js/db.js'); return tx('prescriptions', 'readonly', (s) => req(s.prescriptions.count())); });
  assert.equal(rx, 1, 'l’ordonnance de cet ordinateur n’est pas effacée par une sauvegarde qui n’en contient pas');
});

await step('Serveur pas encore mis à jour : l’inventaire passe quand même, le reste attend avec un message clair', async () => {
  mock.oldServer = true;
  const uid2 = mock.addUser({ name: 'Ancien Serveur', city: 'Sfax' }, 'old@example.com', 'cle-ancienne-1');
  await page.goto(URL + '#/account');
  await page.click('#logout').catch(() => {});
  if (await page.locator('dialog').count()) await okDialog();
  await page.waitForSelector('#login-name');
  await page.fill('#login-name', 'Ancien Serveur'); await page.fill('#login-city', 'Sfax'); await page.fill('#login-key', 'cle-ancienne-1');
  await page.click('#login-submit');
  // l'appareil a des données (inventaire restauré + ordonnance) et le magasin est vide : déplacer
  await page.waitForSelector('dialog');
  await okDialog();
  await page.waitForTimeout(1500);
  if (await page.locator('dialog').count()) {
    assert.match(await page.locator('dialog').textContent(), /serveur doit être mis à jour/);
    await okDialog();
  }
  assert.ok(mock.storeRows(uid2).filter((r) => r.kind === 'entries').length === 301, 'inventaire envoyé');
  await page.evaluate(async () => { const { tx } = await import('./js/db.js'); await tx('customers', 'readwrite', (s) => { s.customers.put({ id: 'c-wait', name: 'En attente', createdAt: 3 }); }); });
  await page.evaluate(async () => (await import('./js/sync.js')).syncNow());
  assert.match(await page.locator('#sync').textContent(), /serveur doit être mis à jour/);
  assert.ok(!mock.storeRows(uid2).some((r) => r.id === 'c-wait'));
  mock.oldServer = false; // le script SQL a été lancé
  await page.evaluate(async () => (await import('./js/sync.js')).syncNow());
  assert.ok(mock.storeRows(uid2).some((r) => r.id === 'c-wait'), 'envoyé après la mise à jour du serveur');
  assert.match(await page.locator('#sync').textContent(), /Synchronisé/);
});

await step('Aucune erreur JavaScript', async () => assert.deepEqual(errors, []));
await browser.close();
for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL').length;
console.log(failed ? `${failed} test(s) en échec` : 'Tous les tests passent');
process.exit(failed ? 1 : 0);
