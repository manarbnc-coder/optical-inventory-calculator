// Gestion du magasin : argent, stock, stock de départ, répartition, commandes, paiements, sauvegardes.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseMoney, formatMoney, stockLevels, openingStock, groupProductId, splitMovements, orderBalance, orderTotal,
  saleMoveId, checkDirectSale, nextOrderNumber, checkShopRecord,
} from '../js/shop-rules.js';
import { checkRecord } from '../js/sync-rules.js';
import { makeBackup, validateBackup, BACKUP_FORMAT } from '../js/backup.js';

test('money: 1 decimal, exact integers (millimes)', () => {
  assert.equal(parseMoney('125,5'), 125500);
  assert.equal(parseMoney('125.5'), 125500);
  assert.equal(parseMoney(' 1 250,5 DT'), 1250500);
  assert.equal(parseMoney('125'), 125000);
  assert.equal(parseMoney('0,1'), 100);
  for (const bad of ['125,55', '-3', 'abc', '', '1,2,3', '12e3']) assert.equal(parseMoney(bad), null, bad);
  assert.equal(formatMoney(125500).replace(/\s/g, ' '), '125,5 DT');
  assert.equal(formatMoney(1250500).replace(/[\s\u202f]/g, ' '), '1 250,5 DT');
  assert.equal(formatMoney(-2000), '-2,0 DT');
  // 0,1 + 0,2 : exact (un calcul en virgule flottante donnerait 0,30000000000000004)
  assert.equal(parseMoney('0,1') + parseMoney('0,2'), parseMoney('0,3'));
});

const session = { id: 's1', status: 'closed', date: '2026-12-20', locationIds: ['l1', 'l2', 'l3'] };
const progress = [{ sessionId: 's1', locationId: 'l1', status: 'completed' }, { sessionId: 's1', locationId: 'l2', status: 'completed' }, { sessionId: 's1', locationId: 'l3', status: 'in_progress' }];
const E = (id, loc, b, t, ty, q) => ({ id, sessionId: 's1', locationId: loc, brandId: b, target: t, type: ty, qty: q });
const entries = [E('e1', 'l1', 'rb', 'Homme', 'Médical', 12), E('e2', 'l2', 'rb', 'Homme', 'Médical', 3), E('e3', 'l1', 'pr', 'Femme', 'Solaire', 8),
  E('e4', 'l3', 'rb', 'Homme', 'Médical', 100), E('e5', 'l2', 'pr', 'Femme', 'Solaire', 0)];
const brands = new Map([['rb', { name: 'Ray-Ban' }], ['pr', { name: 'Prada' }]]);

test('opening stock = completed locations of the closed inventory, grouped by brand+target+type', () => {
  const r = openingStock({ session, entries, progress, brands, now: 1 });
  assert.equal(r.total, 23, 'l3 (not finished) excluded');
  const lv = stockLevels(r.movements);
  assert.equal(lv.get(groupProductId('rb', 'Homme', 'Médical')), 15);
  assert.equal(lv.get(groupProductId('pr', 'Femme', 'Solaire')), 8);
  const p = r.products.find((x) => x.brandId === 'pr');
  assert.equal(p.category, 'sunglasses'); assert.equal(p.name, 'Prada');
  assert.equal(r.products.find((x) => x.brandId === 'rb').category, 'frame_medical');
  for (const x of r.products) assert.ok(checkShopRecord('products', x));
  for (const x of r.movements) assert.ok(checkShopRecord('movements', x));
});

test('opening stock twice (or on two phones) gives the same ids: no double stock', () => {
  const a = openingStock({ session, entries, progress, brands, now: 1 });
  const b = openingStock({ session, entries, progress, brands, now: 999 });
  assert.deepEqual(a.movements.map((m) => m.id), b.movements.map((m) => m.id));
  const merged = new Map([...a.movements, ...b.movements].map((m) => [m.id, m]));
  assert.equal([...merged.values()].reduce((s, m) => s + m.qty, 0), 23);
  assert.throws(() => openingStock({ session: { ...session, status: 'open' }, entries, progress, brands }), /clôturé/);
  const again = openingStock({ session, entries, progress, brands, existingProducts: new Map(a.products.map((p) => [p.id, p])) });
  assert.equal(again.products.length, 0, 'existing products are not recreated');
});

test('opening stock never changes the inventory data', () => {
  const copy = JSON.stringify({ session, entries, progress });
  openingStock({ session, entries, progress, brands });
  assert.equal(JSON.stringify({ session, entries, progress }), copy);
});

test('split a group into references: totals kept, cannot exceed stock', () => {
  const g = groupProductId('rb', 'Homme', 'Médical');
  const mv = splitMovements({ groupId: g, available: 15, parts: [{ productId: 'RB5154', qty: 4 }, { productId: 'RB2140', qty: 11 }], splitId: 'sp1', date: '2026-12-24' });
  const lv = stockLevels([{ productId: g, qty: 15 }, ...mv]);
  assert.equal(lv.get(g), 0); assert.equal(lv.get('RB5154'), 4); assert.equal(lv.get('RB2140'), 11);
  assert.throws(() => splitMovements({ groupId: g, available: 15, parts: [{ productId: 'x', qty: 16 }], splitId: 's', date: '2026-12-24' }), /dépasse/);
  assert.throws(() => splitMovements({ groupId: g, available: 15, parts: [{ productId: 'x', qty: 0 }], splitId: 's', date: '2026-12-24' }), /incorrectes/);
});

test('direct sale refused when stock is insufficient (same product on two lines counted together)', () => {
  const lv = new Map([['a', 2], ['b', 0]]);
  assert.deepEqual(checkDirectSale([{ productId: 'a', qty: 2 }], lv), []);
  assert.deepEqual(checkDirectSale([{ productId: 'a', qty: 1 }, { productId: 'a', qty: 2 }], lv), [{ productId: 'a', need: 3, have: 2 }]);
  assert.deepEqual(checkDirectSale([{ productId: 'b', qty: 1 }], lv), [{ productId: 'b', need: 1, have: 0 }]);
});

test('sale stock exit has a fixed id: recording twice cannot deduct twice', () => {
  assert.equal(saleMoveId('o1', 'l1'), saleMoveId('o1', 'l1'));
  const moves = new Map();
  for (let i = 0; i < 3; i++) moves.set(saleMoveId('o1', 'l1'), { productId: 'a', qty: -1 });
  assert.equal(stockLevels([{ productId: 'a', qty: 5 }, ...moves.values()]).get('a'), 4);
});

test('orders: total, instalments, cancelled payments and cancelled orders', () => {
  const order = { id: 'o1', status: 'pending', lines: [{ id: 'l1', qty: 1, unitPrice: 250500 }, { id: 'l2', qty: 2, unitPrice: 60000 }] };
  assert.equal(orderTotal(order), 370500);
  const pays = [{ orderId: 'o1', amount: 100000 }, { orderId: 'o1', amount: 50500 }, { orderId: 'o1', amount: 20000, cancelledAt: 5 }, { orderId: 'o2', amount: 999 }];
  assert.deepEqual(orderBalance(order, pays), { total: 370500, paid: 150500, due: 220000 });
  assert.deepEqual(orderBalance({ ...order, status: 'cancelled' }, pays), { total: 0, paid: 150500, due: -150500 }, 'cancelled: money to give back');
});

test('order numbers per year', () => {
  assert.equal(nextOrderNumber([], 2026), '2026-0001');
  assert.equal(nextOrderNumber(['2026-0007', '2025-0040', '2026-0005-B', 'x'], 2026), '2026-0008');
  assert.equal(nextOrderNumber(['2026-0007'], 2027), '2027-0001');
});

test('sync accepts valid shop records and rejects bad ones', () => {
  const c = { id: 'c1', name: 'Amine', phone: '22 333 444', createdAt: 1 };
  assert.ok(checkRecord({ kind: 'customers', id: 'c1', data: c }));
  assert.ok(!checkRecord({ kind: 'customers', id: 'c1', data: { ...c, name: '' } }));
  const o = { id: 'o1', number: '2026-0001', kind: 'custom', status: 'pending', date: '2026-12-24', lines: [{ id: 'l1', label: 'Monture', qty: 1, unitPrice: 100000 }], createdAt: 1 };
  assert.ok(checkRecord({ kind: 'orders', id: 'o1', data: o }));
  assert.ok(!checkRecord({ kind: 'orders', id: 'o1', data: { ...o, status: 'lost' } }));
  assert.ok(!checkRecord({ kind: 'orders', id: 'o1', data: { ...o, lines: [{ id: 'l1', qty: 1, unitPrice: 1.5 }] } }), 'no floating money');
  assert.ok(!checkRecord({ kind: 'payments', id: 'p', data: { id: 'p', orderId: 'o1', amount: 0, method: 'cash', date: '2026-12-24' } }));
  assert.ok(!checkRecord({ kind: 'prescriptions', id: 'r', data: { id: 'r' } }), 'prescriptions are never synced');
});

const inv = { settings: { shopName: 'X', targets: ['Homme'], types: ['Médical'], setupDone: true }, brands: [{ id: 'rb', name: 'Ray-Ban' }], locations: [], sessions: [], progress: [], entries: [] };

test('backups: version 1 files still restore; version 2 holds the shop data', async () => {
  // fichier version 1 (produit par v1.3)
  const v1data = { ...inv };
  const { createHash } = await import('node:crypto');
  const v1 = { format: BACKUP_FORMAT, version: 1, createdAt: 'x', sha256: createHash('sha256').update(JSON.stringify(v1data)).digest('hex'), data: v1data };
  const r1 = await validateBackup(v1);
  assert.equal(r1.version, 1); assert.equal(r1.products, 0);
  // version 2 avec données du magasin
  const shop = {
    customers: [{ id: 'c1', name: 'Amine', createdAt: 1 }],
    products: [{ id: 'p1', ref: 'RB5154', brandId: 'rb', category: 'frame_medical', salePrice: 250500, createdAt: 1 }],
    movements: [{ id: 'm1', productId: 'p1', qty: 3, reason: 'purchase', date: '2026-12-24', createdAt: 1 }],
    orders: [{ id: 'o1', number: '2026-0001', kind: 'direct', status: 'delivered', customerId: 'c1', date: '2026-12-24', lines: [{ id: 'l1', productId: 'p1', qty: 1, unitPrice: 250500 }], createdAt: 1 }],
    payments: [{ id: 'pay1', orderId: 'o1', amount: 250500, method: 'cash', date: '2026-12-24', createdAt: 1 }],
    prescriptions: [{ id: 'rx1', customerId: 'c1', date: '2026-12-01', od: { sph: -1.25, cyl: -0.5, axe: 90 }, og: { sph: -1, cyl: null, axe: null }, pd: 63, createdAt: 1 }],
  };
  const r2 = await validateBackup(JSON.parse(await makeBackup({ ...inv, ...shop })));
  assert.equal(r2.version, 2); assert.equal(r2.orders, 1); assert.equal(r2.prescriptions, 1);
  // incohérences refusées
  const bad = async (patch, re) => assert.rejects(validateBackup(JSON.parse(await makeBackup({ ...inv, ...shop, ...patch }))), re);
  await bad({ payments: [{ ...shop.payments[0], orderId: 'nope' }] }, /paiement sans commande/);
  await bad({ movements: [{ ...shop.movements[0], productId: 'nope' }] }, /mouvement de stock sans produit/);
  await bad({ prescriptions: [{ ...shop.prescriptions[0], od: { sph: 99 } }] }, /ordonnance incorrect/);
  await bad({ orders: [{ ...shop.orders[0], customerId: 'ghost' }] }, /client absent/);
  // un fichier version 1 ne peut pas contenir de données du magasin (fichier modifié)
  const v1x = { ...v1data, customers: [] };
  await assert.rejects(validateBackup({ ...v1, data: v1x, sha256: createHash('sha256').update(JSON.stringify(v1x)).digest('hex') }), /inattendu/);
});

test('numéros identiques (deux appareils hors ligne) : -B pour la plus récente, même résultat partout', async () => {
  const { displayNumbers } = await import('../js/shop-rules.js');
  const orders = [
    { id: 'b', number: '2026-0005', createdAt: 20 },
    { id: 'a', number: '2026-0005', createdAt: 10 },
    { id: 'c', number: '2026-0006', createdAt: 30 },
    { id: 'z', number: '2026-0005', createdAt: 20 },
  ];
  const m = displayNumbers(orders);
  assert.equal(m.get('a'), '2026-0005');
  assert.equal(m.get('b'), '2026-0005-B');
  assert.equal(m.get('z'), '2026-0005-C');
  assert.equal(m.get('c'), '2026-0006');
  assert.deepEqual([...displayNumbers([...orders].reverse())].sort(), [...m].sort());
});
