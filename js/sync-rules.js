// Règles pures de la synchronisation (testées sans navigateur).
import { checkShopRecord } from './shop-rules.js';

export const KINDS = ['settings', 'brands', 'locations', 'sessions', 'progress', 'entries', 'products', 'movements', 'customers', 'orders', 'payments', 'tasks', 'glasses'];

const isStr = (v, max = 500) => typeof v === 'string' && v.length > 0 && v.length < max;
const isInt = (v, min = 0) => Number.isSafeInteger(v) && v >= min;
const isTime = (v) => v == null || (typeof v === 'number' && Number.isFinite(v));
const isBool = (v) => v === undefined || typeof v === 'boolean';
const strList = (v) => Array.isArray(v) && v.length > 0 && v.length <= 200 && v.every((x) => isStr(x));

/** Identifiant d'un enregistrement synchronisé. */
export function idOf(kind, data) {
  if (kind === 'settings') return 'settings';
  if (kind === 'progress') return `${data?.sessionId}|${data?.locationId}`;
  return data?.id;
}

/**
 * Vérifie un enregistrement reçu du serveur avant de l'écrire sur l'appareil.
 * Retourne true si la ligne est utilisable. Une ligne refusée est ignorée (jamais écrite).
 */
export function checkRecord(row) {
  if (!row || !KINDS.includes(row.kind) || !isStr(row.id, 201)) return false;
  if (row.deleted) return row.kind !== 'settings';
  const d = row.data;
  if (!d || typeof d !== 'object' || Array.isArray(d)) return false;
  if (idOf(row.kind, d) !== row.id) return false;
  switch (row.kind) {
    case 'settings':
      return strList(d.targets) && strList(d.types) && (d.shopName == null || (typeof d.shopName === 'string' && d.shopName.length < 500))
        && ['ownerName', 'shopEmail', 'shopPhone', 'shopAddress'].every((k) => d[k] == null || (typeof d[k] === 'string' && d[k].length < 500));
    case 'brands':
      return isStr(d.name) && isBool(d.archived) && isTime(d.createdAt);
    case 'locations':
      return isStr(d.code) && typeof d.group === 'string' && Number.isFinite(d.order) && (d.capacity == null || isInt(d.capacity)) && isBool(d.archived);
    case 'sessions':
      return isStr(d.title) && /^\d{4}-\d{2}-\d{2}$/.test(d.date) && ['open', 'closed'].includes(d.status)
        && Array.isArray(d.locationIds) && d.locationIds.every((x) => isStr(x)) && isTime(d.createdAt);
    case 'progress':
      return isStr(d.sessionId) && isStr(d.locationId) && ['in_progress', 'completed'].includes(d.status);
    case 'entries':
      return isStr(d.sessionId) && isStr(d.locationId) && isStr(d.brandId) && isStr(d.target) && isStr(d.type)
        && isInt(d.qty) && d.qty <= 999999 && isTime(d.createdAt);
    case 'products': case 'movements': case 'customers': case 'orders': case 'payments': case 'tasks': case 'glasses':
      return checkShopRecord(row.kind, d);
    default:
      return false;
  }
}

/** Clé IndexedDB d'un enregistrement à partir de son identifiant synchronisé. */
export function localKey(kind, id) {
  return kind === 'progress' ? id.split('|') : id;
}

/**
 * Date à partir de laquelle demander les changements au serveur. On recule de quelques minutes :
 * une écriture validée un peu en retard sur le serveur peut porter une heure plus ancienne.
 * Relire une ligne déjà connue est sans effet.
 */
export const OVERLAP_MS = 5 * 60 * 1000;
export function sinceFrom(cursor) {
  if (!cursor) return null;
  const t = Date.parse(cursor);
  return Number.isFinite(t) ? new Date(t - OVERLAP_MS).toISOString() : null;
}

export function laterOf(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  return Date.parse(b) > Date.parse(a) ? b : a;
}

/** Masque une adresse e-mail pour l'afficher : « ma***@gmail.com ». */
export function maskEmail(email) {
  const [u, d] = String(email || '').split('@');
  if (!d) return '';
  return `${u.slice(0, 2)}***@${d}`;
}

/** Contrôle du nom ou de la ville d'un magasin. */
export function cleanStorePart(s) {
  return String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
}
export function checkStoreForm({ name, city, email, key, key2 }) {
  const errors = {};
  if (!cleanStorePart(name)) errors.name = 'Indiquez le nom du magasin.';
  else if (cleanStorePart(name).length > 80) errors.name = '80 caractères au maximum.';
  if (!cleanStorePart(city)) errors.city = 'Indiquez la ville.';
  else if (cleanStorePart(city).length > 80) errors.city = '80 caractères au maximum.';
  if (email !== undefined && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())) errors.email = 'Adresse e-mail incorrecte.';
  if (key !== undefined && String(key).length < 8) errors.key = 'Le mot de passe doit contenir au moins 8 caractères.';
  else if (key !== undefined && String(key).length > 72) errors.key = '72 caractères au maximum.';
  if (key2 !== undefined && key2 !== key) errors.key2 = 'Les deux mots de passe ne sont pas identiques.';
  return errors;
}
