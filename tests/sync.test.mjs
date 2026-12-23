// Règles de synchronisation : contrôle des données reçues, curseur, formulaires de compte.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkRecord, idOf, localKey, sinceFrom, laterOf, maskEmail, checkStoreForm, cleanStorePart, OVERLAP_MS } from '../js/sync-rules.js';

const entry = { id: 'e1', sessionId: 's1', locationId: 'l1', brandId: 'b1', target: 'Homme', type: 'Médical', qty: 12, createdAt: 1 };

test('accepts well-formed records of every kind', () => {
  assert.ok(checkRecord({ kind: 'entries', id: 'e1', data: entry }));
  assert.ok(checkRecord({ kind: 'brands', id: 'b1', data: { id: 'b1', name: 'Ray-Ban', archived: false, createdAt: 1 } }));
  assert.ok(checkRecord({ kind: 'locations', id: 'l1', data: { id: 'l1', code: 'E1', group: 'Exposition', capacity: 40, order: 0, archived: false } }));
  assert.ok(checkRecord({ kind: 'sessions', id: 's1', data: { id: 's1', title: 'Inv', date: '2026-12-23', status: 'open', locationIds: ['l1'], createdAt: 1 } }));
  assert.ok(checkRecord({ kind: 'progress', id: 's1|l1', data: { sessionId: 's1', locationId: 'l1', status: 'completed' } }));
  assert.ok(checkRecord({ kind: 'settings', id: 'settings', data: { shopName: 'X', targets: ['Homme'], types: ['Médical'], setupDone: true } }));
  assert.ok(checkRecord({ kind: 'entries', id: 'e9', deleted: true, data: null }));
});

test('rejects malformed or mismatched records (never written)', () => {
  assert.ok(!checkRecord({ kind: 'entries', id: 'other', data: entry }), 'id must match');
  assert.ok(!checkRecord({ kind: 'entries', id: 'e1', data: { ...entry, qty: -1 } }));
  assert.ok(!checkRecord({ kind: 'entries', id: 'e1', data: { ...entry, qty: 1.5 } }));
  assert.ok(!checkRecord({ kind: 'entries', id: 'e1', data: { ...entry, qty: 1000000 } }));
  assert.ok(!checkRecord({ kind: 'entries', id: 'e1', data: { ...entry, qty: '12' } }));
  assert.ok(!checkRecord({ kind: 'hack', id: 'x', data: { id: 'x' } }));
  assert.ok(!checkRecord({ kind: 'entries', id: 'e1', data: [entry] }));
  assert.ok(!checkRecord({ kind: 'sessions', id: 's1', data: { id: 's1', title: 'Inv', date: '23/12/2026', status: 'open', locationIds: [], createdAt: 1 } }));
  assert.ok(!checkRecord({ kind: 'progress', id: 's1|l2', data: { sessionId: 's1', locationId: 'l1', status: 'completed' } }));
  assert.ok(!checkRecord({ kind: 'settings', id: 'settings', deleted: true }), 'settings cannot be deleted');
  assert.ok(!checkRecord({ kind: 'settings', id: 'settings', data: { targets: [], types: ['Médical'] } }));
  assert.ok(!checkRecord(null));
});

test('ids and local keys round-trip, including progress', () => {
  const p = { sessionId: 'a-1', locationId: 'b-2', status: 'in_progress' };
  assert.equal(idOf('progress', p), 'a-1|b-2');
  assert.deepEqual(localKey('progress', 'a-1|b-2'), ['a-1', 'b-2']);
  assert.equal(localKey('entries', 'e1'), 'e1');
  assert.equal(idOf('settings', {}), 'settings');
});

test('pull cursor goes back a few minutes and keeps the newest time', () => {
  assert.equal(sinceFrom(null), null);
  const c = '2026-12-23T10:00:00.123456+00:00';
  assert.equal(Date.parse(sinceFrom(c)), Date.parse(c) - OVERLAP_MS);
  assert.equal(laterOf(null, c), c);
  assert.equal(laterOf('2026-12-23T11:00:00Z', c), '2026-12-23T11:00:00Z');
  assert.equal(laterOf(c, '2026-12-23T11:00:00Z'), '2026-12-23T11:00:00Z');
});

test('store forms: names, email, key rules', () => {
  assert.deepEqual(checkStoreForm({ name: 'Optissimo', city: 'Tunis', email: 'a@b.tn', key: 'abcdefgh', key2: 'abcdefgh' }), {});
  const e = checkStoreForm({ name: '  ', city: '', email: 'nope', key: 'short', key2: 'x' });
  assert.ok(e.name && e.city && e.email && e.key);
  assert.ok(checkStoreForm({ name: 'a', city: 'b', key: 'abcdefgh', key2: 'abcdefgX' }).key2);
  assert.ok(checkStoreForm({ name: 'a', city: 'b', key: 'x'.repeat(73) }).key);
  assert.equal(cleanStorePart('  Optique   du  Centre '), 'Optique du Centre');
  assert.equal(maskEmail('manar@gmail.com'), 'ma***@gmail.com');
  assert.equal(maskEmail('bad'), '');
});
