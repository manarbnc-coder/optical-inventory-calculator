// Tests navigateur — tableau de bord v1.8 : informations du magasin, chiffres, travail en attente
// (commandes simples, statuts, tâches), activités récentes, Paramètres, téléphone et ordinateur.
// Lancer (copie sans compte en ligne) : python3 -m http.server 8768  puis  APP_URL=http://localhost:8768/ node tests/e2e-dashboard.mjs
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
    if (process.env.DEBUG) console.log('--', name, page.url(), (await page.locator('#view').textContent().catch(() => '')).slice(0, 800));
  }
}
const ev = (code) => page.evaluate(code);
const text = async (sel) => (await page.locator(sel).textContent()).trim();
const goto = async (hash) => { const same = decodeURIComponent(page.url()) === URL + hash; await page.goto(URL + hash); if (same) await page.reload(); await page.waitForSelector('#view section'); };
const confirm = async () => { await page.waitForSelector('dialog[open]'); await page.locator('dialog[open] .btn').last().click(); await page.waitForSelector('dialog[open]', { state: 'detached' }); };
const expectError = async (re) => { await page.waitForSelector('dialog[open]'); const t = await page.locator('dialog[open]').textContent(); assert.match(t, re); await page.locator('dialog[open] .btn').last().click(); await page.waitForSelector('dialog[open]', { state: 'detached' }); };
let ids = {};

await step('Préparation : magasin avec stock (Ray-Ban 10), une vente et une entrée', async () => {
  await page.goto(URL);
  await page.waitForSelector('#finish-setup');
  await page.click('#finish-setup');
  await page.waitForSelector('#view section');
  ids = await ev(`(async () => {
    const st = await import('./js/store.js'); const shop = await import('./js/shop.js');
    await st.addBrands(['Ray-Ban']);
    const rb = (await st.listBrands())[0].id;
    const ses = await st.startSession({ title: 'Inventaire déc', date: '2026-12-01' });
    await st.addEntry({ sessionId: ses.id, locationId: ses.locationIds[0], brandId: rb, target: 'Homme', type: 'Médical', qty: 10 });
    await st.finishLocation(ses.id, ses.locationIds[0]);
    await shop.applyInventory(ses.id);
    const pid = 'grp:' + rb + ':Homme:Médical';
    await shop.recordMovement({ productId: pid, reason: 'sale', qty: 2, sign: -1 });
    await shop.recordMovement({ productId: pid, reason: 'purchase', qty: 5, sign: 1 });
    return { pid, ses: ses.id };
  })()`);
});

await step('Tableau de bord sans informations : invitation à les renseigner', async () => {
  await goto('#/dashboard');
  await page.waitForSelector('#shop-info-fill');
  assert.equal(await text('#flow-total'), '13');
  assert.equal(await text('#flow-today-sold'), '2');
  assert.equal(await text('#flow-month-in'), '5');
  assert.match(await text('#since-inventory'), /Inventaire déc.*5 entrée\(s\), 2 vendue\(s\), 0 perte\(s\)/);
});

await step('Informations du magasin : nom et responsable obligatoires, e-mail vérifié', async () => {
  await page.click('#shop-info-fill');
  await page.waitForSelector('#si-save');
  await page.fill('#si-name', 'Optique Lumière');
  await page.fill('#si-owner', '');
  await page.click('#si-save');
  await expectError(/Le nom du responsable est obligatoire/);
  await page.fill('#si-owner', 'Manar B.');
  await page.fill('#si-email', 'pas-un-email');
  await page.click('#si-save');
  await expectError(/Adresse e-mail incorrecte/);
  await page.fill('#si-email', 'contact@optique-lumiere.tn');
  await page.fill('#si-phone', '+216 71 234 567');
  await page.fill('#si-address', 'Avenue Habib Bourguiba, Sousse');
  await page.click('#si-save');
  await page.waitForSelector('#shop-name-title');
  assert.equal(await text('#shop-name-title'), 'Optique Lumière');
  assert.match(await text('#shop-owner'), /Manar B\./);
  assert.match(await text('#shop-email'), /contact@optique-lumiere\.tn/);
  assert.match(await text('#shop-phone'), /\+216 71 234 567/);
  assert.equal(await page.locator('#shop-phone').getAttribute('href'), 'tel:+21671234567');
  const s = await ev(`(async () => (await import('./js/store.js')).getSettings())()`);
  assert.equal(s.ownerName, 'Manar B.');
  assert.equal(s.shopAddress, 'Avenue Habib Bourguiba, Sousse');
});

await step('Paramètres : lien « Informations du magasin », modification enregistrée', async () => {
  await goto('#/settings');
  await page.click('text=Informations du magasin');
  await page.waitForSelector('#si-name');
  assert.equal(await page.inputValue('#si-owner'), 'Manar B.');
  await page.fill('#si-phone', '73 000 111');
  await page.click('#si-save');
  await page.waitForSelector('#shop-phone');
  assert.match(await text('#shop-phone'), /73 000 111/);
});

await step('Ordre du tableau de bord : 1 magasin, 2 chiffres, 3 travail en attente, 4 activités', async () => {
  const order = await ev(`[...document.querySelectorAll('#dashboard > .card')].map((c) => c.id)`);
  assert.deepEqual(order, ['shop-info', 'dash-stats', 'pending-work', 'recent']);
});

await step('Nouvelle commande (client, description, dates) : apparaît dans le travail en attente', async () => {
  await page.click('#new-order');
  await page.waitForSelector('#so-save');
  await page.click('#so-save');
  await expectError(/Indiquez le nom du client/);
  await page.fill('#so-name', 'Mme Ben Salah');
  await page.fill('#so-phone', '22 333 444');
  await page.fill('#so-desc', 'Monture RB5154 + verres progressifs');
  await page.fill('#so-due', '2026-01-05');
  await page.click('#so-save');
  await page.waitForSelector('#pending-work [data-order]');
  const row = await text('#pending-work [data-order]');
  assert.match(row, /Mme Ben Salah/);
  assert.match(row, /Monture RB5154 \+ verres progressifs/);
  assert.match(row, /prévue le/);
  assert.match(await text('#pending-count'), /^1 à faire/);
  assert.equal(await text('#stat-orders'), '1');
  ids.o1 = await page.locator('#pending-work [data-order]').getAttribute('data-order');
  assert.equal(await page.locator(`#ord-status-${ids.o1}`).inputValue(), 'pending');
});

await step('Changer le statut depuis le tableau de bord : En préparation → Prête → À livrer', async () => {
  for (const s of ['preparing', 'ready', 'to_deliver']) {
    await page.selectOption(`#ord-status-${ids.o1}`, s);
    await page.waitForFunction(([id, v]) => document.querySelector('#ord-status-' + id)?.value === v, [ids.o1, s]);
  }
  await page.waitForSelector('#recent li:has-text("Mme Ben Salah : À livrer")');
});

await step('Ouvrir la commande depuis le tableau de bord ; historique du statut ; tâche liée', async () => {
  await page.click(`#pending-work [data-order="${ids.o1}"] .work-title`);
  await page.waitForSelector('#od-log');
  assert.equal(await text('#od-customer'), 'Mme Ben Salah');
  const log = await page.locator('#od-log li').allTextContents();
  assert.deepEqual(log.map((l) => l.split(' · ')[1]), ['En attente', 'En préparation', 'Prête', 'À livrer']);
  await page.click('#od-task');
  await page.waitForSelector('#tk-save');
  assert.equal(await page.locator('#tk-order').inputValue(), ids.o1);
  await page.fill('#tk-title', 'Appeler Mme Ben Salah');
  await page.fill('#tk-note', 'Lunettes prêtes');
  await page.click('#tk-save');
  await page.waitForSelector('#pending-work [data-task]');
  assert.match(await text('#pending-work [data-task]'), /Appeler Mme Ben Salah · Lunettes prêtes/);
  assert.match(await text('#pending-count'), /^2 à faire/);
});

await step('Tâches : titre obligatoire ; date en retard signalée ; suppression avec confirmation', async () => {
  await goto('#/tasks/new');
  await page.click('#tk-save');
  await expectError(/Écrivez la tâche/);
  await page.fill('#tk-title', 'Contacter le fournisseur');
  await page.fill('#tk-date', '2026-01-01');
  await page.click('#tk-save');
  await page.waitForSelector('#pending-work .work-row.late[data-task]');
  await goto('#/tasks/new');
  await page.fill('#tk-title', 'À supprimer');
  await page.click('#tk-save');
  await page.waitForSelector('#pending-work [data-task]:has-text("À supprimer")');
  const id = await page.locator('#pending-work [data-task]:has-text("À supprimer")').getAttribute('data-task');
  await page.click(`#task-del-${id}`);
  await page.waitForSelector('dialog[open]');
  await page.locator('dialog[open] .btn').first().click(); // Annuler
  assert.equal(await page.locator(`[data-task="${id}"]`).count(), 1);
  await page.click(`#task-del-${id}`);
  await confirm();
  await page.waitForSelector(`[data-task="${id}"]`, { state: 'detached' });
  assert.equal(await text('#stat-tasks'), '2');
});

await step('Tâche « Fait » : quitte le travail en attente, va dans « Tâches terminées », peut revenir', async () => {
  const id = await page.locator('#pending-work [data-task]:has-text("Contacter le fournisseur")').getAttribute('data-task');
  await page.check(`#task-done-${id}`);
  await page.waitForSelector(`#pending-work [data-task="${id}"]`, { state: 'detached' });
  assert.match(await text('#recent'), /Tâche faite : Contacter le fournisseur/);
  await page.click('text=Tâches terminées');
  await page.waitForSelector('#tasks-done');
  assert.match(await text('#tasks-done'), /Contacter le fournisseur/);
  await page.click(`#task-undo-${id}`);
  await page.waitForSelector('text=Aucune tâche terminée');
  await goto('#/dashboard');
  await page.check(`#task-done-${id}`);
  await page.waitForSelector(`#pending-work [data-task="${id}"]`, { state: 'detached' });
});

await step('Commande « Terminée » : disparaît du travail en attente, reste dans l’historique (Livrée)', async () => {
  await page.click(`#ord-done-${ids.o1}`);
  await page.waitForSelector(`#pending-work [data-order="${ids.o1}"]`, { state: 'detached' });
  assert.equal(await text('#stat-orders'), '0');
  await goto('#/sales');
  assert.equal(await page.locator(`#orders-list [data-order="${ids.o1}"]`).count(), 0);
  await page.click('#orders-all');
  await page.waitForSelector(`#orders-list [data-order="${ids.o1}"]`);
  assert.match(await text(`#orders-list [data-order="${ids.o1}"]`), /Livrée/);
  assert.equal(await text('#flow-total').catch(() => null), null);
  await goto('#/dashboard');
  assert.equal(await text('#flow-total'), '13', 'une commande simple (sans produit du stock) ne change pas le stock');
});

await step('Commande annulée : confirmation, disparaît, reste dans l’historique (Annulée) ; client réutilisé', async () => {
  await goto('#/sales/new/custom');
  await page.fill('#so-name', 'mme ben salah');
  await page.fill('#so-phone', '22333444');
  await page.fill('#so-desc', 'Lentilles');
  await page.click('#so-save');
  await page.waitForSelector('#pending-work [data-order]');
  const id = await page.locator('#pending-work [data-order]').getAttribute('data-order');
  await page.selectOption(`#ord-status-${id}`, 'cancelled');
  await page.waitForSelector('dialog[open]');
  await page.locator('dialog[open] .btn').first().click();
  await page.waitForFunction((i) => document.querySelector('#ord-status-' + i)?.value === 'pending', id);
  await page.selectOption(`#ord-status-${id}`, 'cancelled');
  await confirm();
  await page.waitForSelector(`#pending-work [data-order="${id}"]`, { state: 'detached' });
  await goto('#/sales?all=1');
  assert.match(await text(`#orders-list [data-order="${id}"]`), /Annulée/);
  const n = await ev(`(async () => (await (await import('./js/shop.js')).listCustomers()).length)()`);
  assert.equal(n, 1, 'même client (même nom et même téléphone) réutilisé');
});

await step('Activités récentes : 10 au plus, avec date et heure, plus récentes d’abord', async () => {
  await goto('#/dashboard');
  const items = await page.locator('#recent li').allTextContents();
  assert.equal(items.length, 10, 'les 10 dernières seulement');
  for (const t of items) assert.match(t, /^\d\d\/\d\d \d\d:\d\d /);
  assert.match(items[0], /Annulée/);
  assert.ok(items.some((t) => /Tâche faite : Contacter le fournisseur/.test(t)));
  assert.ok(items.some((t) => /: Livrée/.test(t)));
  assert.ok(!items.some((t) => /Inventaire « Inventaire déc » clôturé/.test(t)), 'les plus anciennes ne sont plus affichées');
});

await step('Activités : ventes, entrées et inventaire apparaissent (magasin peu actif)', async () => {
  const r = await ev(`(async () => {
    const shop = await import('./js/shop.js'); const dr = await import('./js/dashboard-rules.js');
    const d = await shop.loadDashboard();
    return dr.recentActivities({ ...d, orders: [], tasks: [] }, 10).map((a) => a.text);
  })()`);
  assert.ok(r.some((t) => /Vente −2 · Ray-Ban/.test(t)));
  assert.ok(r.some((t) => /Entrée \+5 · Ray-Ban/.test(t)));
  assert.ok(r.some((t) => /Stock mis à jour par l’inventaire « Inventaire déc »/.test(t)));
  assert.ok(r.some((t) => /Inventaire « Inventaire déc » clôturé/.test(t)));
});

await step('Onglet « Commandes » (ex-Ventes) ; vente avec prix toujours « en cours de mise à jour » ; Clients ouverts (v1.9)', async () => {
  assert.equal((await text('#tabs a[data-tab=sales] span')), 'Commandes');
  await goto('#/sales/new/direct');
  await page.waitForSelector('#under-update');
  await goto('#/clients');
  await page.waitForSelector('#cust-list');
});

await step('Téléphone : rien ne dépasse de l’écran', async () => {
  await goto('#/dashboard');
  const over = await ev(`document.documentElement.scrollWidth - window.innerWidth`);
  assert.ok(over <= 0, `dépasse de ${over}px`);
  await page.screenshot({ path: `${OUT}/dashboard-phone.png`, fullPage: true });
});

await step('Ordinateur (1280×800) : rien ne dépasse', async () => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await goto('#/dashboard');
  const over = await ev(`document.documentElement.scrollWidth - window.innerWidth`);
  assert.ok(over <= 0, `dépasse de ${over}px`);
  await page.screenshot({ path: `${OUT}/dashboard-desktop.png`, fullPage: true });
});

await step('Sauvegarde : les tâches et les informations du magasin sont dedans et se restaurent', async () => {
  const r = await ev(`(async () => {
    const st = await import('./js/store.js'); const bk = await import('./js/backup.js');
    const data = await st.exportData();
    const parsed = bk.parseBackupText(await bk.makeBackup(data));
    const v = await bk.validateBackup(parsed.backup);
    return { tasks: data.tasks.length, owner: data.settings.ownerName, ok: !!v };
  })()`);
  assert.equal(r.owner, 'Manar B.');
  assert.equal(r.tasks, 2);
  assert.ok(r.ok);
});

await step('Aucune erreur JavaScript', async () => { assert.deepEqual(errors, []); });

await browser.close();
for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL').length;
console.log(failed ? `${failed} test(s) en échec` : 'Tous les tests passent');
process.exit(failed ? 1 : 0);
