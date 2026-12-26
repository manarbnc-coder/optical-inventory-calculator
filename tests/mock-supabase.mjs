// Faux serveur Supabase (TESTS UNIQUEMENT) branché sur Playwright avec page.route().
// Reproduit ce que l'application utilise : inscription, connexion, jetons, clé oubliée,
// fonctions store_name_taken / store_login_email, et la table records avec ses règles d'accès
// (un magasin ne voit et n'écrit que ses propres lignes). Les vraies règles SQL sont testées
// séparément sur PostgreSQL (tests/sql).
import { randomUUID } from 'node:crypto';

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[\s\p{P}]+/gu, '');
const storeKey = (n, c) => `${norm(n)}|${norm(c)}`;

export function createMock({ origin }) {
  const m = {
    origin,
    offline: new Set(),        // appareils sans Internet (le serveur est injoignable pour eux)
    confirmEmails: false,      // true = l'adresse doit être confirmée avant la connexion
    users: new Map(),          // id -> { id, email, password, confirmed, store }
    tokens: new Map(),         // access token -> { userId, exp }
    refresh: new Map(),        // refresh token -> userId
    records: new Map(),        // `${store}|${kind}|${id}` -> row
    recoveries: [],
    requests: [],
    clock: Date.parse('2026-12-23T08:00:00Z'),
  };
  const now = () => new Date((m.clock += 7)).toISOString();

  function session(user) {
    const at = 'at-' + randomUUID(), rt = 'rt-' + randomUUID();
    m.tokens.set(at, { userId: user.id, exp: Date.now() + 3600e3 });
    m.refresh.set(rt, user.id);
    return { access_token: at, refresh_token: rt, expires_in: 3600, token_type: 'bearer', user: { id: user.id, email: user.email } };
  }
  m.sessionFor = (userId) => session(m.users.get(userId));
  m.userByStore = (name, city) => [...m.users.values()].find((u) => u.store.key === storeKey(name, city));
  m.storeRows = (userId) => [...m.records.values()].filter((r) => r.store_id === userId);
  m.expireAll = () => { for (const t of m.tokens.values()) t.exp = 0; };
  m.revokeRefresh = () => m.refresh.clear();
  m.addUser = (store, email, password) => { const id = randomUUID(); m.users.set(id, { id, email, password, confirmed: true, store: { ...store, key: storeKey(store.name, store.city) } }); return id; };
  m.putRecord = (row) => m.records.set(`${row.store_id}|${row.kind}|${row.id}`, row);

  m.handle = async (route, device = '') => {
    const req = route.request();
    const url = new URL(req.url());
    if (m.offline.has(device)) return route.abort('internetdisconnected');
    m.requests.push(`${req.method()} ${url.pathname}`);
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    };
    const reply = (status, body) => route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: body === undefined ? '' : JSON.stringify(body) });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (req.headers().apikey !== 'sb_publishable_TESTKEY') return reply(401, { message: 'Invalid API key' });
    const body = req.postData() ? JSON.parse(req.postData()) : null;
    const bearer = (req.headers().authorization || '').replace(/^Bearer /, '');
    const auth = () => {
      const t = m.tokens.get(bearer);
      return t && t.exp > Date.now() ? m.users.get(t.userId) : null;
    };
    const p = url.pathname;

    if (p === '/auth/v1/signup' && req.method() === 'POST') {
      if ([...m.users.values()].some((u) => u.email === body.email)) return reply(200, { id: randomUUID(), email: body.email }); // anti-énumération
      const n = body.data?.store_name?.trim(), c = body.data?.store_city?.trim();
      if (!n || !c) return reply(500, { msg: 'Database error saving new user' });
      const key = storeKey(n, c);
      if ([...m.users.values()].some((u) => u.store.key === key)) return reply(500, { code: 'unexpected_failure', msg: 'Database error saving new user' });
      const user = { id: randomUUID(), email: body.email, password: body.password, confirmed: !m.confirmEmails, store: { name: n, city: c, key } };
      m.users.set(user.id, user);
      return reply(200, m.confirmEmails ? { id: user.id, email: user.email, confirmation_sent_at: now() } : session(user));
    }
    if (p === '/auth/v1/token' && req.method() === 'POST') {
      const gt = url.searchParams.get('grant_type');
      if (gt === 'password') {
        const u = [...m.users.values()].find((x) => x.email === body.email);
        if (!u || u.password !== body.password) return reply(400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
        if (!u.confirmed) return reply(400, { code: 400, error_code: 'email_not_confirmed', msg: 'Email not confirmed' });
        return reply(200, session(u));
      }
      if (gt === 'refresh_token') {
        const uid = m.refresh.get(body.refresh_token);
        if (!uid) return reply(400, { error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token: Refresh Token Not Found' });
        m.refresh.delete(body.refresh_token);
        return reply(200, session(m.users.get(uid)));
      }
    }
    if (p === '/auth/v1/recover' && req.method() === 'POST') {
      m.recoveries.push({ email: body.email, redirect: url.searchParams.get('redirect_to') });
      return reply(200, {});
    }
    if (p === '/auth/v1/user') {
      const u = auth();
      if (!u) return reply(401, { msg: 'invalid JWT' });
      if (req.method() === 'PUT') { u.password = body.password; return reply(200, { id: u.id, email: u.email }); }
      return reply(200, { id: u.id, email: u.email });
    }
    if (p === '/auth/v1/logout') return reply(204);
    if (p === '/rest/v1/rpc/store_name_taken') return reply(200, !!m.userByStore(body.p_name, body.p_city));
    if (p === '/rest/v1/rpc/store_login_email') return reply(200, m.userByStore(body.p_name, body.p_city)?.email ?? null);

    // ---- tables : réservées aux utilisateurs connectés, limitées à leur propre magasin (RLS)
    const u = auth();
    if (p.startsWith('/rest/v1/') && !u) return reply(401, { code: 'PGRST301', message: 'JWT expired' });
    if (p === '/rest/v1/stores') return reply(200, [{ id: u.id, name: u.store.name, city: u.store.city }]);
    if (p === '/rest/v1/records' && req.method() === 'POST') {
      const SHOPK = ['products', 'movements', 'customers', 'orders', 'payments'];
      // oldServer : avant v1.4 ; noTasks : avant le script des tâches (v1.8)
      const KINDS = m.oldServer ? ['settings', 'brands', 'locations', 'sessions', 'progress', 'entries'] : ['settings', 'brands', 'locations', 'sessions', 'progress', 'entries', ...SHOPK, ...(m.noTasks ? [] : ['tasks', 'glasses'])];
      if (Array.isArray(body) && body.some((r) => !KINDS.includes(r.kind))) return reply(400, { code: '23514', message: 'new row for relation "records" violates check constraint "records_kind_check"' });
      if (!Array.isArray(body) || body.some((r) => r.store_id !== u.id)) {
        return reply(403, { code: '42501', message: 'new row violates row-level security policy for table "records"' });
      }
      const t = now();
      for (const r of body) m.records.set(`${r.store_id}|${r.kind}|${r.id}`, { ...r, updated_at: t });
      return reply(201);
    }
    if (p === '/rest/v1/records' && req.method() === 'GET') {
      const sid = (url.searchParams.get('store_id') || '').replace(/^eq\./, '');
      const since = (url.searchParams.get('updated_at') || '').replace(/^gte\./, '');
      const limit = Number(url.searchParams.get('limit') || 1000), offset = Number(url.searchParams.get('offset') || 0);
      const rows = m.storeRows(u.id)
        .filter((r) => r.store_id === sid && (!since || Date.parse(r.updated_at) >= Date.parse(since)))
        .sort((a, b) => a.updated_at.localeCompare(b.updated_at) || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id))
        .slice(offset, offset + limit)
        .map(({ kind, id, data, deleted, updated_at }) => ({ kind, id, data, deleted, updated_at }));
      return reply(200, rows);
    }
    return reply(404, { message: `mock: unknown ${req.method()} ${p}` });
  };
  return m;
}
