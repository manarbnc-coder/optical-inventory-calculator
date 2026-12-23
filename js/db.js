// Minimal IndexedDB wrapper. All writes go through tx(), which resolves only
// when the transaction has been committed to disk, and rejects otherwise.
const DB_NAME = 'optical-inventory';
const DB_VERSION = 2;

// Stores whose changes are synchronised with the store account (when one is connected).
export const SYNCED_STORES = ['brands', 'locations', 'sessions', 'progress', 'entries'];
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
