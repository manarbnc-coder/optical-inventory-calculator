// Tests navigateur — version simple (gestion du stock seulement) : menu, parties cachées « en cours
// de mise à jour », vente simple (quantité), résumé par type et cible, tableau de bord, rapports.
// Lancer : python3 -m http.server 8765  puis  node tests/e2e-simple.mjs
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
let pw;
try { pw = await import('playwright'); } catch { pw = createRequire(execSync('npm root -g').toString().trim() + '/')('playwright'); }
const { chromium } = pw;
const URL = process.env.APP_URL || 'http://localhost:8765/';
const OUT = 'tests/output';
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const results = [];
const errors = [];
const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, acceptDownloads: true });
ctx.setDefaultTimeout(8000);
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(e.message));
async function step(name, fn) {
  try { await fn(); results.push(['PASS', name]); } catch (e) {
    results.push(['FAIL', name, e.message.split('\n')[0]]);
    if (process.env.DEBUG) console.log('--', name, page.url(), (await page.locator('#view').textContent().catch(() => '')).slice(0, 400));
  }
}
const ev = (code) => page.evaluate(code);
const text = async (sel) => (await page.locator(sel).textContent()).trim();
const goto = async (hash) => { const same = decodeURI(page.url()) === URL + hash; await page.goto(URL + hash); if (same) await page.reload(); await page.waitForSelector('#view section'); };
const okDialog = () => page.locator('dialog .row.end .btn').last().click();
const stockOf = (pid) => ev(`(async () => (await (await import('./js/shop.js')).getProduct(${JSON.stringify(pid)})).stock)()`);
let ids = {};

await step('Préparation : inventaire clôturé puis stock de départ (Ray-Ban Homme Médical 5, Gucci Femme Solaire 3)', async () => {
  await page.goto(URL);
  await page.waitForSelector('#finish-setup');
  await page.click('#finish-setup');
  await page.waitForSelector('text=Aucun inventaire en cours');
  ids = await ev(`(async () => {
    const st = await import('./js/store.js');
    await st.addBrands(['Ray-Ban', 'Gucci']);
    const b = await st.listBrands();
    const rb = b.find((x) => x.name === 'Ray-Ban').id, gu = b.find((x) => x.name === 'Gucci').id;
    const ses = await st.startSession({ title: 'Inventaire', date: '2026-12-20' });
    const l = ses.locationIds[0];
    await st.addEntry({ sessionId: ses.id, locationId: l, brandId: rb, target: 'Homme', type: 'Médical', qty: 5 });
    await st.addEntry({ sessionId: ses.id, locationId: l, brandId: gu, target: 'Femme', type: 'Solaire', qty: 3 });
    await st.finishLocation(ses.id, l); await st.closeSession(ses.id);
    return { rb, gu, session: ses.id };
  })()`);
  ids.rbMed = `grp:${ids.rb}:Homme:Médical`;
  ids.guSol = `grp:${ids.gu}:Femme:Solaire`;
  await goto('#/stock');
  await page.click('#pending-apply');
  await page.click('#close-confirm');
  await page.waitForSelector('#stock-list [data-product]');
});

await step('Menu : Accueil, Stock, Inventaire, Commandes (v1.8), Clients, Plus ; ouverture sur Accueil', async () => {
  assert.deepEqual(await page.locator('#tabs a span').allTextContents(), ['Accueil', 'Stock', 'Inventaire', 'Commandes', 'Clients', 'Plus']);
  await page.goto(URL);
  await page.reload();
  await page.waitForSelector('#flow-total');
  assert.equal(await page.locator('#tabs a.active').getAttribute('data-tab'), 'dashboard');
  await page.click('#tabs a[data-tab=home]');
  await page.waitForSelector('text=Aucun inventaire en cours');
  assert.equal(await page.locator('#tabs a.active').getAttribute('data-tab'), 'home');
});

await step('Ventes avec prix et ordonnances : « en cours de mise à jour » ; Commandes (v1.8) et Clients (v1.9) ouverts ; données conservées', async () => {
  const cid = await ev(`(async () => (await (await import('./js/shop.js')).addCustomer({ name: 'Client gardé' })).id)()`);
  await goto('#/sales');
  await page.waitForSelector('#order-new');
  await goto('#/clients');
  await page.waitForSelector('#cust-list');
  for (const hsh of ['#/sales/new/direct', `#/clients/${cid}/rx/new`]) {
    await goto(hsh);
    await page.waitForSelector('#under-update');
    assert.match(await text('#under-update'), /en cours de mise à jour/);
  }
  assert.equal(await ev(`(async () => (await (await import('./js/shop.js')).listCustomers()).length)()`), 1);
  await goto('#/settings');
  assert.equal(await page.locator('#rx-device').count(), 0, 'réglage des ordonnances caché');
});

await step('Stock : résumé par type et par cible', async () => {
  await goto('#/stock');
  const t = await text('#stock-matrix');
  assert.match(t, /TypeHommeFemmeTotal/);
  assert.match(t, /Montures médicales505/);
  assert.match(t, /Lunettes de soleil033/);
  assert.match(t, /Total538/);
});

await step('Vente simple depuis la fiche produit : quantité seulement, stock diminué, trop = refusé', async () => {
  await goto(`#/stock/p/${encodeURIComponent(ids.rbMed)}`);
  assert.equal(await page.locator('#p-order').count(), 0);
  await page.click('#p-sell');
  await page.waitForSelector('#out-qty');
  assert.equal(await page.locator('#out-reason').inputValue(), 'sale');
  await page.fill('#out-qty', '2');
  await page.click('#out-save');
  await page.waitForSelector('#p-stock');
  assert.equal(await text('#p-stock'), '3');
  assert.match(await text('#p-moves'), /Vente.*−2/);
  await goto(`#/stock/out/${encodeURIComponent(ids.rbMed)}?reason=sale`);
  await page.fill('#out-qty', '9');
  await page.click('#out-save');
  await page.waitForSelector('dialog[open]');
  assert.match(await page.locator('dialog[open]').textContent(), /Stock insuffisant : 3/);
  await page.locator('dialog[open] .btn').last().click();
  assert.equal(await stockOf(ids.rbMed), 3);
});

await step('Entrée, perte et ajustement', async () => {
  await goto(`#/stock/in?product=${encodeURIComponent(ids.guSol)}`);
  await page.fill('#in-qty', '4');
  await page.click('#in-save');
  await page.waitForSelector('#p-stock');
  assert.equal(await text('#p-stock'), '7');
  await goto(`#/stock/out/${encodeURIComponent(ids.guSol)}`);
  assert.equal(await page.locator('#out-reason').inputValue(), 'loss');
  await page.fill('#out-qty', '1');
  await page.click('#out-save');
  await page.waitForSelector('#p-stock');
  await goto(`#/stock/out/${encodeURIComponent(ids.guSol)}`);
  await page.selectOption('#out-reason', 'adjust-plus');
  await page.fill('#out-qty', '2');
  await page.click('#out-save');
  await page.waitForSelector('#p-stock');
  assert.equal(await text('#p-stock'), '8');
});

await step('Accueil : en stock 11, aujourd’hui entrées 4, vendues 2, pertes 1', async () => {
  await goto('#/dashboard');
  assert.equal(await text('#flow-total'), '11');
  assert.equal(await text('#flow-today-in'), '4');
  assert.equal(await text('#flow-today-sold'), '2');
  assert.equal(await text('#flow-today-loss'), '1');
  assert.match(await text('#flow-matrix'), /Total3811/);
});

await step('Rapports du stock : équation juste, par type et cible, exports Excel et PDF', async () => {
  await goto('#/reports');
  await page.selectOption('#rep-kind', 'year');
  // stock de départ (inventaire du 20/12) dans l'année : début 0, départ 8
  const n = async (s) => Number((await text(s)).replace(/[^\d-]/g, ''));
  assert.deepEqual([await n('#rep-start'), await n('#rep-in'), await n('#rep-sold'), await n('#rep-loss'), await n('#rep-adjust'), await n('#rep-end')], [0, 4, 2, 1, 2, 11]);
  assert.match(await text('#rep-bytarget'), /Homme02003/);
  assert.match(await text('#rep-top'), /Ray-Ban Homme2/);
  for (const [btn, ext, magic] of [['#rep-xlsx', 'xlsx', 'PK'], ['#rep-pdf', 'pdf', '%PDF']]) {
    await page.click(btn);
    await page.waitForSelector('#dl-save');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#dl-save')]);
    assert.equal(dl.suggestedFilename(), `flux-stock_${new Date().getFullYear()}.${ext}`);
    await dl.saveAs(`${OUT}/flux.${ext}`);
    assert.equal(readFileSync(`${OUT}/flux.${ext}`).subarray(0, magic.length).toString('latin1'), magic);
  }
});

await step('Pas de débordement sur téléphone ; menu à gauche sur ordinateur', async () => {
  for (const hsh of ['#/dashboard', '#/stock', '#/reports', '#/sales']) {
    await goto(hsh);
    assert.equal(await ev('document.documentElement.scrollWidth > window.innerWidth'), false, hsh);
  }
  await goto('#/dashboard');
  await page.screenshot({ path: `${OUT}/simple-phone.png`, fullPage: true });
  await page.setViewportSize({ width: 1280, height: 800 });
  await goto('#/stock');
  const box = await page.locator('#tabs').boundingBox();
  assert.ok(box.x === 0 && box.width <= 210);
  await page.screenshot({ path: `${OUT}/simple-desktop.png` });
});

await step('Aucune erreur JavaScript', async () => { assert.deepEqual(errors, []); });

await browser.close();
for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL').length;
console.log(failed ? `${failed} test(s) en échec` : 'Tous les tests passent');
process.exit(failed ? 1 : 0);
