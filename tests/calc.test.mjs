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
