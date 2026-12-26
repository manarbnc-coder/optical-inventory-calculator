// Client minimal pour Supabase (authentification + table records), sans bibliothèque externe.
import { CLOUD_URL, CLOUD_KEY } from './config.js';

export const cloudEnabled = () => !!(CLOUD_URL && CLOUD_KEY);
export const appUrl = () => location.origin + location.pathname;

export class CloudError extends Error {
  constructor(message, { status = 0, code = '', offline = false } = {}) {
    super(message);
    this.name = 'CloudError';
    this.status = status; this.code = code; this.offline = offline;
  }
}

const TIMEOUT_MS = 20000;

async function call(path, { method = 'GET', body, token, headers = {}, query } = {}) {
  if (!cloudEnabled()) throw new CloudError('Les comptes magasins ne sont pas configurés.');
  const url = new URL(CLOUD_URL.replace(/\/+$/, '') + path);
  if (query) for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: {
        apikey: CLOUD_KEY,
        Authorization: `Bearer ${token || CLOUD_KEY}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
  } catch {
    throw new CloudError('Pas de connexion Internet (ou serveur injoignable).', { offline: true });
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    const code = data?.error_code || data?.code || data?.error || '';
    const msg = data?.msg || data?.message || data?.error_description || `Erreur du serveur (${res.status}).`;
    throw new CloudError(msg, { status: res.status, code: String(code) });
  }
  return data;
}

// ---------------------------------------------------------------- comptes
export async function nameTaken(name, city) {
  return !!(await call('/rest/v1/rpc/store_name_taken', { method: 'POST', body: { p_name: name, p_city: city } }));
}

export async function loginEmail(name, city) {
  const r = await call('/rest/v1/rpc/store_login_email', { method: 'POST', body: { p_name: name, p_city: city } });
  return typeof r === 'string' && r ? r : null;
}

/** Inscription. Renvoie une session, ou null si l'adresse doit d'abord être confirmée. */
export async function signUp({ email, key, name, city }) {
  let r;
  try {
    r = await call('/auth/v1/signup', {
      method: 'POST', query: { redirect_to: appUrl() },
      body: { email, password: key, data: { store_name: name, store_city: city } },
    });
  } catch (e) {
    if (emailBlocked(e)) throw new CloudError(EMAIL_SETUP, e);
    if (e.status >= 500 || /database error/i.test(e.message)) {
      throw new CloudError('Ce magasin (nom + ville) existe déjà, ou le serveur a refusé la création. Essayez de vous connecter.', e);
    }
    if (/already registered|already been registered|user_already_exists|email_exists/i.test(e.message + e.code)) {
      throw new CloudError('Cette adresse e-mail est déjà utilisée par un autre magasin.', e);
    }
    throw e;
  }
  return r?.access_token ? toSession(r) : null;
}

export async function signIn(email, key) {
  try {
    return toSession(await call('/auth/v1/token', { method: 'POST', query: { grant_type: 'password' }, body: { email, password: key } }));
  } catch (e) {
    if (/email not confirmed|email_not_confirmed/i.test(e.message + e.code)) {
      throw new CloudError('L’adresse e-mail du magasin n’est pas encore confirmée : ouvrez le lien reçu par e-mail, puis réessayez.', e);
    }
    if (e.status === 400 || /invalid/i.test(e.code)) throw new CloudError('Nom du magasin, ville ou mot de passe incorrects.', e);
    if (e.status === 429) throw new CloudError('Trop d’essais. Patientez quelques minutes avant de réessayer.', e);
    throw e;
  }
}

export async function refresh(refreshToken) {
  return toSession(await call('/auth/v1/token', { method: 'POST', query: { grant_type: 'refresh_token' }, body: { refresh_token: refreshToken } }));
}

const EMAIL_SETUP = 'L’envoi d’e-mails n’est pas encore configuré sur le serveur (Supabase n’envoie qu’aux membres de son équipe sans service d’e-mail). Contactez la personne qui gère l’application.';
const emailBlocked = (e) => /not authorized|email_address_not_authorized|over_email_send_rate_limit|rate limit/i.test(e.message + e.code);

export async function sendRecovery(email) {
  try {
    await call('/auth/v1/recover', { method: 'POST', query: { redirect_to: appUrl() }, body: { email } });
  } catch (e) {
    if (emailBlocked(e)) throw new CloudError(EMAIL_SETUP, e);
    throw e;
  }
}

export async function setKey(token, key) {
  await call('/auth/v1/user', { method: 'PUT', token, body: { password: key } });
}

export async function getUser(token) {
  return call('/auth/v1/user', { token });
}

export async function signOut(token) {
  await call('/auth/v1/logout', { method: 'POST', token }).catch(() => {});
}

export async function myStore(token) {
  const rows = await call('/rest/v1/stores', { token, query: { select: 'id,name,city' } });
  return rows?.[0] || null;
}

function toSession(r) {
  if (!r?.access_token || !r?.refresh_token || !r?.user?.id) throw new CloudError('Réponse de connexion invalide.');
  return {
    accessToken: r.access_token,
    refreshToken: r.refresh_token,
    expiresAt: Date.now() + (Number(r.expires_in) || 3600) * 1000,
    userId: r.user.id,
    email: r.user.email || '',
  };
}

// ---------------------------------------------------------------- données
export const PAGE = 1000;

export async function pushRecords(token, rows) {
  if (!rows.length) return;
  await call('/rest/v1/records', {
    method: 'POST', token, body: rows,
    query: { on_conflict: 'store_id,kind,id' },
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
  });
}

export async function pullRecords(token, storeId, since, offset = 0) {
  return call('/rest/v1/records', {
    token,
    query: {
      select: 'kind,id,data,deleted,updated_at',
      store_id: `eq.${storeId}`,
      ...(since ? { updated_at: `gte.${since}` } : {}),
      order: 'updated_at.asc,kind.asc,id.asc',
      limit: String(PAGE), offset: String(offset),
    },
  });
}

export async function storeHasData(token, storeId) {
  const r = await call('/rest/v1/records', { token, query: { select: 'id', store_id: `eq.${storeId}`, limit: '1' } });
  return Array.isArray(r) && r.length > 0;
}

/** Lit les jetons d'un lien reçu par e-mail (#access_token=...&type=recovery). */
export function readAuthHash(hash) {
  const h = String(hash || '').replace(/^#\/?/, '');
  if (!/(^|&)(access_token|error_description|error)=/.test(h)) return null;
  const p = new URLSearchParams(h);
  if (p.get('error') || p.get('error_description')) {
    return { error: p.get('error_description') || p.get('error') };
  }
  return {
    type: p.get('type') || '',
    session: p.get('access_token') && p.get('refresh_token') ? {
      accessToken: p.get('access_token'), refreshToken: p.get('refresh_token'),
      expiresAt: Date.now() + (Number(p.get('expires_in')) || 3600) * 1000,
    } : null,
  };
}
