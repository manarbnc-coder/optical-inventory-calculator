// Gestion du magasin : produits, stock, clients, ordonnances, ventes, commandes, paiements.
// Toutes les règles qui protègent les données sont ici, pour que l'interface ne puisse pas les contourner.
// Chaque opération se fait en UNE transaction : soit tout est enregistré, soit rien.
import { tx, req } from './db.js';
import { UserError, uid, cleanName } from './store.js';
import {
  CATEGORIES, PAY_METHODS, TYPE_TO_CATEGORY, groupProductId, ORDER_STATUSES, MOVE_REASONS, stockLevels, openingStock, splitMovements,
  orderBalance, orderTotal, displayNumbers, saleMoveId, cancelMoveId, checkDirectSale, nextOrderNumber, checkShopRecord, isMoney,
} from './shop-rules.js';
import { inventoryPlan, pendingInventory, notFoundLeft, appliedSessions, reopenProblem } from './inventory-stock.js';

const getAll = (store, index, key) => req(index ? store.index(index).getAll(key) : store.getAll());
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const text = (v, max, what) => {
  const s = cleanName(v);
  if (s.length > max) throw new UserError(`${what} : ${max} caractères au maximum.`);
  return s;
};
const isoDate = (v) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const must = (kind, rec) => {
  if (!checkShopRecord(kind, rec)) throw new UserError('Données incorrectes : vérifiez les champs saisis.');
  return rec;
};

// ---------------------------------------------------------------- produits et stock
export async function listProducts() {
  return tx(['products', 'movements', 'brands'], 'readonly', async (s) => {
    const [products, movements, brands] = await Promise.all([getAll(s.products), getAll(s.movements), getAll(s.brands)]);
    return { products, levels: stockLevels(movements), brands: new Map(brands.map((b) => [b.id, b])) };
  });
}

export async function getProduct(id) {
  return tx(['products', 'movements', 'brands', 'orders'], 'readonly', async (s) => {
    const p = await req(s.products.get(id));
    if (!p) return null;
    const moves = (await getAll(s.movements, 'product', id)).sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.createdAt - a.createdAt);
    const brand = p.brandId ? await req(s.brands.get(p.brandId)) : null;
    const children = (await getAll(s.products)).filter((x) => x.parentId === id);
    const stock = moves.reduce((a, m) => a + m.qty, 0);
    return { product: p, brand, moves, stock, children, notFound: notFoundLeft(p, moves, stock) };
  });
}

function productFrom(d, base = {}) {
  const now = Date.now();
  if (!CATEGORIES.includes(d.category)) throw new UserError('Choisissez une catégorie.');
  const p = {
    ...base,
    ref: text(d.ref, 60, 'Référence'),
    name: text(d.name, 120, 'Désignation'),
    brandId: d.brandId || null,
    category: d.category,
    target: d.target || base.target || null,
    salePrice: d.salePrice ?? null,
    purchasePrice: d.purchasePrice ?? null,
    archived: !!base.archived,
    updatedAt: now,
  };
  if (!p.ref && !p.name && !p.brandId) throw new UserError('Indiquez au moins une référence, une marque ou une désignation.');
  return p;
}

/** Nouveau produit. Une référence déjà utilisée (même marque) est refusée. */
export async function addProduct(d) {
  return tx(['products', 'brands'], 'readwrite', async (s) => {
    const p = productFrom(d, { id: uid(), parentId: d.parentId || null, createdAt: Date.now() });
    if (p.brandId && !(await req(s.brands.get(p.brandId)))) throw new UserError('Marque introuvable.');
    if (p.ref) {
      const same = (await getAll(s.products)).find((x) => !x.archived && x.ref.toLowerCase() === p.ref.toLowerCase() && (x.brandId || null) === p.brandId);
      if (same) throw new UserError(`La référence « ${p.ref} » existe déjà pour cette marque.`);
    }
    s.products.put(must('products', p));
    return p;
  });
}

export async function updateProduct(id, d) {
  return tx(['products'], 'readwrite', async (s) => {
    const cur = await req(s.products.get(id));
    if (!cur) throw new UserError('Ce produit n’existe plus.');
    const p = productFrom(d, cur);
    if (p.ref) {
      const same = (await getAll(s.products)).find((x) => x.id !== id && !x.archived && x.ref.toLowerCase() === p.ref.toLowerCase() && (x.brandId || null) === p.brandId);
      if (same) throw new UserError(`La référence « ${p.ref} » existe déjà pour cette marque.`);
    }
    s.products.put(must('products', p));
  });
}

/** Un produit n'est jamais supprimé (son historique compte) : il est archivé, et peut être réactivé. */
export async function setProductArchived(id, archived) {
  return tx(['products'], 'readwrite', async (s) => {
    const cur = await req(s.products.get(id));
    if (!cur) throw new UserError('Ce produit n’existe plus.');
    s.products.put({ ...cur, archived, updatedAt: Date.now() });
  });
}

const MANUAL = { purchase: 1, return: 1, sale: -1, loss: -1, adjustment: 0 }; // sale ici = vente simple (sans commande)
/**
 * Entrée ou sortie manuelle. qty > 0. purchase/return ajoutent, sale (vente simple) et loss retirent,
 * adjustment : sign = +1 ou -1. Une sortie ne peut pas rendre le stock négatif.
 */
export async function recordMovement({ productId, reason, qty, sign, date, note, afterCount }) {
  if (!(reason in MANUAL)) throw new UserError('Type de mouvement incorrect.');
  if (!Number.isSafeInteger(qty) || qty <= 0 || qty > 999999) throw new UserError('La quantité doit être un nombre entier supérieur à 0.');
  const dir = MANUAL[reason] || (sign < 0 ? -1 : 1);
  return tx(['products', 'movements', 'sessions'], 'readwrite', async (s) => {
    const p = await req(s.products.get(productId));
    if (!p) throw new UserError('Ce produit n’existe plus.');
    const stock = (await getAll(s.movements, 'product', productId)).reduce((a, m) => a + m.qty, 0);
    if (dir < 0 && qty > stock) throw new UserError(`Stock insuffisant : ${stock} disponible(s).`);
    const mv = { id: uid(), productId, qty: dir * qty, reason, date: isoDate(date) || todayIso(), note: text(note, 300, 'Remarque') || null, createdAt: Date.now() };
    // Pendant un inventaire en cours : on note si l'emplacement de ces lunettes était déjà compté,
    // pour que la clôture calcule le bon stock (voir inventory-stock.js).
    const open = (await getAll(s.sessions)).find((x) => x.status === 'open');
    if (open) {
      if (typeof afterCount !== 'boolean') throw new UserError('Un inventaire est en cours : indiquez si l’emplacement de ces lunettes a déjà été compté.');
      mv.duringSession = open.id;
      mv.afterCount = afterCount;
    }
    s.movements.put(must('movements', mv));
    return mv;
  });
}

/** Inventaire en cours (ou null), pour savoir s'il faut poser la question « déjà compté ? ». */
export async function openInventory() {
  return tx(['sessions'], 'readonly', async (s) => (await getAll(s.sessions)).find((x) => x.status === 'open') || null);
}

/**
 * Produit « marque + cible + type » (comme l'inventaire). Identifiant fixe : s'il existe déjà, il est retourné
 * (réactivé s'il était archivé) au lieu d'en créer un deuxième.
 */
export async function addGroupProduct({ brandId, target, type }) {
  if (!brandId) throw new UserError('Choisissez une marque.');
  if (!target) throw new UserError('Choisissez une cible.');
  if (!type) throw new UserError('Choisissez un type.');
  return tx(['products', 'brands'], 'readwrite', async (s) => {
    const b = await req(s.brands.get(brandId));
    if (!b) throw new UserError('Marque introuvable.');
    const id = groupProductId(brandId, target, type);
    const cur = await req(s.products.get(id));
    if (cur) {
      if (cur.archived) s.products.put({ ...cur, archived: false, updatedAt: Date.now() });
      return { product: cur, existed: true };
    }
    const now = Date.now();
    const p = must('products', {
      id, ref: '', brandId, name: b.name, target, category: TYPE_TO_CATEGORY[type] || 'accessory', parentId: null,
      salePrice: null, purchasePrice: null, archived: false, createdAt: now, updatedAt: now,
    });
    s.products.put(p);
    return { product: p, existed: false };
  });
}

/** « Retrouvé » : efface la marque « non trouvé à l'inventaire » (le stock ne change pas). */
export async function clearNotFound(productId) {
  return tx(['products'], 'readwrite', async (s) => {
    const p = await req(s.products.get(productId));
    if (!p) throw new UserError('Ce produit n’existe plus.');
    s.products.put(must('products', { ...p, notFound: null, updatedAt: Date.now() }));
  });
}

// ---------------------------------------------------------------- inventaire → stock
/** Lecture des données nécessaires au calcul (dans une transaction déjà ouverte). */
async function planIn(s, sessionId, { closing }) {
  const session = await req(s.sessions.get(sessionId));
  if (!session) throw new UserError('Inventaire introuvable.');
  const settings = (await req(s.meta.get('settings')))?.value || {};
  const [entries, progress, brands, products, movements] = await Promise.all([
    getAll(s.entries, 'session', sessionId), getAll(s.progress, 'session', sessionId), getAll(s.brands), getAll(s.products), getAll(s.movements)]);
  const openingElsewhere = movements.some((m) => m.reason === 'opening' && m.sessionId && m.sessionId !== sessionId);
  const opening = settings.stockStartedFrom ? settings.stockStartedFrom === sessionId : !openingElsewhere;
  const now = Date.now();
  const closedAt = session.closedAt || (closing ? now : session.createdAt);
  const plan = inventoryPlan({ session, entries, progress, brands: new Map(brands.map((b) => [b.id, b])), products, movements, opening, closedAt, now });
  return { session, settings, plan, opening, now };
}

/**
 * Rouvre le dernier inventaire clôturé. Rien n'est supprimé : les lignes restent, la date de première
 * clôture (closedAt) est conservée, chaque réouverture est datée (reopens). Le stock ne change qu'à la
 * nouvelle clôture, où la correction est recalculée (jamais ajoutée).
 */
export async function reopenInventory(sessionId) {
  return tx(['sessions'], 'readwrite', async (s) => {
    const sessions = await getAll(s.sessions);
    const problem = reopenProblem(sessions, sessionId);
    if (problem) throw new UserError(problem);
    const ses = sessions.find((x) => x.id === sessionId);
    const now = Date.now();
    const upd = { ...ses, status: 'open', reopens: [...(Array.isArray(ses.reopens) ? ses.reopens : []), now], reopenedAt: now };
    s.sessions.put(upd);
    return upd;
  });
}

/** État : inventaire en cours, et dernier inventaire clôturé pas encore passé dans le stock (anciennes versions). */
export async function inventoryStatus() {
  return tx(['meta', 'sessions', 'movements'], 'readonly', async (s) => {
    const settings = (await req(s.meta.get('settings')))?.value || {};
    const sessions = await getAll(s.sessions);
    const applied = appliedSessions(await getAll(s.movements));
    return { open: sessions.find((x) => x.status === 'open') || null, pending: pendingInventory(sessions, settings, applied) };
  });
}

/** Aperçu de la comparaison Compté / En stock / Nouveau stock, sans rien enregistrer. */
export async function previewInventory(sessionId) {
  return tx(['meta', 'sessions', 'entries', 'progress', 'brands', 'products', 'movements'], 'readonly', async (s) => {
    const ses = await req(s.sessions.get(sessionId));
    const r = await planIn(s, sessionId, { closing: ses?.status === 'open' });
    return { session: r.session, plan: r.plan, opening: r.opening };
  });
}

/**
 * Clôture l'inventaire (s'il est en cours) ET met le stock à jour, en UNE transaction.
 * Rien n'est supprimé dans l'inventaire. La date de première clôture est conservée.
 * Sur un inventaire déjà clôturé : seulement s'il est le dernier et pas encore dans le stock.
 */
export async function applyInventory(sessionId) {
  return tx(['meta', 'sessions', 'entries', 'progress', 'brands', 'products', 'movements'], 'readwrite', async (s) => {
    const ses = await req(s.sessions.get(sessionId));
    if (!ses) throw new UserError('Inventaire introuvable.');
    const closing = ses.status === 'open';
    if (!closing) {
      const pending = pendingInventory(await getAll(s.sessions), (await req(s.meta.get('settings')))?.value || {}, appliedSessions(await getAll(s.movements)));
      if (!pending || pending.id !== sessionId) throw new UserError('Cet inventaire est déjà dans le stock, ou un inventaire plus récent existe.');
    }
    const { settings, plan, opening, now } = await planIn(s, sessionId, { closing });
    for (const p of plan.newProducts) s.products.put(must('products', p));
    for (const p of plan.productUpdates) s.products.put(must('products', p));
    for (const id of plan.remove) s.movements.delete(id);
    for (const m of plan.put) s.movements.put(must('movements', m));
    // Un inventaire déjà clôturé n'est PAS modifié : la trace « reporté dans le stock » va dans les réglages.
    if (closing) s.sessions.put({ ...ses, status: 'closed', closedAt: ses.closedAt || now, lastClosedAt: now, stockAt: now });
    const newSettings = { ...settings, stockFromSession: sessionId };
    if (opening && !settings.stockStartedFrom) newSettings.stockStartedFrom = sessionId;
    s.meta.put({ key: 'settings', value: newSettings });
    return plan;
  });
}

// ---------------------------------------------------------------- stock de départ
/** Dernier inventaire clôturé, et si le stock de départ a déjà été créé. */
export async function openingStatus() {
  return tx(['meta', 'sessions', 'movements'], 'readonly', async (s) => {
    const settings = (await req(s.meta.get('settings')))?.value || {};
    const opening = (await getAll(s.movements)).filter((m) => m.reason === 'opening');
    const closed = (await getAll(s.sessions)).filter((x) => x.status === 'closed')
      .sort((a, b) => b.date.localeCompare(a.date) || (b.closedAt || 0) - (a.closedAt || 0));
    return { done: !!settings.stockStartedFrom || opening.length > 0, from: settings.stockStartedFrom || opening[0]?.sessionId || null, latest: closed[0] || null };
  });
}

/** Aperçu (sans rien enregistrer) du stock de départ à partir d'un inventaire clôturé. */
export async function previewOpening(sessionId) {
  return tx(['sessions', 'entries', 'progress', 'brands', 'products'], 'readonly', async (s) => {
    const session = await req(s.sessions.get(sessionId));
    const entries = await getAll(s.entries, 'session', sessionId);
    const progress = await getAll(s.progress, 'session', sessionId);
    const brands = new Map((await getAll(s.brands)).map((b) => [b.id, b]));
    const existing = new Map((await getAll(s.products)).map((p) => [p.id, p]));
    return openingStock({ session, entries, progress, brands, existingProducts: existing });
  });
}

/**
 * Crée le stock de départ UNE seule fois. L'inventaire n'est pas modifié.
 * Les identifiants sont fixes : si un autre appareil le fait aussi, le stock n'est pas doublé.
 */
export async function applyOpening(sessionId) {
  return tx(['meta', 'sessions', 'entries', 'progress', 'brands', 'products', 'movements'], 'readwrite', async (s) => {
    const settingsRow = await req(s.meta.get('settings'));
    if (settingsRow?.value?.stockStartedFrom) throw new UserError('Le stock de départ a déjà été créé.');
    if ((await getAll(s.movements)).some((m) => m.reason === 'opening')) throw new UserError('Le stock de départ a déjà été créé.');
    const session = await req(s.sessions.get(sessionId));
    if (!session || session.status !== 'closed') throw new UserError('Choisissez un inventaire clôturé.');
    const entries = await getAll(s.entries, 'session', sessionId);
    const progress = await getAll(s.progress, 'session', sessionId);
    const brands = new Map((await getAll(s.brands)).map((b) => [b.id, b]));
    const existing = new Map((await getAll(s.products)).map((p) => [p.id, p]));
    const r = openingStock({ session, entries, progress, brands, existingProducts: existing });
    for (const p of r.products) s.products.put(must('products', p));
    for (const m of r.movements) s.movements.put(must('movements', m));
    s.meta.put({ key: 'settings', value: { ...settingsRow.value, stockStartedFrom: sessionId } });
    return r;
  });
}

/**
 * Répartit le stock d'un produit « groupe » en références.
 * parts : [{ ref, name, qty, salePrice }]. Crée les références (même marque, cible et catégorie).
 */
export async function splitIntoReferences(groupId, parts, date) {
  return tx(['products', 'movements'], 'readwrite', async (s) => {
    const g = await req(s.products.get(groupId));
    if (!g) throw new UserError('Ce produit n’existe plus.');
    const available = (await getAll(s.movements, 'product', groupId)).reduce((a, m) => a + m.qty, 0);
    const all = await getAll(s.products);
    const seen = new Set();
    const created = parts.map((part) => {
      const ref = text(part.ref, 60, 'Référence');
      if (!ref) throw new UserError('Chaque ligne doit avoir une référence.');
      const k = ref.toLowerCase();
      if (seen.has(k)) throw new UserError(`La référence « ${ref} » est en double.`);
      seen.add(k);
      const existing = all.find((x) => !x.archived && x.ref.toLowerCase() === k && (x.brandId || null) === (g.brandId || null));
      if (existing) return { product: existing, qty: part.qty, isNew: false };
      return {
        product: must('products', {
          id: uid(), ref, name: text(part.name, 120, 'Désignation') || g.name, brandId: g.brandId, category: g.category, target: g.target,
          parentId: groupId, salePrice: part.salePrice ?? g.salePrice ?? null, purchasePrice: g.purchasePrice ?? null,
          archived: false, createdAt: Date.now(), updatedAt: Date.now(),
        }),
        qty: part.qty, isNew: true,
      };
    });
    let moves;
    try {
      moves = splitMovements({ groupId, available, parts: created.map((c) => ({ productId: c.product.id, qty: c.qty })), splitId: `split:${uid()}`, date: isoDate(date) || todayIso() });
    } catch (e) { throw new UserError(e.message); }
    for (const c of created) if (c.isNew) s.products.put(c.product);
    for (const m of moves) s.movements.put(must('movements', m));
    return created.map((c) => c.product);
  });
}

// ---------------------------------------------------------------- clients
export async function listCustomers() {
  return tx(['customers'], 'readonly', (s) => getAll(s.customers));
}

function customerFrom(d, base) {
  const name = text(d.name, 120, 'Nom');
  if (!name) throw new UserError('Indiquez le nom du client.');
  const phone = text(d.phone, 30, 'Téléphone');
  if (phone && !/^[+\d][\d\s.\-()]{3,}$/.test(phone)) throw new UserError('Numéro de téléphone incorrect.');
  return must('customers', { ...base, name, phone: phone || null, address: text(d.address, 300, 'Adresse') || null, birthDate: isoDate(d.birthDate), updatedAt: Date.now() });
}

export async function addCustomer(d) {
  return tx(['customers'], 'readwrite', async (s) => {
    const c = customerFrom(d, { id: uid(), createdAt: Date.now(), archived: false });
    s.customers.put(c);
    return c;
  });
}

export async function updateCustomer(id, d) {
  return tx(['customers'], 'readwrite', async (s) => {
    const cur = await req(s.customers.get(id));
    if (!cur) throw new UserError('Ce client n’existe plus.');
    s.customers.put(customerFrom(d, cur));
  });
}

/** Un client n'est jamais supprimé : archivé (caché des listes), son historique reste. */
export async function setCustomerArchived(id, archived) {
  return tx(['customers'], 'readwrite', async (s) => {
    const cur = await req(s.customers.get(id));
    if (!cur) throw new UserError('Ce client n’existe plus.');
    s.customers.put({ ...cur, archived, updatedAt: Date.now() });
  });
}

export async function getCustomer(id) {
  return tx(['customers', 'orders', 'payments', 'prescriptions', 'glasses', 'brands'], 'readonly', async (s) => {
    const customer = await req(s.customers.get(id));
    if (!customer) return null;
    const nums = displayNumbers(await getAll(s.orders));
    const orders = (await getAll(s.orders, 'customer', id)).map((o) => ({ ...o, number: nums.get(o.id) }))
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
    const payments = await getAll(s.payments);
    const prescriptions = (await getAll(s.prescriptions, 'customer', id)).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
    const brands = new Map((await getAll(s.brands)).map((b) => [b.id, b]));
    const glasses = (await getAll(s.glasses, 'customer', id)).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt)
      .map((g) => ({ ...g, brand: g.brandId ? brands.get(g.brandId)?.name || '' : '' }));
    return { customer, orders: orders.map((o) => ({ ...o, balance: orderBalance(o, payments) })), prescriptions, glasses };
  });
}

// ---------------------------------------------------------------- ordonnances (sur cet appareil seulement)
export async function isPrescriptionDevice() {
  return tx('meta', 'readonly', async (s) => !!(await req(s.meta.get('rxDevice')))?.value);
}
export async function setPrescriptionDevice(on) {
  return tx('meta', 'readwrite', (s) => { s.meta.put({ key: 'rxDevice', value: !!on }); }, { record: false });
}

const num = (v, min, max, step, what) => {
  const t = String(v ?? '').trim().replace(',', '.');
  if (t === '') return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < min || n > max) throw new UserError(`${what} : valeur entre ${min} et ${max}.`);
  if (step && Math.abs(Math.round(n / step) * step - n) > 1e-9) throw new UserError(`${what} : par pas de ${String(step).replace('.', ',')}.`);
  return n;
};
function eyeFrom(e = {}, label) {
  return {
    sph: num(e.sph, -30, 30, 0.25, `SPH ${label}`),
    cyl: num(e.cyl, -15, 15, 0.25, `CYL ${label}`),
    axe: num(e.axe, 0, 180, 1, `AXE ${label}`),
    add: num(e.add, 0, 5, 0.25, `ADD ${label}`),
  };
}
function prescriptionFrom(d) {
  const od = eyeFrom(d.od, 'OD'), og = eyeFrom(d.og, 'OG');
  for (const [e, l] of [[od, 'OD'], [og, 'OG']]) {
    if (e.cyl != null && e.cyl !== 0 && e.axe == null) throw new UserError(`AXE ${l} : obligatoire quand il y a un CYL.`);
  }
  if (!isoDate(d.date)) throw new UserError('Indiquez la date de l’ordonnance.');
  return { od, og, pd: num(d.pd, 40, 80, 0.5, 'Écart pupillaire'), date: d.date, doctor: text(d.doctor, 120, 'Ophtalmologue') || null, notes: text(d.notes, 1000, 'Notes') || null };
}

async function guardRx(s) {
  if (!(await req(s.meta.get('rxDevice')))?.value) throw new UserError('Les ordonnances se saisissent uniquement sur l’ordinateur des ordonnances (Paramètres).');
  const acc = (await req(s.meta.get('account')))?.value;
  return acc?.storeId || null;
}

/** Nouvelle ordonnance : jamais à la place d'une ancienne. */
export async function addPrescription(customerId, d) {
  return tx(['meta', 'customers', 'prescriptions'], 'readwrite', async (s) => {
    const storeId = await guardRx(s);
    if (!(await req(s.customers.get(customerId)))) throw new UserError('Ce client n’existe plus.');
    const rx = must('prescriptions', { id: uid(), customerId, storeId, ...prescriptionFrom(d), history: [], createdAt: Date.now(), updatedAt: Date.now() });
    s.prescriptions.put(rx);
    return rx;
  });
}

/** Correction d'une ordonnance : la version précédente est gardée dans son historique. */
export async function updatePrescription(id, d) {
  return tx(['meta', 'prescriptions'], 'readwrite', async (s) => {
    await guardRx(s);
    const cur = await req(s.prescriptions.get(id));
    if (!cur) throw new UserError('Cette ordonnance n’existe plus.');
    const { history = [], ...prev } = cur;
    const next = { ...cur, ...prescriptionFrom(d), history: [...history, { ...prev, savedAt: Date.now() }].slice(-50), updatedAt: Date.now() };
    s.prescriptions.put(must('prescriptions', next));
  });
}

// ---------------------------------------------------------------- ventes et commandes
export async function listOrders() {
  return tx(['orders', 'payments', 'customers'], 'readonly', async (s) => {
    const [orders, payments, customers] = await Promise.all([getAll(s.orders), getAll(s.payments), getAll(s.customers)]);
    const cmap = new Map(customers.map((c) => [c.id, c]));
    const nums = displayNumbers(orders);
    return orders
      .map((o) => ({ ...o, number: nums.get(o.id), balance: orderBalance(o, payments), customer: o.customerId ? cmap.get(o.customerId) || null : null }))
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  });
}

export async function getOrder(id) {
  return tx(['orders', 'payments', 'customers', 'products', 'movements', 'brands'], 'readonly', async (s) => {
    const stored = await req(s.orders.get(id));
    if (!stored) return null;
    const order = { ...stored, number: displayNumbers(await getAll(s.orders)).get(id) };
    const payments = (await getAll(s.payments, 'order', id)).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
    const customer = order.customerId ? await req(s.customers.get(order.customerId)) : null;
    const products = new Map();
    for (const l of order.lines) if (l.productId) products.set(l.productId, await req(s.products.get(l.productId)));
    const moves = await getAll(s.movements, 'order', id);
    const brands = new Map((await getAll(s.brands)).map((b) => [b.id, b]));
    return { order, payments, customer, products, moves, brands, balance: orderBalance(order, payments) };
  });
}

function linesFrom(lines) {
  if (!Array.isArray(lines) || !lines.length) throw new UserError('Ajoutez au moins une ligne.');
  return lines.map((l) => {
    if (!Number.isSafeInteger(l.qty) || l.qty <= 0 || l.qty > 9999) throw new UserError('Quantité incorrecte sur une ligne.');
    if (!isMoney(l.unitPrice) || l.unitPrice < 0) throw new UserError('Prix incorrect sur une ligne.');
    const label = text(l.label, 200, 'Désignation');
    if (!l.productId && !label) throw new UserError('Chaque ligne doit avoir un produit ou une désignation.');
    return { id: l.id || uid(), productId: l.productId || null, label: label || null, qty: l.qty, unitPrice: l.unitPrice, fromStock: !!l.productId && l.fromStock !== false };
  });
}

function paymentFrom(p, orderId) {
  if (!p || !p.amount) return null;
  if (!isMoney(p.amount) || p.amount <= 0) throw new UserError('Montant payé incorrect.');
  if (!PAY_METHODS.includes(p.method)) throw new UserError('Choisissez le mode de paiement.');
  return { id: uid(), orderId, amount: p.amount, method: p.method, date: isoDate(p.date) || todayIso(), createdAt: Date.now() };
}

/**
 * Enregistre une vente directe ou une commande personnalisée.
 * - L'identifiant est donné par l'écran : enregistrer deux fois (double clic) écrit la même commande.
 * - Les lignes « du stock » sortent du stock tout de suite, avec un identifiant fixe par ligne.
 * - Vente directe : refusée si le stock ne suffit pas. Elle est « Livrée » immédiatement.
 */
export async function saveNewOrder(d) {
  if (!d.id) throw new Error('order id required');
  return tx(['orders', 'payments', 'customers', 'products', 'movements', 'meta'], 'readwrite', async (s) => {
    const existing = await req(s.orders.get(d.id));
    if (existing) return { ...existing, number: displayNumbers(await getAll(s.orders)).get(existing.id) }; // déjà enregistrée (double clic)
    if (d.customerId && !(await req(s.customers.get(d.customerId)))) throw new UserError('Ce client n’existe plus.');
    const kind = d.kind === 'custom' ? 'custom' : 'direct';
    const lines = linesFrom(d.lines);
    if (kind === 'direct' && lines.some((l) => !l.productId)) throw new UserError('Une vente directe ne contient que des produits du stock.');
    for (const l of lines) if (l.productId && !(await req(s.products.get(l.productId)))) throw new UserError('Un produit de la vente n’existe plus.');
    const levels = stockLevels(await getAll(s.movements));
    const missing = checkDirectSale(lines.filter((l) => l.fromStock), levels);
    if (missing.length) {
      const p = await req(s.products.get(missing[0].productId));
      throw new UserError(`Stock insuffisant pour ${p?.ref || p?.name || 'un produit'} : ${missing[0].have} disponible(s), ${missing[0].need} demandé(s). Vous pouvez faire une commande personnalisée de ce produit.`);
    }
    const year = Number((d.date || todayIso()).slice(0, 4));
    const numbers = (await getAll(s.orders)).map((o) => o.number);
    const now = Date.now();
    const order = must('orders', {
      id: d.id, number: nextOrderNumber(numbers, year), kind, status: kind === 'direct' ? 'delivered' : 'pending',
      customerId: d.customerId || null, date: isoDate(d.date) || todayIso(), expectedDate: kind === 'custom' ? isoDate(d.expectedDate) : null,
      prescriptionId: kind === 'custom' ? d.prescriptionId || null : null, lens: kind === 'custom' ? (text(d.lens, 1000, 'Verres') || null) : null,
      note: text(d.note, 1000, 'Remarque') || null, lines, createdAt: now, updatedAt: now,
    });
    s.orders.put(order);
    for (const l of lines) if (l.fromStock) s.movements.put(must('movements', { id: saleMoveId(order.id, l.id), productId: l.productId, qty: -l.qty, reason: 'sale', orderId: order.id, date: order.date, createdAt: now }));
    const pay = paymentFrom(d.payment, order.id);
    if (pay) {
      if (pay.amount > orderTotal(order)) throw new UserError('Le montant payé dépasse le total.');
      s.payments.put(must('payments', pay));
    }
    return order;
  });
}

/**
 * Change le statut d'une commande personnalisée.
 * - « Livrée » : les lignes à commander (pas sorties du stock à la création) sortent du stock maintenant.
 * - « Annulée » : tout ce qui était sorti du stock y revient. Une commande annulée ne peut plus changer.
 */
export async function setOrderStatus(id, status) {
  if (!ORDER_STATUSES.includes(status)) throw new UserError('Statut incorrect.');
  return tx(['orders', 'movements'], 'readwrite', async (s) => {
    const o = await req(s.orders.get(id));
    if (!o) throw new UserError('Cette commande n’existe plus.');
    if (o.status === 'cancelled') throw new UserError('Cette commande est annulée : elle ne peut plus être modifiée.');
    if (o.status === status) return;
    if (o.kind === 'direct' && status !== 'cancelled') throw new UserError('Une vente directe est déjà livrée.');
    const now = Date.now();
    const moves = await getAll(s.movements, 'order', id);
    const has = new Set(moves.map((m) => m.id));
    if (status === 'delivered') {
      const levels = stockLevels(await getAll(s.movements));
      const toTake = o.lines.filter((l) => l.productId && !has.has(saleMoveId(id, l.id)));
      const missing = checkDirectSale(toTake, levels);
      if (missing.length) throw new UserError(`Stock insuffisant pour livrer : ${missing[0].have} disponible(s), ${missing[0].need} nécessaire(s). Enregistrez d’abord l’entrée de stock (livraison du fournisseur).`);
      for (const l of toTake) s.movements.put(must('movements', { id: saleMoveId(id, l.id), productId: l.productId, qty: -l.qty, reason: 'sale', orderId: id, date: todayIso(), createdAt: now }));
    }
    if (status === 'cancelled') {
      for (const m of moves) {
        if (m.reason !== 'sale') continue;
        const lineId = m.id.split(':').pop();
        if (!has.has(cancelMoveId(id, lineId))) s.movements.put(must('movements', { id: cancelMoveId(id, lineId), productId: m.productId, qty: -m.qty, reason: 'cancel', orderId: id, date: todayIso(), createdAt: now }));
      }
    }
    const statusLog = [...(Array.isArray(o.statusLog) ? o.statusLog : []), { status, at: now }];
    s.orders.put(must('orders', { ...o, status, statusLog, updatedAt: now, ...(status === 'delivered' ? { deliveredAt: now } : {}) }));
  });
}

export async function updateOrderInfo(id, d) {
  return tx(['orders'], 'readwrite', async (s) => {
    const o = await req(s.orders.get(id));
    if (!o) throw new UserError('Cette commande n’existe plus.');
    if (o.status === 'cancelled') throw new UserError('Cette commande est annulée.');
    s.orders.put(must('orders', { ...o, expectedDate: isoDate(d.expectedDate), lens: text(d.lens, 1000, 'Verres') || null, note: text(d.note, 1000, 'Remarque') || null, prescriptionId: d.prescriptionId ?? o.prescriptionId ?? null, updatedAt: Date.now() }));
  });
}

/** Paiement (acompte ou versement). Ne peut pas dépasser le reste à payer. */
export async function addPayment(orderId, p) {
  return tx(['orders', 'payments'], 'readwrite', async (s) => {
    const o = await req(s.orders.get(orderId));
    if (!o) throw new UserError('Cette commande n’existe plus.');
    if (o.status === 'cancelled') throw new UserError('Cette commande est annulée.');
    const pay = paymentFrom(p, orderId);
    if (!pay) throw new UserError('Indiquez le montant.');
    const { due } = orderBalance(o, await getAll(s.payments, 'order', orderId));
    if (pay.amount > due) throw new UserError(`Le montant dépasse le reste à payer.`);
    s.payments.put(must('payments', pay));
    return pay;
  });
}

/** Un paiement saisi par erreur est annulé (il reste visible, barré), jamais supprimé. */
export async function cancelPayment(id) {
  return tx(['payments'], 'readwrite', async (s) => {
    const p = await req(s.payments.get(id));
    if (!p) throw new UserError('Ce paiement n’existe plus.');
    if (!p.cancelledAt) s.payments.put({ ...p, cancelledAt: Date.now() });
  });
}

export { MOVE_REASONS };

// ---------------------------------------------------------------- données des rapports
export async function loadReportData() {
  return tx(['orders', 'payments', 'products', 'customers', 'brands', 'movements', 'meta'], 'readonly', async (s) => {
    const [orders, payments, products, customers, brands, movements, settings] = await Promise.all([
      getAll(s.orders), getAll(s.payments), getAll(s.products), getAll(s.customers), getAll(s.brands), getAll(s.movements), req(s.meta.get('settings'))]);
    return { orders, payments, products, customers, brands: new Map(brands.map((b) => [b.id, b])), levels: stockLevels(movements), shopName: settings?.value?.shopName || '' };
  });
}

export async function listMovements() {
  return tx(['movements'], 'readonly', (s) => getAll(s.movements));
}

// ---------------------------------------------------------------- informations du magasin (v1.8)
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Enregistre les informations du magasin (dans les réglages, synchronisés). Nom et responsable obligatoires. */
export async function saveShopInfo(d) {
  const info = {
    shopName: text(d.shopName, 120, 'Nom du magasin'),
    ownerName: text(d.ownerName, 120, 'Responsable'),
    shopEmail: text(d.shopEmail, 200, 'E-mail'),
    shopPhone: text(d.shopPhone, 40, 'Téléphone'),
    shopAddress: text(d.shopAddress, 300, 'Adresse'),
  };
  if (!info.shopName) throw new UserError('Le nom du magasin est obligatoire.');
  if (!info.ownerName) throw new UserError('Le nom du responsable est obligatoire.');
  if (info.shopEmail && !EMAIL_RE.test(info.shopEmail)) throw new UserError('Adresse e-mail incorrecte.');
  if (info.shopPhone && !/^[+\d][\d\s.\-()]{3,}$/.test(info.shopPhone)) throw new UserError('Numéro de téléphone incorrect.');
  return tx(['meta'], 'readwrite', async (s) => {
    const row = await req(s.meta.get('settings'));
    const value = { ...(row?.value || {}), ...info };
    s.meta.put({ key: 'settings', value });
    return value;
  });
}

// ---------------------------------------------------------------- commandes simples (v1.8)
/**
 * Commande personnalisée simple : client (nom, téléphone), description, date prévue. Pas de prix ni de paiement.
 * Un client du même nom (et même téléphone s'il est donné) est réutilisé ; sinon il est créé. Une seule transaction.
 */
export async function addSimpleOrder(d) {
  // Client déjà choisi (depuis sa fiche) : on le garde tel quel. Sinon : nom (+ téléphone), réutilisé ou créé.
  const probe = d.customerId ? null : customerFrom({ name: d.customerName, phone: d.phone }, { id: 'x', createdAt: 0, archived: false });
  const description = text(d.description, 1000, 'Description');
  if (!description) throw new UserError('Décrivez la commande.');
  return tx(['orders', 'customers'], 'readwrite', async (s) => {
    let c;
    if (d.customerId) {
      c = await req(s.customers.get(d.customerId));
      if (!c) throw new UserError('Ce client n’existe plus.');
    } else {
      const all = await getAll(s.customers);
      const digits = (p) => String(p || '').replace(/\D/g, '').slice(-8);
      c = all.find((x) => !x.archived && x.name.toLowerCase() === probe.name.toLowerCase() && (!probe.phone || digits(x.phone) === digits(probe.phone)));
      if (!c) { c = { ...probe, id: uid(), createdAt: Date.now() }; s.customers.put(c); }
      else if (probe.phone && !c.phone) { c = { ...c, phone: probe.phone, updatedAt: Date.now() }; s.customers.put(must('customers', c)); }
    }
    const date = isoDate(d.date) || todayIso();
    const now = Date.now();
    const order = must('orders', {
      id: uid(), number: nextOrderNumber((await getAll(s.orders)).map((o) => o.number), Number(date.slice(0, 4))), kind: 'custom', status: 'pending',
      customerId: c.id, date, expectedDate: isoDate(d.expectedDate), prescriptionId: null, lens: null, note: description,
      lines: [{ id: uid(), productId: null, label: description.slice(0, 290), qty: 1, unitPrice: 0 }],
      statusLog: [{ status: 'pending', at: now }], createdAt: now, updatedAt: now,
    });
    s.orders.put(order);
    return order;
  });
}

// ---------------------------------------------------------------- tâches manuelles (v1.8)
function taskFrom(d, base) {
  const title = text(d.title, 150, 'Tâche');
  if (!title) throw new UserError('Écrivez la tâche.');
  return must('tasks', { ...base, title, note: text(d.note, 800, 'Remarque') || null, date: isoDate(d.date), orderId: d.orderId || null, updatedAt: Date.now() });
}
export async function addTask(d) {
  return tx(['tasks', 'orders'], 'readwrite', async (s) => {
    if (d.orderId && !(await req(s.orders.get(d.orderId)))) throw new UserError('Cette commande n’existe plus.');
    const t = taskFrom(d, { id: uid(), done: false, doneAt: null, createdAt: Date.now() });
    s.tasks.put(t);
    return t;
  });
}
export async function updateTask(id, d) {
  return tx(['tasks'], 'readwrite', async (s) => {
    const cur = await req(s.tasks.get(id));
    if (!cur) throw new UserError('Cette tâche n’existe plus.');
    s.tasks.put(taskFrom({ ...cur, ...d }, cur));
  });
}
/** « Fait » : la tâche quitte le travail en attente et reste dans l'historique des tâches. */
export async function setTaskDone(id, done) {
  return tx(['tasks'], 'readwrite', async (s) => {
    const cur = await req(s.tasks.get(id));
    if (!cur) throw new UserError('Cette tâche n’existe plus.');
    s.tasks.put(must('tasks', { ...cur, done: !!done, doneAt: done ? Date.now() : null, updatedAt: Date.now() }));
  });
}
/** Suppression d'une tâche (après confirmation dans l'écran). Les autres appareils l'apprennent aussi. */
export async function deleteTask(id) {
  return tx(['tasks'], 'readwrite', async (s) => { s.tasks.delete(id); });
}
export async function listTasks() {
  return tx(['tasks'], 'readonly', (s) => getAll(s.tasks));
}

/** Tout ce qu'il faut pour le tableau de bord, en une lecture. */
export async function loadDashboard() {
  return tx(['products', 'movements', 'brands', 'sessions', 'orders', 'customers', 'tasks'], 'readonly', async (s) => {
    const [products, movements, brands, sessions, orders, customers, tasks] = await Promise.all(
      ['products', 'movements', 'brands', 'sessions', 'orders', 'customers', 'tasks'].map((n) => getAll(s[n])));
    return { products, movements, brands: new Map(brands.map((b) => [b.id, b])), sessions, orders, customers, tasks, numbers: displayNumbers(orders) };
  });
}

// ---------------------------------------------------------------- références de lunettes (v1.9)
/** Une référence : marque (de la liste) + texte libre (modèle, couleur, taille), date, remarque, commande liée facultative. */
async function glassesFrom(s, d, base) {
  const ref = text(d.ref, 250, 'Référence');
  if (!ref) throw new UserError('Écrivez la référence des lunettes.');
  const date = isoDate(d.date) || todayIso();
  if (d.brandId && !(await req(s.brands.get(d.brandId)))) throw new UserError('Cette marque n’existe plus.');
  if (d.orderId) {
    const o = await req(s.orders.get(d.orderId));
    if (!o || o.customerId !== base.customerId) throw new UserError('Cette commande n’est pas une commande de ce client.');
  }
  return must('glasses', { ...base, brandId: d.brandId || null, ref, date, note: text(d.note, 800, 'Remarque') || null, orderId: d.orderId || null, updatedAt: Date.now() });
}
export async function addGlasses(customerId, d) {
  return tx(['glasses', 'customers', 'brands', 'orders'], 'readwrite', async (s) => {
    if (!(await req(s.customers.get(customerId)))) throw new UserError('Ce client n’existe plus.');
    const g = await glassesFrom(s, d, { id: uid(), customerId, createdAt: Date.now() });
    s.glasses.put(g);
    return g;
  });
}
export async function updateGlasses(id, d) {
  return tx(['glasses', 'brands', 'orders'], 'readwrite', async (s) => {
    const cur = await req(s.glasses.get(id));
    if (!cur) throw new UserError('Cette référence n’existe plus.');
    s.glasses.put(await glassesFrom(s, d, { id: cur.id, customerId: cur.customerId, createdAt: cur.createdAt }));
  });
}
/** Suppression (après confirmation dans l'écran) : pour une référence saisie par erreur. */
export async function deleteGlasses(id) {
  return tx(['glasses'], 'readwrite', async (s) => { s.glasses.delete(id); });
}
export async function getGlasses(id) {
  return tx(['glasses'], 'readonly', (s) => req(s.glasses.get(id)));
}
export async function listGlasses() {
  return tx(['glasses'], 'readonly', (s) => getAll(s.glasses));
}
