// Sauvegarde / restauration : format, validation stricte, chiffrement facultatif.
// Fonctions pures (sans IndexedDB) pour pouvoir être testées.
import { checkShopRecord } from './shop-rules.js';

export const BACKUP_FORMAT = 'optical-inventory-backup';
export const ENCRYPTED_FORMAT = 'optical-inventory-backup-encrypted';
export const BACKUP_VERSION = 2; // 2 = inventaire + magasin (v1.4) ; les fichiers version 1 restent acceptés
export const PBKDF2_ITERATIONS = 600000;
export const MAX_BACKUP_BYTES = 50_000_000;
const STORES = ['brands', 'locations', 'sessions', 'progress', 'entries'];
const SHOP = ['products', 'movements', 'customers', 'orders', 'payments', 'prescriptions', 'tasks', 'glasses'];

export class BackupError extends Error {
  constructor(msg) { super(msg); this.name = 'BackupError'; }
}

const enc = new TextEncoder();
const dec = new TextDecoder();
const b64 = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const unb64 = (str) => {
  const s = atob(str);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
};

async function sha256Hex(text) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)));
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** data: { settings, brands, locations, sessions, progress, entries } */
export async function makeBackup(data, now = Date.now()) {
  data = { ...data };
  for (const k of SHOP) if (!Array.isArray(data[k])) data[k] = [];
  const payload = JSON.stringify(data);
  return JSON.stringify({ format: BACKUP_FORMAT, version: BACKUP_VERSION, createdAt: new Date(now).toISOString(), sha256: await sha256Hex(payload), data });
}

async function deriveKey(password, salt, iterations) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export function checkPassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8) throw new BackupError('Le mot de passe de sauvegarde doit contenir au moins 8 caractères.');
}

export async function encryptBackup(json, password, iterations = PBKDF2_ITERATIONS) {
  checkPassword(password);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, iterations);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(json)));
  return JSON.stringify({
    format: ENCRYPTED_FORMAT, version: BACKUP_VERSION,
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations, salt: b64(salt) },
    cipher: { name: 'AES-GCM', iv: b64(iv) }, data: b64(ct),
  });
}

/** Lit le texte d'un fichier de sauvegarde. Retourne { encrypted:true } ou l'objet sauvegarde validé. */
export function parseBackupText(text) {
  if (typeof text !== 'string' || text.length > MAX_BACKUP_BYTES) throw new BackupError('Fichier trop volumineux pour une sauvegarde.');
  let obj;
  try { obj = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { throw new BackupError('Ce fichier n’est pas une sauvegarde valide (format illisible).'); }
  if (obj?.format === ENCRYPTED_FORMAT) return { encrypted: true, envelope: obj };
  if (obj?.format !== BACKUP_FORMAT) throw new BackupError('Ce fichier n’est pas une sauvegarde de cette application.');
  return { encrypted: false, backup: obj };
}

export async function decryptBackup(envelope, password) {
  try {
    const { kdf, cipher } = envelope;
    if (kdf?.name !== 'PBKDF2' || kdf.hash !== 'SHA-256' || cipher?.name !== 'AES-GCM') throw new Error('format');
    const iterations = Number(kdf.iterations);
    if (!Number.isInteger(iterations) || iterations < 100000 || iterations > 10000000) throw new Error('format');
    const key = await deriveKey(password, unb64(kdf.salt), iterations);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(cipher.iv) }, key, unb64(envelope.data));
    return dec.decode(pt);
  } catch (e) {
    throw new BackupError('Impossible de déchiffrer : mot de passe incorrect ou fichier endommagé.');
  }
}

const isStr = (v) => typeof v === 'string' && v.length > 0 && v.length < 500;
const isInt = (v, min = 0) => Number.isSafeInteger(v) && v >= min;
const isTime = (v) => v == null || (typeof v === 'number' && Number.isFinite(v));

/** Vérifie intégrité (empreinte SHA-256) et cohérence de toutes les données. Retourne un résumé. */
export async function validateBackup(backup) {
  if (backup.version !== 1 && backup.version !== BACKUP_VERSION) throw new BackupError(`Version de sauvegarde non prise en charge (${backup.version}).`);
  const d = backup.data;
  const fail = (msg) => { throw new BackupError(`Sauvegarde invalide : ${msg}.`); };
  if (!d || typeof d !== 'object') fail('données absentes');
  if (backup.sha256 !== await sha256Hex(JSON.stringify(d))) fail('le contenu a été modifié ou endommagé (empreinte incorrecte)');
  for (const s of STORES) if (!Array.isArray(d[s])) fail(`liste « ${s} » absente`);
  const st = d.settings;
  if (!st || !Array.isArray(st.targets) || !Array.isArray(st.types) || !st.targets.every(isStr) || !st.types.every(isStr)
    || !st.targets.length || !st.types.length || !(st.shopName == null || (typeof st.shopName === 'string' && st.shopName.length < 500))) fail('paramètres incorrects');

  const ids = (list, name) => {
    const set = new Set();
    for (const x of list) {
      if (!isStr(x?.id)) fail(`identifiant manquant dans « ${name} »`);
      if (set.has(x.id)) fail(`identifiant en double dans « ${name} »`);
      set.add(x.id);
    }
    return set;
  };
  const brandIds = ids(d.brands, 'marques');
  const locIds = ids(d.locations, 'emplacements');
  const sesIds = ids(d.sessions, 'inventaires');
  ids(d.entries, 'lignes');
  for (const b of d.brands) if (!isStr(b.name)) fail('marque sans nom');
  for (const l of d.locations) if (!isStr(l.code) || typeof l.group !== 'string' || !Number.isFinite(l.order) || !(l.capacity == null || isInt(l.capacity))) fail(`emplacement incorrect (${l.code})`);
  let open = 0;
  const sesById = new Map(d.sessions.map((s) => [s.id, s]));
  for (const s of d.sessions) {
    if (!isStr(s.title) || !/^\d{4}-\d{2}-\d{2}$/.test(s.date) || !['open', 'closed'].includes(s.status)
      || !Array.isArray(s.locationIds) || !s.locationIds.every((x) => locIds.has(x)) || !isTime(s.createdAt)) fail(`inventaire incorrect (${s.title})`);
    if (s.status === 'open') open++;
  }
  if (open > 1) fail('plusieurs inventaires en cours');
  const pkeys = new Set();
  for (const p of d.progress) {
    if (!sesIds.has(p.sessionId) || !locIds.has(p.locationId) || !['in_progress', 'completed'].includes(p.status)) fail('avancement incorrect');
    const k = p.sessionId + '|' + p.locationId;
    if (pkeys.has(k)) fail('avancement en double');
    pkeys.add(k);
  }
  for (const e of d.entries) {
    if (!sesIds.has(e.sessionId) || !locIds.has(e.locationId) || !brandIds.has(e.brandId)
      || !isStr(e.target) || !isStr(e.type) || !isInt(e.qty) || e.qty > 999999 || !isTime(e.createdAt)) fail('ligne d’inventaire incorrecte');
    if (!sesById.get(e.sessionId).locationIds.includes(e.locationId)) fail('ligne hors des emplacements de son inventaire');
  }
  const qty = d.entries.reduce((a, e) => a + e.qty, 0);

  // Gestion du magasin (version 2). Une sauvegarde version 1 n'en contient pas : listes vides.
  if (backup.version === 1) { for (const k of SHOP) if (d[k] !== undefined) fail(`« ${k} » inattendu dans une sauvegarde version 1`); }
  else for (const k of SHOP) if (!Array.isArray(d[k])) fail(`liste « ${k} » absente`);
  const shop = Object.fromEntries(SHOP.map((k) => [k, d[k] || []]));
  const labels = { products: 'produit', movements: 'mouvement de stock', customers: 'client', orders: 'commande', payments: 'paiement', prescriptions: 'ordonnance', tasks: 'tâche', glasses: 'référence de lunettes' };
  for (const k of SHOP) {
    ids(shop[k], k);
    for (const r of shop[k]) if (!checkShopRecord(k, r)) fail(`${labels[k]} incorrect`);
  }
  const productIds = new Set(shop.products.map((p) => p.id));
  const customerIds = new Set(shop.customers.map((c) => c.id));
  const orderIds = new Set(shop.orders.map((o) => o.id));
  for (const m of shop.movements) if (!productIds.has(m.productId)) fail('mouvement de stock sans produit');
  for (const p of shop.payments) if (!orderIds.has(p.orderId)) fail('paiement sans commande');
  for (const o of shop.orders) if (o.customerId && !customerIds.has(o.customerId)) fail('commande liée à un client absent');
  for (const g of shop.glasses) if (!customerIds.has(g.customerId)) fail('référence de lunettes sans client');
  for (const r of shop.prescriptions) if (!customerIds.has(r.customerId)) fail('ordonnance liée à un client absent');
  for (const p of shop.products) if (p.brandId && !brandIds.has(p.brandId)) fail('produit lié à une marque absente');

  return {
    createdAt: backup.createdAt, version: backup.version, sessions: d.sessions.length, entries: d.entries.length, brands: d.brands.length,
    locations: d.locations.length, qty, openSession: open === 1,
    products: shop.products.length, customers: shop.customers.length, orders: shop.orders.length, payments: shop.payments.length, prescriptions: shop.prescriptions.length,
  };
}
