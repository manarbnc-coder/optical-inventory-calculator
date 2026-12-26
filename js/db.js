// Minimal IndexedDB wrapper. All writes go through tx(), which resolves only
// when the transaction has been committed to disk, and rejects otherwise.
const DB_NAME = 'optical-inventory';
const DB_VERSION = 5;

// Stores whose changes are synchronised with the store account (when one is connected).
export const INVENTORY_STORES = ['brands', 'locations', 'sessions', 'progress', 'entries'];
export const SHOP_STORES = ['products', 'movements', 'customers', 'orders', 'payments'];
// v1.8 : tâches manuelles ; v1.9 : références de lunettes des clients. Groupe à part : le serveur doit autoriser
// ces types (script SQL), sinon ils attendent sur l'appareil sans bloquer le reste.
export const TASK_STORES = ['tasks', 'glasses'];
export const SYNCED_STORES = [...INVENTORY_STORES, ...SHOP_STORES, ...TASK_STORES];
// Gardé UNIQUEMENT sur cet appareil : jamais envoyé, jamais effacé par une déconnexion.
export const LOCAL_ONLY_STORES = ['prescriptions'];
let dbPromise = null;

// Changes are noted for sending only while a store account is connected (see sync.js).
let recording = false;
export function setRecording(on) { recording = !!on; }
export const isRecording = () => recording;
let afterRecordedWrite = null;
/** fn is called after each committed transaction that noted changes to send. */
export function onRecordedWrite(fn) { afterRecordedWrite = fn; }

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in self)) return reject(new Error('Ce navigateur ne permet pas le stockage local (IndexedDB).'));
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = (e) => {
      const db = r.result;
      // Migrations only ever ADD stores/indexes, so updates never lose data.
      if (e.oldVersion < 1) {
        db.createObjectStore('meta', { keyPath: 'key' });
        db.createObjectStore('brands', { keyPath: 'id' });
        db.createObjectStore('locations', { keyPath: 'id' });
        db.createObjectStore('sessions', { keyPath: 'id' });
        const p = db.createObjectStore('progress', { keyPath: ['sessionId', 'locationId'] });
        p.createIndex('session', 'sessionId');
        const en = db.createObjectStore('entries', { keyPath: 'id' });
        en.createIndex('session', 'sessionId');
        en.createIndex('sessionLocation', ['sessionId', 'locationId']);
        en.createIndex('brand', 'brandId');
        en.createIndex('location', 'locationId');
      }
      if (e.oldVersion < 2) {
        // Changes waiting to be sent to the store account: one row per changed record.
        db.createObjectStore('outbox', { keyPath: 'key' });
      }
      if (e.oldVersion < 3) {
        // Gestion du magasin (v1.4). Ajout seulement : les données d'inventaire ne sont pas touchées.
        const pr = db.createObjectStore('products', { keyPath: 'id' });
        pr.createIndex('brand', 'brandId');
        const mv = db.createObjectStore('movements', { keyPath: 'id' });
        mv.createIndex('product', 'productId');
        mv.createIndex('order', 'orderId');
        db.createObjectStore('customers', { keyPath: 'id' });
        const od = db.createObjectStore('orders', { keyPath: 'id' });
        od.createIndex('customer', 'customerId');
        const pa = db.createObjectStore('payments', { keyPath: 'id' });
        pa.createIndex('order', 'orderId');
        const rx = db.createObjectStore('prescriptions', { keyPath: 'id' });
        rx.createIndex('customer', 'customerId');
      }
      if (e.oldVersion < 4) {
        // Tâches manuelles (v1.8). Ajout seulement : rien d'autre n'est touché.
        db.createObjectStore('tasks', { keyPath: 'id' });
      }
      if (e.oldVersion < 5) {
        // Références de lunettes des clients (v1.9). Ajout seulement.
        const gl = db.createObjectStore('glasses', { keyPath: 'id' });
        gl.createIndex('customer', 'customerId');
      }
    };
    r.onsuccess = () => {
      const db = r.result;
      db.onversionchange = () => { db.close(); location.reload(); };
      resolve(db);
    };
    r.onerror = () => { dbPromise = null; reject(r.error || new Error('Impossible d’ouvrir le stockage local.')); };
    r.onblocked = () => reject(new Error('Le stockage local est bloqué par un autre onglet de l’application. Fermez les autres onglets et rechargez.'));
  });
  return dbPromise;
}

export const req = (r) => new Promise((resolve, reject) => {
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});

/** Identifier of a record in the synchronised data: "id", or "sessionId|locationId" for progress. */
export function recordId(kind, valueOrKey, isKey = false) {
  if (kind === 'progress') {
    const k = isKey ? valueOrKey : [valueOrKey.sessionId, valueOrKey.locationId];
    return `${k[0]}|${k[1]}`;
  }
  return isKey ? String(valueOrKey) : String(valueOrKey.id);
}

const newSeq = () => Date.now().toString(36) + Math.random().toString(36).slice(2);

/** Wraps an object store so that every put/delete is also noted in the outbox (same transaction). */
function recorded(name, store, outbox) {
  const mark = (kind, id) => outbox.put({ key: `${kind}/${id}`, kind, id, seq: newSeq() });
  return new Proxy(store, {
    get(target, prop) {
      if (prop === 'put') {
        return (value) => {
          const r = target.put(value);
          if (name === 'meta') { if (value?.key === 'settings') mark('settings', 'settings'); } else mark(name, recordId(name, value));
          return r;
        };
      }
      if (prop === 'delete') {
        return (key) => {
          const r = target.delete(key);
          if (name !== 'meta') mark(name, recordId(name, key, true));
          return r;
        };
      }
      if (prop === 'clear') throw new Error('clear() is not allowed on recorded stores');
      const v = target[prop];
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
}

/**
 * Run fn inside one transaction. fn receives an object of object stores.
 * If fn throws, the whole transaction is aborted (nothing is written).
 * Writes to synchronised stores are recorded in the outbox unless { record: false }.
 */
export async function tx(storeNames, mode, fn, { record = true } = {}) {
  const db = await openDB();
  const names = [].concat(storeNames);
  const rec = recording && record && mode === 'readwrite' && names.some((n) => n === 'meta' || SYNCED_STORES.includes(n));
  const all = rec && !names.includes('outbox') ? [...names, 'outbox'] : names;
  return new Promise((resolve, reject) => {
    let t;
    try { t = db.transaction(all, mode, { durability: 'strict' }); }
    catch (e) { return reject(e); }
    let result, failed = null;
    t.oncomplete = () => {
      if (failed) return reject(failed);
      resolve(result);
      if (rec) { try { afterRecordedWrite?.(); } catch (e) { console.error(e); } }
    };
    t.onabort = () => reject(failed || t.error || new Error('L’enregistrement a été annulé par le navigateur.'));
    t.onerror = (ev) => { ev.preventDefault?.(); };
    const outbox = rec ? t.objectStore('outbox') : null;
    const stores = Object.fromEntries(all.map((n) => {
      const os = t.objectStore(n);
      return [n, rec && (n === 'meta' || SYNCED_STORES.includes(n)) ? recorded(n, os, outbox) : os];
    }));
    Promise.resolve().then(() => fn(stores)).then(
      (v) => { result = v; },
      (err) => { failed = err; try { t.abort(); } catch { reject(err); } }
    );
  });
}
