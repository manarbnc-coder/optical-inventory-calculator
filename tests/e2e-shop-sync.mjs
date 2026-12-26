// Tests navigateur — magasin sur deux appareils (faux serveur Supabase) : stock, ventes hors ligne,
// numéros en double, paiements, ordonnances jamais envoyées.
// Lancer comme tests/e2e-accounts.mjs (copie configurée sur https://demo-project.supabase.co).
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { createMock } from './mock-supabase.mjs';
let pw;
try { pw = await import('playwright'); } catch { pw = createRequire(execSync('npm root -g').toString().trim() + '/')('playwright'); }
const { chromium } = pw;

const URL = process.env.APP_URL || 'http://localhost:8767/';
const CLOUD = 'https://demo-project.supabase.co';
const mock = createMock({ origin: CLOUD });
const browser = await chromium.launch();
const results = [];
const errors = [];
const sent = [];
async function step(name, fn) {
  try { await fn(); results.push(['PASS', name]); } catch (e) {
    results.push(['FAIL', name, e.message.split('\n').slice(0, 6).join(' ')]);
    if (process.env.DEBUG) for (const d of [A, B]) console.log('--', d.name, d.page.url(), (await d.page.locator('body').textContent().catch(() => '')).slice(0, 500));
  }
}
async function newDevice(name) {
  const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, serviceWorkers: 'block' });
  ctx.setDefaultTimeout(8000);
  await ctx.addInitScript(() => localStorage.setItem('optistock.fullShop', '1'));
  await ctx.route(`${CLOUD}/**`, (r) => { sent.push(r.request().postData() || ''); return mock.handle(r, name); });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  return { ctx, page, name };
}
const ev = (d, code) => d.page.evaluate(code);
const shop = (d, body) => ev(d, `(async () => { const s = await import('./js/shop.js'); ${body} })()`);
async function syncNow(d) {
  const r = await ev(d, `(async () => { const sy = await import('./js/sync.js'); await sy.syncNow(); return sy.getStatus ? sy.getStatus() : null; })()`);
  return r;
}
async function login(d) {
  await d.page.goto(URL);
  await d.page.waitForSelector('#welcome');
  await d.page.goto(URL + '#/account/login');
  await d.page.fill('#login-name', 'Optique Test');
  await d.page.fill('#login-city', 'Sousse');
  await d.page.fill('#login-key', 'cle-du-magasin-1');
  await d.page.click('#login-submit');
  await d.page.waitForFunction(() => /Synchronisé/.test((document.querySelector('#acc-status')?.textContent || '') + (document.querySelector('#sync')?.textContent || '')) || !!document.querySelector('dialog[open]'));
  if (await d.page.locator('dialog[open]').count()) await d.page.locator('dialog[open] .row.end .btn').last().click();
  await d.page.waitForFunction(() => /Synchronisé/.test((document.querySelector('#acc-status')?.textContent || '') + (document.querySelector('#sync')?.textContent || '')));
  // Nouveau magasin : l'écran de configuration rapide s'affiche une seule fois.
  await d.page.goto(URL + '#/');
  await d.page.waitForSelector('#finish-setup, #view h1');
  if (await d.page.locator('#finish-setup').count()) { await d.page.click('#finish-setup'); await d.page.waitForSelector('text=Aucun inventaire en cours'); }
}
const stockOf = (d, pid) => shop(d, `return (await s.getProduct(${JSON.stringify(pid)})).stock;`);

const uid = mock.addUser({ name: 'Optique Test', city: 'Sousse' }, 'test@example.com', 'cle-du-magasin-1');
const A = await newDevice('A');
const B = await newDevice('B');
let pid, cust;

await step('Deux appareils connectés au même magasin', async () => {
  await login(A);
  await login(B);
});

await step('Produit + livraison de 5 sur A → visibles sur B avec le même stock', async () => {
  pid = await shop(A, `const p = await s.addProduct({ ref: 'RB5154', category: 'frame_medical', salePrice: 250000 });
    await s.recordMovement({ productId: p.id, reason: 'purchase', qty: 5 }); return p.id;`);
  cust = await shop(A, `return (await s.addCustomer({ name: 'Sami', phone: '55 111 222' })).id;`);
  await syncNow(A);
  await syncNow(B);
  assert.equal(await stockOf(B, pid), 5);
  assert.equal((await shop(B, 'return (await s.listCustomers()).length;')), 1);
});

await step('Ventes hors ligne sur les deux appareils : stock final 2 partout, numéros 0001 et 0001-B', async () => {
  mock.offline.add('A'); mock.offline.add('B');
  await shop(A, `await s.saveNewOrder({ id: 'sale-A', kind: 'direct', customerId: ${JSON.stringify(cust)}, lines: [{ id: 'l1', productId: ${JSON.stringify(pid)}, qty: 2, unitPrice: 250000 }], payment: { amount: 100000, method: 'cash' } });`);
  await new Promise((r) => setTimeout(r, 20));
  await shop(B, `await s.saveNewOrder({ id: 'sale-B', kind: 'direct', lines: [{ id: 'l1', productId: ${JSON.stringify(pid)}, qty: 1, unitPrice: 250000 }] });`);
  assert.equal(await stockOf(A, pid), 3);
  assert.equal(await stockOf(B, pid), 4);
  mock.offline.clear();
  await syncNow(A); await syncNow(B); await syncNow(A);
  assert.equal(await stockOf(A, pid), 2);
  assert.equal(await stockOf(B, pid), 2);
  const numsA = await shop(A, 'return (await s.listOrders()).map((o) => o.id + "=" + o.number).sort();');
  const numsB = await shop(B, 'return (await s.listOrders()).map((o) => o.id + "=" + o.number).sort();');
  assert.deepEqual(numsA, numsB);
  assert.ok(numsA.some((n) => /-0001$/.test(n)) && numsA.some((n) => /-0001-B$/.test(n)), numsA.join(', '));
});

await step('Paiement sur B, reste à payer à jour sur A ; la sortie de stock n’est jamais doublée', async () => {
  await shop(B, `await s.addPayment('sale-A', { amount: 400000, method: 'card' });`);
  await syncNow(B); await syncNow(A);
  const due = await shop(A, `return (await s.getOrder('sale-A')).balance.due;`);
  assert.equal(due, 0);
  // l'enregistrement de la vente renvoyé par un autre appareil ne crée pas une deuxième sortie
  await shop(B, `await s.saveNewOrder({ id: 'sale-A', kind: 'direct', lines: [{ id: 'l1', productId: ${JSON.stringify(pid)}, qty: 2, unitPrice: 250000 }] });`);
  await syncNow(B); await syncNow(A);
  assert.equal(await stockOf(A, pid), 2);
});

await step('Annulation sur A → stock remis sur B', async () => {
  await shop(A, `await s.setOrderStatus('sale-B', 'cancelled');`);
  await syncNow(A); await syncNow(B);
  assert.equal(await stockOf(B, pid), 3);
  assert.equal(await shop(B, `return (await s.getOrder('sale-B')).order.status;`), 'cancelled');
});

await step('Ordonnance saisie sur A : jamais envoyée, absente de B ; la fiche B l’indique', async () => {
  await shop(A, `await s.setPrescriptionDevice(true); await s.addPrescription(${JSON.stringify(cust)}, { od: { sph: '-2,00' }, og: { sph: '-2,25' }, date: '2026-12-01', notes: 'TEST-ORDONNANCE-SECRETE' });`);
  await syncNow(A); await syncNow(B);
  assert.ok(!sent.some((b) => b.includes('TEST-ORDONNANCE-SECRETE') || b.includes('prescriptions')), 'ordonnance envoyée !');
  assert.ok(!mock.storeRows(uid).some((r) => r.kind === 'prescriptions'));
  await B.page.goto(URL + `#/clients/${cust}`);
  await B.page.waitForSelector('#rx-elsewhere');
  await A.page.goto(URL + `#/clients/${cust}`);
  await A.page.waitForSelector('#rx-card .rx');
});

await step('Stock de départ créé sur A : B ne peut pas le créer une deuxième fois', async () => {
  const sesId = await ev(A, `(async () => {
    const st = await import('./js/store.js');
    await st.addBrands(['Gucci']);
    const gu = (await st.listBrands()).find((b) => b.name === 'Gucci').id;
    const ses = await st.startSession({ title: 'Inv', date: '2026-12-20' });
    await st.addEntry({ sessionId: ses.id, locationId: ses.locationIds[0], brandId: gu, target: 'Femme', type: 'Médical', qty: 7 });
    await st.finishLocation(ses.id, ses.locationIds[0]);
    await st.closeSession(ses.id);
    return ses.id; })()`);
  await syncNow(A); await syncNow(B);
  await shop(A, `await s.applyOpening(${JSON.stringify(sesId)});`);
  await syncNow(A); await syncNow(B);
  const st = await shop(B, 'return await s.openingStatus();');
  assert.equal(st.done, true);
  const err = await shop(B, `try { await s.applyOpening(${JSON.stringify(sesId)}); return 'ok'; } catch (e) { return e.message; }`);
  assert.match(err, /déjà été créé/);
  const total = await shop(B, `const { products, levels } = await s.listProducts(); return products.filter((p) => p.id.startsWith('grp:')).reduce((a, p) => a + (levels.get(p.id) || 0), 0);`);
  assert.equal(total, 7);
});

await step('Inventaire 2 : vente sur B pendant l’inventaire, clôture sur A ET sur B hors ligne → même stock, aucun doublon', async () => {
  const s2 = await ev(A, `(async () => (await (await import('./js/store.js')).startSession({ title: 'Inv 2', date: '2026-12-22' })).id)()`);
  await syncNow(A); await syncNow(B);
  const ids = await ev(A, `(async () => { const st = await import('./js/store.js'); const gu = (await st.listBrands()).find((b) => b.name === 'Gucci').id;
    const ses = (await st.listSessions()).find((x) => x.id === ${JSON.stringify(s2)}); return { gu, loc: ses.locationIds[0], pid: 'grp:' + gu + ':Femme:Médical' }; })()`);
  // Sur B : l'inventaire en cours est connu, la question est obligatoire ; vendue après avoir été comptée.
  const noAnswer = await shop(B, `try { await s.recordMovement({ productId: ${JSON.stringify(ids.pid)}, reason: 'sale', qty: 1 }); return 'ok'; } catch (e) { return e.message; }`);
  assert.match(noAnswer, /déjà été compté/);
  await shop(B, `await s.recordMovement({ productId: ${JSON.stringify(ids.pid)}, reason: 'sale', qty: 1, afterCount: true });`);
  await ev(A, `(async () => { const st = await import('./js/store.js');
    await st.addEntry({ sessionId: ${JSON.stringify(s2)}, locationId: ${JSON.stringify(ids.loc)}, brandId: ${JSON.stringify(ids.gu)}, target: 'Femme', type: 'Médical', qty: 9 });
    await st.finishLocation(${JSON.stringify(s2)}, ${JSON.stringify(ids.loc)}); })()`);
  await syncNow(B); await syncNow(A); await syncNow(B);
  // Les deux appareils clôturent sans s'être synchronisés entre-temps.
  await shop(A, `await s.applyInventory(${JSON.stringify(s2)});`);
  await shop(B, `await s.applyInventory(${JSON.stringify(s2)});`);
  await syncNow(A); await syncNow(B); await syncNow(A);
  for (const d of [A, B]) {
    assert.equal(await stockOf(d, ids.pid), 9 - 1, `${d.name} : compté 9 − 1 vendue après le comptage`);
    const inv = await shop(d, `return (await s.listMovements()).filter((m) => m.id.startsWith('inv:')).length;`);
    assert.equal(inv, 1, `${d.name} : une seule ligne de correction`);
  }
});

await step('Réouverture sur A : B voit l’inventaire rouvert, vend pendant la réouverture, nouvelle clôture → même stock partout', async () => {
  const s2 = await ev(A, `(async () => (await (await import('./js/store.js')).listSessions()).find((x) => x.title === 'Inv 2').id)()`);
  const pid = await ev(A, `(async () => 'grp:' + (await (await import('./js/store.js')).listBrands()).find((b) => b.name === 'Gucci').id + ':Femme:Médical')()`);
  await shop(A, `await s.reopenInventory(${JSON.stringify(s2)});`);
  await syncNow(A); await syncNow(B);
  const onB = await shop(B, 'return (await s.openInventory())?.id || null;');
  assert.equal(onB, s2, 'B voit l’inventaire rouvert');
  const again = await shop(B, `try { await s.reopenInventory(${JSON.stringify(s2)}); return 'ok'; } catch (e) { return e.message; }`);
  assert.match(again, /déjà en cours/);
  await shop(B, `await s.recordMovement({ productId: ${JSON.stringify(pid)}, reason: 'sale', qty: 2, afterCount: true });`);
  await syncNow(B); await syncNow(A);
  await shop(A, `await s.applyInventory(${JSON.stringify(s2)});`);
  await syncNow(A); await syncNow(B);
  for (const d of [A, B]) {
    assert.equal(await stockOf(d, pid), 9 - 1 - 2, `${d.name} : compté 9 − 1 − 2 vendues après le comptage`);
    assert.equal(await shop(d, `return (await s.listMovements()).filter((m) => m.id.startsWith('inv:')).length;`), 1, `${d.name} : toujours une seule ligne`);
  }
});

await step('Tableau de bord (v1.8) : serveur sans le script des tâches → tâches gardées sur A, tout le reste passe ; après le script, B les reçoit', async () => {
  mock.noTasks = true;
  await shop(A, `await s.saveShopInfo({ shopName: 'Optique Lumière', ownerName: 'Manar', shopEmail: 'contact@lumiere.tn', shopPhone: '73 000 111' });`);
  const o = await shop(A, `return (await s.addSimpleOrder({ customerName: 'Mme Ben Salah', description: 'Verres progressifs', expectedDate: '2027-01-05' })).id;`);
  const t = await shop(A, `return (await s.addTask({ title: 'Appeler le fournisseur', orderId: ${JSON.stringify(o)} })).id;`);
  await ev(A, `(async () => { try { await (await import('./js/sync.js')).syncNow(); } catch {} })()`);
  const rows = mock.storeRows(uid);
  assert.ok(rows.some((r) => r.kind === 'orders' && r.id === o), 'commande envoyée');
  assert.ok(!rows.some((r) => r.kind === 'tasks'), 'tâche refusée par le serveur pas à jour');
  assert.match(await A.page.locator('#sync').textContent(), /mis à jour pour recevoir les tâches/);
  assert.equal(await shop(A, `return (await s.listTasks()).length;`), 1, 'la tâche reste sur A');
  mock.noTasks = false; // script SQL des tâches lancé
  await syncNow(A); await syncNow(B);
  assert.ok(mock.storeRows(uid).some((r) => r.kind === 'tasks' && r.id === t), 'tâche envoyée après le script');
  const onB = await ev(B, `(async () => { const st = await import('./js/store.js'); const s = await import('./js/shop.js');
    return { set: await st.getSettings(), tasks: (await s.listTasks()).map((x) => x.title), order: (await s.getOrder(${JSON.stringify(o)}))?.order.status }; })()`);
  assert.equal(onB.set.ownerName, 'Manar');
  assert.equal(onB.set.shopEmail, 'contact@lumiere.tn');
  assert.deepEqual(onB.tasks, ['Appeler le fournisseur']);
  assert.equal(onB.order, 'pending');
  // B : « À livrer » puis tâche faite ; A le voit. Puis A supprime la tâche : B ne l'a plus.
  await shop(B, `await s.setOrderStatus(${JSON.stringify(o)}, 'to_deliver'); await s.setTaskDone(${JSON.stringify(t)}, true);`);
  await syncNow(B); await syncNow(A);
  assert.equal(await shop(A, `return (await s.getOrder(${JSON.stringify(o)})).order.status;`), 'to_deliver');
  assert.equal(await shop(A, `return (await s.listTasks())[0].done;`), true);
  // Références de lunettes (v1.9) : ajoutées sur A et sur B hors ligne pour le même client → les deux restent.
  const cid = await shop(A, `return (await s.getOrder(${JSON.stringify(o)})).order.customerId;`);
  await shop(A, `await s.addGlasses(${JSON.stringify(cid)}, { ref: 'RB5154 2000 51', orderId: ${JSON.stringify(o)} });`);
  await shop(B, `await s.addGlasses(${JSON.stringify(cid)}, { ref: 'GG0061S 001' });`);
  await syncNow(A); await syncNow(B); await syncNow(A);
  for (const d of [A, B]) assert.deepEqual((await shop(d, `return (await s.listGlasses()).map((g) => g.ref).sort();`)), ['GG0061S 001', 'RB5154 2000 51'], `${d.name} : les deux références`);
  await shop(A, `await s.deleteTask(${JSON.stringify(t)});`);
  await syncNow(A); await syncNow(B);
  assert.equal(await shop(B, `return (await s.listTasks()).length;`), 0, 'suppression reçue par B');
});

await step('Aucune erreur JavaScript', async () => {
  assert.deepEqual(errors, []);
});

await browser.close();
for (const r of results) console.log(r.join(' | '));
const failed = results.filter((r) => r[0] === 'FAIL').length;
console.log(failed ? `${failed} test(s) en échec` : 'Tous les tests passent');
process.exit(failed ? 1 : 0);
