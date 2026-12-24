// Rapports des ventes et tableau de bord : calculs vérifiés à la main.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSalesReport, buildDashboard, periodRange, salesReportToXlsx, salesReportToPdf } from '../js/shop-reports.js';

const products = [
  { id: 'p1', ref: 'RB5154', brandId: 'b1', category: 'frame_medical', archived: false },
  { id: 'p2', ref: 'ACU', brandId: null, name: 'Lentilles', category: 'contact_lens', archived: false },
  { id: 'p3', ref: '', brandId: 'b1', target: 'Homme', category: 'sunglasses', archived: true },
];
const brands = new Map([['b1', { id: 'b1', name: 'Ray-Ban' }]]);
const customers = [{ id: 'c1', name: 'Amira', phone: '98123456' }];
const L = (id, productId, qty, unitPrice, label) => ({ id, productId, qty, unitPrice, label });
const orders = [
  // 2026-12-01 : vente directe 2 × 250,0 = 500,0, payée 500
  { id: 'o1', number: '2026-0001', kind: 'direct', status: 'delivered', customerId: null, date: '2026-12-01', lines: [L('l1', 'p1', 2, 250000)], createdAt: 1 },
  // 2026-12-01 : commande 45,5 + verres 380,0 = 425,5 ; acompte 150 le 01, 100 le 05 → reste 175,5
  { id: 'o2', number: '2026-0002', kind: 'custom', status: 'ready', customerId: 'c1', date: '2026-12-01', expectedDate: '2026-12-03', lines: [L('l1', 'p2', 1, 45500), L('l2', null, 1, 380000, 'Verres')], createdAt: 2 },
  // 2026-12-10 : annulée (100,0 payés → à rembourser)
  { id: 'o3', number: '2026-0003', kind: 'direct', status: 'cancelled', customerId: 'c1', date: '2026-12-10', lines: [L('l1', 'p1', 1, 100000)], createdAt: 3 },
  // 2026-11-30 : autre mois, 3 lentilles × 40,0 ; rien payé
  { id: 'o4', number: '2026-0004', kind: 'direct', status: 'delivered', customerId: null, date: '2026-11-30', lines: [L('l1', 'p2', 3, 40000)], createdAt: 4 },
];
const payments = [
  { id: 'y1', orderId: 'o1', amount: 500000, method: 'cash', date: '2026-12-01' },
  { id: 'y2', orderId: 'o2', amount: 150000, method: 'card', date: '2026-12-01' },
  { id: 'y3', orderId: 'o2', amount: 100000, method: 'cash', date: '2026-12-05' },
  { id: 'y4', orderId: 'o2', amount: 999000, method: 'cash', date: '2026-12-05', cancelledAt: 9 },
  { id: 'y5', orderId: 'o3', amount: 100000, method: 'other', date: '2026-12-10' },
];
const data = { orders, payments, products, customers, brands };

test('périodes : jour, mois (fin de mois, février bissextile), année', () => {
  assert.deepEqual([periodRange('month', '2028-02').from, periodRange('month', '2028-02').to], ['2028-02-01', '2028-02-29']);
  assert.equal(periodRange('month', '2026-12').to, '2026-12-31');
  assert.equal(periodRange('year', '2026').from, '2026-01-01');
  assert.throws(() => periodRange('month', '2026-1'));
});

test('rapport du mois : ventes, CA, annulées exclues, paiements selon leur date', () => {
  const r = buildSalesReport(data, periodRange('month', '2026-12'));
  assert.equal(r.count, 2);
  assert.equal(r.total, 925500);                 // 500,0 + 425,5
  assert.equal(r.byKind.direct.total, 500000);
  assert.equal(r.byKind.custom.total, 425500);
  assert.equal(r.cancelled.length, 1);
  assert.equal(r.collected, 850000);             // 500 + 150 + 100 + 100 (annulée payée, reçu réel) ; paiement annulé exclu
  assert.deepEqual(r.byMethod.map((m) => [m.method, m.total]), [['cash', 600000], ['card', 150000], ['other', 100000]]);
  const d1 = r.breakdown.find((b) => b.key === '2026-12-01');
  assert.deepEqual([d1.count, d1.total, d1.collected], [2, 925500, 650000]);
  assert.equal(r.breakdown.length, 31);
});

test('catégories et meilleures ventes ; lignes libres en « Autres »', () => {
  const r = buildSalesReport(data, periodRange('month', '2026-12'));
  const cat = Object.fromEntries(r.categories.map((c) => [c.category, [c.qty, c.total]]));
  assert.deepEqual(cat.frame_medical, [2, 500000]);
  assert.deepEqual(cat.contact_lens, [1, 45500]);
  assert.deepEqual(cat.other, [1, 380000]);
  assert.equal(r.categories.reduce((a, c) => a + c.total, 0), r.total);
  assert.deepEqual(r.bestSellers.map((b) => [b.name, b.qty]), [['Ray-Ban RB5154', 2], ['ACU', 1]]);
});

test('reste à payer (toutes périodes) et à rembourser', () => {
  const r = buildSalesReport(data, periodRange('day', '2026-12-25'));
  assert.equal(r.count, 0);
  assert.deepEqual(r.outstanding.map((o) => [o.number, o.due]), [['2026-0004', 120000], ['2026-0002', 175500]]);
  assert.equal(r.outstandingTotal, 295500);
  assert.deepEqual(r.refunds.map((x) => [x.number, x.due]), [['2026-0003', 100000]]);
});

test('année : 12 mois, novembre et décembre', () => {
  const r = buildSalesReport(data, periodRange('year', '2026'));
  assert.equal(r.breakdown.length, 12);
  assert.equal(r.breakdown[10].total, 120000);
  assert.equal(r.breakdown[11].total, 925500);
  assert.equal(r.total, 1045500);
});

test('tableau de bord : aujourd’hui, mois, commandes prêtes et en retard, pièces (archivés exclus)', () => {
  const levels = new Map([['p1', 4], ['p2', -1], ['p3', 7]]);
  const d = buildDashboard(data, '2026-12-05', levels);
  assert.deepEqual([d.today.count, d.today.total, d.today.collected], [0, 0, 100000]);
  assert.deepEqual([d.month.count, d.month.total], [2, 925500]);
  assert.equal(d.openCounts.ready, 1);
  assert.equal(d.late.length, 0, 'prête : pas en retard');
  const d2 = buildDashboard({ ...data, orders: orders.map((o) => (o.id === 'o2' ? { ...o, status: 'preparing' } : o)) }, '2026-12-05', levels);
  assert.equal(d2.late.length, 1);
  assert.equal(d.pieces, 4);
});

test('exports : Excel (zip) et PDF valides, montants en dinars', () => {
  const r = buildSalesReport({ ...data, shopName: 'Optique Été' }, periodRange('month', '2026-12'));
  const x = salesReportToXlsx(r);
  assert.equal(String.fromCharCode(x[0], x[1]), 'PK');
  const pdf = salesReportToPdf(r);
  const s = new TextDecoder('latin1').decode(pdf);
  assert.ok(s.startsWith('%PDF-') && s.trimEnd().endsWith('%%EOF'));
  assert.ok(s.includes('925,5 DT') && s.includes('Optique \xC9t\xE9'));
});
