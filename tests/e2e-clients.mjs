// Tests navigateur — Clients v1.9 (version simple) : liste, fiche sans prix, références de lunettes
// (marque + texte, plusieurs, commande liée, correction, suppression), ordonnances toujours cachées.
// Lancer (copie sans compte en ligne) : python3 -m http.server 8768  puis  APP_URL=http://localhost:8768/ node tests/e2e-clients.mjs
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
    results.push(['FAIL', name, e.message.split('\n').slice(0, 12).join(' ')]);
    if (process.env.DEBUG) console.log('--', name, page.url(), (await page.locator('#view').textContent().catch(() => '')).slice(0, 800));
  }
}
const ev = (code) => page.evaluate(code);
const text = async (sel) => (await page.locator(sel).textContent()).trim();
const goto = async (hash) => { const same = decodeURIComponent(page.url()) === URL + hash; await page.goto(URL + hash); if (same) await page.reload(); await page.waitForSelector('#view section'); };
const confirm = async () => { await page.waitForSelector('dialog[open]'); await page.locator('dialog[open] .btn').last().click(); await page.waitForSelector('dialog[open]', { state: 'detached' }); };
const expectError = async (re) => { await page.waitForSelector('dialog[open]'); const t = await page.locator('dialog[open]').textContent(); assert.match(t, re); await page.locator('dialog[open] .btn').last().click(); await page.waitForSelector('dialog[open]', { state: 'detached' }); };
let ids = {};

await step('Préparation : marques, un client ancien (v1.4) avec une ordonnance et un paiement, une commande', async () => {
  await page.goto(URL);
  await page.waitForSelector('#finish-setup');
  await page.click('#finish-setup');
  await page.waitForSelector('#view section');
  ids = await ev(`(async () => {
    const st = await import('./js/store.js'); const shop = await import('./js/shop.js'); const { tx } = await import('./js/db.js');
    await st.addBrands(['Ray-Ban', 'Gucci', 'Oakley']);
    const b = await st.listBrands(); const id = (n) => b.find((x) => x.name === n).id;
    const c = await shop.addCustomer({ name: 'Sami Trabelsi', phone: '98 123 456', address: 'Sousse', birthDate: '1980-05-02' });
    // données de la version complète, gardées : ordonnance (cet appareil) et paiement
    await tx('prescriptions', 'readwrite', (s) => { s.prescriptions.put({ id: 'rx-old', customerId: c.id, date: '2026-01-10', od: { sph: -1.25 }, og: { sph: -1 }, createdAt: 1 }); });
    const o = await shop.addSimpleOrder({ customerName: 'Sami Trabelsi', phone: '98123456', description: 'Monture + verres anti-reflet' });
    await tx('payments', 'readwrite', (s) => { s.payments.put({ id: 'pay-old', orderId: o.id, amount: 50000, date: '2026-12-01', method: 'cash', createdAt: 1 }); });
    return { c: c.id, o: o.id, rb: id('Ray-Ban'), gu: id('Gucci') };
  })()`);
});

await step('Onglet Clients ouvert : liste, recherche par nom et par téléphone', async () => {
  await page.click('#tabs a[data-tab=clients]');
  await page.waitForSelector('#cust-list');
  assert.match(await text('#cust-list'), /Sami Trabelsi/);
  await page.fill('#cust-search', '98123');
  assert.match(await text('#cust-list'), /Sami Trabelsi/);
  await page.fill('#cust-search', 'zzz');
  assert.match(await text('#cust-list'), /Aucun client ne correspond/);
});

await step('Nouveau client : nom obligatoire ; téléphone déjà connu signalé', async () => {
  await goto('#/clients/new');
  await page.click('#c-save');
  await expectError(/nom du client/);
  await page.fill('#c-name', 'Leila Mansour');
  await page.fill('#c-phone', '+216 98 123 456');
  await page.click('#c-save');
  await page.waitForSelector('dialog[open]');
  assert.match(await page.locator('dialog[open]').textContent(), /Sami Trabelsi/);
  await page.locator('dialog[open] .btn').first().click();
  await page.fill('#c-phone', '55 000 111');
  await page.fill('#c-address', 'Monastir');
  await page.click('#c-save');
  await page.waitForSelector('#c-title');
  assert.equal(await text('#c-title'), 'Leila Mansour');
  ids.c2 = decodeURIComponent(page.url()).split('#/clients/')[1];
});

await step('Fiche client sans prix ni paiement ni ordonnance ; ses commandes avec leur statut', async () => {
  await goto(`#/clients/${ids.c}`);
  const t = await text('#view section');
  assert.match(t, /98 123 456/);
  assert.match(t, /Né\(e\) le/);
  assert.doesNotMatch(t, /TND|Reste à payer|Vente directe|Ordonnance/i);
  assert.equal(await page.locator('#rx-card').count(), 0);
  assert.match(await text('#c-orders'), /Monture \+ verres anti-reflet/);
  assert.match(await text('#c-orders'), /En attente/);
  assert.match(await text('#gl-card'), /Aucune référence/);
});

await step('Ajouter une référence : marque de la liste + texte ; texte obligatoire', async () => {
  await page.click('#gl-new');
  await page.waitForSelector('#gl-save');
  await page.click('#gl-save');
  await expectError(/Écrivez la référence/);
  assert.match(await text('#gl-brand'), /Ray-Ban.*Gucci|Gucci.*Ray-Ban/s);
  await page.selectOption('#gl-brand', ids.gu);
  await page.fill('#gl-ref', 'GG0061S 001 56');
  await page.fill('#gl-date', '2025-06-14');
  await page.fill('#gl-note', 'solaire');
  await page.click('#gl-save');
  await page.waitForSelector('#gl-card [data-glasses]');
  assert.match(await text('#gl-card'), /Gucci · GG0061S 001 56/);
});

await step('Plusieurs références : la plus récente d’abord ; liée à une commande du client', async () => {
  await page.click('#gl-new');
  await page.waitForSelector('#gl-save');
  await page.selectOption('#gl-brand', ids.rb);
  await page.fill('#gl-ref', 'RB5154 2000 51□21');
  await page.fill('#gl-note', 'verres progressifs');
  assert.equal(await page.locator('#gl-order option').count(), 2);
  await page.selectOption('#gl-order', ids.o);
  await page.click('#gl-save');
  await page.waitForFunction(() => document.querySelectorAll('#gl-card [data-glasses]').length === 2);
  const rows = await page.locator('#gl-card [data-glasses]').allTextContents();
  assert.match(rows[0], /Ray-Ban · RB5154 2000 51□21/);
  assert.match(rows[0], /verres progressifs · commande /);
  assert.match(rows[1], /Gucci · GG0061S/);
});

await step('La commande montre la référence liée et le lien vers le client', async () => {
  await goto(`#/sales/${ids.o}`);
  assert.match(await text('#od-glasses'), /Ray-Ban · RB5154 2000 51□21/);
  await page.click('#od-customer-link');
  await page.waitForSelector('#gl-card');
  assert.equal(await text('#c-title'), 'Sami Trabelsi');
});

await step('Une référence ne peut pas être liée à la commande d’un autre client', async () => {
  const r = await ev(`(async () => { try { await (await import('./js/shop.js')).addGlasses(${JSON.stringify(ids.c2)}, { ref: 'X', orderId: ${JSON.stringify(ids.o)} }); return 'ok'; } catch (e) { return e.message; } })()`);
  assert.match(r, /pas une commande de ce client/);
});

await step('Corriger puis supprimer une référence (avec confirmation)', async () => {
  await goto(`#/clients/${ids.c}`);
  await page.locator('#gl-card [data-glasses]', { hasText: 'Gucci' }).click();
  await page.waitForSelector('#gl-delete');
  assert.equal(await page.inputValue('#gl-ref'), 'GG0061S 001 56');
  await page.fill('#gl-ref', 'GG0061S 002 56');
  await page.click('#gl-save');
  await page.waitForSelector('#gl-card [data-glasses]:has-text("GG0061S 002 56")');
  await page.locator('#gl-card [data-glasses]', { hasText: 'Gucci' }).click();
  await page.click('#gl-delete');
  await page.waitForSelector('dialog[open]');
  await page.locator('dialog[open] .btn').first().click();
  await page.click('#gl-delete');
  await confirm();
  await page.waitForSelector('#gl-card');
  assert.equal(await page.locator('#gl-card [data-glasses]').count(), 1);
});

await step('Nouvelle commande depuis la fiche : client déjà choisi, retour sur la fiche', async () => {
  await page.click('#c-new-order');
  await page.waitForSelector('#so-save');
  assert.equal(await page.inputValue('#so-name'), 'Sami Trabelsi');
  await page.fill('#so-desc', 'Lentilles mensuelles');
  await page.click('#so-save');
  await page.waitForSelector('#gl-card');
  assert.match(await text('#c-orders'), /Lentilles mensuelles/);
  assert.equal(await ev(`(async () => (await (await import('./js/shop.js')).listCustomers()).length)()`), 2, 'pas de client en double');
});

await step('Modifier et archiver un client ; ses références restent', async () => {
  await goto(`#/clients/edit/${ids.c}`);
  await page.fill('#c-address', 'Sousse, Khezama');
  await page.click('#c-save');
  await page.waitForSelector('#c-title');
  assert.match(await text('#view section'), /Khezama/);
  await page.click('#c-archive');
  await confirm();
  await page.waitForSelector('text=Réactiver ce client');
  assert.equal(await page.locator('#gl-card [data-glasses]').count(), 1);
  await goto('#/clients');
  assert.doesNotMatch(await text('#cust-list'), /Sami Trabelsi/);
  await page.check('#cust-archived');
  assert.match(await text('#cust-list'), /Sami Trabelsi/);
});

await step('Ordonnances toujours cachées ; ordonnance et paiement anciens conservés', async () => {
  await goto(`#/clients/${ids.c}/rx/new`);
  await page.waitForSelector('#under-update');
  const kept = await ev(`(async () => { const { tx, req } = await import('./js/db.js');
    return tx(['prescriptions', 'payments'], 'readonly', async (s) => [await req(s.prescriptions.count()), await req(s.payments.count())]); })()`);
  assert.deepEqual(kept, [1, 1]);
});

await step('Sauvegarde : les références sont dedans et la sauvegarde est valide', async () => {
  const r = await ev(`(async () => {
    const st = await import('./js/store.js'); const bk = await import('./js/backup.js');
    const data = await st.exportData();
    await bk.validateBackup(bk.parseBackupText(await bk.makeBackup(data)).backup);
    return data.glasses.length;
  })()`);
  assert.equal(r, 1);
});

await step('Téléphone et ordinateur : rien ne dépasse', async () => {
  await goto(`#/clients/${ids.c}`);
  const wide = await ev(`[...document.querySelectorAll('#view *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 0.5).map((e) => e.tagName + '.' + e.className + ' ' + Math.round(e.getBoundingClientRect().right))`);
  assert.deepEqual(wide, [], 'éléments qui dépassent');
  await page.screenshot({ path: `${OUT}/client-phone.png`, fullPage: true });
  await page.setViewportSize({ width: 1280, height: 800 });
  await goto(`#/clients/${ids.c}/glasses/new`);
  assert.ok(await ev(`document.documentElement.scrollWidth <= innerWidth`));
  await page.screenshot({ path: `${OUT}/glasses-desktop.png`, fullPage: true });
});

await step('Aucune erreur JavaScript', async () => { assert.deepEqual(errors, []); });

await browser.close();
for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL').length;
console.log(failed ? `${failed} test(s) en échec` : 'Tous les tests passent');
process.exit(failed ? 1 : 0);
