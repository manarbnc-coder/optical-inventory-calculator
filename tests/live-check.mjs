// Vérification sur le VRAI projet Supabase (configuré dans js/config.js), avec des magasins de test.
// Lancer : python3 -m http.server 8768  puis  APP_URL=http://localhost:8768/ node tests/live-check.mjs
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import assert from 'node:assert/strict';
let pw;
try { pw = await import('playwright'); } catch { pw = createRequire(execSync('npm root -g').toString().trim() + '/')('playwright'); }
const { chromium } = pw;
const URL = process.env.APP_URL || 'http://localhost:8768/';
const run = Date.now().toString(36);
const S1 = { name: 'TEST Claude A', city: `Test-${run}`, email: `test-a-${run}@example.com`, key: `cle-test-${run}-A` };
const S2 = { name: 'TEST Claude B', city: `Test-${run}`, email: `test-b-${run}@example.com`, key: `cle-test-${run}-B` };
const browser = await chromium.launch();
const results = [], errors = [];
async function step(name, fn) { try { await fn(); results.push(['PASS', name]); } catch (e) { results.push(['FAIL', name, e.message.split('\n')[0]]); } }
async function device(n) {
  const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, serviceWorkers: 'block' });
  ctx.setDefaultTimeout(20000);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${n}: ${e.message}`));
  return { ctx, page };
}
const ev = (page, fn, arg) => page.evaluate(`(async () => { const store = await import('./js/store.js'); return (${fn.toString()})(store, ${JSON.stringify(arg ?? null)}); })()`);
const okDialog = (p) => p.locator('dialog .row.end .btn').last().click();
async function signup(p, s) {
  await p.goto(URL + '#/account');
  for (const [id, v] of [['su-name', s.name], ['su-city', s.city], ['su-email', s.email], ['su-key', s.key], ['su-key2', s.key]]) await p.fill('#' + id, v);
  await p.click('#su-submit');
}
async function login(p, s) {
  await p.goto(URL + '#/account');
  await p.fill('#login-name', s.name); await p.fill('#login-city', s.city); await p.fill('#login-key', s.key);
  await p.click('#login-submit');
}
async function syncNow(p) {
  await p.goto(URL + '#/account');
  await p.click('#sync-now');
  await p.waitForFunction(() => /^Synchronisé$/.test(document.querySelector('#acc-status')?.textContent || ''));
}
async function total(p) {
  return ev(p, async (store) => {
    const { summarize } = await import('./js/calc.js');
    const ses = await store.getOpenSession();
    return summarize(await store.getSessionData(ses.id)).total;
  });
}

const A = await device('A');
let ids;
await step('Créer le magasin de test A sur le vrai serveur', async () => {
  await signup(A.page, S1);
  await A.page.waitForSelector('#finish-setup');
  await A.page.fill('textarea', 'Marque\nRay-Ban\nPrada');
  await A.page.click('text=Ajouter la liste');
  await okDialog(A.page);
  await A.page.waitForTimeout(300);
  await A.page.click('#finish-setup');
  await A.page.waitForSelector('text=Aucun inventaire en cours');
});
await step('Inventaire sur A, envoyé au serveur', async () => {
  ids = await ev(A.page, async (store) => {
    const ses = await store.startSession({ title: 'Test réel', date: '2026-12-23' });
    const locs = (await store.listLocations()).filter((l) => !l.archived);
    const b = await store.listBrands();
    await store.addEntry({ sessionId: ses.id, locationId: locs[0].id, brandId: b[0].id, target: 'Homme', type: 'Médical', qty: 12 });
    await store.addEntry({ sessionId: ses.id, locationId: locs[0].id, brandId: b[1].id, target: 'Femme', type: 'Solaire', qty: 8 });
    await store.finishLocation(ses.id, locs[0].id);
    return { ses: ses.id, l1: locs[0].id, l2: locs[1].id, b0: b[0].id };
  });
  await syncNow(A.page);
  assert.equal(await total(A.page), 20);
});
const B = await device('B');
await step('Téléphone B : connexion → 20 reçu du serveur', async () => {
  await login(B.page, S1);
  await B.page.waitForSelector('#home-total');
  assert.equal(await total(B.page), 20);
});
await step('B compte hors ligne, A compte en ligne → 25 + 3 = 28 sur les deux', async () => {
  await B.ctx.setOffline(true);
  await ev(B.page, async (store, i) => { await store.addEntry({ sessionId: i.ses, locationId: i.l2, brandId: i.b0, target: 'Enfant', type: 'Médical', qty: 5 }); await store.finishLocation(i.ses, i.l2); }, ids);
  await B.page.waitForTimeout(3000);
  assert.ok((await ev(B.page, async () => (await import('./js/sync.js')).status.pending)) > 0, 'en attente');
  await ev(A.page, async (store, i) => { await store.reopenLocation(i.ses, i.l1); await store.addEntry({ sessionId: i.ses, locationId: i.l1, brandId: i.b0, target: 'Unisexe', type: 'Solaire', qty: 3 }); await store.finishLocation(i.ses, i.l1); }, ids);
  await syncNow(A.page);
  await B.ctx.setOffline(false);
  await syncNow(B.page);
  await syncNow(A.page);
  assert.equal(await total(A.page), 28);
  assert.equal(await total(B.page), 28);
});
const C = await device('C');
await step('Autre magasin B : ne voit rien de A, et le serveur refuse d’écrire chez A', async () => {
  await signup(C.page, S2);
  await C.page.waitForSelector('#finish-setup');
  const seen = await C.page.evaluate(async () => {
    const acc = (await import('./js/sync.js')).getAccount();
    const { CLOUD_URL, CLOUD_KEY } = await import('./js/config.js');
    const h = { apikey: CLOUD_KEY, Authorization: 'Bearer ' + acc.accessToken };
    const all = await (await fetch(CLOUD_URL + '/rest/v1/records?select=store_id', { headers: h })).json();
    const stores = await (await fetch(CLOUD_URL + '/rest/v1/stores?select=id,name', { headers: h })).json();
    return { own: acc.storeId, others: all.filter((r) => r.store_id !== acc.storeId).length, stores: stores.length };
  });
  assert.equal(seen.others, 0); assert.equal(seen.stores, 1);
  const aId = await ev(A.page, async () => (await import('./js/sync.js')).getAccount().storeId);
  const res = await C.page.evaluate(async (aid) => {
    const acc = (await import('./js/sync.js')).getAccount();
    const { CLOUD_URL, CLOUD_KEY } = await import('./js/config.js');
    const h = { apikey: CLOUD_KEY, Authorization: 'Bearer ' + acc.accessToken, 'Content-Type': 'application/json' };
    const w = await fetch(CLOUD_URL + '/rest/v1/records', { method: 'POST', headers: h, body: JSON.stringify([{ store_id: aid, kind: 'entries', id: 'pirate', data: { id: 'pirate' }, deleted: false }]) });
    const u = await fetch(CLOUD_URL + `/rest/v1/records?store_id=eq.${aid}`, { method: 'PATCH', headers: { ...h, Prefer: 'return=representation' }, body: JSON.stringify({ deleted: true }) });
    const d = await fetch(CLOUD_URL + `/rest/v1/records?store_id=eq.${aid}`, { method: 'DELETE', headers: { ...h, Prefer: 'return=representation' } });
    return { write: w.status, update: (await u.json()).length ?? u.status, del: d.status };
  }, aId);
  assert.ok(res.write === 401 || res.write === 403, `écriture: ${res.write}`);
  assert.equal(res.update, 0, 'modification');
  assert.ok(res.del === 401 || res.del === 403, `suppression: ${res.del}`);
  await syncNow(A.page);
  assert.equal(await total(A.page), 28, 'données de A intactes');
});
await step('Doublon refusé par le serveur : même nom + ville écrit autrement', async () => {
  const D = await device('D');
  await signup(D.page, { ...S1, name: 'test claude a', city: S1.city.toUpperCase(), email: `test-d-${run}@example.com` });
  await D.page.waitForSelector('text=Un compte existe déjà');
  await D.ctx.close();
});
await step('Mauvaise clé refusée, déconnexion de B puis reconnexion', async () => {
  const E = await device('E');
  await login(E.page, { ...S1, key: 'mauvaise-cle-123' });
  assert.match(await E.page.locator('dialog').textContent(), /incorrects/);
  await E.ctx.close();
  await B.page.goto(URL + '#/account');
  await B.page.click('#logout'); await okDialog(B.page);
  await B.page.waitForSelector('#login-name');
  await login(B.page, S1);
  await B.page.waitForSelector('#home-total');
  assert.equal(await total(B.page), 28);
});
await step('Aucune erreur JavaScript', async () => assert.deepEqual(errors, []));
await browser.close();
for (const r of results) console.log(r.join(' | '));
console.log(`Magasins de test créés : "${S1.name} – ${S1.city}" et "${S2.name} – ${S2.city}" (${S1.email}, ${S2.email})`);
process.exit(results.some((r) => r[0] === 'FAIL') ? 1 : 0);
