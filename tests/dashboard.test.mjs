import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pendingWork, recentActivities, sinceLastInventory, orderDescription } from '../js/dashboard-rules.js';
import { checkShopRecord } from '../js/shop-rules.js';
import { checkRecord, KINDS } from '../js/sync-rules.js';

const order = (id, status, extra = {}) => ({ id, number: `2026-${id}`, kind: 'custom', status, customerId: 'c1', date: '2026-12-01', expectedDate: null, prescriptionId: null, lens: null, note: `Commande ${id}`, lines: [], createdAt: 1, ...extra });
const customers = [{ id: 'c1', name: 'Mme Ben Salah', phone: '22 333 444' }];

test('travail en attente : seules les commandes ni livrées ni annulées, et les tâches non faites', () => {
  const orders = [order('a', 'pending'), order('b', 'preparing'), order('c', 'ready'), order('d', 'to_deliver'), order('e', 'delivered'), order('f', 'cancelled'), { ...order('g', 'delivered'), kind: 'direct' }];
  const tasks = [{ id: 't1', title: 'Appeler', done: false, date: null, createdAt: 2 }, { id: 't2', title: 'Fournisseur', done: true, doneAt: 5, createdAt: 1 }];
  const w = pendingWork({ orders, customers, tasks, today: '2026-12-26' });
  assert.deepEqual(w.orders.map((o) => o.id).sort(), ['a', 'b', 'c', 'd']);
  assert.deepEqual(w.tasks.map((t) => t.id), ['t1']);
  assert.equal(w.total, 5);
  assert.equal(w.orders[0].customer, 'Mme Ben Salah');
});

test('travail en attente : date prévue la plus proche d’abord, retard signalé', () => {
  const orders = [order('a', 'pending', { expectedDate: '2026-12-30' }), order('b', 'pending', { expectedDate: '2026-12-20' }), order('c', 'pending')];
  const tasks = [{ id: 'x', title: 'Sans date', done: false, date: null, createdAt: 1 }, { id: 'y', title: 'Demain', done: false, date: '2026-12-27', createdAt: 2 }];
  const w = pendingWork({ orders, customers, tasks, today: '2026-12-26' });
  assert.deepEqual(w.orders.map((o) => o.id), ['b', 'a', 'c']);
  assert.equal(w.orders[0].late, true);
  assert.equal(w.orders[1].late, false);
  assert.deepEqual(w.tasks.map((t) => t.id), ['y', 'x']);
});

test('description : la remarque, sinon les lignes', () => {
  assert.equal(orderDescription({ note: 'Verres progressifs', lines: [] }), 'Verres progressifs');
  assert.equal(orderDescription({ note: null, lines: [{ label: 'Monture', qty: 1 }, { label: 'Étui', qty: 2 }] }), 'Monture, 2 × Étui');
});

test('activités récentes : 10 au plus, les plus récentes d’abord, inventaire regroupé', () => {
  const products = [{ id: 'grp:rb:Homme:Médical', brandId: 'rb', target: 'Homme' }];
  const brands = new Map([['rb', { id: 'rb', name: 'Ray-Ban' }]]);
  const movements = [];
  for (let i = 0; i < 12; i++) movements.push({ id: `m${i}`, productId: products[0].id, qty: -1, reason: 'sale', createdAt: 100 + i });
  movements.push({ id: 'inv:s1:a', productId: products[0].id, qty: 3, reason: 'adjustment', sessionId: 's1', note: 'Correction d’inventaire', createdAt: 500 });
  movements.push({ id: 'inv:s1:b', productId: products[0].id, qty: -1, reason: 'adjustment', sessionId: 's1', note: 'Correction d’inventaire', createdAt: 501 });
  const sessions = [{ id: 's1', title: 'Déc', status: 'closed', closedAt: 400, reopens: [450], lastClosedAt: 502 }];
  const orders = [order('o1', 'ready', { statusLog: [{ status: 'pending', at: 300 }, { status: 'ready', at: 600 }] })];
  const tasks = [{ id: 't', title: 'Appeler le fournisseur', done: true, doneAt: 700 }];
  const a = recentActivities({ movements, sessions, orders, tasks, products, brands, customers }, 10);
  assert.equal(a.length, 10);
  assert.deepEqual(a.slice(0, 6).map((x) => x.at), [700, 600, 502, 501, 450, 400]);
  assert.match(a[0].text, /Tâche faite : Appeler le fournisseur/);
  assert.match(a[1].text, /Commande 2026-o1 · Mme Ben Salah : Prête/);
  assert.match(a[2].text, /clôturé de nouveau/);
  assert.match(a[3].text, /Stock mis à jour par l’inventaire « Déc »/);
  assert.equal(a.filter((x) => /Stock mis à jour/.test(x.text)).length, 1, 'une seule activité pour les lignes d’un inventaire');
  assert.match(a[6].text, /^Commande 2026-o1 créée/);
  assert.match(a[7].text, /^Vente −1 · Ray-Ban · Homme/);
});

test('depuis le dernier inventaire : entrées, ventes, pertes après la clôture (lignes d’inventaire exclues)', () => {
  const sessions = [{ id: 'old', title: 'Juin', status: 'closed', closedAt: 10 }, { id: 's', title: 'Déc', status: 'closed', closedAt: 100, lastClosedAt: 200 }];
  const movements = [
    { qty: 5, reason: 'purchase', createdAt: 150 }, { qty: 4, reason: 'purchase', createdAt: 250 }, { qty: -2, reason: 'sale', createdAt: 260 },
    { qty: 1, reason: 'cancel', createdAt: 270 }, { qty: -1, reason: 'loss', createdAt: 280 }, { qty: 1, reason: 'return', createdAt: 290 },
    { qty: 7, reason: 'adjustment', sessionId: 's', note: 'Correction d’inventaire', id: 'inv:s:x', createdAt: 300 },
  ];
  const r = sinceLastInventory(sessions, movements);
  assert.equal(r.title, 'Déc');
  assert.deepEqual([r.in, r.sold, r.loss], [5, 1, 1]);
  assert.equal(sinceLastInventory([], movements), null);
});

test('enregistrements : statut « À livrer », tâches, informations du magasin', () => {
  assert.ok(checkShopRecord('orders', order('a', 'to_deliver')));
  assert.ok(!checkShopRecord('orders', order('a', 'perdu')));
  const t = { id: 't1', title: 'Appeler', note: null, date: '2026-12-27', orderId: null, done: false, doneAt: null, createdAt: 1 };
  assert.ok(checkShopRecord('tasks', t));
  assert.ok(!checkShopRecord('tasks', { ...t, title: '' }));
  assert.ok(!checkShopRecord('tasks', { ...t, done: 'oui' }));
  assert.ok(KINDS.includes('tasks'));
  assert.ok(checkRecord({ kind: 'tasks', id: 't1', data: t }));
  const settings = { targets: ['Homme'], types: ['Médical'], shopName: 'Optique', ownerName: 'Manar', shopEmail: 'a@b.tn', shopPhone: '71 000 000', shopAddress: 'Tunis' };
  assert.ok(checkRecord({ kind: 'settings', id: 'settings', data: settings }));
  assert.ok(!checkRecord({ kind: 'settings', id: 'settings', data: { ...settings, ownerName: 5 } }));
});

test('références de lunettes (v1.9) : client et texte obligatoires, date, marque et commande facultatives', () => {
  const g = { id: 'g1', customerId: 'c1', brandId: 'rb', ref: 'RB5154 2000 51', date: '2026-12-27', note: null, orderId: null, createdAt: 1 };
  assert.ok(checkShopRecord('glasses', g));
  assert.ok(checkShopRecord('glasses', { ...g, brandId: null, orderId: 'o1', note: 'progressifs' }));
  assert.ok(!checkShopRecord('glasses', { ...g, ref: '' }));
  assert.ok(!checkShopRecord('glasses', { ...g, customerId: '' }));
  assert.ok(!checkShopRecord('glasses', { ...g, date: '27/12/2026' }));
  assert.ok(KINDS.includes('glasses'));
  assert.ok(checkRecord({ kind: 'glasses', id: 'g1', data: g }));
});
