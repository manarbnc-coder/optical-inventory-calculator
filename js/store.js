// Domain layer: every rule that protects inventory data lives here,
// so the interface cannot bypass it.
import { openDB, tx, req, INVENTORY_STORES, SHOP_STORES, TASK_STORES, LOCAL_ONLY_STORES } from './db.js';
import { planLayout } from './layout.js';

export const DEFAULT_TARGETS = ['Homme', 'Femme', 'Enfant', 'Unisexe'];
export const DEFAULT_TYPES = ['Médical', 'Solaire'];
export const MAX_QTY = 999999;

export class UserError extends Error {}
export class DuplicateEntryError extends UserError {
  constructor(existing) {
    super('Cette marque, cible et type est déjà comptée dans cet emplacement.');
    this.existing = existing;
  }
}

export const uid = () => (crypto.randomUUID ? crypto.randomUUID()
  : Date.now().toString(36) + Math.random().toString(36).slice(2));

/** Normalized key used to detect duplicate names ("Ray-Ban" == "ray ban" == "RAYBAN"). */
export function nameKey(s) {
  return String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[\s\-_.'’&/]+/g, '');
}
export function cleanName(s) {
  return String(s ?? '').replace(/[\u0000-\u001F\u007F]/g, '').replace(/\s+/g, ' ').trim();
}
export const MAX_NAME = 80;
function checkLength(v, what) {
  if (v.length > MAX_NAME) throw new UserError(`${what} est trop long (${MAX_NAME} caractères maximum).`);
  return v;
}
/** Returns a whole number 0..MAX_QTY, or null if invalid. */
export function parseQty(v) {
  const s = String(v ?? '').trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) && n <= MAX_QTY ? n : null;
}
/** Capacity: empty = unknown (null), else whole number. Returns undefined if invalid. */
export function parseCapacity(v) {
  const s = String(v ?? '').trim();
  if (s === '') return null;
  const n = parseQty(s);
  return n === null ? undefined : n;
}

const getAll = (store, index, key) => req(index ? store.index(index).getAll(key) : store.getAll());
const byOrder = (a, b) => a.order - b.order;
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });

// ---------------------------------------------------------------- settings
export async function init() {
  await openDB();
  return tx(['meta', 'locations'], 'readwrite', async (s) => {
    const row = await req(s.meta.get('settings'));
    if (row) return row.value;
    const value = { shopName: '', targets: [...DEFAULT_TARGETS], types: [...DEFAULT_TYPES], setupDone: false };
    s.meta.put({ key: 'settings', value });
    let order = 0;
    for (let i = 1; i <= 4; i++) {
      s.locations.put({ id: uid(), code: 'E' + i, group: 'Exposition', capacity: 40, order: order++, archived: false });
    }
    for (let d = 1; d <= 6; d++) for (let k = 1; k <= 4; k++) {
      s.locations.put({ id: uid(), code: `D${d}-S${k}`, group: 'Tiroir D' + d, capacity: 24, order: order++, archived: false });
    }
    return value;
  }, { record: false }); // default values of this device: never sent on their own
}

export async function getSettings() {
  const row = await tx('meta', 'readonly', (s) => req(s.meta.get('settings')));
  return row.value;
}
export async function saveSettings(patch) {
  return tx('meta', 'readwrite', async (s) => {
    const row = await req(s.meta.get('settings'));
    const value = { ...row.value, ...patch };
    s.meta.put({ key: 'settings', value });
    return value;
  });
}

// ---------------------------------------------------------------- brands
export async function listBrands() {
  return (await tx('brands', 'readonly', (s) => getAll(s.brands))).sort(byName);
}

/** Adds many names at once. Duplicates (existing or repeated) are skipped, never overwritten. */
export async function addBrands(names) {
  return tx('brands', 'readwrite', async (s) => {
    const existing = await getAll(s.brands);
    const keys = new Map(existing.map((b) => [nameKey(b.name), b]));
    const added = [], skipped = [];
    for (const raw of names) {
      const name = cleanName(raw);
      if (!name) continue;
      if (name.length > MAX_NAME) { skipped.push({ name, tooLong: true }); continue; }
      const key = nameKey(name);
      if (!key || keys.has(key)) { skipped.push({ name, existing: keys.get(key) }); continue; }
      const b = { id: uid(), name, archived: false, createdAt: Date.now() };
      s.brands.put(b);
      keys.set(key, b);
      added.push(b);
    }
    return { added, skipped };
  });
}

export async function addBrand(name) {
  const clean = cleanName(name);
  if (!clean) throw new UserError('Saisissez un nom de marque.');
  checkLength(clean, 'Le nom de la marque');
  const { added, skipped } = await addBrands([clean]);
  if (!added.length) {
    const ex = skipped[0]?.existing;
    throw new UserError(ex
      ? `« ${ex.name} » existe déjà${ex.archived ? ' (archivée — restaurez-la depuis la liste des marques)' : ''}.`
      : 'Nom de marque invalide.');
  }
  return added[0];
}

export async function renameBrand(id, name) {
  const clean = cleanName(name);
  if (!clean) throw new UserError('Saisissez un nom de marque.');
  checkLength(clean, 'Le nom de la marque');
  return tx('brands', 'readwrite', async (s) => {
    const all = await getAll(s.brands);
    const dup = all.find((b) => b.id !== id && nameKey(b.name) === nameKey(clean));
    if (dup) throw new UserError(`« ${dup.name} » existe déjà.`);
    const b = all.find((x) => x.id === id);
    if (!b) throw new UserError('Marque introuvable.');
    b.name = clean;
    s.brands.put(b);
    return b;
  });
}

/** Deletes an unused brand; a brand that has counts is archived instead (history stays intact). */
export async function removeBrand(id) {
  return tx(['brands', 'entries'], 'readwrite', async (s) => {
    const used = await req(s.entries.index('brand').count(id));
    if (used > 0) {
      const b = await req(s.brands.get(id));
      b.archived = true;
      s.brands.put(b);
      return 'archived';
    }
    s.brands.delete(id);
    return 'deleted';
  });
}
export async function restoreBrand(id) {
  return tx('brands', 'readwrite', async (s) => {
    const b = await req(s.brands.get(id));
    b.archived = false;
    s.brands.put(b);
  });
}

// ---------------------------------------------------------------- locations
export async function listLocations() {
  return (await tx('locations', 'readonly', (s) => getAll(s.locations))).sort(byOrder);
}
export async function getLocation(id) {
  return tx('locations', 'readonly', (s) => req(s.locations.get(id)));
}

function validateLocation({ code, group, capacity }) {
  const c = cleanName(code);
  if (!c) throw new UserError('Saisissez un code d’emplacement (par exemple E5).');
  const cap = parseCapacity(capacity);
  if (cap === undefined) throw new UserError('La capacité doit être un nombre entier (ou vide).');
  checkLength(c, 'Le code');
  return { code: c, group: checkLength(cleanName(group) || 'Autre', 'Le nom du groupe'), capacity: cap };
}

async function openSessionIn(s) {
  return (await getAll(s.sessions)).find((x) => x.status === 'open') || null;
}

export async function addLocation(data) {
  const v = validateLocation(data);
  return tx(['locations', 'sessions'], 'readwrite', async (s) => {
    const all = await getAll(s.locations);
    const dup = all.find((l) => nameKey(l.code) === nameKey(v.code));
    if (dup) throw new UserError(`L’emplacement « ${dup.code} » existe déjà${dup.archived ? ' (archivé — restaurez-le plutôt)' : ''}.`);
    const loc = { id: uid(), ...v, order: all.reduce((m, l) => Math.max(m, l.order), -1) + 1, archived: false };
    s.locations.put(loc);
    const open = await openSessionIn(s);
    if (open) { open.locationIds.push(loc.id); s.sessions.put(open); }
    return loc;
  });
}

export async function updateLocation(id, data) {
  const v = validateLocation(data);
  return tx('locations', 'readwrite', async (s) => {
    const all = await getAll(s.locations);
    const dup = all.find((l) => l.id !== id && nameKey(l.code) === nameKey(v.code));
    if (dup) throw new UserError(`L’emplacement « ${dup.code} » existe déjà.`);
    const loc = all.find((l) => l.id === id);
    Object.assign(loc, v);
    s.locations.put(loc);
    return loc;
  });
}

/**
 * Removes a location from the shop layout.
 * - Refused if it has entries in the current (open) inventory.
 * - Archived (kept for history) if older inventories used it, deleted otherwise.
 */
export async function removeLocation(id) {
  return tx(['locations', 'sessions', 'entries', 'progress'], 'readwrite', async (s) => {
    const open = await openSessionIn(s);
    if (open) {
      const inOpen = await req(s.entries.index('sessionLocation').count([open.id, id]));
      if (inOpen > 0) throw new UserError('Cet emplacement contient des comptages dans l’inventaire en cours. Supprimez d’abord ces lignes.');
      open.locationIds = open.locationIds.filter((x) => x !== id);
      s.sessions.put(open);
      s.progress.delete([open.id, id]);
    }
    const usedEver = await req(s.entries.index('location').count(id));
    const sessions = await getAll(s.sessions);
    const inHistory = sessions.some((x) => x.status === 'closed' && x.locationIds.includes(id));
    if (usedEver > 0 || inHistory) {
      const loc = await req(s.locations.get(id));
      loc.archived = true;
      s.locations.put(loc);
      return 'archived';
    }
    s.locations.delete(id);
    return 'deleted';
  });
}

export async function restoreLocation(id) {
  return tx(['locations', 'sessions'], 'readwrite', async (s) => {
    const loc = await req(s.locations.get(id));
    loc.archived = false;
    s.locations.put(loc);
    const open = await openSessionIn(s);
    if (open && !open.locationIds.includes(id)) { open.locationIds.push(id); s.sessions.put(open); }
  });
}

// ---------------------------------------------------------------- classifications
export async function addClassValue(kind, value) {
  const v = cleanName(value);
  if (!v) throw new UserError('Saisissez une valeur.');
  checkLength(v, 'La valeur');
  const st = await getSettings();
  if (st[kind].some((x) => nameKey(x) === nameKey(v))) throw new UserError(`« ${v} » existe déjà.`);
  return saveSettings({ [kind]: [...st[kind], v] });
}
export async function removeClassValue(kind, value) {
  const field = kind === 'targets' ? 'target' : 'type';
  const st = await getSettings();
  if (st[kind].length <= 1) throw new UserError('Il faut garder au moins une valeur.');
  const open = await getOpenSession();
  if (open) {
    const entries = await tx('entries', 'readonly', (s) => getAll(s.entries, 'session', open.id));
    if (entries.some((e) => e[field] === value)) {
      throw new UserError(`« ${value} » est utilisé dans l’inventaire en cours et ne peut pas être retiré maintenant.`);
    }
  }
  return saveSettings({ [kind]: st[kind].filter((x) => x !== value) });
}

// ---------------------------------------------------------------- sessions
export async function listSessions() {
  return (await tx('sessions', 'readonly', (s) => getAll(s.sessions))).sort((a, b) => b.createdAt - a.createdAt);
}
export async function getOpenSession() {
  return tx('sessions', 'readonly', (s) => openSessionIn(s));
}
export async function startSession({ title, date }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) throw new UserError('Choisissez une date valide.');
  return tx(['sessions', 'locations'], 'readwrite', async (s) => {
    if (await openSessionIn(s)) throw new UserError('Un inventaire est déjà en cours. Clôturez-le d’abord.');
    const locs = (await getAll(s.locations)).filter((l) => !l.archived).sort(byOrder);
    if (!locs.length) throw new UserError('Aucun emplacement. Ajoutez des emplacements dans les Paramètres.');
    const ses = {
      id: uid(), title: cleanName(title).slice(0, 120) || `Inventaire du ${date.split('-').reverse().join('/')}`, date,
      createdAt: Date.now(), status: 'open', locationIds: locs.map((l) => l.id),
    };
    s.sessions.put(ses);
    return ses;
  });
}
export async function closeSession(id) {
  return tx('sessions', 'readwrite', async (s) => {
    const ses = await req(s.sessions.get(id));
    if (!ses || ses.status !== 'open') throw new UserError('Cet inventaire est déjà clôturé.');
    ses.status = 'closed';
    ses.closedAt = Date.now();
    s.sessions.put(ses);
  });
}

/** Everything needed to display or calculate one inventory session. */
export async function getSessionData(sessionId) {
  return tx(['sessions', 'entries', 'progress', 'locations', 'brands'], 'readonly', async (s) => {
    const session = await req(s.sessions.get(sessionId));
    if (!session) return null;
    const [entries, progress, locations, brands] = await Promise.all([
      getAll(s.entries, 'session', sessionId), getAll(s.progress, 'session', sessionId),
      getAll(s.locations), getAll(s.brands),
    ]);
    return {
      session, entries, progress,
      locations: new Map(locations.map((l) => [l.id, l])),
      brands: new Map(brands.map((b) => [b.id, b])),
    };
  });
}

export async function getLocationData(sessionId, locationId) {
  return tx(['entries', 'progress'], 'readonly', async (s) => {
    const entries = await getAll(s.entries, 'sessionLocation', [sessionId, locationId]);
    const p = await req(s.progress.get([sessionId, locationId]));
    entries.sort((a, b) => a.createdAt - b.createdAt);
    return { entries, status: p?.status || 'pending' };
  });
}

// ---------------------------------------------------------------- entries
const ENTRY_STORES = ['sessions', 'progress', 'entries', 'brands', 'meta'];

async function guardEditable(s, sessionId, locationId) {
  const ses = await req(s.sessions.get(sessionId));
  if (!ses || ses.status !== 'open') throw new UserError('Cet inventaire est clôturé et ne peut plus être modifié.');
  if (!ses.locationIds.includes(locationId)) throw new UserError('Cet emplacement ne fait pas partie de l’inventaire en cours.');
  const p = await req(s.progress.get([sessionId, locationId]));
  if (p?.status === 'completed') throw new UserError('Cet emplacement est terminé. Rouvrez-le pour corriger.');
}

async function validateEntry(s, d) {
  const settings = (await req(s.meta.get('settings'))).value;
  const brand = d.brandId ? await req(s.brands.get(d.brandId)) : null;
  if (!brand) throw new UserError('Choisissez une marque.');
  if (!settings.targets.includes(d.target)) throw new UserError('Choisissez une cible.');
  if (!settings.types.includes(d.type)) throw new UserError('Choisissez un type.');
  if (!Number.isSafeInteger(d.qty) || d.qty < 0 || d.qty > MAX_QTY) {
    throw new UserError('La quantité doit être un nombre entier (0 ou plus).');
  }
}

const sameClass = (a, b) => a.brandId === b.brandId && a.target === b.target && a.type === b.type;
const markInProgress = (s, sessionId, locationId) =>
  s.progress.put({ sessionId, locationId, status: 'in_progress', updatedAt: Date.now() });

/**
 * Adds an entry to a location. If the same brand+target+type is already in that location,
 * throws DuplicateEntryError unless merge=true, in which case quantities are added together.
 */
export async function addEntry(d, { merge = false } = {}) {
  return tx(ENTRY_STORES, 'readwrite', async (s) => {
    await guardEditable(s, d.sessionId, d.locationId);
    await validateEntry(s, d);
    const existing = (await getAll(s.entries, 'sessionLocation', [d.sessionId, d.locationId])).find((e) => sameClass(e, d));
    const now = Date.now();
    let saved;
    if (existing) {
      if (!merge) throw new DuplicateEntryError(existing);
      saved = { ...existing, qty: existing.qty + d.qty, updatedAt: now };
      if (saved.qty > MAX_QTY) throw new UserError('Quantité trop grande.');
    } else {
      saved = {
        id: uid(), sessionId: d.sessionId, locationId: d.locationId, brandId: d.brandId,
        target: d.target, type: d.type, qty: d.qty, createdAt: now, updatedAt: now,
      };
    }
    s.entries.put(saved);
    markInProgress(s, d.sessionId, d.locationId);
    return saved;
  });
}

export async function updateEntry(id, d, { merge = false } = {}) {
  return tx(ENTRY_STORES, 'readwrite', async (s) => {
    const cur = await req(s.entries.get(id));
    if (!cur) throw new UserError('Cette ligne n’existe plus.');
    await guardEditable(s, cur.sessionId, cur.locationId);
    const next = { ...cur, brandId: d.brandId, target: d.target, type: d.type, qty: d.qty, updatedAt: Date.now() };
    await validateEntry(s, next);
    const other = (await getAll(s.entries, 'sessionLocation', [cur.sessionId, cur.locationId]))
      .find((e) => e.id !== id && sameClass(e, next));
    if (other) {
      if (!merge) throw new DuplicateEntryError(other);
      s.entries.put({ ...other, qty: other.qty + next.qty, updatedAt: next.updatedAt });
      s.entries.delete(id);
    } else {
      s.entries.put(next);
    }
    markInProgress(s, cur.sessionId, cur.locationId);
  });
}

export async function deleteEntry(id) {
  return tx(ENTRY_STORES, 'readwrite', async (s) => {
    const cur = await req(s.entries.get(id));
    if (!cur) return;
    await guardEditable(s, cur.sessionId, cur.locationId);
    s.entries.delete(id);
    markInProgress(s, cur.sessionId, cur.locationId);
  });
}

/** "Finish and Save Zone": marks the whole location as completed (works with zero entries). */
export async function finishLocation(sessionId, locationId) {
  return tx(['sessions', 'progress'], 'readwrite', async (s) => {
    const ses = await req(s.sessions.get(sessionId));
    if (!ses || ses.status !== 'open') throw new UserError('Cet inventaire est clôturé et ne peut plus être modifié.');
    if (!ses.locationIds.includes(locationId)) throw new UserError('Cet emplacement ne fait pas partie de l’inventaire en cours.');
    s.progress.put({ sessionId, locationId, status: 'completed', completedAt: Date.now(), updatedAt: Date.now() });
  });
}

/** Reopens a completed location; it leaves the confirmed totals until finished again. */
export async function reopenLocation(sessionId, locationId) {
  return tx(['sessions', 'progress'], 'readwrite', async (s) => {
    const ses = await req(s.sessions.get(sessionId));
    if (!ses || ses.status !== 'open') throw new UserError('Cet inventaire est clôturé et ne peut plus être modifié.');
    markInProgress(s, sessionId, locationId);
  });
}

// ---------------------------------------------------------------- backup / restore
const DATA_STORES = [...INVENTORY_STORES, ...SHOP_STORES, ...TASK_STORES];

/** Snapshot of all data, read in ONE transaction so it is consistent. */
export async function exportData() {
  return tx(['meta', ...DATA_STORES, ...LOCAL_ONLY_STORES], 'readonly', async (s) => {
    const out = { settings: (await req(s.meta.get('settings'))).value };
    for (const n of DATA_STORES) out[n] = await getAll(s[n]);
    for (const n of LOCAL_ONLY_STORES) out[n] = await getAll(s[n]);
    return out;
  });
}

/**
 * Replaces ALL data in one transaction: if anything fails, the current data is left untouched.
 * Prescriptions exist only on one computer: they are replaced only if the backup contains some,
 * so restoring a phone's backup never erases the prescriptions of this computer.
 */
export async function replaceAllData(data) {
  return tx(['meta', ...DATA_STORES, ...LOCAL_ONLY_STORES], 'readwrite', async (s) => {
    if (data.prescriptions?.length) {
      for (const k of await req(s.prescriptions.getAllKeys())) s.prescriptions.delete(k);
      for (const row of data.prescriptions) s.prescriptions.put(row);
    }
    // Delete one by one (not clear()) so that each deletion is also sent to the store account.
    for (const n of DATA_STORES) for (const k of await req(s[n].getAllKeys())) s[n].delete(k);
    const st = data.settings;
    s.meta.put({ key: 'settings', value: { shopName: String(st.shopName || ''), targets: [...st.targets], types: [...st.types], setupDone: true } });
    for (const n of DATA_STORES) for (const row of data[n] || []) s[n].put(row);
  });
}

/** True if this device holds inventory OR shop data (customers, products, orders...) that a restore would replace. */
export async function hasInventoryData() {
  const names = ['sessions', 'entries', ...SHOP_STORES, ...TASK_STORES, ...LOCAL_ONLY_STORES];
  return tx(names, 'readonly', async (s) => {
    for (const n of names) if ((await req(s[n].count())) > 0) return true;
    return false;
  });
}

export async function getLastBackup() {
  return (await tx('meta', 'readonly', (s) => req(s.meta.get('lastBackup'))))?.value ?? null;
}
export async function setLastBackup(ms = Date.now()) {
  return tx('meta', 'readwrite', (s) => { s.meta.put({ key: 'lastBackup', value: ms }); });
}

// ---------------------------------------------------------------- shop layout (before a new inventory)
/**
 * Adapts the standard locations (E1…En, D1-S1…Dn-Sm) to the numbers given, in ONE transaction.
 * Refused while an inventory is open, so the current count can never lose a location.
 * Locations with history are archived (old reports stay complete), unused ones are deleted.
 */
export async function applyLayout(layout) {
  return tx(['locations', 'sessions', 'entries'], 'readwrite', async (s) => {
    if (await openSessionIn(s)) throw new UserError('Clôturez d’abord l’inventaire en cours.');
    const locations = await getAll(s.locations);
    const sessions = await getAll(s.sessions);
    const usedIds = new Set(sessions.flatMap((x) => x.locationIds));
    for (const e of await getAll(s.entries)) usedIds.add(e.locationId);
    let plan;
    try { plan = planLayout(locations, layout, (id) => usedIds.has(id), uid); }
    catch (e) { throw new UserError(e.message); }
    for (const l of plan.puts) s.locations.put(l);
    for (const id of plan.deletes) s.locations.delete(id);
    return plan.stats;
  });
}
