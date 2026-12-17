// Disposition standard du magasin : zones d'exposition E1…En et tiroirs D1…Dn avec sections S1…Sm.
// Fonctions pures (testées) : la base de données applique ensuite le plan calculé ici.

export const ZONE_RE = /^E(\d+)$/i;
export const SECTION_RE = /^D(\d+)-S(\d+)$/i;
export const LIMITS = { zones: 99, drawers: 99, sections: 20 };
const CUSTOM_ORDER_BASE = 1_000_000;
const key = (code) => String(code).toLowerCase().replace(/[\s\-_.]+/g, '');

/** Disposition actuelle, déduite des emplacements actifs (plus grand numéro trouvé). */
export function currentLayout(locations) {
  let zones = 0, drawers = 0, sections = 0;
  for (const l of locations) {
    if (l.archived) continue;
    const z = ZONE_RE.exec(l.code);
    if (z) zones = Math.max(zones, Number(z[1]));
    const s = SECTION_RE.exec(l.code);
    if (s) { drawers = Math.max(drawers, Number(s[1])); sections = Math.max(sections, Number(s[2])); }
  }
  return { zones, drawers, sections: sections || 4 };
}

/** Vérifie les nombres saisis. Retourne un message d'erreur ou null. */
export function checkLayout({ zones, drawers, sections }) {
  const ok = (v, max, min = 0) => Number.isInteger(v) && v >= min && v <= max;
  if (!ok(zones, LIMITS.zones)) return `Le nombre de zones d’exposition doit être un nombre entier de 0 à ${LIMITS.zones}.`;
  if (!ok(drawers, LIMITS.drawers)) return `Le nombre de tiroirs doit être un nombre entier de 0 à ${LIMITS.drawers}.`;
  if (!ok(sections, LIMITS.sections, 1)) return `Le nombre de sections par tiroir doit être un nombre entier de 1 à ${LIMITS.sections}.`;
  return null;
}

export const layoutCount = ({ zones, drawers, sections }) => zones + drawers * sections;

/** Liste des emplacements standard voulus. */
export function wantedLocations({ zones, drawers, sections }, { zoneCapacity = 40, sectionCapacity = 24 } = {}) {
  const out = [];
  for (let i = 1; i <= zones; i++) out.push({ code: `E${i}`, group: 'Exposition', capacity: zoneCapacity, order: i });
  for (let d = 1; d <= drawers; d++) for (let k = 1; k <= sections; k++) {
    out.push({ code: `D${d}-S${k}`, group: `Tiroir D${d}`, capacity: sectionCapacity, order: 1000 + d * 100 + k });
  }
  return out;
}

/**
 * Calcule les changements pour passer à la disposition demandée.
 * - crée les emplacements standard manquants, restaure ceux qui étaient archivés ;
 * - retire les emplacements standard en trop : archivés s'ils ont un historique (isUsed), supprimés sinon ;
 * - ne touche pas aux emplacements ajoutés à la main (ils passent après les emplacements standard).
 * Retourne { puts: [location], deletes: [id], stats }.
 */
export function planLayout(locations, layout, isUsed, newId) {
  const err = checkLayout(layout);
  if (err) throw new Error(err);
  const active = locations.filter((l) => !l.archived);
  const capOf = (re, def) => active.find((l) => re.test(l.code))?.capacity ?? def;
  const wanted = wantedLocations(layout, { zoneCapacity: capOf(ZONE_RE, 40), sectionCapacity: capOf(SECTION_RE, 24) });
  const byKey = new Map(locations.map((l) => [key(l.code), l]));
  const wantedKeys = new Set(wanted.map((w) => key(w.code)));
  const puts = [], deletes = [];
  const stats = { added: 0, restored: 0, removed: 0, archived: 0 };

  for (const w of wanted) {
    const ex = byKey.get(key(w.code));
    if (!ex) { puts.push({ id: newId(), ...w, archived: false }); stats.added++; continue; }
    const next = { ...ex, order: w.order, archived: false };
    if (ex.archived) stats.restored++;
    if (ex.archived || ex.order !== w.order) puts.push(next);
  }
  for (const l of locations) {
    const standard = ZONE_RE.test(l.code) || SECTION_RE.test(l.code);
    if (standard) {
      if (wantedKeys.has(key(l.code)) || l.archived) continue;
      if (isUsed(l.id)) { puts.push({ ...l, archived: true }); stats.archived++; } else { deletes.push(l.id); stats.removed++; }
    } else if (!l.archived && l.order < CUSTOM_ORDER_BASE) {
      puts.push({ ...l, order: CUSTOM_ORDER_BASE + l.order });   // emplacements personnalisés : après les standard
    }
  }
  const customs = active.filter((l) => !ZONE_RE.test(l.code) && !SECTION_RE.test(l.code)).length;
  if (layoutCount(layout) + customs === 0) throw new Error('Il faut au moins un emplacement à compter.');
  return { puts, deletes, stats };
}

/** Résumé lisible : « E1–E6 · D1–D8 × S1–S4 ». */
export function describeLayout({ zones, drawers, sections }) {
  const parts = [];
  if (zones) parts.push(zones === 1 ? 'E1' : `E1–E${zones}`);
  if (drawers) parts.push(`${drawers === 1 ? 'D1' : `D1–D${drawers}`} × ${sections === 1 ? 'S1' : `S1–S${sections}`}`);
  return parts.join(' · ') || 'aucun emplacement standard';
}
