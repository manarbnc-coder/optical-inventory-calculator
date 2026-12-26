import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeXlsx } from '../js/xlsx.js';
import { crc32 } from '../js/zip.js';
import { PdfDoc, toWinAnsi, textWidth } from '../js/pdf.js';
import { buildReport, reportToXlsx, reportToPdf } from '../js/reports.js';
import { makeBackup, parseBackupText, validateBackup, encryptBackup, decryptBackup, BackupError } from '../js/backup.js';
import { writeFileSync, mkdirSync } from 'node:fs';

test('crc32 known value', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')).toString(16), 'cbf43926');
});

test('WinAnsi mapping for French text', () => {
  assert.equal(toWinAnsi('é’—«»\u202F€'), '\xe9\x92\x97\xab\xbb \x80');
  assert.equal(toWinAnsi('中'), '?');
  assert.ok(Math.abs(textWidth('Hello', 10) - 22.78) < 0.01);
});

// Sample data shared with the report tests.
export function sample() {
  const locations = new Map([
    ['l1', { id: 'l1', code: 'E1', group: 'Exposition', order: 0, capacity: 40 }],
    ['l2', { id: 'l2', code: 'E2', group: 'Exposition', order: 1, capacity: 40 }],
    ['l3', { id: 'l3', code: 'D1-S1', group: 'Tiroir D1', order: 2, capacity: 24 }],
  ]);
  const brands = new Map([['b1', { id: 'b1', name: 'Ray-Ban' }], ['b2', { id: 'b2', name: 'Dior' }]]);
  const session = { id: 's1', title: 'Inventaire été', date: '2026-12-16', status: 'open', locationIds: ['l1', 'l2', 'l3'], createdAt: 1 };
  const e = (id, locationId, brandId, target, type, qty) => ({ id, sessionId: 's1', locationId, brandId, target, type, qty, createdAt: 1 });
  const entries = [e('e1', 'l1', 'b1', 'Homme', 'Médical', 12), e('e2', 'l1', 'b2', 'Femme', 'Solaire', 8),
    e('e3', 'l2', 'b1', 'Homme', 'Médical', 3), e('e4', 'l3', 'b2', 'Enfant', 'Médical', 50)];
  const progress = [{ sessionId: 's1', locationId: 'l1', status: 'completed', completedAt: 2 }, { sessionId: 's1', locationId: 'l2', status: 'completed', completedAt: 3 },
    { sessionId: 's1', locationId: 'l3', status: 'in_progress' }];
  const settings = { shopName: 'Optique Test', targets: ['Homme', 'Femme', 'Enfant', 'Unisexe'], types: ['Médical', 'Solaire'] };
  return { data: { session, entries, progress, locations, brands }, settings };
}

test('report model: totals consistent and in-progress excluded', () => {
  const { data, settings } = sample();
  const m = buildReport(data, settings, 0);
  assert.equal(m.total, 23);
  assert.equal(m.brandRows.reduce((a, b) => a + b.total, 0), 23);
  assert.equal(m.targetRows.reduce((a, b) => a + b.total, 0), 23);
  assert.equal(m.typeRows.find((t) => t.name === 'Médical').total, 15);
  assert.equal(m.brandRows.find((b) => b.name === 'Ray-Ban').total, 15);
  assert.equal(m.notCompleted.length, 1);
  assert.equal(m.notCompleted[0].code, 'D1-S1');
  assert.equal(m.detailRows.find((d) => d.code === 'D1-S1').included, false);
  assert.equal(m.complete, false);
});

test('xlsx and pdf are produced', () => {
  const { data, settings } = sample();
  const m = buildReport(data, settings, 0);
  const x = reportToXlsx(m);
  const p = reportToPdf(m);
  assert.equal(String.fromCharCode(x[0], x[1]), 'PK');
  assert.equal(new TextDecoder().decode(p.subarray(0, 8)), '%PDF-1.4');
  mkdirSync('tests/output', { recursive: true });
  writeFileSync('tests/output/sample.xlsx', x);
  writeFileSync('tests/output/sample.pdf', p);
  writeFileSync('tests/output/simple.xlsx', writeXlsx([{ name: 'A', rows: [['Marque'], ['Ray-Ban'], ['<Dior & Co>']] }]));
});

const raw = () => {
  const { data, settings } = sample();
  return { settings, brands: [...data.brands.values()], locations: [...data.locations.values()], sessions: [data.session], progress: data.progress, entries: data.entries };
};

test('backup roundtrip + validation', async () => {
  const text = await makeBackup(raw());
  const parsed = parseBackupText(text);
  assert.equal(parsed.encrypted, false);
  const sum = await validateBackup(parsed.backup);
  assert.equal(sum.entries, 4); assert.equal(sum.qty, 73);
});

test('backup: tampering, bad references and junk are rejected', async () => {
  const obj = JSON.parse(await makeBackup(raw()));
  obj.data.entries[0].qty = 999;
  await assert.rejects(validateBackup(obj), /empreinte/);
  assert.throws(() => parseBackupText('not json'), BackupError);
  assert.throws(() => parseBackupText('{"format":"other"}'), /pas une sauvegarde/);
  const bad = raw(); bad.entries[0].brandId = 'nope';
  await assert.rejects(async () => validateBackup(parseBackupText(await makeBackup(bad)).backup), /ligne/);
  const neg = raw(); neg.entries[0].qty = -1;
  await assert.rejects(async () => validateBackup(parseBackupText(await makeBackup(neg)).backup), /ligne/);
  const two = raw(); two.sessions.push({ ...two.sessions[0], id: 's2' });
  await assert.rejects(async () => validateBackup(parseBackupText(await makeBackup(two)).backup), /plusieurs/);
});

test('encrypted backup: right password works, wrong password fails', async () => {
  const text = await makeBackup(raw());
  const env = await encryptBackup(text, 'correct horse', 100000);
  assert.ok(!env.includes('Ray-Ban'));
  const p = parseBackupText(env);
  assert.equal(p.encrypted, true);
  assert.equal(await decryptBackup(p.envelope, 'correct horse'), text);
  await assert.rejects(decryptBackup(p.envelope, 'wrong password'), /mot de passe incorrect/);
  await assert.rejects(encryptBackup(text, 'short'), /8 caractères/);
});

test('service worker caches every app file and versions match', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const sw = readFileSync('sw.js', 'utf8');
  for (const f of readdirSync('js')) assert.ok(sw.includes(`'./js/${f}'`), `sw.js must cache js/${f}`);
  for (const f of readdirSync('icons')) assert.ok(sw.includes(`'./icons/${f}'`), `sw.js must cache icons/${f}`);
  const { APP_VERSION } = await import('../js/version.js');
  assert.equal(sw.match(/CACHE_VERSION = '([^']+)'/)[1], APP_VERSION);
});

test('calculator export: filtered result, detailed lines add up, pending excluded', async () => {
  const { buildCalcResult, calcResultToXlsx } = await import('../js/reports.js');
  const { data, settings } = sample();
  const all = buildCalcResult(data, settings, { brandId: 'all', target: 'all', type: 'all' }, 0);
  assert.equal(all.total, 23);
  assert.equal(all.lines.reduce((a, l) => a + l.qty, 0), 23);
  assert.equal(all.notIncluded.length, 1);
  assert.equal(all.notIncluded[0].counted, 50);
  const med = buildCalcResult(data, settings, { brandId: 'b1', target: 'all', type: 'Médical' }, 0);
  assert.equal(med.total, 15);
  assert.deepEqual(med.lines.map((l) => [l.code, l.qty]), [['E1', 12], ['E2', 3]]);
  assert.equal(med.filterLabels.brand, 'Ray-Ban');
  for (const list of [med.byBrand, med.byTarget, med.byType, med.byLocation]) assert.equal(list.reduce((a, x) => a + x.qty, 0), 15);
  const { bytes, filename } = calcResultToXlsx(data, settings, { brandId: 'b1', target: 'all', type: 'Médical' }, 0);
  assert.match(filename, /^calcul_Ray-Ban-Medical_1970-01-01-00-00\.xlsx$/);
  writeFileSync('tests/output/calc.xlsx', bytes);
});

test('index.html autorise exactement le serveur de js/config.js (jamais un serveur de test)', async () => {
  const { readFileSync } = await import('node:fs');
  const cfg = readFileSync(new URL('../js/config.js', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const url = (cfg.match(/^export const CLOUD_URL = '([^']*)';/m) || [])[1];
  const csp = (html.match(/connect-src ([^;"]*)/) || [])[1] || '';
  const hosts = csp.split(/\s+/).filter((x) => x && x !== "'self'");
  assert.deepEqual(hosts, url ? [url] : []);
  assert.ok(!/demo-project/.test(cfg + html), 'adresse du faux serveur de test');
});
