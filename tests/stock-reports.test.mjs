// Flux des produits : quantités vérifiées à la main.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStockReport, stockMatrix, flowKind, stockReportToXlsx, stockReportToPdf } from '../js/stock-reports.js';
import { periodRange } from '../js/shop-reports.js';

const products = [
  { id: 'gH', ref: '', brandId: 'b1', target: 'Homme', category: 'frame_medical' },
  { id: 'gF', ref: '', brandId: 'b1', target: 'Femme', category: 'sunglasses' },
  { id: 'r1', ref: 'RB5154', brandId: 'b1', target: 'Homme', category: 'frame_medical', parentId: 'gH' },
];
const brands = new Map([['b1', { id: 'b1', name: 'Ray-Ban' }]]);
const M = (id, productId, qty, reason, date) => ({ id, productId, qty, reason, date, createdAt: 1 });
const movements = [
  M('o1', 'gH', 10, 'opening', '2026-11-20'),
  M('o2', 'gF', 6, 'opening', '2026-11-20'),
  M('s1', 'gH', -4, 'split', '2026-12-01'), M('s2', 'r1', 4, 'split', '2026-12-01'),   // interne : total inchangé
  M('p1', 'r1', 5, 'purchase', '2026-12-02'),
  M('v1', 'r1', -2, 'sale', '2026-12-03'),
  M('v2', 'gF', -1, 'sale', '2026-12-03'),
  M('c1', 'gF', 1, 'cancel', '2026-12-04'),      // vente annulée : ventes nettes −1
  M('l1', 'gH', -1, 'loss', '2026-12-05'),
  M('a1', 'gF', 2, 'adjustment', '2026-12-06'),
  M('a2', 'gH', -1, 'adjustment', '2026-12-06'),
  M('rt', 'r1', 1, 'return', '2026-12-07'),
  M('x1', 'gF', -3, 'sale', '2027-01-02'),
];
const data = { products, movements, brands, targets: ['Homme', 'Femme', 'Enfant', 'Unisexe'] };

test('classement des mouvements', () => {
  assert.deepEqual(['purchase', 'return', 'sale', 'cancel', 'loss', 'adjustment', 'opening', 'split'].map((r) => flowKind({ reason: r })),
    ['in', 'in', 'sold', 'sold', 'loss', 'adjust', 'opening', 'internal']);
});

test('décembre : début 16, entrées 6, vendues 2, pertes 1, ajustements +1, fin 20 (équation juste)', () => {
  const r = buildStockReport(data, periodRange('month', '2026-12'));
  assert.deepEqual([r.startStock, r.opening, r.in, r.sold, r.loss, r.adjust, r.endStock], [16, 0, 6, 2, 1, 1, 20]);
  assert.equal(r.startStock + r.opening + r.in - r.sold - r.loss + r.adjust, r.endStock);
});

test('par type et par cible, stock à la fin', () => {
  const r = buildStockReport(data, periodRange('month', '2026-12'));
  const cat = Object.fromEntries(r.byCat.map((x) => [x.key, [x.in, x.sold, x.loss, x.adjust, x.stock]]));
  assert.deepEqual(cat.frame_medical, [6, 2, 1, -1, 12]);   // gH 10−4−1−1 = 4 ; r1 4+5−2+1 = 8
  assert.deepEqual(cat.sunglasses, [0, 0, 0, 2, 8]);        // 6 −1 +1 +2
  const tg = Object.fromEntries(r.byTarget.map((x) => [x.key, x.stock]));
  assert.deepEqual(tg, { Homme: 12, Femme: 8 });
  assert.deepEqual(r.topSold.map((x) => [x.name, x.qty]), [['Ray-Ban RB5154', 2]]); // gF : 1 vendue − 1 annulée = 0
});

test('novembre : stock de départ compté à part ; année 2026 : 12 mois', () => {
  const nov = buildStockReport(data, periodRange('month', '2026-11'));
  assert.deepEqual([nov.startStock, nov.opening, nov.endStock], [0, 16, 16]);
  const y = buildStockReport(data, periodRange('year', '2026'));
  assert.equal(y.breakdown.length, 12);
  assert.equal(y.breakdown[11].in, 6);
  assert.equal(y.endStock, 20);
});

test('matrice type × cible maintenant', () => {
  const m = stockMatrix(products, movements);
  assert.equal(m.cells.get('frame_medical|Homme'), 12);
  assert.equal(m.cells.get('sunglasses|Femme'), 5);
  assert.equal(m.total, 17);
});

test('exports Excel et PDF valides', () => {
  const r = buildStockReport({ ...data, shopName: 'Optique Été' }, periodRange('month', '2026-12'));
  const x = stockReportToXlsx(r);
  assert.equal(String.fromCharCode(x[0], x[1]), 'PK');
  const s = new TextDecoder('latin1').decode(stockReportToPdf(r));
  assert.ok(s.startsWith('%PDF-') && s.trimEnd().endsWith('%%EOF') && s.includes('Optique \xC9t\xE9'));
});
