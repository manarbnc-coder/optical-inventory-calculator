// Pure calculation functions (no storage, no DOM) so they can be unit-tested.

const ALL = 'all';
const add = (map, key, n) => map.set(key, (map.get(key) || 0) + n);

/** Map locationId -> status ('pending' | 'in_progress' | 'completed') for one session. */
export function statusMap(session, progress) {
  const st = new Map(session.locationIds.map((id) => [id, 'pending']));
  for (const p of progress) if (st.has(p.locationId)) st.set(p.locationId, p.status);
  return st;
}

export function progressCounts(session, progress) {
  const c = { pending: 0, in_progress: 0, completed: 0, total: session.locationIds.length };
  for (const s of statusMap(session, progress).values()) c[s]++;
  return c;
}

/** Sum of all entries per location, whatever the status (used to show live counts). */
export function locationTotals(entries) {
  const m = new Map();
  for (const e of entries) add(m, e.locationId, e.qty);
  return m;
}

/**
 * Confirmed inventory totals: ONLY entries of completed locations are included.
 * filter: { brandId, target, type } — each may be 'all' or undefined.
 */
export function summarize({ session, entries, progress, filter = {} }) {
  const st = statusMap(session, progress);
  const completed = new Set([...st].filter(([, s]) => s === 'completed').map(([id]) => id));
  const ok = (v, f) => f == null || f === ALL || v === f;
  const res = {
    total: 0, byBrand: new Map(), byTarget: new Map(), byType: new Map(), byLocation: new Map(),
    locationsCompleted: completed.size, locationsTotal: session.locationIds.length,
    counts: progressCounts(session, progress),
  };
  for (const e of entries) {
    if (!completed.has(e.locationId)) continue;
    if (!ok(e.brandId, filter.brandId) || !ok(e.target, filter.target) || !ok(e.type, filter.type)) continue;
    res.total += e.qty;
    add(res.byBrand, e.brandId, e.qty);
    add(res.byTarget, e.target, e.qty);
    add(res.byType, e.type, e.qty);
    add(res.byLocation, e.locationId, e.qty);
  }
  return res;
}
