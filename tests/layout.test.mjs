import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planLayout, currentLayout, checkLayout, describeLayout, layoutCount } from '../js/layout.js';

let n = 0;
const newId = () => 'new' + (++n);
const seed = () => {
  const out = [];
  let order = 0;
  for (let i = 1; i <= 4; i++) out.push({ id: 'E' + i, code: 'E' + i, group: 'Exposition', capacity: 40, order: order++, archived: false });
  for (let d = 1; d <= 6; d++) for (let k = 1; k <= 4; k++) out.push({ id: `D${d}S${k}`, code: `D${d}-S${k}`, group: 'Tiroir D' + d, capacity: 24, order: order++, archived: false });
  out.push({ id: 'V1', code: 'V1', group: 'Vitrine', capacity: 12, order: order++, archived: false });
  return out;
};
const apply = (locs, plan) => {
  const m = new Map(locs.map((l) => [l.id, l]));
  for (const p of plan.puts) m.set(p.id, p);
  for (const id of plan.deletes) m.delete(id);
  return [...m.values()];
};
const activeCodes = (locs) => locs.filter((l) => !l.archived).sort((a, b) => a.order - b.order).map((l) => l.code);

test('current layout is read from the active locations', () => {
  assert.deepEqual(currentLayout(seed()), { zones: 4, drawers: 6, sections: 4 });
  assert.deepEqual(currentLayout([]), { zones: 0, drawers: 0, sections: 4 });
});

test('growing the shop adds the missing locations, keeps custom ones last', () => {
  const locs = seed();
  const plan = planLayout(locs, { zones: 6, drawers: 8, sections: 5 }, () => false, newId);
  const after = apply(locs, plan);
  const codes = activeCodes(after);
  assert.equal(codes.length, 6 + 8 * 5 + 1);
  assert.deepEqual(codes.slice(0, 7), ['E1', 'E2', 'E3', 'E4', 'E5', 'E6', 'D1-S1']);
  assert.equal(codes.at(-1), 'V1');
  assert.ok(codes.includes('D8-S5'));
  assert.equal(plan.stats.added, 2 + (8 * 5 - 24));
  assert.equal(after.find((l) => l.code === 'E6').capacity, 40);
  assert.equal(after.find((l) => l.code === 'D7-S5').capacity, 24);
});

test('shrinking: unused locations are deleted, used ones archived (history kept)', () => {
  const locs = seed();
  const used = new Set(['D6S1', 'E4']);
  const plan = planLayout(locs, { zones: 3, drawers: 5, sections: 3 }, (id) => used.has(id), newId);
  const after = apply(locs, plan);
  assert.equal(activeCodes(after).length, 3 + 15 + 1);
  assert.equal(after.find((l) => l.id === 'E4').archived, true);
  assert.equal(after.find((l) => l.id === 'D6S1').archived, true);
  assert.equal(after.find((l) => l.id === 'D6S2'), undefined);
  assert.equal(after.find((l) => l.id === 'D1S4'), undefined);
  assert.deepEqual(plan.stats, { added: 0, restored: 0, removed: 5 + 4 - 1, archived: 2 });
});

test('growing again restores archived locations with the same id (same history)', () => {
  const locs = seed();
  const used = new Set(['E4']);
  const after1 = apply(locs, planLayout(locs, { zones: 3, drawers: 6, sections: 4 }, (id) => used.has(id), newId));
  const plan2 = planLayout(after1, { zones: 4, drawers: 6, sections: 4 }, (id) => used.has(id), newId);
  const after2 = apply(after1, plan2);
  assert.equal(plan2.stats.restored, 1);
  assert.equal(plan2.stats.added, 0);
  assert.equal(after2.find((l) => l.id === 'E4').archived, false);
});

test('same layout twice changes nothing', () => {
  const locs = apply(seed(), planLayout(seed(), { zones: 4, drawers: 6, sections: 4 }, () => false, newId));
  const plan = planLayout(locs, { zones: 4, drawers: 6, sections: 4 }, () => false, newId);
  assert.equal(plan.puts.length, 0);
  assert.equal(plan.deletes.length, 0);
});

test('invalid numbers and empty shop are refused', () => {
  assert.match(checkLayout({ zones: -1, drawers: 1, sections: 1 }), /zones/);
  assert.match(checkLayout({ zones: 1, drawers: 2.5, sections: 1 }), /tiroirs/);
  assert.match(checkLayout({ zones: 1, drawers: 1, sections: 0 }), /sections/);
  assert.equal(checkLayout({ zones: 0, drawers: 0, sections: 1 }), null);
  const onlyStd = seed().filter((l) => l.id !== 'V1');
  assert.throws(() => planLayout(onlyStd, { zones: 0, drawers: 0, sections: 1 }, () => false, newId), /au moins un/);
  assert.equal(layoutCount({ zones: 4, drawers: 6, sections: 4 }), 28);
  assert.equal(describeLayout({ zones: 4, drawers: 6, sections: 4 }), 'E1–E4 · D1–D6 × S1–S4');
});
