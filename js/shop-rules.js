// Règles pures de la gestion du magasin : argent, stock, stock de départ, commandes, paiements.
// Aucune dépendance au navigateur : testées dans tests/shop.test.mjs.

// ---------------------------------------------------------------- argent
// Les montants sont enregistrés en MILLIMES (nombre entier) : 125,5 DT = 125500.
// L'affichage et la saisie utilisent 1 décimale (choix du magasin). Aucun calcul en virgule flottante.
export const MILLIMES = 1000;
export const MONEY_DECIMALS = 1;
export const MAX_AMOUNT = 100_000_000 * MILLIMES; // 100 millions de DT

/** "125,5" / "125.5" / "125" / " 1 250,5 " → 125500 ; null si incorrect ou plus de 1 décimale. */
export function parseMoney(text) {
  const t = String(text ?? '').replace(/[\s\u00a0\u202f]/g, '').replace(/DT$/i, '').replace(',', '.');
  if (!/^\d+(\.\d{0,1})?$/.test(t)) return null;
  const [int, dec = ''] = t.split('.');
  const v = Number(int) * MILLIMES + Number((dec + '000').slice(0, 3));
  return Number.isSafeInteger(v) && v <= MAX_AMOUNT ? v : null;
}

/** 125500 → "125,5 DT" ; -2000 → "-2,0 DT". Arrondi au dixième le plus proche (jamais utilisé pour calculer). */
export function formatMoney(m, { unit = true } = {}) {
  const neg = m < 0;
  const tenths = Math.round(Math.abs(m) / 100);
  const int = Math.floor(tenths / 10).toLocaleString('fr-FR');
  return `${neg ? '-' : ''}${int},${tenths % 10}${unit ? ' DT' : ''}`;
}

export const isMoney = (v) => Number.isSafeInteger(v) && Math.abs(v) <= MAX_AMOUNT;

// ---------------------------------------------------------------- listes fixes
export const CATEGORIES = ['frame_medical', 'sunglasses', 'contact_lens', 'optical_lens', 'accessory'];
/** Type de l'inventaire → catégorie du stock. */
export const TYPE_TO_CATEGORY = { 'Médical': 'frame_medical', 'Solaire': 'sunglasses' };
export const MOVE_REASONS = ['opening', 'purchase', 'sale', 'return', 'loss', 'adjustment', 'split', 'cancel'];
export const ORDER_KINDS = ['direct', 'custom'];
export const ORDER_STATUSES = ['pending', 'preparing', 'ready', 'to_deliver', 'delivered', 'cancelled'];
/** Commandes encore « en attente de travail » (ni livrées ni annulées). */
export const OPEN_ORDER_STATUSES = ['pending', 'preparing', 'ready', 'to_deliver'];
export const PAY_METHODS = ['cash', 'card', 'other'];

// ---------------------------------------------------------------- stock
/** Stock de chaque produit = somme de ses mouvements (jamais un nombre modifié directement). */
export function stockLevels(movements) {
  const m = new Map();
  for (const mv of movements) m.set(mv.productId, (m.get(mv.productId) || 0) + mv.qty);
  return m;
}

/** Identifiant fixe d'un produit « groupe d'inventaire » : le même sur tous les appareils. */
export const groupProductId = (brandId, target, type) => `grp:${brandId}:${target}:${type}`;

/**
 * Stock de départ à partir d'un inventaire clôturé : un produit par marque + cible + type,
 * avec la quantité des emplacements TERMINÉS (comme les totaux de l'inventaire).
 * Les identifiants sont fixes : refaire l'opération (ou la faire sur deux appareils) ne crée pas de doublon.
 * session, entries, progress : données de l'inventaire ; brands : Map id → marque.
 */
export function openingStock({ session, entries, progress, brands, existingProducts = new Map(), now = Date.now() }) {
  if (!session || session.status !== 'closed') throw new Error('L’inventaire doit être clôturé.');
  const done = new Set(progress.filter((p) => p.sessionId === session.id && p.status === 'completed').map((p) => p.locationId));
  const groups = new Map();
  for (const e of entries) {
    if (e.sessionId !== session.id || !done.has(e.locationId) || !session.locationIds.includes(e.locationId)) continue;
    const id = groupProductId(e.brandId, e.target, e.type);
    const g = groups.get(id) || { brandId: e.brandId, target: e.target, type: e.type, qty: 0 };
    g.qty += e.qty;
    groups.set(id, g);
  }
  const products = [], movements = [];
  for (const [id, g] of groups) {
    if (!g.qty) continue;
    if (!existingProducts.has(id)) {
      products.push({
        id, ref: '', brandId: g.brandId, name: brands.get(g.brandId)?.name || '', target: g.target,
        category: TYPE_TO_CATEGORY[g.type] || 'accessory', parentId: null, salePrice: null, purchasePrice: null,
        archived: false, createdAt: now, updatedAt: now,
      });
    }
    movements.push({ id: `open:${session.id}:${id}`, productId: id, qty: g.qty, reason: 'opening', date: session.date, sessionId: session.id, createdAt: now });
  }
  return { products, movements, total: movements.reduce((a, m) => a + m.qty, 0) };
}

/**
 * Répartir un produit « groupe » en références. parts : [{ productId, qty }]. La somme ne peut pas dépasser le stock.
 * Retourne les mouvements (sortie du groupe, entrées des références) liés par splitId.
 */
export function splitMovements({ groupId, available, parts, splitId, date, now = Date.now() }) {
  const sum = parts.reduce((a, p) => a + p.qty, 0);
  if (!parts.length || parts.some((p) => !Number.isSafeInteger(p.qty) || p.qty <= 0)) throw new Error('Quantités incorrectes.');
  if (sum > available) throw new Error(`Le total (${sum}) dépasse le stock du groupe (${available}).`);
  return [
    { id: `${splitId}:out`, productId: groupId, qty: -sum, reason: 'split', splitId, date, createdAt: now },
    ...parts.map((p, i) => ({ id: `${splitId}:in${i}`, productId: p.productId, qty: p.qty, reason: 'split', splitId, date, createdAt: now })),
  ];
}

// ---------------------------------------------------------------- commandes et paiements
export const lineTotal = (l) => l.qty * l.unitPrice;
export const orderTotal = (order) => (order.lines || []).reduce((a, l) => a + lineTotal(l), 0);

/** Payé et reste à payer d'une commande. Les paiements annulés ne comptent pas. */
export function orderBalance(order, payments) {
  const paid = payments.filter((p) => p.orderId === order.id && !p.cancelledAt).reduce((a, p) => a + p.amount, 0);
  const total = order.status === 'cancelled' ? 0 : orderTotal(order);
  return { total, paid, due: total - paid };
}

/**
 * Mouvement de stock d'une ligne vendue : identifiant FIXE tiré de la commande et de la ligne.
 * Enregistrer deux fois (double clic, deux appareils, renvoi) écrit la même ligne : jamais deux sorties.
 */
export const saleMoveId = (orderId, lineId) => `sale:${orderId}:${lineId}`;
export const cancelMoveId = (orderId, lineId) => `cancel:${orderId}:${lineId}`;

/** Une vente directe est-elle possible ? Refusée si le stock ne suffit pas (choix du magasin). */
export function checkDirectSale(lines, levels) {
  const need = new Map();
  for (const l of lines) if (l.productId) need.set(l.productId, (need.get(l.productId) || 0) + l.qty);
  const missing = [];
  for (const [pid, q] of need) { const have = levels.get(pid) || 0; if (have < q) missing.push({ productId: pid, need: q, have }); }
  return missing;
}

/** Prochain numéro de commande « 2026-0001 » à partir des numéros connus sur l'appareil. */
export function nextOrderNumber(existing, year) {
  let max = 0;
  for (const n of existing) {
    const m = /^(\d{4})-(\d{4,})/.exec(n || '');
    if (m && Number(m[1]) === year) max = Math.max(max, Number(m[2]));
  }
  return `${year}-${String(max + 1).padStart(4, '0')}`;
}

/**
 * Numéros affichés. Deux appareils hors ligne peuvent donner le même numéro : la première commande
 * (date de création, puis identifiant) garde le numéro, les suivantes reçoivent -B, -C…
 * Le résultat est le même sur tous les appareils. Retourne Map(id → numéro affiché).
 */
export function displayNumbers(orders) {
  const groups = new Map();
  for (const o of orders) {
    if (!groups.has(o.number)) groups.set(o.number, []);
    groups.get(o.number).push(o);
  }
  const out = new Map();
  for (const [num, list] of groups) {
    list.sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    list.forEach((o, i) => out.set(o.id, i === 0 ? num : `${num}-${String.fromCharCode(65 + Math.min(i, 25))}`));
  }
  return out;
}

// ---------------------------------------------------------------- contrôle des enregistrements
const isStr = (v, max = 500) => typeof v === 'string' && v.length > 0 && v.length < max;
const optStr = (v, max = 2000) => v == null || (typeof v === 'string' && v.length < max);
const isInt = (v) => Number.isSafeInteger(v);
const isTime = (v) => v == null || (typeof v === 'number' && Number.isFinite(v));
const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const optDate = (v) => v == null || v === '' || isDate(v);
const optMoney = (v) => v == null || (isMoney(v) && v >= 0);

/** Vérifie un enregistrement du magasin (reçu du serveur ou lu d'une sauvegarde). */
export function checkShopRecord(kind, d) {
  switch (kind) {
    case 'products':
      return isStr(d.id) && typeof d.ref === 'string' && d.ref.length < 100 && optStr(d.brandId, 500) && optStr(d.name, 200)
        && CATEGORIES.includes(d.category) && optStr(d.target, 100) && optStr(d.parentId, 500)
        && optMoney(d.salePrice) && optMoney(d.purchasePrice) && (d.archived === undefined || typeof d.archived === 'boolean') && isTime(d.createdAt)
        && (d.notFound == null || (typeof d.notFound === 'object' && isInt(d.notFound.qty) && d.notFound.qty >= 0 && optStr(d.notFound.sessionId, 500) && isTime(d.notFound.at)));
    case 'movements':
      return isStr(d.id) && isStr(d.productId) && isInt(d.qty) && d.qty !== 0 && Math.abs(d.qty) <= 999999
        && MOVE_REASONS.includes(d.reason) && optDate(d.date) && optStr(d.orderId, 500) && optStr(d.note) && isTime(d.createdAt)
        && optStr(d.sessionId, 500) && optStr(d.duringSession, 500) && (d.afterCount == null || typeof d.afterCount === 'boolean');
    case 'customers':
      return isStr(d.id) && isStr(d.name, 200) && optStr(d.phone, 40) && optStr(d.address, 500) && optDate(d.birthDate)
        && (d.archived === undefined || typeof d.archived === 'boolean') && isTime(d.createdAt);
    case 'orders':
      return isStr(d.id) && isStr(d.number, 40) && ORDER_KINDS.includes(d.kind) && ORDER_STATUSES.includes(d.status)
        && optStr(d.customerId, 500) && isDate(d.date) && optDate(d.expectedDate) && optStr(d.prescriptionId, 500) && optStr(d.lens, 2000) && optStr(d.note)
        && Array.isArray(d.lines) && d.lines.length <= 100
        && d.lines.every((l) => isStr(l.id) && optStr(l.productId, 500) && optStr(l.label, 300) && isInt(l.qty) && l.qty > 0 && l.qty <= 9999 && isMoney(l.unitPrice) && l.unitPrice >= 0)
        && isTime(d.createdAt);
    case 'glasses':
      return isStr(d.id) && isStr(d.customerId) && optStr(d.brandId, 500) && isStr(d.ref, 300) && isDate(d.date)
        && optStr(d.note, 1000) && optStr(d.orderId, 500) && isTime(d.createdAt);
    case 'tasks':
      return isStr(d.id) && isStr(d.title, 200) && optStr(d.note, 1000) && optDate(d.date) && optStr(d.orderId, 500)
        && typeof d.done === 'boolean' && isTime(d.doneAt) && isTime(d.createdAt);
    case 'payments':
      return isStr(d.id) && isStr(d.orderId) && isMoney(d.amount) && d.amount !== 0 && PAY_METHODS.includes(d.method)
        && isDate(d.date) && isTime(d.cancelledAt) && isTime(d.createdAt);
    case 'prescriptions': {
      const eye = (e) => e && typeof e === 'object' && ['sph', 'cyl', 'add'].every((k) => e[k] == null || (Number.isFinite(e[k]) && Math.abs(e[k]) <= 40))
        && (e.axe == null || (isInt(e.axe) && e.axe >= 0 && e.axe <= 180));
      return isStr(d.id) && isStr(d.customerId) && optStr(d.storeId, 500) && isDate(d.date) && eye(d.od) && eye(d.og)
        && (d.pd == null || (Number.isFinite(d.pd) && d.pd > 0 && d.pd < 100)) && optStr(d.doctor, 200) && optStr(d.notes)
        && (d.history === undefined || (Array.isArray(d.history) && d.history.length <= 100)) && isTime(d.createdAt);
    }
    default:
      return false;
  }
}
