// Tests navigateur — exports, sauvegarde/restauration, hors ligne, erreurs de stockage.
// Lancer : python3 -m http.server 8765  puis  node tests/e2e-data.mjs
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';
let pw;
try { pw = await import('playwright'); } catch { pw = createRequire(execSync('npm root -g').toString().trim() + '/')('playwright'); }
const { chromium } = pw;

const URL = process.env.APP_URL || 'http://localhost:8765/';
const OUT = 'tests/output';
mkdirSync(OUT, { recursive: true });
// Fichier Excel « réel » (compressé, chaînes partagées) produit par LibreOffice pour tester l'import de marques.
if (!existsSync(`${OUT}/brands.xlsx`)) {
  writeFileSync(`${OUT}/brands.csv`, 'Marque\nTom Ford\nCéline\nPrada\nRay-Ban\n');
  execSync(`soffice --headless --infilter=CSV:44,34,76 --convert-to xlsx --outdir ${OUT} ${OUT}/brands.csv`, { stdio: 'ignore' });
}
const browser = await chromium.launch();
const results = [];
const errors = [];
async function step(name, fn) {
  try { await fn(); results.push(['PASS', name]); } catch (e) { results.push(['FAIL', name, e.message.split('\n')[0]]); }
}
async function newDevice() {
  const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, acceptDownloads: true, serviceWorkers: 'allow' });
  ctx.setDefaultTimeout(8000);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  return { ctx, page };
}
const num = async (page, sel) => Number((await page.locator(sel).textContent()).replace(/\D/g, ''));
const okDialog = (page) => page.locator('dialog .row.end .btn').last().click();
async function saveDownload(page, click, name) {
  await click();
  await page.waitForSelector('#dl-save');            // dialogue « Fichier prêt »
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#dl-save')]);
  const path = `${OUT}/${name || dl.suggestedFilename()}`;
  await dl.saveAs(path);
  return { path, suggested: dl.suggestedFilename() };
}
async function addEntry(page, brand, target, type, qty) {
  await page.selectOption('#brand', { label: brand });
  await page.locator('.segment label', { hasText: new RegExp(`^${target}$`) }).click();
  await page.locator('.segment label', { hasText: new RegExp(`^${type}$`) }).click();
  await page.fill('#qty', String(qty));
  await page.click('form.entry-form button[type=submit]');
  await page.waitForTimeout(150);
}
async function countLocation(page, code, rows) {
  await page.goto(URL + '#/count');
  await page.locator(`.tile[data-code="${code}"]`).click();
  await page.waitForSelector('#finish');
  for (const r of rows) await addEntry(page, ...r);
  await page.click('#finish');
  if (!rows.length) await okDialog(page);
  await page.waitForSelector('.tiles');
}

// ---------------------------------------------------------------- appareil A
const A = await newDevice();
const p = A.page;
await p.goto(URL);

await step('Import de marques depuis un vrai fichier Excel (LibreOffice, compressé)', async () => {
  await p.waitForSelector('#finish-setup');
  await p.locator('input[type=file]').setInputFiles(`${OUT}/brands.xlsx`);
  const txt = await p.locator('dialog').textContent();
  assert.match(txt, /4 nouvelle/);
  assert.match(txt, /Tom Ford/);
  assert.match(txt, /Céline/);
  await okDialog(p);
  await p.waitForTimeout(200);
  await p.fill('#shop-name', 'Optique Démo');
  await p.click('#finish-setup');
  await p.waitForSelector('text=Aucun inventaire en cours');
});

await step('Préparation : inventaire avec 3 emplacements terminés et 1 en cours', async () => {
  await p.goto(URL + '#/new');
  await p.fill('#ses-title', 'Inventaire décembre');
  await p.click('form button[type=submit]');
  await p.waitForSelector('.tiles');
  await countLocation(p, 'E1', [['Ray-Ban', 'Homme', 'Médical', 12], ['Prada', 'Femme', 'Solaire', 8]]);
  await countLocation(p, 'E2', [['Ray-Ban', 'Homme', 'Médical', 3], ['Céline', 'Enfant', 'Médical', 4]]);
  await countLocation(p, 'D1-S1', []);
  await p.goto(URL + '#/count');
  await p.locator('.tile[data-code="E3"]').click();
  await p.waitForSelector('#qty');
  await addEntry(p, 'Tom Ford', 'Unisexe', 'Solaire', 100);
  await p.goto(URL + '#/');
  await p.waitForSelector('#home-total');
  assert.equal(await num(p, '#home-total'), 27);
});

let historyUrl;
await step('10. Export Excel : 6 feuilles, contenu vérifié', async () => {
  await p.goto(URL + '#/history');
  await p.locator('.session-row').first().click();
  await p.waitForSelector('#export-xlsx');
  historyUrl = p.url();
  const { path, suggested } = await saveDownload(p, () => p.click('#export-xlsx'), 'export.xlsx');
  assert.match(suggested, /^inventaire_\d{4}-\d{2}-\d{2}_Inventaire-decembre\.xlsx$/);
  const out = execSync(`python3 -I tests/check_xlsx.py ${path}`).toString();
  writeFileSync(`${OUT}/export-xlsx.txt`, out);
  assert.match(out, /SHEETS=Résumé\|Par marque\|Par cible\|Médical vs Solaire\|Détail par emplacement\|Avancement/);
  assert.match(out, /TOTAL=27/);
  assert.match(out, /RAYBAN=15/);
  assert.match(out, /MEDICAL=19/);
  assert.match(out, /SOLAIRE=8/);
  assert.match(out, /E3_INCLUDED=NON/);
});

await step('10. Export PDF : contenu vérifié', async () => {
  const { path } = await saveDownload(p, () => p.click('#export-pdf'), 'export.pdf');
  const txt = execSync(`pdftotext -layout ${path} -`).toString();
  writeFileSync(`${OUT}/export-pdf.txt`, txt);
  for (const s of ['Optique Démo', 'Inventaire décembre', '27 lunettes', 'INCOMPLET', 'Ray-Ban', 'Céline', 'Emplacements non terminés', 'E3']) {
    assert.ok(txt.includes(s), `PDF should contain "${s}"`);
  }
  assert.doesNotMatch(txt, /Tom Ford/, 'Tom Ford (en cours seulement) ne doit pas figurer dans les marques confirmées');
});

await step('Calculatrice : exporter le résultat filtré en Excel (toutes les informations)', async () => {
  await p.goto(URL + '#/calc');
  await p.waitForSelector('#calc-total');
  await p.selectOption('#f-brand', { label: 'Ray-Ban' });
  await p.selectOption('#f-type', 'Médical');
  assert.equal(await num(p, '#calc-total'), 15);
  await p.click('#calc-export');
  await p.waitForSelector('#dl-save');
  assert.match(await p.textContent('dialog'), /calcul_Ray-Ban-Medical_/);
  await p.locator('dialog .btn', { hasText: 'Annuler' }).click();     // annuler : aucun fichier
  const { path, suggested } = await saveDownload(p, () => p.click('#calc-export'), 'calc-export.xlsx');
  assert.match(suggested, /^calcul_Ray-Ban-Medical_\d{4}-\d{2}-\d{2}-\d{2}-\d{2}\.xlsx$/);
  const out = execSync(`python3 -I tests/check_calc_xlsx.py ${path}`).toString();
  writeFileSync(`${OUT}/calc-export.txt`, out);
  for (const s of ['SHEETS=Résultat|Par marque|Par cible|Par type|Par emplacement|Lignes détaillées|Non inclus',
    'MARQUE=Ray-Ban', 'TYPE=Médical', 'CIBLE=Toutes les cibles', 'TOTAL=15', 'LIGNES=E1:12,E2:3', 'LIGNES_SOMME=15', 'NON_INCLUS_E3=100']) {
    assert.ok(out.includes(s), `missing ${s} in\n${out}`);
  }
});

await step('11. Sauvegarde simple et sauvegarde chiffrée téléchargées', async () => {
  await p.goto(URL + '#/settings');
  await p.waitForSelector('#backup-plain');
  const plain = await saveDownload(p, () => p.click('#backup-plain'), 'backup.json');
  const j = JSON.parse(readFileSync(plain.path, 'utf8'));
  assert.equal(j.format, 'optical-inventory-backup');
  assert.equal(j.data.entries.length, 5);
  await p.click('#backup-enc');
  await p.fill('#pw1', 'court');
  await p.fill('#pw2', 'court');
  await p.locator('dialog button[type=submit]').click();
  assert.match(await p.locator('dialog .error-text').textContent(), /8 caractères/);
  await p.fill('#pw1', 'MotDePasse-2026');
  await p.fill('#pw2', 'MotDePasse-2026');
  const enc = await saveDownload(p, () => p.locator('dialog button[type=submit]').click(), 'backup-enc.json');
  const raw = readFileSync(enc.path, 'utf8');
  assert.ok(!raw.includes('Ray-Ban') && !raw.includes('Optique'), 'encrypted backup must not contain readable data');
  assert.equal(JSON.parse(raw).format, 'optical-inventory-backup-encrypted');
  assert.match(await p.textContent('#last-backup'), /Dernière sauvegarde/);
});

await step('9. Hors ligne : l’application se recharge et fonctionne sans Internet', async () => {
  await p.evaluate(() => navigator.serviceWorker.ready);
  await p.reload();
  await p.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await A.ctx.setOffline(true);
  await p.goto(URL + '#/count');
  await p.reload();
  await p.waitForSelector('.tiles');
  await p.locator('.tile[data-code="E4"]').click();
  await p.waitForSelector('#qty');
  await addEntry(p, 'Prada', 'Unisexe', 'Médical', 2);
  await p.click('#finish');
  await p.waitForSelector('.tiles');
  await p.goto(URL + '#/calc');
  await p.waitForSelector('#calc-total');
  assert.equal(await num(p, '#calc-total'), 29);
  await p.goto(URL + '#/history');
  await p.locator('.session-row').first().click();
  await saveDownload(p, () => p.click('#export-pdf'), 'offline.pdf');
  await A.ctx.setOffline(false);
});

await step('14. Erreur de stockage : message clair, rien n’est enregistré à moitié', async () => {
  await p.goto(URL + '#/count');
  await p.locator('.tile[data-code="E3"]').click();
  await p.waitForSelector('#qty');
  const before = await num(p, '#loc-total');
  await p.evaluate(() => {
    const orig = IDBObjectStore.prototype.put;
    window.__restorePut = () => { IDBObjectStore.prototype.put = orig; };
    IDBObjectStore.prototype.put = function () { throw new DOMException('Quota exceeded', 'QuotaExceededError'); };
  });
  await addEntry(p, 'Prada', 'Homme', 'Solaire', 7);
  assert.ok(await p.locator('#banner').isVisible());
  assert.match(await p.textContent('#banner'), /n’a PAS été enregistrée/);
  assert.match(await p.textContent('#banner'), /stockage de l’appareil est plein/);
  await p.evaluate(() => window.__restorePut());
  await p.reload();
  await p.waitForSelector('#loc-total');
  assert.equal(await num(p, '#loc-total'), before);
});

await step('14. Restauration échouée : fichier corrompu ou modifié refusé, données intactes', async () => {
  writeFileSync(`${OUT}/corrupt.json`, '{"format":"optical-inventory-backup", oops');
  const j = JSON.parse(readFileSync(`${OUT}/backup.json`, 'utf8'));
  j.data.entries[0].qty = 5000;
  writeFileSync(`${OUT}/tampered.json`, JSON.stringify(j));
  for (const [f, re] of [['corrupt.json', /illisible/], ['tampered.json', /empreinte/], ['export.pdf', /pas une sauvegarde valide/]]) {
    await p.goto(URL + '#/settings');
    await p.waitForSelector('#restore-file', { state: 'attached' });
    await p.setInputFiles('#restore-file', `${OUT}/${f}`);
    assert.match(await p.locator('dialog').textContent(), re);
    await okDialog(p);
  }
  await p.goto(URL + '#/calc');
  await p.waitForSelector('#calc-total');
  assert.equal(await num(p, '#calc-total'), 29);
});

await step('12. Clôture puis nouvel inventaire : l’historique reste complet', async () => {
  await p.goto(URL + '#/new');
  await p.click('#new-close-first');
  await p.waitForSelector('#close-page');
  await p.click('#close-confirm');
  await p.waitForSelector('#ses-title');
  await p.fill('#ses-title', 'Inventaire janvier');
  await p.click('form button[type=submit]');
  await p.waitForSelector('.tiles');
  await p.goto(URL + '#/history');
  await p.waitForSelector('.session-row');
  assert.equal(await p.locator('.session-row').count(), 2);
});

// ---------------------------------------------------------------- appareil B (transfert)
const B = await newDevice();
const q = B.page;
await step('11. Transfert vers un autre appareil : restauration chiffrée (mauvais puis bon mot de passe)', async () => {
  await q.goto(URL + '#/settings');
  await q.waitForSelector('#restore-file', { state: 'attached' });
  await q.setInputFiles('#restore-file', `${OUT}/backup-enc.json`);
  await q.fill('#pw1', 'mauvais-mot-de-passe');
  await q.locator('dialog button[type=submit]').click();
  assert.match(await q.locator('dialog').textContent(), /mot de passe incorrect/);
  await okDialog(q);
  await q.setInputFiles('#restore-file', `${OUT}/backup-enc.json`);
  await q.fill('#pw1', 'MotDePasse-2026');
  await q.locator('dialog button[type=submit]').click();
  assert.match(await q.locator('dialog').textContent(), /5 ligne\(s\)/);
  await okDialog(q);   // appareil vide : simple confirmation
  await q.waitForSelector('#home-total');
  assert.equal(await num(q, '#home-total'), 27);
  assert.match(await q.textContent('main'), /Optique Démo/);
});

await step('Restauration sur un appareil qui a déjà des données : taper REMPLACER + sauvegarde de sécurité', async () => {
  await q.goto(URL + '#/settings');
  await q.waitForSelector('#restore-file', { state: 'attached' });
  await q.setInputFiles('#restore-file', `${OUT}/backup.json`);
  await q.locator('dialog button[type=submit]').click();   // mot vide : refusé, le dialogue reste ouvert
  assert.ok(await q.locator('dialog').isVisible());
  await q.fill('#confirm-word', 'remplacer');
  const safety = await saveDownload(q, () => q.locator('dialog button[type=submit]').click(), 'safety.json');
  assert.match(safety.suggested, /^sauvegarde-avant-restauration_/);
  await q.waitForSelector('#home-total');
  assert.equal(await num(q, '#home-total'), 27);
});

await browser.close();
for (const r of results) console.log(r.join(' | '));
if (errors.length) console.log('ERREURS NAVIGATEUR:', errors);
const failed = results.filter((r) => r[0] === 'FAIL').length;
console.log(failed ? `${failed} échec(s)` : 'Tous les tests passent');
process.exit(failed ? 1 : 0);
