// Synchronisation avec le compte du magasin : envoie les changements notés (outbox), puis reçoit
// ceux des autres appareils. Le comptage fonctionne toujours sur les données de l'appareil.
import { tx, req, setRecording, SYNCED_STORES, recordId } from './db.js';
import * as cloud from './cloud.js';
import { checkRecord, localKey, sinceFrom, laterOf } from './sync-rules.js';

const DATA_STORES = SYNCED_STORES;
const PUSH_BATCH = 500;

let account = null;           // { storeId, name, city, email, accessToken, refreshToken, expiresAt, needsLogin }
let running = null;
let timer = null;
const listeners = new Set();
export const status = { state: 'off', pending: 0, lastSync: null, message: '' };

export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
function emit(event) { for (const fn of listeners) { try { fn(event); } catch (e) { console.error(e); } } }
function setStatus(patch) { Object.assign(status, patch); emit({ type: 'status' }); }

export const getAccount = () => account;
export const isLinked = () => !!account;

// ---------------------------------------------------------------- compte enregistré sur l'appareil
async function saveAccount(a) {
  await tx('meta', 'readwrite', (s) => { s.meta.put({ key: 'account', value: a }); }, { record: false });
  account = a;
}

export async function load() {
  const row = await tx('meta', 'readonly', (s) => req(s.meta.get('account')));
  account = row?.value || null;
  setRecording(!!account && cloud.cloudEnabled());
  if (account) {
    status.lastSync = (await tx('meta', 'readonly', (s) => req(s.meta.get('lastSync'))))?.value || null;
    await refreshPending();
    setStatus({ state: account.needsLogin ? 'relogin' : status.pending ? 'pending' : 'synced' });
  }
  return account;
}

export async function pendingCount() {
  return tx('outbox', 'readonly', (s) => req(s.outbox.count()));
}
async function refreshPending() { status.pending = account ? await pendingCount() : 0; }

async function token() {
  if (!account) throw new cloud.CloudError('Aucun magasin connecté.');
  if (account.needsLogin) throw new cloud.CloudError('Reconnectez-vous au magasin.', { status: 401 });
  if (account.expiresAt - 60000 > Date.now()) return account.accessToken;
  try {
    const s = await cloud.refresh(account.refreshToken);
    await saveAccount({ ...account, accessToken: s.accessToken, refreshToken: s.refreshToken, expiresAt: s.expiresAt });
    return account.accessToken;
  } catch (e) {
    if (!e.offline && (e.status === 400 || e.status === 401 || e.status === 403)) {
      await saveAccount({ ...account, needsLogin: true });
    }
    throw e;
  }
}

/** Appel au serveur avec le jeton ; si le serveur le refuse (expiré, révoqué), on le renouvelle une fois. */
async function authed(fn) {
  try {
    return await fn(await token());
  } catch (e) {
    if (e.status !== 401 || account?.needsLogin) throw e;
    await saveAccount({ ...account, expiresAt: 0 });
    return fn(await token());
  }
}

// ---------------------------------------------------------------- envoi
async function pushAll() {
  for (;;) {
    const batch = await tx(['outbox', 'meta', ...DATA_STORES], 'readonly', async (s) => {
      const marks = (await req(s.outbox.getAll())).slice(0, PUSH_BATCH);
      const rows = [];
      for (const m of marks) {
        let value;
        if (m.kind === 'settings') value = (await req(s.meta.get('settings')))?.value;
        else value = await req(s[m.kind].get(localKey(m.kind, m.id)));
        rows.push({ store_id: account.storeId, kind: m.kind, id: m.id, data: value ?? null, deleted: value == null });
      }
      return { marks, rows };
    });
    if (!batch.marks.length) return;
    await authed((t) => cloud.pushRecords(t, batch.rows));
    // Retire de l'outbox ce qui a été envoyé, sauf ce qui a encore changé pendant l'envoi.
    await tx('outbox', 'readwrite', async (s) => {
      for (const m of batch.marks) {
        const cur = await req(s.outbox.get(m.key));
        if (cur && cur.seq === m.seq) s.outbox.delete(m.key);
      }
    }, { record: false });
    if (batch.marks.length < PUSH_BATCH) return;
  }
}

// ---------------------------------------------------------------- réception
async function pullAll() {
  const cursorRow = await tx('meta', 'readonly', (s) => req(s.meta.get('syncCursor')));
  const since = sinceFrom(cursorRow?.value);
  let offset = 0, newest = cursorRow?.value || null, changed = 0, skipped = 0;
  for (;;) {
    const rows = await authed((t) => cloud.pullRecords(t, account.storeId, since, offset));
    if (!Array.isArray(rows)) throw new cloud.CloudError('Réponse du serveur invalide.');
    const res = await applyRemote(rows);
    changed += res.changed; skipped += res.skipped;
    for (const r of rows) newest = laterOf(newest, r.updated_at);
    if (rows.length < cloud.PAGE) break;
    offset += rows.length;
  }
  await tx('meta', 'readwrite', (s) => { s.meta.put({ key: 'syncCursor', value: newest }); }, { record: false });
  if (skipped) console.warn(`${skipped} enregistrement(s) reçus ignorés (format incorrect).`);
  return changed;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Écrit les lignes reçues. Une ligne modifiée ici et pas encore envoyée garde la version de l'appareil. */
export async function applyRemote(rows) {
  return tx(['outbox', 'meta', ...DATA_STORES], 'readwrite', async (s) => {
    let changed = 0, skipped = 0;
    for (const r of rows) {
      if (!checkRecord(r)) { skipped++; continue; }
      if (await req(s.outbox.get(`${r.kind}/${r.id}`))) continue;
      if (r.kind === 'settings') {
        const cur = (await req(s.meta.get('settings')))?.value;
        const value = r.data;
        if (!same(cur, value)) { s.meta.put({ key: 'settings', value }); changed++; }
        continue;
      }
      const key = localKey(r.kind, r.id);
      const cur = await req(s[r.kind].get(key));
      if (r.deleted) { if (cur) { s[r.kind].delete(key); changed++; } }
      else if (!same(cur, r.data)) { s[r.kind].put(r.data); changed++; }
    }
    return { changed, skipped };
  }, { record: false });
}

// ---------------------------------------------------------------- cycle
export function syncNow() {
  if (!account || !cloud.cloudEnabled()) return Promise.resolve();
  if (running) return running.then(() => (status.pending ? syncNow() : undefined));
  running = (async () => {
    setStatus({ state: 'syncing', message: '' });
    try {
      await pushAll();
      const changed = await pullAll();
      const now = new Date().toISOString();
      await tx('meta', 'readwrite', (s) => { s.meta.put({ key: 'lastSync', value: now }); }, { record: false });
      await refreshPending();
      setStatus({ state: status.pending ? 'pending' : 'synced', lastSync: now, message: '' });
      if (changed) emit({ type: 'data', changed });
    } catch (e) {
      await refreshPending().catch(() => {});
      if (account?.needsLogin) setStatus({ state: 'relogin', message: 'Reconnectez-vous au magasin pour reprendre la synchronisation.' });
      else if (e.offline) setStatus({ state: 'offline', message: '' });
      else setStatus({ state: 'error', message: e.message || String(e) });
    }
  })().finally(() => { running = null; });
  return running;
}

/** À appeler après chaque modification locale : envoi groupé 2 secondes plus tard. */
export function schedule(delay = 2000) {
  if (!account) return;
  pendingCount().then((n) => { status.pending = n; if (status.state !== 'syncing') setStatus({ state: n ? 'pending' : status.state }); }).catch(() => {});
  clearTimeout(timer);
  timer = setTimeout(() => { syncNow(); }, delay);
}

let started = false;
export function startAutoSync() {
  if (started) return;
  started = true;
  window.addEventListener('online', () => syncNow());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow(); });
  setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, 60000);
  syncNow();
}

// ---------------------------------------------------------------- liaison et déconnexion
async function wipeLocal() {
  await tx(['meta', 'outbox', ...DATA_STORES], 'readwrite', async (s) => {
    for (const n of DATA_STORES) s[n].clear();
    s.outbox.clear();
    for (const k of ['settings', 'syncCursor', 'lastSync', 'account', 'lastBackup']) s.meta.delete(k);
  }, { record: false });
}

/** Note TOUTES les données de l'appareil pour les envoyer (déplacement des données vers le magasin). */
async function markAllForUpload() {
  await tx(['meta', 'outbox', ...DATA_STORES], 'readwrite', async (s) => {
    const mark = (kind, id) => s.outbox.put({ key: `${kind}/${id}`, kind, id, seq: 'init' });
    if (await req(s.meta.get('settings'))) mark('settings', 'settings');
    for (const n of DATA_STORES) for (const v of await req(s[n].getAll())) mark(n, recordId(n, v));
  }, { record: false });
}

/**
 * Relie l'appareil au magasin.
 * mode 'upload'   : les données de l'appareil deviennent celles du magasin (magasin vide).
 * mode 'download' : les données de l'appareil sont remplacées par celles du magasin.
 */
export async function link(session, store, mode) {
  const a = {
    storeId: store.id, name: store.name, city: store.city, email: session.email || '',
    accessToken: session.accessToken, refreshToken: session.refreshToken, expiresAt: session.expiresAt, needsLogin: false,
  };
  if (mode === 'download') await wipeLocal();
  await saveAccount(a);
  if (mode === 'upload') {
    await tx('meta', 'readwrite', async (s) => {
      const row = await req(s.meta.get('settings'));
      if (row && !row.value.shopName) s.meta.put({ key: 'settings', value: { ...row.value, shopName: `${store.name} – ${store.city}` } });
    }, { record: false });
    await markAllForUpload();
  }
  setRecording(true);
  await refreshPending();
  await syncNow();
  if (status.state === 'error' || status.state === 'offline' || status.state === 'relogin') {
    throw new cloud.CloudError(status.message || 'La synchronisation n’a pas pu se faire. Elle reprendra automatiquement.', { offline: status.state === 'offline' });
  }
}

/** Remplace les jetons après une nouvelle connexion au même magasin (reprise de la synchronisation). */
export async function relogin(session) {
  if (!account || session.userId !== account.storeId) throw new cloud.CloudError('Ce n’est pas le magasin relié à cet appareil.');
  await saveAccount({ ...account, accessToken: session.accessToken, refreshToken: session.refreshToken, expiresAt: session.expiresAt, needsLogin: false });
  setRecording(true);
  return syncNow();
}

/** Déconnexion : retire les données du magasin de cet appareil (elles restent en ligne). */
export async function logout() {
  clearTimeout(timer);
  if (running) await running;
  const t = account?.accessToken;
  setRecording(false);
  await wipeLocal();
  account = null;
  setStatus({ state: 'off', pending: 0, lastSync: null, message: '' });
  if (t) cloud.signOut(t);
}
