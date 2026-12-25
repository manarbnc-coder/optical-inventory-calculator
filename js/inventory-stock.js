// Inventaire → stock (règles pures, sans base de données : testables).
//
// Principe : quand un inventaire est clôturé, le stock de chaque produit « marque + cible + type »
// devient la quantité comptée, corrigée des mouvements que le comptage ne voit pas.
//
// Pour chaque produit, UNE seule ligne de correction par inventaire, avec un identifiant fixe :
//   open:<inventaire>:<produit> (premier inventaire = stock de départ) ou inv:<inventaire>:<produit>.
// À chaque clôture (y compris après une réouverture) cette ligne est RECALCULÉE, jamais ajoutée :
// clôturer deux fois, ou sur deux appareils, ne peut pas doubler le stock.
//
// Calcul : correction = compté − (somme des autres mouvements déjà « vus » par le comptage).
// Un mouvement n'est PAS vu par le comptage quand :
//   - il a été saisi pendant cet inventaire, après le comptage de son emplacement (afterCount) ;
//   - ou il a été saisi après la clôture de cet inventaire (hors inventaire).
// Ainsi : stock final = compté + mouvements non vus. Les ventes, entrées, pertes restent dans l'historique.
import { groupProductId, TYPE_TO_CATEGORY } from './shop-rules.js';

export const isGroupId = (id) => typeof id === 'string' && id.startsWith('grp:');
export const correctionId = (sessionId, productId, opening) => `${opening ? 'open' : 'inv'}:${sessionId}:${productId}`;
const ownPrefixes = (sessionId) => [`open:${sessionId}:`, `inv:${sessionId}:`];
/** Inventaires ayant déjà des lignes de stock. */
export const appliedSessions = (movements) => new Set(movements.filter((m) => isInventoryCorrection(m) && m.sessionId).map((m) => m.sessionId));
export const isInventoryCorrection = (m) => typeof m.id === 'string' && (m.id.startsWith('open:') || m.id.startsWith('inv:'));

/** Quantités comptées par marque + cible + type, emplacements TERMINÉS seulement (comme les totaux). */
export function countedGroups(session, entries, progress) {
  const done = new Set(progress.filter((p) => p.sessionId === session.id && p.status === 'completed').map((p) => p.locationId));
  const groups = new Map();
  for (const e of entries) {
    if (e.sessionId !== session.id || !done.has(e.locationId) || !session.locationIds.includes(e.locationId)) continue;
    const id = groupProductId(e.brandId, e.target, e.type);
    const g = groups.get(id) || { brandId: e.brandId, target: e.target, type: e.type, qty: 0 };
    g.qty += e.qty;
    groups.set(id, g);
  }
  return groups;
}

/** Ce mouvement est-il invisible pour le comptage de cet inventaire ? */
export function notSeenByCount(m, session, closedAt) {
  if (m.duringSession === session.id) return m.afterCount === true;
  return typeof m.createdAt === 'number' && m.createdAt > closedAt;
}

/**
 * Plan de mise à jour du stock pour un inventaire. Ne modifie rien : retourne ce qu'il faut écrire.
 * products : tous les produits ; movements : tous les mouvements ; brands : Map id → marque.
 * opening : true si cet inventaire crée le stock de départ.
 * closedAt : date de (première) clôture de l'inventaire.
 */
export function inventoryPlan({ session, entries, progress, brands, products, movements, opening, closedAt, now = Date.now() }) {
  const counted = countedGroups(session, entries, progress);
  const byId = new Map(products.map((p) => [p.id, p]));
  const prefixes = ownPrefixes(session.id);
  const own = new Map(); // produit → mouvements de correction de CET inventaire
  const others = new Map(); // produit → autres mouvements
  for (const m of movements) {
    const mine = prefixes.some((x) => m.id.startsWith(x));
    const map = mine ? own : others;
    if (!map.has(m.productId)) map.set(m.productId, []);
    map.get(m.productId).push(m);
  }
  const sum = (list) => (list || []).reduce((a, m) => a + m.qty, 0);
  const ids = new Set(counted.keys());
  for (const p of products) if (isGroupId(p.id) && sum(others.get(p.id)) + sum(own.get(p.id)) !== 0) ids.add(p.id);
  for (const pid of own.keys()) if (isGroupId(pid)) ids.add(pid);

  const plan = { rows: [], notFound: [], newProducts: [], productUpdates: [], put: [], remove: [], total: 0 };
  for (const pid of ids) {
    const g = counted.get(pid);
    const C = g?.qty || 0;
    const p = byId.get(pid);
    const parts = pid.split(':'); // grp:<marque>:<cible>:<type>
    const brandId = g?.brandId ?? p?.brandId ?? parts[1];
    const target = g?.target ?? p?.target ?? parts[2];
    const type = g?.type ?? parts.slice(3).join(':');
    const list = others.get(pid) || [];
    const unseen = list.filter((m) => notSeenByCount(m, session, closedAt));
    const seen = list.filter((m) => !notSeenByCount(m, session, closedAt));
    const sumSeen = sum(seen), sumUnseen = sum(unseen);
    const stockNow = sumSeen + sumUnseen + sum(own.get(pid));
    const label = { brand: brands.get(brandId)?.name || '(marque inconnue)', target, type };
    const wantId = correctionId(session.id, pid, opening);
    let X = C - sumSeen;
    let mark = null;
    if (C === 0 && X < 0) { mark = { sessionId: session.id, qty: Math.min(-X, sumSeen + sumUnseen), at: now }; X = 0; }
    const newStock = sumSeen + sumUnseen + X;
    for (const m of own.get(pid) || []) if (m.id !== wantId || X === 0) plan.remove.push(m.id);
    if (X !== 0) {
      plan.put.push({
        id: wantId, productId: pid, qty: X, reason: opening ? 'opening' : 'adjustment', date: session.date,
        sessionId: session.id, note: opening ? null : 'Correction d’inventaire', createdAt: now,
      });
    }
    if (!p) {
      plan.newProducts.push({
        id: pid, ref: '', brandId, name: label.brand === '(marque inconnue)' ? '' : label.brand, target,
        category: TYPE_TO_CATEGORY[type] || 'accessory', parentId: null, salePrice: null, purchasePrice: null,
        archived: false, createdAt: now, updatedAt: now,
      });
    } else {
      const hadMark = !!p.notFound;
      if (mark || hadMark || (C > 0 && p.archived)) {
        plan.productUpdates.push({ ...p, notFound: mark, archived: C > 0 ? false : p.archived, updatedAt: now });
      }
    }
    const row = { productId: pid, ...label, counted: C, inStock: stockNow, newStock, diff: newStock - stockNow };
    if (mark) plan.notFound.push({ ...row, missing: mark.qty });
    else plan.rows.push(row);
    plan.total += newStock;
  }
  const order = (a, b) => a.brand.localeCompare(b.brand, 'fr') || String(a.target).localeCompare(String(b.target), 'fr') || String(a.type).localeCompare(String(b.type), 'fr');
  plan.rows.sort(order);
  plan.notFound.sort(order);
  return plan;
}

/**
 * Pièces encore « non trouvées » d'un produit : la marque diminue avec chaque sortie (vente, perte…)
 * saisie après l'inventaire, et ne dépasse jamais le stock. Disparaît avec « Retrouvé ».
 */
export function notFoundLeft(product, moves, stock) {
  const nf = product?.notFound;
  if (!nf || !nf.qty) return 0;
  const out = moves.filter((m) => m.qty < 0 && !isInventoryCorrection(m) && m.createdAt > nf.at).reduce((a, m) => a - m.qty, 0);
  return Math.max(0, Math.min(stock, nf.qty - out));
}

/** Dernier inventaire clôturé qui n'est pas encore passé dans le stock (anciennes versions), ou null.
 * appliedIds : inventaires qui ont déjà des lignes de stock (open:/inv:). */
export function pendingInventory(sessions, settings = {}, appliedIds = new Set()) {
  const closed = sessions.filter((x) => x.status === 'closed')
    .sort((a, b) => b.date.localeCompare(a.date) || (b.closedAt || 0) - (a.closedAt || 0) || b.createdAt - a.createdAt);
  const latest = closed[0];
  if (!latest || latest.stockAt || latest.id === settings.stockStartedFrom || latest.id === settings.stockFromSession || appliedIds.has(latest.id)) return null;
  return latest;
}

/**
 * Peut-on rouvrir cet inventaire ? null si oui, sinon la raison (en clair).
 * Seulement le plus récent, seulement s'il est clôturé, s'il n'y a pas d'inventaire en cours,
 * et si aucun inventaire plus récent n'a été démarré.
 */
export function reopenProblem(sessions, id) {
  const ses = sessions.find((x) => x.id === id);
  if (!ses) return 'Inventaire introuvable.';
  if (ses.status !== 'closed') return 'Cet inventaire est déjà en cours.';
  if (sessions.some((x) => x.status === 'open')) return 'Un inventaire est en cours : clôturez-le avant d’en rouvrir un autre.';
  const newer = sessions.some((x) => x.id !== id && (x.date > ses.date || (x.date === ses.date && x.createdAt > ses.createdAt)));
  if (newer) return 'Un inventaire plus récent a été démarré : celui-ci ne peut plus être rouvert.';
  return null;
}
