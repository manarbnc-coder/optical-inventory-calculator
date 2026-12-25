// Tests navigateur — inventaire → stock (v1.7) : report d'un inventaire déjà clôturé, comparaison
// Compté / En stock, clôture qui met le stock à jour, question « déjà compté ? » pendant un inventaire,
// produits non trouvés, aucun doublon, inventaire d'origine intact.
// Lancer : python3 -m http.server 8765  puis  node tests/e2e-inventory-stock.mjs
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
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
const ctx = await browser.newContext({ viewport: { width: 400, height: 860 } });
ctx.setDefaultTimeout(8000);
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(e.message));
async function step(name, fn) {
  try { await fn(); results.push(['PASS', name]); } catch (e) {
    results.push(['FAIL', name, e.message.split('\n')[0]]);
    if (process.env.DEBUG) console.log('--', name, page.url(), (await page.locator('#view').textContent().catch(() => '')).slice(0, 600));
  }
}
const ev = (code) => page.evaluate(code);
const text = async (sel) => (await page.locator(sel).textContent()).trim();
const goto = async (hash) => { const same = decodeURI(page.url()) === URL + hash; await page.goto(URL + hash); if (same) await page.reload(); await page.waitForSelector('#view section'); };
const stockOf = (pid) => ev(`(async () => (await (await import('./js/shop.js')).getProduct(${JSON.stringify(pid)})).stock)()`);
const rowOf = async (label) => (await page.locator('#close-table tbody tr', { hasText: label }).locator('td').allTextContents()).slice(1);
const dialogText = async () => { await page.waitForSelector('dialog[open]'); const t = await page.locator('dialog[open]').textContent(); await page.locator('dialog[open] .btn').last().click(); return t; };
const snapshot = (sid) => ev(`(async () => { const st = await import('./js/store.js'); const d = await st.getSessionData(${JSON.stringify(sid)});
  return JSON.stringify({ s: d.session, e: d.entries.map((x) => JSON.stringify(x)).sort(), p: d.progress.map((x) => JSON.stringify(x)).sort() }); })()`);
let ids = {};
let snap1;

await step('Préparation : un inventaire clôturé avec l’ancienne version (Ray-Ban H Méd 10, Gucci F Sol 4 ; 1 emplacement non terminé)', async () => {
  await page.goto(URL);
  await page.waitForSelector('#finish-setup');
  await page.click('#finish-setup');
  await page.waitForSelector('text=Aucun inventaire en cours');
  ids = await ev(`(async () => {
    const st = await import('./js/store.js');
    await st.addBrands(['Ray-Ban', 'Gucci', 'Oakley']);
    const b = await st.listBrands();
    const id = (n) => b.find((x) => x.name === n).id;
    const ses = await st.startSession({ title: 'Inventaire 1', date: '2026-12-01' });
    const [l1, l2, l3] = ses.locationIds;
    await st.addEntry({ sessionId: ses.id, locationId: l1, brandId: id('Ray-Ban'), target: 'Homme', type: 'Médical', qty: 6 });
    await st.addEntry({ sessionId: ses.id, locationId: l2, brandId: id('Ray-Ban'), target: 'Homme', type: 'Médical', qty: 4 });
    await st.addEntry({ sessionId: ses.id, locationId: l2, brandId: id('Gucci'), target: 'Femme', type: 'Solaire', qty: 4 });
    await st.addEntry({ sessionId: ses.id, locationId: l3, brandId: id('Gucci'), target: 'Femme', type: 'Solaire', qty: 99 });
    await st.finishLocation(ses.id, l1); await st.finishLocation(ses.id, l2); await st.closeSession(ses.id);
    return { rb: id('Ray-Ban'), gu: id('Gucci'), ok: id('Oakley'), s1: ses.id, l1, l2, l3 };
  })()`);
  ids.rb1 = `grp:${ids.rb}:Homme:Médical`;
  ids.gu1 = `grp:${ids.gu}:Femme:Solaire`;
  ids.ok1 = `grp:${ids.ok}:Unisexe:Solaire`;
  snap1 = await snapshot(ids.s1);
});

await step('Stock : l’inventaire clôturé est proposé, comparaison puis report (10 et 4, rien d’autre)', async () => {
  await goto('#/stock');
  await page.waitForSelector('#pending-card');
  assert.match(await text('#pending-card'), /Inventaire 1/);
  await page.click('#pending-apply');
  await page.waitForSelector('#close-table');
  assert.deepEqual(await rowOf('Ray-Ban'), ['10', '0', '10', '+10']);
  assert.deepEqual(await rowOf('Gucci'), ['4', '0', '4', '+4']);
  assert.match(await text('#close-total'), /14 pièce/);
  await page.screenshot({ path: `${OUT}/inventory-apply-phone.png`, fullPage: true });
  await page.click('#close-confirm');
  await page.waitForSelector('#stock-list [data-product]');
  assert.equal(await page.locator('#pending-card').count(), 0);
  assert.equal(await stockOf(ids.rb1), 10);
  assert.equal(await stockOf(ids.gu1), 4);
});

await step('Refaire le report : refusé, stock et nombre de mouvements inchangés', async () => {
  const count = () => ev(`(async () => (await (await import('./js/shop.js')).listMovements()).length)()`);
  const before = await count();
  const err = await ev(`(async () => { try { await (await import('./js/shop.js')).applyInventory(${JSON.stringify(ids.s1)}); return 'ok'; } catch (e) { return e.message; } })()`);
  assert.match(err, /déjà dans le stock/);
  await goto(`#/close/${ids.s1}`);
  assert.match(await text('#view'), /déjà dans le stock/);
  assert.equal(await count(), before);
  assert.equal(await stockOf(ids.rb1), 10);
});

await step('Sans inventaire en cours : vente et entrée sans question (Ray-Ban −2 ; nouveau produit Oakley Unisexe Solaire +2)', async () => {
  await goto(`#/stock/out/${encodeURIComponent(ids.rb1)}?reason=sale`);
  assert.equal(await page.locator('#out-counted').count(), 0);
  await page.fill('#out-qty', '2');
  await page.click('#out-save');
  await page.waitForSelector('#p-stock');
  assert.equal(await text('#p-stock'), '8');
  await goto('#/stock/new');
  await page.selectOption('#g-brand', ids.ok);
  await page.selectOption('#g-target', 'Unisexe');
  await page.selectOption('#g-type', 'Solaire');
  await page.click('#g-save');
  await page.waitForSelector('#p-stock');
  assert.ok(decodeURIComponent(page.url()).endsWith(ids.ok1), 'identifiant marque + cible + type');
  await goto(`#/stock/in?product=${encodeURIComponent(ids.ok1)}`);
  await page.fill('#in-qty', '2');
  await page.click('#in-save');
  await page.waitForSelector('#p-stock');
  assert.equal(await text('#p-stock'), '2');
  // Même marque + cible + type : pas de doublon, on retrouve le produit existant.
  await goto('#/stock/new');
  await page.selectOption('#g-brand', ids.rb);
  await page.selectOption('#g-target', 'Homme');
  await page.selectOption('#g-type', 'Médical');
  await page.click('#g-save');
  await page.waitForSelector('#p-stock');
  assert.ok(decodeURIComponent(page.url()).endsWith(ids.rb1));
  assert.equal(await text('#p-stock'), '8');
});

await step('Inventaire 2 en cours : la question « déjà compté ? » est obligatoire pour les ventes et entrées', async () => {
  ids.s2 = await ev(`(async () => (await (await import('./js/store.js')).startSession({ title: 'Inventaire 2', date: '2026-12-20' })).id)()`);
  await goto(`#/stock/out/${encodeURIComponent(ids.rb1)}?reason=sale`);
  await page.waitForSelector('#out-counted');
  await page.fill('#out-qty', '1');
  await page.click('#out-save');
  assert.match(await dialogText(), /répondez à la question/);
  assert.equal(await stockOf(ids.rb1), 8);
  await page.check('#out-counted-yes'); // comptée puis vendue
  await page.click('#out-save');
  await page.waitForSelector('#p-stock');
  assert.equal(await text('#p-stock'), '7');
  await goto(`#/stock/in?product=${encodeURIComponent(ids.gu1)}`);
  await page.fill('#in-qty', '3');
  await page.check('#in-counted-no'); // seront comptées avec leur emplacement
  await page.click('#in-save');
  await page.waitForSelector('#p-stock');
  assert.equal(await text('#p-stock'), '7');
});

await step('Clôture : comparaison Compté / En stock / Nouveau stock, et Oakley « non trouvé »', async () => {
  await ev(`(async () => {
    const st = await import('./js/store.js');
    const s = ${JSON.stringify(ids)};
    await st.addEntry({ sessionId: s.s2, locationId: s.l1, brandId: s.rb, target: 'Homme', type: 'Médical', qty: 9 });
    await st.addEntry({ sessionId: s.s2, locationId: s.l2, brandId: s.gu, target: 'Femme', type: 'Solaire', qty: 7 });
    await st.finishLocation(s.s2, s.l1); await st.finishLocation(s.s2, s.l2);
  })()`);
  await goto('#/');
  await page.click('text=Clôturer l’inventaire');
  await page.waitForSelector('#close-table');
  assert.match(await text('#close-page'), /1 emplacement\(s\) ne sont pas terminés|emplacement\(s\) ne sont pas terminés/);
  // Ray-Ban : compté 9, dont 1 vendue après le comptage → nouveau stock 8 (stock affiché 7)
  assert.deepEqual(await rowOf('Ray-Ban'), ['9', '7', '8', '+1']);
  assert.deepEqual(await rowOf('Gucci'), ['7', '7', '7', '0']);
  assert.match(await text('#close-notfound'), /OakleyUnisexe · Solaire22/);
  await page.screenshot({ path: `${OUT}/inventory-close-phone.png`, fullPage: true });
  assert.equal(await ev('document.documentElement.scrollWidth > window.innerWidth'), false, 'pas de débordement');
  assert.equal(await ev("(() => { const w = document.querySelector('#close-table').parentElement; return w.scrollWidth > w.clientWidth; })()"), false, 'tableau entièrement visible');
  await page.click('#close-confirm');
  await page.waitForSelector('#stock-list [data-product]');
  assert.equal(await stockOf(ids.rb1), 8);
  assert.equal(await stockOf(ids.gu1), 7);
  assert.equal(await stockOf(ids.ok1), 2, 'stock gardé');
  const st = await ev(`(async () => (await (await import('./js/store.js')).getSessionData(${JSON.stringify(ids.s2)})).session)()`);
  assert.equal(st.status, 'closed');
  assert.ok(st.closedAt && st.stockAt);
});

await step('Historique du produit : stock de départ, vente, correction d’inventaire', async () => {
  await goto(`#/stock/p/${encodeURIComponent(ids.rb1)}`);
  const t = await text('#p-moves');
  assert.match(t, /Stock de départ\+10/);
  assert.match(t, /Vente−2/);
  assert.match(t, /Correction d’inventaire\+1/);
});

await step('« Non trouvé » : marque visible, diminue avec une vente, disparaît avec « Retrouvé »', async () => {
  await goto('#/stock');
  assert.match(await page.locator(`[data-product="${ids.ok1}"]`).textContent(), /non trouvé/);
  await goto(`#/stock/p/${encodeURIComponent(ids.ok1)}`);
  assert.match(await text('#p-notfound'), /2 non trouvé/);
  await goto(`#/stock/out/${encodeURIComponent(ids.ok1)}?reason=sale`);
  assert.equal(await page.locator('#out-counted').count(), 0, 'plus d’inventaire en cours');
  await page.fill('#out-qty', '1');
  await page.click('#out-save');
  await page.waitForSelector('#p-stock');
  assert.match(await text('#p-notfound'), /1 non trouvé/);
  await page.click('#p-found');
  await page.waitForSelector('#p-notfound', { state: 'detached' });
  assert.equal(await text('#p-stock'), '1');
});

await step('Aucun doublon : recalculer la clôture ne change rien ; un 2e report est refusé', async () => {
  const diffs = await ev(`(async () => (await (await import('./js/shop.js')).previewInventory(${JSON.stringify(ids.s2)})).plan.rows.map((r) => r.diff))()`);
  assert.ok(diffs.every((d) => d === 0), `écarts ${diffs}`);
  const err = await ev(`(async () => { try { await (await import('./js/shop.js')).applyInventory(${JSON.stringify(ids.s2)}); return 'ok'; } catch (e) { return e.message; } })()`);
  assert.match(err, /déjà dans le stock/);
  const ids2 = await ev(`(async () => (await (await import('./js/shop.js')).listMovements()).map((m) => m.id))()`);
  assert.equal(new Set(ids2).size, ids2.length);
});

let closed2;
await step('Rouvrir : refusé pour l’inventaire 1 (un plus récent existe), proposé pour l’inventaire 2', async () => {
  await goto(`#/history/${ids.s1}`);
  assert.equal(await page.locator('#reopen-session').count(), 0);
  assert.match(await text('#reopen-why'), /plus récent/);
  const err = await ev(`(async () => { try { await (await import('./js/shop.js')).reopenInventory(${JSON.stringify(ids.s1)}); return 'ok'; } catch (e) { return e.message; } })()`);
  assert.match(err, /plus récent/);
  closed2 = await ev(`(async () => (await (await import('./js/store.js')).getSessionData(${JSON.stringify(ids.s2)})).session)()`);
  await goto(`#/history/${ids.s2}`);
  await page.waitForSelector('#reopen-card');
  await page.click('#reopen-session');
  await page.waitForSelector('dialog[open]');
  assert.match(await page.locator('dialog[open]').textContent(), /Toutes ses lignes sont conservées/);
  await page.locator('dialog[open] .row.end .btn').last().click();
  await page.waitForSelector('.tiles');
  const s2 = await ev(`(async () => (await (await import('./js/store.js')).getSessionData(${JSON.stringify(ids.s2)})).session)()`);
  assert.equal(s2.status, 'open');
  assert.equal(s2.closedAt, closed2.closedAt, 'date de première clôture conservée');
  assert.equal(s2.reopens.length, 1);
  assert.equal(await stockOf(ids.rb1), 8, 'le stock ne change pas à la réouverture');
});

await step('Inventaire rouvert : lignes conservées, vente avec la question, emplacement rouvert et corrigé (Ray-Ban 9 → 12, Gucci +1)', async () => {
  const n = await ev(`(async () => (await (await import('./js/store.js')).getSessionData(${JSON.stringify(ids.s2)})).entries.length)()`);
  assert.equal(n, 2, 'les lignes comptées sont toujours là');
  await goto(`#/stock/out/${encodeURIComponent(ids.rb1)}?reason=sale`);
  await page.check('#out-counted-yes');
  await page.fill('#out-qty', '1');
  await page.click('#out-save');
  await page.waitForSelector('#p-stock');
  assert.equal(await text('#p-stock'), '7');
  await ev(`(async () => {
    const st = await import('./js/store.js');
    const s = ${JSON.stringify(ids)};
    await st.reopenLocation(s.s2, s.l1);
    const d = await st.getSessionData(s.s2);
    const rbLine = d.entries.find((e) => e.locationId === s.l1 && e.brandId === s.rb);
    await st.updateEntry(rbLine.id, { ...rbLine, qty: 12 });                      // corriger une quantité
    await st.addEntry({ sessionId: s.s2, locationId: s.l1, brandId: s.gu, target: 'Femme', type: 'Solaire', qty: 1 });   // ajouter
    const wrong = await st.addEntry({ sessionId: s.s2, locationId: s.l1, brandId: s.ok, target: 'Homme', type: 'Médical', qty: 5 });
    const wrongId = wrong?.id || (await st.getSessionData(s.s2)).entries.find((e) => e.brandId === s.ok).id;
    await st.deleteEntry(wrongId);                                                  // supprimer une ligne fausse
    await st.finishLocation(s.s2, s.l1);
  })()`);
});

await step('Nouvelle clôture : seule la différence s’applique, les ventes restent, une seule ligne de correction', async () => {
  const lines = await ev(`(async () => (await (await import('./js/store.js')).getSessionData(${JSON.stringify(ids.s2)})).entries.map((e) => e.qty).sort((a, b) => a - b))()`);
  assert.deepEqual(lines, [1, 7, 12], 'corrigée, ajoutée, la ligne fausse supprimée');
  await goto('#/');
  await page.click('text=Clôturer l’inventaire');
  await page.waitForSelector('#close-table');
  // Ray-Ban : compté 12, 1 vendue après comptage + 1 vendue pendant la réouverture → 10 (affiché 7)
  assert.deepEqual(await rowOf('Ray-Ban'), ['12', '7', '10', '+3']);
  assert.deepEqual(await rowOf('Gucci'), ['8', '7', '8', '+1']);
  await page.click('#close-confirm');
  await page.waitForSelector('#stock-list [data-product]');
  assert.equal(await stockOf(ids.rb1), 10);
  assert.equal(await stockOf(ids.gu1), 8);
  const inv = await ev(`(async () => (await (await import('./js/shop.js')).listMovements()).filter((m) => m.id.startsWith('inv:${ids.s2}:')).map((m) => [m.productId, m.qty]))()`);
  assert.deepEqual(inv.sort(), [[ids.gu1, 1], [ids.rb1, 4]].sort());
  const s2 = await ev(`(async () => (await (await import('./js/store.js')).getSessionData(${JSON.stringify(ids.s2)})).session)()`);
  assert.equal(s2.status, 'closed');
  assert.equal(s2.closedAt, closed2.closedAt);
  assert.ok(s2.lastClosedAt > s2.reopens[0]);
  await goto(`#/history/${ids.s2}`);
  assert.match(await text('#ses-dates'), /Clôturé le .* · rouvert le .* · clôturé de nouveau le/);
  // Recalculer encore : aucun écart, rien à ajouter
  const diffs = await ev(`(async () => (await (await import('./js/shop.js')).previewInventory(${JSON.stringify(ids.s2)})).plan.rows.map((r) => r.diff))()`);
  assert.ok(diffs.every((d) => d === 0), `écarts ${diffs}`);
});

await step('Un nouvel inventaire démarré : l’inventaire 2 ne peut plus être rouvert', async () => {
  await ev(`(async () => (await import('./js/store.js')).startSession({ title: 'Inventaire 3', date: '2026-12-28' }))()`);
  await goto(`#/history/${ids.s2}`);
  assert.equal(await page.locator('#reopen-session').count(), 0);
  assert.match(await text('#reopen-why'), /en cours|plus récent/);
});

await step('Inventaire 1 intact (lignes, emplacements, date de clôture) ; les références sont cachées', async () => {
  const now = JSON.parse(await snapshot(ids.s1));
  const before = JSON.parse(snap1);
  assert.deepEqual(now.e, before.e);
  assert.deepEqual(now.p, before.p);
  assert.deepEqual(now.s, before.s, 'enregistrement de l’inventaire 1 inchangé');
  assert.equal(now.s.status, 'closed');
  await goto(`#/stock/p/${encodeURIComponent(ids.rb1)}`);
  assert.equal(await page.locator('#p-split').count(), 0);
  assert.equal(await page.locator('#p-edit').count(), 0);
});

await step('Aucune erreur JavaScript', async () => { assert.deepEqual(errors, []); });

await browser.close();
for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL').length;
console.log(failed ? `${failed} test(s) en échec` : 'Tous les tests passent');
process.exit(failed ? 1 : 0);
