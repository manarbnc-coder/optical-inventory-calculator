// Tests navigateur — gestion du magasin : stock de départ, produits, entrées/sorties, répartition,
// clients, ordonnances, ventes directes, commandes, paiements, annulations, et inventaire inchangé.
// Lancer : python3 -m http.server 8765  puis  node tests/e2e-shop.mjs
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
async function step(name, fn) {
  try { await fn(); results.push(['PASS', name]); } catch (e) {
    results.push(['FAIL', name, e.message.split('\n')[0]]); if (process.env.DEBUG) console.log(e.message.split('\n').slice(0, 12).join('\n'));
    if (process.env.DEBUG) console.log('--', name, '\n   url:', page.url(), '\n   view:', (await page.locator('#view').textContent().catch(() => '')).slice(0, 400), '\n   banner:', await page.locator('#banner').textContent().catch(() => ''));
  }
}
const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, acceptDownloads: true });
ctx.setDefaultTimeout(8000);
// Version complète (cachée pour l'instant dans l'application)
await ctx.addInitScript(() => localStorage.setItem('optistock.fullShop', '1'));
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(e.message));
page.on('dialog', (d) => d.accept());
const okDialog = () => page.locator('dialog .row.end .btn').last().click();
const ev = (code) => page.evaluate(code);
async function expectError(re) {
  await page.waitForSelector('dialog[open]');
  const msg = await page.locator('dialog[open]').textContent();
  assert.match(msg, re);
  await page.locator('dialog[open] .btn').last().click();
  await page.waitForSelector('dialog[open]', { state: 'detached' }).catch(() => {});
}
const text = async (sel) => (await page.locator(sel).textContent()).trim();
const stockOf = async (pid) => ev(`(async () => { const s = await import('./js/shop.js'); return (await s.getProduct(${JSON.stringify(pid)})).stock; })()`);
const goto = async (hash) => {
  const same = page.url() === URL + hash || decodeURI(page.url()) === URL + hash;
  await page.goto(URL + hash);
  if (same) await page.reload();
  await page.waitForSelector('#view section');
};
const inventoryHash = () => ev(`(async () => {
  const { tx, req } = await import('./js/db.js');
  const out = {};
  for (const n of ['brands', 'locations', 'sessions', 'progress', 'entries']) out[n] = await tx(n, 'readonly', (s) => req(s[n].getAll()));
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(out)));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
})()`);

let ids = {};
await step('Préparation : inventaire clôturé (Ray-Ban Homme Médical 5 + Solaire 3 ; Gucci Femme 4 ; un emplacement non terminé)', async () => {
  await page.goto(URL);
  await page.waitForSelector('#finish-setup');
  await page.click('#finish-setup');
  await page.waitForSelector('text=Aucun inventaire en cours');
  ids = await ev(`(async () => {
    const st = await import('./js/store.js');
    await st.addBrands(['Ray-Ban', 'Gucci']);
    const brands = await st.listBrands();
    const rb = brands.find((b) => b.name === 'Ray-Ban').id, gu = brands.find((b) => b.name === 'Gucci').id;
    const ses = await st.startSession({ title: 'Inventaire test', date: '2026-12-20' });
    const [l1, l2, l3] = ses.locationIds;
    await st.addEntry({ sessionId: ses.id, locationId: l1, brandId: rb, target: 'Homme', type: 'Médical', qty: 3 });
    await st.addEntry({ sessionId: ses.id, locationId: l2, brandId: rb, target: 'Homme', type: 'Médical', qty: 2 });
    await st.addEntry({ sessionId: ses.id, locationId: l2, brandId: rb, target: 'Homme', type: 'Solaire', qty: 3 });
    await st.addEntry({ sessionId: ses.id, locationId: l1, brandId: gu, target: 'Femme', type: 'Médical', qty: 4 });
    await st.addEntry({ sessionId: ses.id, locationId: l3, brandId: gu, target: 'Femme', type: 'Solaire', qty: 50 });
    await st.finishLocation(ses.id, l1); await st.finishLocation(ses.id, l2);
    await st.closeSession(ses.id);
    return { rb, gu, session: ses.id };
  })()`);
  ids.rbMed = `grp:${ids.rb}:Homme:Médical`;
  ids.rbSol = `grp:${ids.rb}:Homme:Solaire`;
  ids.guMed = `grp:${ids.gu}:Femme:Médical`;
  ids.invHash = await inventoryHash();
});

await step('Navigation : 5 boutons (Accueil, Ventes, Clients, Stock, Plus) ; nom OptiStock', async () => {
  const labels = await page.locator('#tabs a span').allTextContents();
  assert.deepEqual(labels, ['Accueil', 'Stock', 'Inventaire', 'Ventes', 'Clients', 'Plus']);
  assert.equal(await page.title(), 'OptiStock');
  await page.click('#tabs a[data-tab=more]');
  await page.waitForSelector('#more-calc');
  await page.click('#more-calc');
  await page.waitForSelector('text=Calculatrice');
  assert.equal(await page.locator('#tabs a.active').getAttribute('data-tab'), 'more');
});

await step('Stock de départ : aperçu 12 pièces (emplacement non terminé exclu), créé une seule fois', async () => {
  await goto('#/stock');
  await page.waitForSelector('#pending-card');
  await page.click('#pending-apply');
  await page.waitForSelector('#close-table');
  assert.match(await text('#close-total'), /12 pièce\(s\)/);
  assert.equal(await page.locator('#close-table tbody tr').count(), 3);
  await page.click('#close-confirm');
  await page.waitForSelector('#stock-list [data-product]');
  assert.equal(await page.locator('#pending-card').count(), 0);
  assert.match(await text('#stock-total'), /3 produit\(s\) · 12 pièce/);
  assert.equal(await stockOf(ids.rbMed), 5);
  // une deuxième fois : refusé, rien n'est doublé
  const err = await ev(`(async () => { try { await (await import('./js/shop.js')).applyOpening(${JSON.stringify(ids.session)}); return 'ok'; } catch (e) { return e.message; } })()`);
  assert.match(err, /déjà été créé/);
  assert.equal(await stockOf(ids.rbMed), 5);
});

await step('Inventaire inchangé après le stock de départ', async () => {
  assert.equal(await inventoryHash(), ids.invHash);
});

await step('Recherche et filtres du stock', async () => {
  await goto('#/stock');
  await page.fill('#stock-search', 'gucci');
  assert.equal(await page.locator('#stock-list [data-product]').count(), 1);
  await page.fill('#stock-search', '');
  await page.selectOption('#stock-cat', 'sunglasses');
  assert.equal(await page.locator('#stock-list [data-product]').count(), 1);
  assert.match(await text('#stock-list'), /Ray-Ban/);
});

await step('Répartir un groupe en références : 3 en RB5154 + 1 en RB2140, 1 reste ; trop = refusé', async () => {
  await goto(`#/stock/split/${encodeURIComponent(ids.rbMed)}`);
  const rows = page.locator('.split-row');
  await rows.nth(0).locator('.split-ref').fill('RB5154'); await rows.nth(0).locator('.split-qty').fill('3');
  await rows.nth(1).locator('.split-ref').fill('RB2140'); await rows.nth(1).locator('.split-qty').fill('9');
  await page.click('#split-save');
  await expectError(/dépasse le stock du groupe \(5\)/);
  assert.equal(await stockOf(ids.rbMed), 5, 'rien enregistré');
  await goto(`#/stock/split/${encodeURIComponent(ids.rbMed)}`);
  const r2 = page.locator('.split-row');
  await r2.nth(0).locator('.split-ref').fill('RB5154'); await r2.nth(0).locator('.split-qty').fill('3');
  await r2.nth(1).locator('.split-ref').fill('RB2140'); await r2.nth(1).locator('.split-qty').fill('1');
  await page.click('#split-save');
  await page.waitForSelector('#p-stock');
  assert.equal(await text('#p-stock'), '1');
  ids.rb5154 = await ev(`(async () => (await (await import('./js/shop.js')).listProducts()).products.find((p) => p.ref === 'RB5154').id)()`);
  assert.equal(await stockOf(ids.rb5154), 3);
});

await step('Nouveau produit + prix 1 décimale ; entrée de stock (livraison) 10', async () => {
  await goto('#/stock/new');
  await page.fill('#p-ref', 'ACUVUE-30');
  await page.selectOption('#p-cat', 'contact_lens');
  await page.fill('#p-name', 'Lentilles mensuelles');
  await page.fill('#p-sale', '45,55');
  await page.click('#p-save');
  await expectError(/1 décimale/);
  await page.fill('#p-sale', '45,5');
  await page.click('#p-save');
  await page.waitForSelector('#p-stock');
  assert.equal(await text('#p-stock'), '0');
  assert.match(await text('#view'), /45,5 DT/);
  assert.equal(await page.locator('#p-sell').count(), 0, 'pas de vente sans stock');
  assert.equal(await page.locator('#p-order').count(), 1, 'commander ce produit');
  ids.acuvue = decodeURIComponent(new globalThis.URL(page.url()).hash.split('/').pop());
  await page.locator('a', { hasText: '+ Entrée' }).click();
  await page.waitForSelector('#in-qty');
  await page.fill('#in-qty', '10');
  await page.fill('#in-note', 'Bon fournisseur 123');
  await page.click('#in-save');
  await page.waitForSelector('#p-stock');
  assert.equal(await text('#p-stock'), '10');
  assert.match(await text('#p-moves'), /Entrée \(livraison\).*Bon fournisseur 123/);
});

await step('Sortie : perte 2 ; sortie supérieure au stock refusée', async () => {
  await goto(`#/stock/out/${encodeURIComponent(ids.acuvue)}`);
  await page.fill('#out-qty', '2');
  await page.click('#out-save');
  await page.waitForSelector('#p-stock');
  assert.equal(await text('#p-stock'), '8');
  await goto(`#/stock/out/${encodeURIComponent(ids.acuvue)}`);
  await page.fill('#out-qty', '99');
  await page.click('#out-save');
  await expectError(/Stock insuffisant : 8/);
  assert.equal(await stockOf(ids.acuvue), 8);
});

await step('Clients : création, recherche par nom et par téléphone, doublon de téléphone signalé', async () => {
  await goto('#/clients/new');
  await page.fill('#c-name', 'Amira Ben Salah');
  await page.fill('#c-phone', '+216 98 123 456');
  await page.click('#c-save');
  await page.waitForSelector('#c-title');
  ids.amira = decodeURIComponent(new globalThis.URL(page.url()).hash.split('/').pop());
  await goto('#/clients/new');
  await page.fill('#c-name', 'Karim Trabelsi');
  await page.fill('#c-phone', '22 333 444');
  await page.click('#c-save');
  await page.waitForSelector('#c-title');
  ids.karim = decodeURIComponent(new globalThis.URL(page.url()).hash.split('/').pop());
  await goto('#/clients/new');
  await page.fill('#c-name', 'Autre');
  await page.fill('#c-phone', '98123456');
  await page.click('#c-save');
  await page.waitForSelector('dialog');
  assert.match(await text('dialog'), /Amira Ben Salah/);
  await page.locator('dialog .row.end .btn').first().click(); // ne pas créer
  await goto('#/clients');
  await page.fill('#cust-search', 'amira');
  assert.equal(await page.locator('#cust-list a').count(), 1);
  await page.fill('#cust-search', '333 4');
  assert.match(await text('#cust-list'), /Karim/);
  assert.equal(await page.locator('#cust-list a').count(), 1);
});

await step('Ordonnances : cachées si l’appareil n’est pas l’ordinateur des ordonnances', async () => {
  await goto(`#/clients/${ids.amira}`);
  await page.waitForSelector('#rx-elsewhere');
  const err = await ev(`(async () => { try { await (await import('./js/shop.js')).addPrescription(${JSON.stringify(ids.amira)}, { od: {}, og: {}, date: '2026-12-01' }); return 'ok'; } catch (e) { return e.message; } })()`);
  assert.match(err, /ordinateur des ordonnances/);
});

await step('Ordonnance : saisie, contrôle des valeurs, plusieurs versions conservées', async () => {
  await goto('#/settings');
  await page.click('#rx-device-toggle');
  await page.waitForSelector('text=Cet appareil est l’ordinateur des ordonnances');
  await goto(`#/clients/${ids.amira}/rx/new`);
  await page.fill('#rx-date', '2026-06-01');
  await page.fill('#rx-od-sph', '-1,25'); await page.fill('#rx-od-cyl', '-0,50');
  await page.click('#rx-save');
  await expectError(/AXE OD/);
  await page.fill('#rx-od-axe', '90');
  await page.fill('#rx-og-sph', '-1,3');
  await page.click('#rx-save');
  await expectError(/pas de 0,25/);
  await page.fill('#rx-og-sph', '-1,00');
  await page.fill('#rx-pd', '63');
  await page.fill('#rx-doctor', 'Haddad');
  await page.click('#rx-save');
  await page.waitForSelector('#rx-card .rx');
  // nouvelle ordonnance : l'ancienne reste
  await goto(`#/clients/${ids.amira}/rx/new`);
  await page.fill('#rx-date', '2026-12-15');
  await page.fill('#rx-od-sph', '-1,50'); await page.fill('#rx-og-sph', '-1,25');
  await page.click('#rx-save');
  await page.waitForSelector('#rx-card .rx >> nth=1');
  assert.equal(await page.locator('#rx-card .rx').count(), 2);
  assert.match(await text('#rx-card .rx >> nth=0'), /15 déc/);
  // correction : la version précédente est gardée
  await page.locator('#rx-card .rx >> nth=0').locator('a', { hasText: 'Corriger' }).click();
  await page.waitForSelector('#rx-od-sph');
  await page.fill('#rx-od-sph', '-1,75');
  await page.click('#rx-save');
  await page.waitForSelector('#rx-card');
  assert.match(await text('#rx-card .rx >> nth=0'), /-1,75/);
  assert.match(await text('#rx-card .rx >> nth=0'), /Corrigée 1 fois/);
  const hist = await ev(`(async () => { const { tx, req } = await import('./js/db.js'); const all = await tx('prescriptions', 'readonly', (s) => req(s.prescriptions.getAll())); return all.map((r) => r.history.length ? r.history[0].od.sph : null); })()`);
  assert.ok(hist.includes(-1.5), 'ancienne valeur conservée');
});

await step('Vente directe : stock et total corrects, paiement partiel, reste à payer', async () => {
  await goto(`#/sales/new/direct?product=${encodeURIComponent(ids.acuvue)}&customer=${ids.amira}`);
  await page.fill('.l-qty', '3');
  assert.match(await text('#o-total'), /136,5 DT/); // 3 × 45,5
  await page.fill('#o-paid', '100');
  await page.click('#o-save');
  await page.waitForSelector('#o-number');
  assert.match(await text('#o-number'), /^\d{4}-0001$/);
  assert.match(await text('#o-due'), /36,5 DT/);
  assert.equal(await stockOf(ids.acuvue), 5);
  ids.sale1 = decodeURIComponent(new globalThis.URL(page.url()).hash.split('/').pop());
});

await step('Paiement en plusieurs fois ; dépassement refusé ; annulation d’un paiement (reste visible)', async () => {
  await page.fill('#pay-amount', '50');
  await page.click('#pay-save');
  await expectError(/dépasse le reste/);
  await page.fill('#pay-amount', '20');
  await page.selectOption('#pay-method', 'card');
  await page.click('#pay-save');
  await page.waitForSelector('text=Paiement enregistré');
  await page.waitForFunction(() => /16,5 DT/.test(document.querySelector('#o-due')?.textContent || ''));
  await page.locator('#o-payments tr').nth(1).locator('button').click();
  await okDialog();
  await page.waitForFunction(() => /36,5 DT/.test(document.querySelector('#o-due')?.textContent || ''));
  assert.equal(await page.locator('#o-payments tr.cancelled').count(), 1);
  await page.click('#pay-all');
  await page.click('#pay-save');
  await page.waitForFunction(() => !document.querySelector('#pay-save') && /0,0 DT/.test(document.querySelector('#o-due')?.textContent || ''));
});

await step('Vente refusée si le stock ne suffit pas (même en contournant l’écran)', async () => {
  const err = await ev(`(async () => { try { await (await import('./js/shop.js')).saveNewOrder({ id: 'x1', kind: 'direct', lines: [{ productId: ${JSON.stringify(ids.acuvue)}, qty: 6, unitPrice: 45500 }] }); return 'ok'; } catch (e) { return e.message; } })()`);
  assert.match(err, /Stock insuffisant.*5 disponible/);
  assert.equal(await stockOf(ids.acuvue), 5);
  await goto('#/sales/new/direct');
  const opts = await page.locator('.l-product option').allTextContents();
  assert.ok(!opts.some((o) => /RB2140|Gucci/.test(o) && /stock 0/.test(o)), 'produits à 0 non proposés');
});

await step('Double enregistrement : une seule vente, une seule sortie de stock', async () => {
  const r = await ev(`(async () => {
    const s = await import('./js/shop.js');
    const d = { id: 'dbl-1', kind: 'direct', lines: [{ id: 'l1', productId: ${JSON.stringify(ids.rb5154)}, qty: 1, unitPrice: 250000 }] };
    await Promise.allSettled([s.saveNewOrder(d), s.saveNewOrder(d)]);
    await s.saveNewOrder(d);
    const { tx, req } = await import('./js/db.js');
    const moves = await tx('movements', 'readonly', (st) => req(st.movements.index('order').getAll('dbl-1')));
    const orders = (await s.listOrders()).filter((o) => o.id === 'dbl-1');
    return { moves: moves.length, orders: orders.length, stock: (await s.getProduct(${JSON.stringify(ids.rb5154)})).stock };
  })()`);
  assert.deepEqual(r, { moves: 1, orders: 1, stock: 2 });
});

await step('Annuler une vente directe : stock remis, montant payé « à rembourser », annulation définitive', async () => {
  await goto('#/sales/dbl-1');
  await page.click('#o-cancel');
  await okDialog();
  await page.waitForSelector('.badge.order-cancelled');
  assert.equal(await stockOf(ids.rb5154), 3);
  assert.equal(await page.locator('#o-cancel').count(), 0);
  const twice = await ev(`(async () => { const s = await import('./js/shop.js'); try { await s.setOrderStatus('dbl-1', 'cancelled'); } catch (e) { return e.message; } return 'ok'; })()`);
  assert.match(twice, /annulée/);
  assert.equal(await stockOf(ids.rb5154), 3);
});

await step('Commande personnalisée : produit à 0 commandé, ordonnance liée, acompte, statuts, sortie de stock à la livraison', async () => {
  await goto(`#/stock/p/${encodeURIComponent(ids.acuvue)}`);
  // met le stock à 0 pour tester « Commander ce produit »
  await ev(`(async () => (await import('./js/shop.js')).recordMovement({ productId: ${JSON.stringify(ids.acuvue)}, reason: 'adjustment', sign: -1, qty: 5 }))()`);
  await goto(`#/stock/p/${encodeURIComponent(ids.acuvue)}`);
  assert.equal(await page.locator('#p-sell').count(), 0);
  await page.click('#p-order');
  await page.waitForSelector('#o-customer');
  assert.equal(await page.locator('.l-from-stock').isChecked(), false, 'à commander (stock 0)');
  await page.selectOption('#o-customer', ids.amira);
  await page.waitForFunction(() => document.querySelectorAll('#o-rx option').length === 3);
  await page.click('#o-add-line');
  await page.locator('.l-label').nth(1).fill('Verres progressifs antireflet');
  await page.locator('.l-price').nth(1).fill('380');
  await page.fill('#o-lens', 'Indice 1,6 ; antireflet');
  await page.fill('#o-paid', '150');
  await page.click('#o-save');
  await page.waitForSelector('#o-number');
  assert.match(await text('#o-number'), /-0003$/);
  assert.match(await text('#view'), /En attente/);
  assert.match(await text('#o-lines-table'), /à commander/);
  assert.match(await text('#o-due'), /275,5 DT/); // 45,5 + 380 − 150
  assert.match(await text('#view'), /Ordonnance du 15 déc/);
  ids.custom = decodeURIComponent(new globalThis.URL(page.url()).hash.split('/').pop());
  await page.selectOption('#o-status', 'ready');
  await page.click('#o-status-save');
  await page.waitForSelector('.badge.order-ready');
  // livraison impossible sans stock
  await page.selectOption('#o-status', 'delivered');
  await page.click('#o-status-save');
  await okDialog();
  await expectError(/Stock insuffisant pour livrer/);
  await ev(`(async () => (await import('./js/shop.js')).recordMovement({ productId: ${JSON.stringify(ids.acuvue)}, reason: 'purchase', qty: 1 }))()`);
  await goto(`#/sales/${ids.custom}`);
  await page.selectOption('#o-status', 'delivered');
  await page.click('#o-status-save');
  await okDialog();
  await page.waitForSelector('.badge.order-delivered');
  assert.equal(await stockOf(ids.acuvue), 0);
  // re-livrer (autre appareil) ne retire pas une deuxième fois
  await ev(`(async () => { const s = await import('./js/shop.js'); const { tx, req } = await import('./js/db.js');
    await tx('orders', 'readwrite', async (st) => { const o = await req(st.orders.get(${JSON.stringify(ids.custom)})); st.orders.put({ ...o, status: 'ready' }); });
    await s.setOrderStatus(${JSON.stringify(ids.custom)}, 'delivered'); })()`);
  assert.equal(await stockOf(ids.acuvue), 0);
});

await step('Fiche client : historique des achats et reste à payer ; liste des ventes', async () => {
  await goto(`#/clients/${ids.amira}`);
  assert.match(await text('#c-due'), /275,5 DT/);
  assert.equal(await page.locator('.card a.list-row[href^="#/sales/"]').count(), 2);
  await goto('#/sales');
  await page.selectOption('#sales-filter', 'due');
  assert.equal(await page.locator('#sales-list a').count(), 1);
  assert.match(await text('#sales-due'), /275,5 DT/);
});

await step('Archiver un client et un produit : cachés, historique conservé, réactivables', async () => {
  await goto(`#/clients/${ids.karim}`);
  await page.click('#c-archive');
  await okDialog();
  await page.waitForSelector('text=Réactiver ce client');
  await goto('#/clients');
  assert.ok(!/Karim/.test(await text('#cust-list')));
  await page.check('#cust-archived');
  assert.match(await text('#cust-list'), /Karim/);
  await goto(`#/stock/p/${encodeURIComponent(ids.acuvue)}`);
  await page.click('#p-archive');
  await page.waitForSelector('text=Réactiver ce produit');
  assert.ok((await text('#p-moves')).length > 0);
});

await step('Sauvegarde : contient clients, stock, ventes, paiements et ordonnances ; vérification OK', async () => {
  const r = await ev(`(async () => {
    const { makeBackup, validateBackup } = await import('./js/backup.js');
    const st = await import('./js/store.js');
    const v = await validateBackup(JSON.parse(await makeBackup(await st.exportData())));
    return { products: v.products, customers: v.customers, orders: v.orders, payments: v.payments, prescriptions: v.prescriptions, ok: v.customers };
  })()`);
  assert.ok(r.products >= 5 && r.customers === 2 && r.orders === 3 && r.payments === 4 && r.prescriptions === 2 && r.ok === 2, JSON.stringify(r));
});

await step('Inventaire toujours identique à la fin', async () => {
  assert.equal(await inventoryHash(), ids.invHash);
});

await step('Tableau de bord : chiffres du jour, reste à payer, commande prête, accès aux rapports', async () => {
  await page.goto(URL);
  await page.reload();
  await page.waitForSelector('#dash-today');
  assert.equal(await page.locator('#tabs a.active').getAttribute('data-tab'), 'dashboard');
  // aujourd'hui : vente 0001 (136,5) + commande 0003 (425,5) ; la 0002 est annulée
  assert.equal(await text('#dash-today-count'), '2');
  assert.match(await text('#dash-today-total'), /^562,0 DT$/);
  // encaissé : 100 + 36,5 (+20 annulé, non compté) + 150 = 286,5 ; vente annulée 0002 sans paiement
  assert.match(await text('#dash-today-collected'), /^286,5 DT$/);
  assert.match(await text('#dash-due'), /275,5 DT · 1 vente/);
  await page.click('#dash-due');
  await page.waitForSelector('#sales-list');
  assert.equal(await page.locator('#sales-filter').inputValue(), 'due');
  assert.equal(await page.locator('#sales-list a').count(), 1);
});

await step('Rapports : mois et jour identiques aujourd’hui, catégories, meilleures ventes ; exports Excel et PDF', async () => {
  await goto('#/reports');
  await page.waitForSelector('#rep-total');
  assert.match(await text('#rep-total'), /^562,0 DT$/);
  assert.match(await text('#rep-collected'), /^286,5 DT$/);
  assert.match(await text('#rep-cats'), /Lentilles de contact4182,0 DT.*services…\)1380,0 DTTotal5562,0 DT/); // 3 × 45,5 + 1 × 45,5 ; verres 380
  assert.match(await text('#rep-best'), /ACUVUE-30/);
  await page.selectOption('#rep-kind', 'day');
  assert.match(await text('#rep-total'), /^562,0 DT$/);
  await page.selectOption('#rep-kind', 'year');
  assert.match(await text('#rep-total'), /^562,0 DT$/);
  for (const [btn, ext, magic] of [['#rep-xlsx', 'xlsx', 'PK'], ['#rep-pdf', 'pdf', '%PDF']]) {
    await page.click(btn);
    await page.waitForSelector('#dl-save');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#dl-save')]);
    assert.equal(dl.suggestedFilename(), `ventes_${new Date().getFullYear()}.${ext}`);
    const path = `${OUT}/rapport.${ext}`;
    await dl.saveAs(path);
    const { readFileSync } = await import('node:fs');
    assert.equal(readFileSync(path).subarray(0, magic.length).toString('latin1'), magic);
  }
});

await step('Écran d’ordinateur (1280 px) : menu à gauche, sans débordement', async () => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await goto('#/stock');
  const box = await page.locator('#tabs').boundingBox();
  assert.ok(box.x === 0 && box.width <= 210 && box.height > 700, JSON.stringify(box));
  const overflow = await ev('document.documentElement.scrollWidth > window.innerWidth');
  assert.equal(overflow, false);
  await page.screenshot({ path: `${OUT}/shop-desktop.png` });
  await page.setViewportSize({ width: 400, height: 860 });
  for (const hsh of ['#/stock', `#/sales/${ids.custom}`, `#/clients/${ids.amira}`, '#/sales/new/custom']) {
    await goto(hsh);
    assert.equal(await ev('document.documentElement.scrollWidth > window.innerWidth'), false, `débordement sur ${hsh}`);
  }
  await goto(`#/sales/${ids.custom}`);
  await page.screenshot({ path: `${OUT}/shop-phone-order.png`, fullPage: true });
});

await step('Aucune erreur JavaScript', async () => {
  assert.deepEqual(errors, []);
});

await browser.close();
for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL').length;
console.log(failed ? `${failed} test(s) en échec` : 'Tous les tests passent');
process.exit(failed ? 1 : 0);
