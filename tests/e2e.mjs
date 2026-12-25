// Tests de bout en bout (navigateur Chromium). Lancer : python3 -m http.server 8765  puis  node tests/e2e.mjs
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
// Utilise Playwright installé localement, sinon l'installation globale (aucune dépendance dans le dépôt).
let pw;
try { pw = await import('playwright'); }
catch { pw = createRequire(execSync('npm root -g').toString().trim() + '/')('playwright'); }
const { chromium } = pw;
import assert from 'node:assert/strict';

const URL = process.env.APP_URL || 'http://localhost:8765/';
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 400, height: 860 } });
ctx.setDefaultTimeout(5000);
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const results = [];
async function step(name, fn) {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e.message.split('\n')[0]]); }
}
const okDialog = async () => { await page.locator('dialog .row.end .btn').last().click(); };
const num = async (sel) => Number((await page.locator(sel).textContent()).replace(/\D/g, ''));
const tile = (code) => page.locator(`.tile[data-code="${code}"]`);

async function addEntry(brand, target, type, qty) {
  await page.selectOption('#brand', { label: brand });
  await page.locator('.segment label', { hasText: new RegExp(`^${target}$`) }).click();
  await page.locator('.segment label', { hasText: new RegExp(`^${type}$`) }).click();
  await page.fill('#qty', String(qty));
  await page.click('form.entry-form button[type=submit]');
  await page.waitForTimeout(150);
}

await page.goto(URL);

await step('Premier lancement : assistant de configuration + import de marques (doublons ignorés)', async () => {
  await page.waitForSelector('#finish-setup');
  await page.fill('#shop-name', 'Optique Test');
  await page.fill('textarea', 'Marque\nRay-Ban\nDior\nGucci\nray ban\nDIOR');
  await page.click('text=Ajouter la liste');
  const msg = await page.locator('dialog').textContent();
  assert.match(msg, /3 nouvelle/); assert.match(msg, /2 doublon/);
  await okDialog();
  await page.waitForTimeout(200);
  await page.click('#finish-setup');
  await page.waitForSelector('text=Aucun inventaire en cours');
});

await step('Doublon de marque refusé (« Ray Ban » ≈ « Ray-Ban »)', async () => {
  await page.goto(URL + '#/settings/brands');
  await page.fill('#new-brand', '  ray   BAN ');
  await page.click('form.card.row button[type=submit]');
  assert.match(await page.locator('dialog').textContent(), /existe déjà/);
  await okDialog();
});

await step('Nouvel inventaire : 28 emplacements en attente', async () => {
  await page.goto(URL + '#/new');
  await page.fill('#ses-title', 'Inventaire A');
  await page.click('form button[type=submit]');
  await page.waitForSelector('.tiles');
  assert.equal(await page.locator('.tile').count(), 28);
  assert.equal(await page.locator('.tile.pending').count(), 28);
});

await step('1. Plusieurs lignes dans E1 + total de l’emplacement', async () => {
  await tile('E1').click();
  await page.waitForSelector('#qty');
  await addEntry('Ray-Ban', 'Homme', 'Médical', 12);
  await addEntry('Dior', 'Femme', 'Solaire', 8);
  await addEntry('Gucci', 'Unisexe', 'Médical', 5);
  await addEntry('Ray-Ban', 'Femme', 'Solaire', 6);
  assert.equal(await page.locator('table.entries tbody tr').count(), 4);
  assert.equal(await num('#loc-total'), 31);
});

await step('13. Quantités invalides refusées (-3, 2.5, abc, vide)', async () => {
  for (const bad of ['-3', '2.5', 'abc', '']) {
    await page.selectOption('#brand', { label: 'Dior' });
    await page.fill('#qty', bad);
    await page.click('form.entry-form button[type=submit]');
    assert.match(await page.locator('dialog').textContent(), /nombre entier/);
    await okDialog();
  }
  assert.equal(await num('#loc-total'), 31);
});

await step('13. Ligne incomplète refusée (pas de marque)', async () => {
  await page.selectOption('#brand', '');
  await page.fill('#qty', '3');
  await page.click('form.entry-form button[type=submit]');
  assert.match(await page.locator('dialog').textContent(), /Choisissez une marque/);
  await okDialog();
  await page.fill('#qty', '');
});

await step('Même classification dans le même emplacement : proposition de fusion', async () => {
  await addEntry('Ray-Ban', 'Homme', 'Médical', 2);
  assert.match(await page.locator('dialog').textContent(), /passera à 14/);
  await okDialog();
  await page.waitForTimeout(150);
  assert.equal(await page.locator('table.entries tbody tr').count(), 4);
  assert.equal(await num('#loc-total'), 33);
});

await step('Modifier et supprimer une ligne avant de terminer', async () => {
  await page.locator('table.entries tbody tr', { hasText: 'Gucci' }).locator('button[aria-label=Modifier]').click();
  await page.fill('#qty', '7');
  await page.click('form.entry-form button[type=submit]');
  await page.waitForTimeout(150);
  assert.equal(await num('#loc-total'), 35);
  await page.locator('table.entries tbody tr', { hasText: 'Gucci' }).locator('button[aria-label=Supprimer]').click();
  await okDialog();
  await page.waitForTimeout(150);
  assert.equal(await num('#loc-total'), 28);
  await addEntry('Gucci', 'Unisexe', 'Médical', 5);
  assert.equal(await num('#loc-total'), 33);
});

await step('Terminer la zone avec une saisie non ajoutée : avertissement', async () => {
  await page.fill('#qty', '9');
  await page.click('#finish');
  assert.match(await page.locator('dialog').textContent(), /non ajoutée/);
  await page.locator('dialog .btn', { hasText: 'Annuler' }).click();
  await page.fill('#qty', '');
});

await step('« Terminer et enregistrer la zone » → E1 terminé, retour au tableau', async () => {
  await page.click('#finish');
  await page.waitForSelector('.tiles');
  assert.equal(await page.locator('.tile.completed').count(), 1);
  assert.match(await tile('E1').textContent(), /33/);
});

await step('2. Emplacement vide : confirmation explicite requise', async () => {
  await tile('D1-S1').click();
  await page.waitForSelector('#finish');
  await page.click('#finish');
  assert.match(await page.locator('dialog').textContent(), /zéro lunette/);
  await okDialog();
  await page.waitForSelector('.tiles');
  assert.ok(await tile('D1-S1').evaluate((e) => e.classList.contains('completed')));
});

await step('4/5. Même marque et classification dans E2 : les totaux s’additionnent', async () => {
  await tile('E2').click();
  await page.waitForSelector('#qty');
  await addEntry('Ray-Ban', 'Homme', 'Médical', 3);
  await addEntry('Dior', 'Enfant', 'Médical', 4);
  await page.click('#finish');
  await page.waitForSelector('.tiles');
  // E3 seulement en cours
  await tile('E3').click();
  await page.waitForSelector('#qty');
  await addEntry('Ray-Ban', 'Homme', 'Médical', 100);
  await page.goto(URL + '#/count');
  await page.waitForSelector('.tiles');
  assert.ok(await tile('E3').evaluate((e) => e.classList.contains('in_progress')));
});

async function calc(brand, target, type) {
  await page.goto(URL + '#/calc');
  await page.waitForSelector('#calc-total');
  await page.selectOption('#f-brand', brand === 'all' ? 'all' : { label: brand });
  await page.selectOption('#f-target', target);
  await page.selectOption('#f-type', type);
  return num('#calc-total');
}

await step('6/7. Calculatrice : filtres et exclusion des emplacements non terminés', async () => {
  assert.equal(await calc('all', 'all', 'all'), 33 + 7);
  assert.equal(await calc('all', 'all', 'Médical'), 14 + 5 + 3 + 4);
  assert.equal(await calc('Ray-Ban', 'all', 'all'), 14 + 6 + 3);
  assert.equal(await calc('Ray-Ban', 'Homme', 'Médical'), 17); // E3 (100, en cours) exclu
  assert.equal(await calc('Dior', 'Enfant', 'Médical'), 4);
  assert.equal(await calc('Gucci', 'Enfant', 'Solaire'), 0);
  assert.match(await page.locator('#calc-basis').textContent(), /3 emplacement\(s\) terminé\(s\) sur 28/);
});

await step('3. Rouvrir E1 : retiré des totaux, corrigé, puis de nouveau inclus', async () => {
  await page.goto(URL + '#/count');
  await tile('E1').click();
  await page.click('text=Rouvrir pour corriger');
  await okDialog();
  await page.waitForSelector('#qty');
  assert.equal(await calc('all', 'all', 'all'), 7);
  await page.goto(URL + '#/count');
  await tile('E1').click();
  await page.waitForSelector('#qty');
  await page.locator('table.entries tbody tr', { hasText: 'Dior' }).locator('button[aria-label=Modifier]').click();
  await page.fill('#qty', '10');
  await page.click('form.entry-form button[type=submit]');
  await page.waitForTimeout(150);
  await page.click('#finish');
  await page.waitForSelector('.tiles');
  assert.equal(await calc('all', 'all', 'all'), 35 + 7);
});

await step('8. Fermer et rouvrir l’application : les données sont conservées', async () => {
  await page.close();
  const p2 = await ctx.newPage();
  await p2.goto(URL + '#/');
  await p2.waitForSelector('#home-total');
  assert.equal(Number((await p2.locator('#home-total').textContent()).replace(/\D/g, '')), 42);
  assert.match(await p2.textContent('main'), /3 sur 28/);
  globalThis.page2 = p2;
});

const p = globalThis.page2;
await step('Emplacement avec des lignes en cours : suppression refusée ; ajout d’emplacement → inventaire en cours', async () => {
  await p.goto(URL + '#/settings/locations');
  await p.waitForSelector('#add-location');
  await p.locator('.list-row', { hasText: 'E3' }).locator('text=Supprimer').click();
  await p.locator('dialog .btn.danger').click();
  assert.match(await p.locator('dialog').textContent(), /Supprimez d’abord ces lignes/);
  await p.locator('dialog .btn.primary').click();
  await p.click('#add-location');
  const inputs = p.locator('dialog input');
  await inputs.nth(0).fill('V1');
  await inputs.nth(1).fill('Vitrine');
  await inputs.nth(2).fill('abc');
  await p.locator('dialog button[type=submit]').click();
  assert.match(await p.locator('dialog').textContent(), /nombre entier/);
  await p.locator('dialog .btn.primary').click();
  await p.click('#add-location');
  await p.locator('dialog input').nth(0).fill('V1');
  await p.locator('dialog input').nth(1).fill('Vitrine');
  await p.locator('dialog input').nth(2).fill('12');
  await p.locator('dialog button[type=submit]').click();
  await p.waitForTimeout(200);
  await p.goto(URL + '#/count');
  await p.waitForSelector('.tiles');
  assert.equal(await p.locator('.tile').count(), 29);
});

await step('12. Nouvel inventaire : l’ancien est clôturé (incomplet) et reste dans l’historique', async () => {
  await p.goto(URL + '#/new');
  await p.click('#new-close-first');
  await p.waitForSelector('#close-page');
  assert.match(await p.textContent('#close-page'), /INCOMPLET/);
  await p.click('#close-confirm');
  await p.waitForSelector('#ses-title');
  await p.fill('#ses-title', 'Inventaire B');
  await p.click('form button[type=submit]');
  await p.waitForSelector('.tiles');
  assert.equal(await p.locator('.tile.pending').count(), 29);
  await p.goto(URL + '#/history');
  await p.waitForSelector('.session-row');
  const txt = await p.textContent('main');
  assert.match(txt, /Inventaire A/); assert.match(txt, /Inventaire B/); assert.match(txt, /incomplet/);
  await p.locator('.session-row', { hasText: 'Inventaire A' }).click();
  await p.waitForSelector('.big-total');
  assert.match(await p.textContent('main'), /42/);
  assert.match(await p.textContent('main'), /lecture seule/);
});

await step('Marque utilisée : archivée, pas supprimée ; l’historique garde le nom', async () => {
  await p.goto(URL + '#/settings/brands');
  await p.waitForSelector('#new-brand');
  await p.locator('.list-row', { hasText: 'Gucci' }).locator('text=Supprimer').click();
  await p.locator('dialog .btn.danger').click();
  await p.waitForTimeout(200);
  assert.match(await p.locator('.list-row', { hasText: 'Gucci' }).textContent(), /archivée/);
  await p.goto(URL + '#/history');
  await p.locator('.session-row', { hasText: 'Inventaire A' }).click();
  await p.waitForSelector('.big-total');
  assert.match(await p.textContent('main'), /Gucci/);
});

await step('Disposition du magasin choisie au démarrage : 2 zones, 2 tiroirs × 3 sections', async () => {
  await p.goto(URL + '#/new');
  await p.click('#new-close-first');
  await p.waitForSelector('#close-page');
  assert.match(await p.textContent('#close-page'), /INCOMPLET/);
  await p.click('#close-confirm');
  await p.waitForSelector('#ses-title');
  await p.waitForSelector('#lay-zones');
  assert.equal(await p.inputValue('#lay-zones'), '4');
  assert.equal(await p.inputValue('#lay-drawers'), '6');
  assert.equal(await p.inputValue('#lay-sections'), '4');
  assert.match(await p.textContent('#lay-preview'), /29 emplacement/);   // 28 + V1
  await p.fill('#lay-sections', '0');
  assert.match(await p.textContent('#lay-preview'), /sections par tiroir/);
  await p.click('form button[type=submit]');
  assert.match(await p.locator('dialog').textContent(), /sections par tiroir/);
  await p.locator('dialog .btn.primary').click();
  await p.fill('#lay-zones', '2');
  await p.fill('#lay-drawers', '2');
  await p.fill('#lay-sections', '3');
  assert.match(await p.textContent('#lay-preview'), /9 emplacement\(s\) à compter : E1–E2 · D1–D2 × S1–S3 \+ 1 autre\(s\) \(V1\)/);
  await p.fill('#ses-title', 'Inventaire C');
  await p.click('form button[type=submit]');
  await p.waitForSelector('.tiles');
  const codes = await p.locator('.tile').evaluateAll((els) => els.map((e) => e.dataset.code));
  assert.deepEqual(codes, ['E1', 'E2', 'D1-S1', 'D1-S2', 'D1-S3', 'D2-S1', 'D2-S2', 'D2-S3', 'V1']);
});

await step('Après réduction : les anciens inventaires gardent leurs emplacements et totaux', async () => {
  await p.goto(URL + '#/history');
  await p.locator('.session-row', { hasText: 'Inventaire A' }).click();
  await p.waitForSelector('.big-total');
  const txt = await p.textContent('main');
  assert.match(txt, /42/);
  assert.match(txt, /E3/);        // E3 (archivé) figure toujours dans le rapport de A
  assert.match(txt, /3 sur 29 emplacements terminés/);   // V1 a été ajouté pendant l’inventaire A
  assert.match(txt, /D3-S1/);     // tiroir D3 retiré de la disposition, mais conservé dans l’historique
  await p.goto(URL + '#/new');
  await p.click('#new-close-first');
  await p.click('#close-confirm');
  await p.waitForSelector('#lay-zones');
  assert.equal(await p.inputValue('#lay-zones'), '2');
  assert.equal(await p.inputValue('#lay-sections'), '3');
});

if (p) await p.screenshot({ path: process.env.SHOT || '/tmp/claude-0/s/800480717216/scratchpad/history.png', fullPage: true });
await browser.close();
for (const r of results) console.log(r.join(' | '));
if (errors.length) console.log('ERREURS NAVIGATEUR:', errors);
const failed = results.filter((r) => r[0] === 'FAIL').length;
console.log(failed ? `${failed} échec(s)` : 'Tous les tests passent');
process.exit(failed ? 1 : 0);
