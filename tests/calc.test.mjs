import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarize, progressCounts, locationTotals } from '../js/calc.js';
import { parseBrandList, decodeText } from '../js/csv.js';

const session = { locationIds: ['E1', 'E2', 'E3', 'D1S1'] };
const e = (locationId, brandId, target, type, qty) => ({ locationId, brandId, target, type, qty });
const entries = [
  e('E1', 'rayban', 'Men', 'Medical', 12),
  e('E1', 'dior', 'Women', 'Solar', 8),
  e('E1', 'gucci', 'Unisex', 'Medical', 5),
  e('E1', 'rayban', 'Women', 'Solar', 6),
  e('E2', 'rayban', 'Men', 'Medical', 3),     // same class as E1 line, other location
  e('E2', 'dior', 'Children', 'Medical', 4),
  e('E3', 'rayban', 'Men', 'Medical', 100),   // E3 is only in progress
];
const progress = [
  { locationId: 'E1', status: 'completed' },
  { locationId: 'E2', status: 'completed' },
  { locationId: 'E3', status: 'in_progress' },
  { locationId: 'D1S1', status: 'completed' }, // completed with zero glasses
];

test('total aggregates completed locations only', () => {
  const r = summarize({ session, entries, progress });
  assert.equal(r.total, 12 + 8 + 5 + 6 + 3 + 4);
  assert.equal(r.locationsCompleted, 3);
  assert.equal(r.locationsTotal, 4);
});

test('same brand/class in two locations is summed, not overwritten', () => {
  const r = summarize({ session, entries, progress, filter: { brandId: 'rayban', target: 'Men', type: 'Medical' } });
  assert.equal(r.total, 15);
  assert.equal(r.byLocation.get('E1'), 12);
  assert.equal(r.byLocation.get('E2'), 3);
});

test('filters with All', () => {
  const q = (f) => summarize({ session, entries, progress, filter: f }).total;
  assert.equal(q({ brandId: 'all', target: 'all', type: 'Medical' }), 12 + 5 + 3 + 4);
  assert.equal(q({ brandId: 'rayban', target: 'all', type: 'all' }), 12 + 6 + 3);
  assert.equal(q({ brandId: 'dior', target: 'Children', type: 'Medical' }), 4);
  assert.equal(q({ brandId: 'dior', target: 'Men', type: 'Medical' }), 0);
  assert.equal(q({}), 38);
});

test('breakdowns add up to the total', () => {
  const r = summarize({ session, entries, progress });
  for (const m of [r.byBrand, r.byTarget, r.byType, r.byLocation]) {
    assert.equal([...m.values()].reduce((a, b) => a + b, 0), r.total);
  }
  assert.equal(r.byType.get('Medical'), 24);
  assert.equal(r.byType.get('Solar'), 14);
});

test('pending / in-progress / reopened locations are excluded', () => {
  const reopened = progress.map((p) => (p.locationId === 'E1' ? { ...p, status: 'in_progress' } : p));
  assert.equal(summarize({ session, entries, progress: reopened }).total, 7);
  assert.equal(summarize({ session, entries, progress: [] }).total, 0);
  assert.deepEqual(progressCounts(session, progress), { pending: 0, in_progress: 1, completed: 3, total: 4 });
  assert.deepEqual(progressCounts(session, []), { pending: 4, in_progress: 0, completed: 0, total: 4 });
});

test('entries of locations outside the session are ignored', () => {
  const r = summarize({ session, entries: [...entries, e('X9', 'dior', 'Men', 'Solar', 50)], progress: [...progress, { locationId: 'X9', status: 'completed' }] });
  assert.equal(r.total, 38);
});

test('live location totals include unfinished work', () => {
  assert.equal(locationTotals(entries).get('E3'), 100);
});

test('brand list parsing: header, delimiters, quotes, BOM, blanks', () => {
  assert.deepEqual(parseBrandList('\uFEFFBrand;Country\nRay-Ban;IT\n\n"Dolce; Gabbana";IT\r\nDior;FR'), ['Ray-Ban', 'Dolce; Gabbana', 'Dior']);
  assert.deepEqual(parseBrandList('Gucci\nPrada\n  Tom  Ford  '), ['Gucci', 'Prada', 'Tom Ford']);
  assert.deepEqual(parseBrandList('"Say ""Hi"""'), ['Say "Hi"']);
});

test('decodeText falls back to Windows-1252', () => {
  assert.equal(decodeText(new Uint8Array([0x43, 0xe9, 0x6c, 0x69, 0x6e, 0x65])), 'Céline');
  assert.equal(decodeText(new TextEncoder().encode('Céline')), 'Céline');
});

// Randomized cross-check: summarize() must agree with a naive, independent count
// for every filter combination, on many random inventories.
test('randomized: summarize matches brute-force counting for all filter combinations', () => {
  let seed = 12345;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const brands = ['b1', 'b2', 'b3', 'b4'], targets = ['Homme', 'Femme', 'Enfant', 'Unisexe'], types = ['Médical', 'Solaire'];
  const statuses = ['pending', 'in_progress', 'completed'];
  for (let run = 0; run < 300; run++) {
    const locs = Array.from({ length: 1 + rnd(30) }, (_, i) => 'L' + i);
    const session = { locationIds: locs };
    const progress = locs.filter(() => rnd(4) > 0).map((id) => ({ locationId: id, status: statuses[1 + rnd(2)] }));
    const entries = Array.from({ length: rnd(80) }, () => ({
      locationId: rnd(10) === 0 ? 'OUTSIDE' : locs[rnd(locs.length)],
      brandId: brands[rnd(4)], target: targets[rnd(4)], type: types[rnd(2)], qty: rnd(10) === 0 ? 0 : rnd(60),
    }));
    const status = (id) => progress.find((p) => p.locationId === id)?.status ?? (locs.includes(id) ? 'pending' : null);
    for (const b of ['all', ...brands]) for (const t of ['all', ...targets]) for (const ty of ['all', ...types]) {
      let expected = 0;
      const usedLocs = new Set();
      for (const e of entries) {
        if (status(e.locationId) !== 'completed') continue;
        if (b !== 'all' && e.brandId !== b) continue;
        if (t !== 'all' && e.target !== t) continue;
        if (ty !== 'all' && e.type !== ty) continue;
        expected += e.qty;
        usedLocs.add(e.locationId);
      }
      const r = summarize({ session, entries, progress, filter: { brandId: b, target: t, type: ty } });
      assert.equal(r.total, expected);
      for (const m of [r.byBrand, r.byTarget, r.byType, r.byLocation]) {
        assert.equal([...m.values()].reduce((a, x) => a + x, 0), expected);
      }
      assert.ok([...r.byLocation.keys()].every((k) => usedLocs.has(k)));
    }
    // Partition: the per-brand totals add up to the overall total.
    const all = summarize({ session, entries, progress }).total;
    const sumBrands = brands.reduce((a, b) => a + summarize({ session, entries, progress, filter: { brandId: b } }).total, 0);
    assert.equal(sumBrands, all);
    const c = progressCounts(session, progress);
    assert.equal(c.pending + c.in_progress + c.completed, locs.length);
  }
});
