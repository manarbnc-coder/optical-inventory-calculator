import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inventoryPlan, countedGroups, notFoundLeft, pendingInventory, correctionId } from '../js/inventory-stock.js';
import { checkShopRecord } from '../js/shop-rules.js';

const brands = new Map([['rb', { id: 'rb', name: 'Ray-Ban' }], ['gu', { id: 'gu', name: 'Gucci' }]]);
const A = 'grp:rb:Homme:Médical';
const B = 'grp:gu:Femme:Solaire';
const ses = (id, extra = {}) => ({ id, title: id, date: '2026-12-01', status: 'closed', locationIds: ['L1', 'L2', 'L3'], createdAt: 1, ...extra });
const done = (sid, ...locs) => locs.map((l) => ({ sessionId: sid, locationId: l, status: 'completed' }));
const entry = (sid, loc, brandId, target, type, qty) => ({ sessionId: sid, locationId: loc, brandId, target, type, qty });
const stockOf = (movs, pid) => movs.filter((m) => m.productId === pid).reduce((a, m) => a + m.qty, 0);

/** Applique un plan comme le ferait la base : remplace par identifiant, supprime, ajoute. */
function apply(state, plan) {
  const byId = new Map(state.movements.map((m) => [m.id, m]));
  for (const id of plan.remove) byId.delete(id);
  for (const m of plan.put) byId.set(m.id, m);
  const prods = new Map(state.products.map((p) => [p.id, p]));
  for (const p of [...plan.newProducts, ...plan.productUpdates]) prods.set(p.id, p);
  return { movements: [...byId.values()], products: [...prods.values()] };
}

const s1 = ses('s1', { closedAt: 1000 });
const e1 = [entry('s1', 'L1', 'rb', 'Homme', 'Médical', 6), entry('s1', 'L2', 'rb', 'Homme', 'Médical', 4), entry('s1', 'L2', 'gu', 'Femme', 'Solaire', 5),
  entry('s1', 'L3', 'gu', 'Femme', 'Solaire', 99)]; // L3 non terminé : ignoré
const p1 = done('s1', 'L1', 'L2');

test('premier inventaire : le compté devient le stock de départ (emplacements terminés seulement)', () => {
  const plan = inventoryPlan({ session: s1, entries: e1, progress: p1, brands, products: [], movements: [], opening: true, closedAt: 1000, now: 2000 });
  assert.equal(plan.total, 15);
  assert.equal(plan.newProducts.length, 2);
  assert.deepEqual(plan.put.map((m) => [m.id, m.qty, m.reason]).sort(), [[correctionId('s1', A, true), 10, 'opening'], [correctionId('s1', B, true), 5, 'opening']].sort());
  for (const m of plan.put) assert.ok(checkShopRecord('movements', m), 'mouvement valide');
  for (const p of plan.newProducts) assert.ok(checkShopRecord('products', p), 'produit valide');
  const row = plan.rows.find((r) => r.productId === A);
  assert.deepEqual([row.brand, row.counted, row.inStock, row.newStock, row.diff], ['Ray-Ban', 10, 0, 10, 10]);
});

test('clôturer deux fois ne double jamais le stock', () => {
  let st = { movements: [], products: [] };
  for (let i = 0; i < 3; i++) {
    st = apply(st, inventoryPlan({ session: s1, entries: e1, progress: p1, brands, ...st, opening: true, closedAt: 1000, now: 2000 + i }));
  }
  assert.equal(st.movements.length, 2);
  assert.equal(stockOf(st.movements, A), 10);
  assert.equal(stockOf(st.movements, B), 5);
});

test('inventaire suivant : correction = compté − stock, les ventes restent dans l’historique', () => {
  let st = apply({ movements: [], products: [] }, inventoryPlan({ session: s1, entries: e1, progress: p1, brands, products: [], movements: [], opening: true, closedAt: 1000, now: 2000 }));
  st.movements.push({ id: 'v1', productId: A, qty: -3, reason: 'sale', createdAt: 3000 });
  const s2 = ses('s2', { date: '2026-12-20', closedAt: 5000 });
  const e2 = [entry('s2', 'L1', 'rb', 'Homme', 'Médical', 8), entry('s2', 'L1', 'gu', 'Femme', 'Solaire', 5)];
  const plan = inventoryPlan({ session: s2, entries: e2, progress: done('s2', 'L1'), brands, ...st, opening: false, closedAt: 5000, now: 6000 });
  const row = plan.rows.find((r) => r.productId === A);
  assert.deepEqual([row.counted, row.inStock, row.newStock, row.diff], [8, 7, 8, 1]);
  assert.deepEqual(plan.put.map((m) => [m.id, m.qty, m.reason]), [[correctionId('s2', A, false), 1, 'adjustment']]);
  st = apply(st, plan);
  assert.equal(stockOf(st.movements, A), 8);
  assert.ok(st.movements.some((m) => m.id === 'v1'), 'la vente est conservée');
  assert.ok(st.movements.some((m) => m.id === correctionId('s1', A, true)), 'le stock de départ est conservé');
});

test('ventes et entrées pendant l’inventaire : « emplacement déjà compté ? » est pris en compte', () => {
  const base = [{ id: correctionId('s1', A, true), productId: A, qty: 10, reason: 'opening', createdAt: 2000 }];
  const s2 = ses('s2', { closedAt: 9000 });
  const during = [
    { id: 'a', productId: A, qty: -1, reason: 'sale', duringSession: 's2', afterCount: true, createdAt: 5000 }, // comptée puis vendue
    { id: 'b', productId: A, qty: 2, reason: 'purchase', duringSession: 's2', afterCount: true, createdAt: 5100 }, // arrivée après le comptage
    { id: 'c', productId: A, qty: -1, reason: 'sale', duringSession: 's2', afterCount: false, createdAt: 5200 }, // vendue avant d'être comptée
  ];
  const e2 = [entry('s2', 'L1', 'rb', 'Homme', 'Médical', 8)];
  const plan = inventoryPlan({ session: s2, entries: e2, progress: done('s2', 'L1'), brands, products: [], movements: [...base, ...during], opening: false, closedAt: 9000, now: 9500 });
  const st = apply({ movements: [...base, ...during], products: [] }, plan);
  assert.equal(stockOf(st.movements, A), 8 - 1 + 2, 'stock = compté − vendue après comptage + arrivée après comptage');
});

test('réouverture : correction recalculée, ventes faites entre-temps conservées, pas de doublon', () => {
  const base = [{ id: correctionId('s1', A, true), productId: A, qty: 10, reason: 'opening', createdAt: 2000 }];
  const s2 = ses('s2', { closedAt: 5000 });
  const e2 = [entry('s2', 'L1', 'rb', 'Homme', 'Médical', 10)];
  let st = apply({ movements: base, products: [] }, inventoryPlan({ session: s2, entries: e2, progress: done('s2', 'L1'), brands, products: [], movements: base, opening: false, closedAt: 5000, now: 5000 }));
  assert.equal(stockOf(st.movements, A), 10);
  st.movements.push({ id: 'v', productId: A, qty: -3, reason: 'sale', createdAt: 6000 }); // vente après la clôture
  // Réouverture : correction du comptage 10 → 12, puis nouvelle clôture (date de première clôture conservée).
  const e2b = [entry('s2', 'L1', 'rb', 'Homme', 'Médical', 12)];
  const plan = inventoryPlan({ session: { ...s2, status: 'open' }, entries: e2b, progress: done('s2', 'L1'), brands, ...st, opening: false, closedAt: 5000, now: 7000 });
  assert.deepEqual(plan.put.map((m) => [m.id, m.qty]), [[correctionId('s2', A, false), 2]], 'une seule ligne : compté 12 − 10 vus = +2');
  st = apply(st, plan);
  assert.equal(stockOf(st.movements, A), 12 - 3);
});

test('produit non trouvé : le stock est gardé, marqué « non trouvé », la marque baisse avec les ventes', () => {
  const base = [{ id: correctionId('s1', B, true), productId: B, qty: 3, reason: 'opening', createdAt: 2000 }];
  const prodB = { id: B, ref: '', brandId: 'gu', name: 'Gucci', target: 'Femme', category: 'sunglasses', parentId: null, salePrice: null, purchasePrice: null, archived: false, createdAt: 1 };
  const s2 = ses('s2', { closedAt: 5000 });
  const plan = inventoryPlan({ session: s2, entries: [entry('s2', 'L1', 'rb', 'Homme', 'Médical', 4)], progress: done('s2', 'L1'), brands, products: [prodB], movements: base, opening: false, closedAt: 5000, now: 5000 });
  assert.equal(plan.notFound.length, 1);
  assert.equal(plan.notFound[0].missing, 3);
  assert.ok(!plan.put.some((m) => m.productId === B), 'aucune correction : le stock reste 3');
  const upd = plan.productUpdates.find((p) => p.id === B);
  assert.equal(upd.notFound.qty, 3);
  assert.ok(checkShopRecord('products', upd));
  const sale = { id: 'v', productId: B, qty: -1, reason: 'sale', createdAt: 6000 };
  assert.equal(notFoundLeft(upd, [...base, sale], 2), 2);
  assert.equal(notFoundLeft({ ...upd, notFound: null }, [...base, sale], 2), 0, '« Retrouvé » efface la marque');
  // Retrouvé à l'inventaire suivant : la marque disparaît.
  const s3 = ses('s3', { closedAt: 8000 });
  const plan3 = inventoryPlan({ session: s3, entries: [entry('s3', 'L1', 'gu', 'Femme', 'Solaire', 2)], progress: done('s3', 'L1'), brands, products: [upd], movements: [...base, sale], opening: false, closedAt: 8000, now: 8000 });
  assert.equal(plan3.productUpdates.find((p) => p.id === B).notFound, null);
});

test('correction devenue inutile après réouverture : elle est retirée, pas dupliquée', () => {
  const base = [{ id: 'e', productId: A, qty: 5, reason: 'purchase', createdAt: 100 }, { id: correctionId('s2', A, false), productId: A, qty: 2, reason: 'adjustment', createdAt: 5000 }];
  const s2 = ses('s2', { closedAt: 5000 });
  const plan = inventoryPlan({ session: s2, entries: [entry('s2', 'L1', 'rb', 'Homme', 'Médical', 5)], progress: done('s2', 'L1'), brands, products: [], movements: base, opening: false, closedAt: 5000, now: 6000 });
  assert.deepEqual(plan.remove, [correctionId('s2', A, false)]);
  assert.equal(plan.put.length, 0);
});

test('nouveaux champs de mouvement validés ; anciens mouvements toujours valides', () => {
  const m = { id: 'x', productId: A, qty: -1, reason: 'sale', date: '2026-12-01', createdAt: 1 };
  assert.ok(checkShopRecord('movements', m));
  assert.ok(checkShopRecord('movements', { ...m, duringSession: 's2', afterCount: true }));
  assert.ok(!checkShopRecord('movements', { ...m, afterCount: 'oui' }));
});

test('inventaire à reporter dans le stock : le dernier clôturé, s’il n’y est pas déjà', () => {
  const a = ses('a', { date: '2026-01-01' }), b = ses('b', { date: '2026-06-01' }), o = ses('o', { date: '2026-12-01', status: 'open' });
  assert.equal(pendingInventory([a, b, o]).id, 'b');
  assert.equal(pendingInventory([a, { ...b, stockAt: 5 }]), null);
  assert.equal(pendingInventory([a, b], { stockStartedFrom: 'b' }), null);
  assert.equal(pendingInventory([o]), null);
  assert.equal(pendingInventory([a, b], { stockFromSession: 'b' }), null);
  assert.equal(pendingInventory([a, b], {}, new Set(['b'])), null, 'déjà des lignes de stock (ex. après une restauration)');
  assert.equal(countedGroups(s1, e1, p1).get(A).qty, 10);
});

test('rouvrir : seulement le plus récent, clôturé, sans inventaire en cours ni plus récent', async () => {
  const { reopenProblem } = await import('../js/inventory-stock.js');
  const a = ses('a', { date: '2026-01-01' }), b = ses('b', { date: '2026-06-01' });
  assert.equal(reopenProblem([a, b], 'b'), null);
  assert.match(reopenProblem([a, b], 'a'), /plus récent/);
  assert.match(reopenProblem([a, { ...b, status: 'open' }], 'a'), /en cours/);
  assert.match(reopenProblem([{ ...b, status: 'open' }], 'b'), /déjà en cours/);
  assert.match(reopenProblem([a], 'x'), /introuvable/);
  const c = ses('c', { date: '2026-06-01', createdAt: 5 }); // même date, démarré après b
  assert.match(reopenProblem([b, c], 'b'), /plus récent/);
});

test('réouverture puis nouvelle clôture : la date de première clôture garde les ventes intermédiaires hors du comptage', () => {
  // Inventaire 1 = stock de départ 10. Vente de 2 après la clôture. Réouverture : vente de 1 « déjà comptée »,
  // comptage corrigé 10 → 11. Nouvelle clôture (closedAt d'origine).
  const s = ses('s1', { closedAt: 1000, status: 'open', reopens: [3000] });
  const prior = [{ id: correctionId('s1', A, true), productId: A, qty: 10, reason: 'opening', sessionId: 's1', createdAt: 1000 },
    { id: 'v1', productId: A, qty: -2, reason: 'sale', createdAt: 2000 },
    { id: 'v2', productId: A, qty: -1, reason: 'sale', duringSession: 's1', afterCount: true, createdAt: 3500 }];
  const e = [entry('s1', 'L1', 'rb', 'Homme', 'Médical', 11)];
  const plan = inventoryPlan({ session: s, entries: e, progress: done('s1', 'L1'), brands, products: [], movements: prior, opening: true, closedAt: 1000, now: 4000 });
  assert.deepEqual(plan.put.map((m) => [m.id, m.qty]), [[correctionId('s1', A, true), 11]], 'même ligne, recalculée');
  const st = apply({ movements: prior, products: [] }, plan);
  assert.equal(stockOf(st.movements, A), 11 - 2 - 1);
  assert.equal(st.movements.length, 3, 'aucune ligne ajoutée');
});
