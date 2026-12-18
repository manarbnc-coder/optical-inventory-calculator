// Rapports d'inventaire : un seul modèle de données (calculé avec summarize),
// rendu ensuite en XLSX et en PDF. Ainsi l'écran, l'Excel et le PDF affichent les mêmes chiffres.
import { summarize, statusMap, locationTotals } from './calc.js';
import { writeXlsx } from './xlsx.js';
import { PdfDoc, fitText } from './pdf.js';

export const STATUS_FR = { pending: 'En attente', in_progress: 'En cours', completed: 'Terminé' };
const fr = (n) => Number(n || 0).toLocaleString('fr-FR');
const pct = (v, t) => (t ? `${(Math.round((v / t) * 1000) / 10).toLocaleString('fr-FR')} %` : '0 %');
const dateFr = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const dateTimeFr = (ms) => (ms ? new Date(ms).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '');
const cmp = (a, b) => String(a).localeCompare(String(b), 'fr', { sensitivity: 'base', numeric: true });

export function buildReport(data, settings, now = Date.now()) {
  const { session, entries, progress, locations, brands } = data;
  const r = summarize(data);
  const st = statusMap(session, progress);
  const live = locationTotals(entries.filter((e) => st.has(e.locationId)));
  const brandName = (id) => brands.get(id)?.name ?? '(marque inconnue)';
  const loc = (id) => locations.get(id) ?? { code: '(emplacement supprimé)', group: '', order: 1e9 };
  const uniq = (defaults, field) => [...new Set([...defaults, ...entries.map((e) => e[field])])];
  const targets = uniq(settings.targets, 'target');
  const types = uniq(settings.types, 'type');
  const progressBy = new Map(progress.map((p) => [p.locationId, p]));

  const confirmed = entries.filter((e) => st.get(e.locationId) === 'completed');

  // Marque × type
  const brandMap = new Map();
  for (const e of confirmed) {
    const name = brandName(e.brandId);
    if (!brandMap.has(e.brandId)) brandMap.set(e.brandId, { name, byType: new Map(), byTarget: new Map(), total: 0 });
    const b = brandMap.get(e.brandId);
    b.byType.set(e.type, (b.byType.get(e.type) || 0) + e.qty);
    b.byTarget.set(e.target, (b.byTarget.get(e.target) || 0) + e.qty);
    b.total += e.qty;
  }
  const brandRows = [...brandMap.values()].sort((a, b) => b.total - a.total || cmp(a.name, b.name));

  // Marque × cible × type
  const btt = new Map();
  for (const e of confirmed) {
    const k = `${e.brandId}\u0000${e.target}\u0000${e.type}`;
    if (!btt.has(k)) btt.set(k, { brand: brandName(e.brandId), target: e.target, type: e.type, qty: 0 });
    btt.get(k).qty += e.qty;
  }
  const brandTargetTypeRows = [...btt.values()].sort((a, b) => cmp(a.brand, b.brand) || cmp(a.target, b.target) || cmp(a.type, b.type));

  // Cible × type
  const targetRows = targets.map((t) => {
    const byType = new Map(types.map((ty) => [ty, 0]));
    for (const e of confirmed) if (e.target === t) byType.set(e.type, byType.get(e.type) + e.qty);
    return { name: t, byType, total: r.byTarget.get(t) || 0 };
  });
  const typeRows = types.map((t) => ({ name: t, total: r.byType.get(t) || 0 }));

  const ordered = [...session.locationIds].sort((a, b) => (loc(a).order ?? 0) - (loc(b).order ?? 0));
  const locationRows = ordered.map((id) => ({
    id, code: loc(id).code, group: loc(id).group, status: st.get(id),
    counted: live.get(id) || 0, included: st.get(id) === 'completed',
    completedAt: st.get(id) === 'completed' ? progressBy.get(id)?.completedAt : null,
  }));
  const orderIndex = new Map(ordered.map((id, i) => [id, i]));
  const detailRows = entries.filter((e) => st.has(e.locationId))
    .map((e) => ({
      group: loc(e.locationId).group, code: loc(e.locationId).code, status: st.get(e.locationId),
      included: st.get(e.locationId) === 'completed', brand: brandName(e.brandId), target: e.target, type: e.type, qty: e.qty,
      _o: orderIndex.get(e.locationId),
    }))
    .sort((a, b) => a._o - b._o || cmp(a.brand, b.brand) || cmp(a.target, b.target) || cmp(a.type, b.type));

  return {
    shopName: settings.shopName || '', title: session.title, date: session.date, open: session.status === 'open',
    generatedAt: now, total: r.total, types, targets,
    counts: r.counts, complete: r.counts.completed === r.counts.total,
    typeRows, targetRows, brandRows, brandTargetTypeRows, locationRows, detailRows,
    notCompleted: locationRows.filter((l) => !l.included),
  };
}

const statusLine = (m) => `${m.open ? 'Inventaire en cours' : 'Inventaire clôturé'} — ${m.complete ? 'complet' : 'INCOMPLET'}`;

export function fileBaseName(m) {
  const slug = String(m.title).normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'inventaire';
  return `inventaire_${m.date}_${slug}`;
}

// ---------------------------------------------------------------- Excel
export function reportToXlsx(m) {
  const H = (v) => ({ v, bold: true });
  const summary = [
    [H('Inventaire optique')],
    ['Magasin', m.shopName || '—'],
    ['Inventaire', m.title],
    ['Date', dateFr(m.date)],
    ['Statut', statusLine(m)],
    ['Généré le', dateTimeFr(m.generatedAt)],
    [],
    [H('Total confirmé (lunettes)'), H(m.total)],
    ...m.typeRows.map((t) => [`Total ${t.name}`, t.total]),
    [],
    ['Emplacements terminés', m.counts.completed],
    ['Emplacements en cours', m.counts.in_progress],
    ['Emplacements en attente', m.counts.pending],
    ['Emplacements au total', m.counts.total],
    [],
    ['Les emplacements non terminés ne sont PAS inclus dans les totaux.'],
  ];
  const brandSheet = [
    ['Marque', ...m.types, 'Total'],
    ...m.brandRows.map((b) => [b.name, ...m.types.map((t) => b.byType.get(t) || 0), b.total]),
    [H('Total'), ...m.types.map((t) => H(m.typeRows.find((x) => x.name === t).total)), H(m.total)],
    [],
    [H('Détail marque / cible / type')],
    ['Marque', 'Cible', 'Type', 'Quantité'],
    ...m.brandTargetTypeRows.map((x) => [x.brand, x.target, x.type, x.qty]),
  ];
  const targetSheet = [
    ['Cible', ...m.types, 'Total', '%'],
    ...m.targetRows.map((t) => [t.name, ...m.types.map((ty) => t.byType.get(ty) || 0), t.total, pct(t.total, m.total)]),
    [H('Total'), ...m.types.map((t) => H(m.typeRows.find((x) => x.name === t).total)), H(m.total), ''],
  ];
  const typeSheet = [
    ['Type', 'Quantité', '%'],
    ...m.typeRows.map((t) => [t.name, t.total, pct(t.total, m.total)]),
    [H('Total'), H(m.total), ''],
  ];
  const detailSheet = [
    ['Groupe', 'Emplacement', 'Statut', 'Inclus dans le total', 'Marque', 'Cible', 'Type', 'Quantité'],
    ...m.detailRows.map((d) => [d.group, d.code, STATUS_FR[d.status], d.included ? 'Oui' : 'NON (non terminé)', d.brand, d.target, d.type, d.qty]),
  ];
  const progressSheet = [
    ['Groupe', 'Emplacement', 'Statut', 'Quantité comptée', 'Inclus dans le total', 'Terminé le'],
    ...m.locationRows.map((l) => [l.group, l.code, STATUS_FR[l.status], l.counted, l.included ? 'Oui' : 'NON', dateTimeFr(l.completedAt)]),
    [],
    [H('Terminés'), m.counts.completed], [H('En cours'), m.counts.in_progress], [H('En attente'), m.counts.pending],
  ];
  return writeXlsx([
    { name: 'Résumé', rows: summary, widths: [34, 40] },
    { name: 'Par marque', rows: brandSheet, headerRows: [0, 5], widths: [26, 12, 12, 12, 12, 12] },
    { name: 'Par cible', rows: targetSheet, headerRows: [0], widths: [18, 12, 12, 12, 10] },
    { name: 'Médical vs Solaire', rows: typeSheet, headerRows: [0], widths: [18, 12, 10] },
    { name: 'Détail par emplacement', rows: detailSheet, headerRows: [0], widths: [16, 14, 12, 20, 24, 12, 12, 10] },
    { name: 'Avancement', rows: progressSheet, headerRows: [0], widths: [16, 14, 12, 16, 18, 18] },
  ]);
}

// ---------------------------------------------------------------- PDF
export function reportToPdf(m) {
  const doc = new PdfDoc({ title: `${m.title} — ${dateFr(m.date)}` });
  const L = 40, R = doc.width - 40, BOTTOM = doc.height - 50;
  let y = 50;
  const ensure = (h) => { if (y + h > BOTTOM) { doc.addPage(); y = 50; return true; } return false; };

  // En-tête
  if (m.shopName) { doc.text(L, y, m.shopName, { size: 18, bold: true }); y += 22; }
  doc.text(L, y, 'Rapport d’inventaire', { size: m.shopName ? 12 : 18, bold: !m.shopName, color: [0.3, 0.35, 0.4] }); y += 18;
  doc.text(L, y, m.title, { size: 13, bold: true }); y += 16;
  doc.text(L, y, `Date : ${dateFr(m.date)}   ·   Généré le ${dateTimeFr(m.generatedAt)}`, { size: 9.5, color: [0.35, 0.4, 0.45] }); y += 14;
  doc.text(L, y, statusLine(m), { size: 10, bold: true, color: m.complete ? [0.12, 0.48, 0.27] : [0.7, 0.15, 0.12] }); y += 16;

  // Totaux
  doc.rect(L, y, R - L, 62, { fill: [0.9, 0.93, 0.97] });
  doc.text(L + 14, y + 22, 'TOTAL CONFIRMÉ', { size: 9, bold: true, color: [0.3, 0.35, 0.4] });
  doc.text(L + 14, y + 48, `${fr(m.total)} lunettes`, { size: 22, bold: true });
  const colW = (R - L - 220) / Math.max(1, m.typeRows.length);
  m.typeRows.forEach((t, i) => {
    const x = L + 220 + colW * i;
    doc.text(x, y + 22, t.name.toUpperCase(), { size: 9, bold: true, color: [0.3, 0.35, 0.4] });
    doc.text(x, y + 48, fr(t.total), { size: 18, bold: true });
  });
  y += 72;
  doc.text(L, y, `Emplacements terminés : ${m.counts.completed} / ${m.counts.total}   ·   en cours : ${m.counts.in_progress}   ·   en attente : ${m.counts.pending}`, { size: 9.5 }); y += 12;
  if (!m.complete) { doc.text(L, y, 'Les emplacements non terminés ne sont pas inclus dans les totaux.', { size: 9.5, bold: true, color: [0.7, 0.15, 0.12] }); y += 12; }
  y += 8;

  /** cols: [{ label, w (fraction), align }] ; rows: [[cell]] ; totalRow optional */
  function table(title, cols, rows, totalRow) {
    const rowH = 16, size = 9;
    const widths = cols.map((c) => c.w * (R - L));
    const xs = [];
    let acc = L;
    for (const w of widths) { xs.push(acc); acc += w; }
    const header = () => {
      doc.rect(L, y, R - L, rowH, { fill: [0.11, 0.31, 0.54] });
      cols.forEach((c, i) => {
        const right = c.align === 'right';
        doc.text(right ? xs[i] + widths[i] - 4 : xs[i] + 4, y + 11.5, fitText(c.label, size, widths[i] - 8, true), { size, bold: true, align: right ? 'right' : 'left', color: [1, 1, 1] });
      });
      y += rowH;
    };
    ensure(24 + rowH * 2);
    doc.text(L, y + 10, title, { size: 12, bold: true }); y += 18;
    header();
    const drawRow = (cells, bold, shade) => {
      if (ensure(rowH)) { doc.text(L, y + 10, `${title} (suite)`, { size: 10, bold: true }); y += 16; header(); }
      if (shade) doc.rect(L, y, R - L, rowH, { fill: [0.96, 0.97, 0.98] });
      cells.forEach((v, i) => {
        const right = cols[i].align === 'right';
        const s = typeof v === 'number' ? fr(v) : String(v ?? '');
        doc.text(right ? xs[i] + widths[i] - 4 : xs[i] + 4, y + 11.5, fitText(s, size, widths[i] - 8, bold), { size, bold, align: right ? 'right' : 'left' });
      });
      y += rowH;
      doc.line(L, y, R, y);
    };
    if (!rows.length) drawRow([`Aucune donnée`, ...cols.slice(1).map(() => '')], false, false);
    rows.forEach((r, i) => drawRow(r, false, i % 2 === 1));
    if (totalRow) drawRow(totalRow, true, false);
    y += 14;
  }

  const n = m.types.length;
  const typeCols = m.types.map((t) => ({ label: t, w: 0.42 / (n + 1), align: 'right' }));
  table('Répartition par type', [{ label: 'Type', w: 0.6 }, { label: 'Quantité', w: 0.2, align: 'right' }, { label: '%', w: 0.2, align: 'right' }],
    m.typeRows.map((t) => [t.name, t.total, pct(t.total, m.total)]), ['Total', m.total, '']);
  table('Répartition par cible', [{ label: 'Cible', w: 0.58 }, ...typeCols, { label: 'Total', w: 0.42 / (n + 1), align: 'right' }],
    m.targetRows.map((t) => [t.name, ...m.types.map((ty) => t.byType.get(ty) || 0), t.total]),
    ['Total', ...m.typeRows.map((t) => t.total), m.total]);
  table('Répartition par marque', [{ label: 'Marque', w: 0.58 }, ...typeCols, { label: 'Total', w: 0.42 / (n + 1), align: 'right' }],
    m.brandRows.map((b) => [b.name, ...m.types.map((t) => b.byType.get(t) || 0), b.total]),
    ['Total', ...m.typeRows.map((t) => t.total), m.total]);
  table('Répartition par emplacement', [
    { label: 'Emplacement', w: 0.2 }, { label: 'Groupe', w: 0.3 }, { label: 'Statut', w: 0.18 },
    { label: 'Inclus', w: 0.12 }, { label: 'Qté comptée', w: 0.2, align: 'right' }],
  m.locationRows.map((l) => [l.code, l.group, STATUS_FR[l.status], l.included ? 'Oui' : 'NON', l.counted]),
  ['Total confirmé', '', '', '', m.total]);
  table(`Emplacements non terminés (${m.notCompleted.length})`,
    [{ label: 'Emplacement', w: 0.3 }, { label: 'Groupe', w: 0.4 }, { label: 'Statut', w: 0.3 }],
    m.notCompleted.map((l) => [l.code, l.group, STATUS_FR[l.status]]));

  // Pied de page sur chaque page
  const total = doc.pages.length;
  doc.pages.forEach((p, i) => {
    doc.page = p;
    doc.line(L, doc.height - 34, R, doc.height - 34);
    doc.text(L, doc.height - 22, fitText(`${m.shopName ? m.shopName + ' — ' : ''}${m.title}`, 8, 380), { size: 8, color: [0.4, 0.45, 0.5] });
    doc.text(R, doc.height - 22, `Page ${i + 1} / ${total}`, { size: 8, align: 'right', color: [0.4, 0.45, 0.5] });
  });
  return doc.output();
}

// ---------------------------------------------------------------- résultat de la calculatrice
/**
 * Résultat de la calculatrice pour un filtre { brandId, target, type } ('all' = tous).
 * Même calcul que l'écran (summarize) : seuls les emplacements terminés sont comptés.
 */
export function buildCalcResult(data, settings, filter, now = Date.now()) {
  const { session, entries, progress, locations, brands } = data;
  const r = summarize({ session, entries, progress, filter });
  const st = statusMap(session, progress);
  const live = locationTotals(entries.filter((e) => st.has(e.locationId)));
  const brandName = (id) => brands.get(id)?.name ?? '(marque inconnue)';
  const loc = (id) => locations.get(id) ?? { code: '(emplacement supprimé)', group: '', order: 1e9 };
  const isAll = (v) => v == null || v === 'all';
  const ok = (v, f) => isAll(f) || v === f;
  const order = new Map([...session.locationIds].sort((a, b) => (loc(a).order ?? 0) - (loc(b).order ?? 0)).map((id, i) => [id, i]));
  const lines = entries
    .filter((e) => st.get(e.locationId) === 'completed' && ok(e.brandId, filter.brandId) && ok(e.target, filter.target) && ok(e.type, filter.type))
    .map((e) => ({ group: loc(e.locationId).group, code: loc(e.locationId).code, brand: brandName(e.brandId), target: e.target, type: e.type, qty: e.qty, _o: order.get(e.locationId) }))
    .sort((a, b) => a._o - b._o || cmp(a.brand, b.brand) || cmp(a.target, b.target) || cmp(a.type, b.type));
  const sortMap = (m, label) => [...m].map(([k, v]) => ({ name: label(k), qty: v })).sort((a, b) => b.qty - a.qty || cmp(a.name, b.name));
  const notIncluded = [...order.keys()].filter((id) => st.get(id) !== 'completed')
    .map((id) => ({ code: loc(id).code, group: loc(id).group, status: st.get(id), counted: live.get(id) || 0 }));
  return {
    shopName: settings.shopName || '', title: session.title, date: session.date, open: session.status === 'open', generatedAt: now,
    filterLabels: {
      brand: isAll(filter.brandId) ? 'Toutes les marques' : brandName(filter.brandId),
      target: isAll(filter.target) ? 'Toutes les cibles' : filter.target,
      type: isAll(filter.type) ? 'Tous les types' : filter.type,
    },
    total: r.total, counts: r.counts,
    byBrand: sortMap(r.byBrand, brandName), byTarget: sortMap(r.byTarget, (k) => k), byType: sortMap(r.byType, (k) => k),
    byLocation: [...r.byLocation].map(([id, qty]) => ({ code: loc(id).code, group: loc(id).group, qty, _o: order.get(id) })).sort((a, b) => a._o - b._o),
    lines, notIncluded,
  };
}

export function calcResultToXlsx(data, settings, filter, now = Date.now()) {
  const c = buildCalcResult(data, settings, filter, now);
  const H = (v) => ({ v, bold: true });
  const f = c.filterLabels;
  const share = (rows) => rows.map((x) => [x.name, x.qty, pct(x.qty, c.total)]);
  const totalRow = [H('Total'), H(c.total), ''];
  const sheets = [
    { name: 'Résultat', widths: [34, 46], rows: [
      [H('Résultat de la calculatrice')],
      ['Magasin', c.shopName || '—'],
      ['Inventaire', c.title],
      ['Date de l’inventaire', dateFr(c.date)],
      ['Statut de l’inventaire', c.open ? 'En cours' : 'Clôturé'],
      ['Exporté le', dateTimeFr(c.generatedAt)],
      [],
      [H('Filtres')],
      ['Marque', f.brand],
      ['Cible', f.target],
      ['Type', f.type],
      [],
      [H('Total (lunettes)'), H(c.total)],
      ['Emplacements terminés inclus', `${c.counts.completed} sur ${c.counts.total}`],
      ['Emplacements non inclus (non terminés)', c.counts.total - c.counts.completed],
      ['Emplacements où le résultat est présent', c.byLocation.length],
      [],
      ['Seuls les emplacements terminés sont comptés. Voir la feuille « Non inclus ».'],
    ] },
    { name: 'Par marque', headerRows: [0], widths: [28, 12, 10], rows: [['Marque', 'Quantité', '%'], ...share(c.byBrand), totalRow] },
    { name: 'Par cible', headerRows: [0], widths: [20, 12, 10], rows: [['Cible', 'Quantité', '%'], ...share(c.byTarget), totalRow] },
    { name: 'Par type', headerRows: [0], widths: [20, 12, 10], rows: [['Type', 'Quantité', '%'], ...share(c.byType), totalRow] },
    { name: 'Par emplacement', headerRows: [0], widths: [16, 18, 12], rows: [['Emplacement', 'Groupe', 'Quantité'],
      ...c.byLocation.map((l) => [l.code, l.group, l.qty]), [H('Total'), '', H(c.total)]] },
    { name: 'Lignes détaillées', headerRows: [0], widths: [16, 14, 26, 12, 12, 10], rows: [['Groupe', 'Emplacement', 'Marque', 'Cible', 'Type', 'Quantité'],
      ...c.lines.map((l) => [l.group, l.code, l.brand, l.target, l.type, l.qty]), [H('Total'), '', '', '', '', H(c.total)]] },
    { name: 'Non inclus', headerRows: [0], widths: [16, 18, 14, 22], rows: [['Emplacement', 'Groupe', 'Statut', 'Quantité comptée (non incluse)'],
      ...c.notIncluded.map((l) => [l.code, l.group, STATUS_FR[l.status], l.counted])] },
  ];
  const parts = [f.brand, f.target, f.type].filter((x) => !/^Tou/.test(x));
  const slug = (parts.join('-') || 'tout').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 50);
  const stampStr = new Date(now).toISOString().slice(0, 16).replace(/[:T]/g, '-');
  return { bytes: writeXlsx(sheets), filename: `calcul_${slug}_${stampStr}.xlsx`, model: c };
}
