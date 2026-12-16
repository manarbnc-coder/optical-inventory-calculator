// Minimal IndexedDB wrapper. All writes go through tx(), which resolves only
// when the transaction has been committed to disk, and rejects otherwise.
const DB_NAME = 'optical-inventory';
const DB_VERSION = 1;
let dbPromise = null;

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

/**
 * Run fn inside one transaction. fn receives an object of object stores.
 * If fn throws, the whole transaction is aborted (nothing is written).
 */
export async function tx(storeNames, mode, fn) {
  const db = await openDB();
  const names = [].concat(storeNames);
  return new Promise((resolve, reject) => {
    let t;
    try { t = db.transaction(names, mode, { durability: 'strict' }); }
    catch (e) { return reject(e); }
    let result, failed = null;
    t.oncomplete = () => (failed ? reject(failed) : resolve(result));
    t.onabort = () => reject(failed || t.error || new Error('L’enregistrement a été annulé par le navigateur.'));
    t.onerror = (ev) => { ev.preventDefault?.(); };
    const stores = Object.fromEntries(names.map((n) => [n, t.objectStore(n)]));
    Promise.resolve().then(() => fn(stores)).then(
      (v) => { result = v; },
      (err) => { failed = err; try { t.abort(); } catch { reject(err); } }
    );
  });
}
