// Rapports du flux des produits (quantités seulement) : entrées, ventes, pertes, ajustements, stock.
// Calculs purs à partir des mouvements de stock ; une ligne compte à la date du mouvement.
import { CATEGORIES } from './shop-rules.js';
import { writeXlsx } from './xlsx.js';
import { PdfDoc, fitText } from './pdf.js';
import { t } from './i18n.js';
import { periodLabel } from './shop-reports.js';

const NO_TARGET = '—';
const fr = (n) => Number(n || 0).toLocaleString('fr-FR');
const dateFr = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const pad = (n) => String(n).padStart(2, '0');

/** Classe un mouvement dans le flux. Les répartitions en références ne changent pas le total. */
export function flowKind(m) {
  switch (m.reason) {
    case 'purchase': case 'return': return 'in';
    case 'sale': case 'cancel': return 'sold';      // une annulation de vente diminue les ventes
    case 'loss': return 'loss';
    case 'adjustment': return 'adjust';
    case 'opening': return 'opening';
    default: return 'internal';                      // split
  }
}

const emptyFlow = () => ({ opening: 0, in: 0, sold: 0, loss: 0, adjust: 0 });
function add(flow, m) {
  const k = flowKind(m);
  if (k === 'internal') return;
  if (k === 'sold' || k === 'loss') flow[k] += -m.qty; // quantités sorties en positif
  else flow[k] += m.qty;
}

/** Stock par catégorie × cible, à une date (incluse) ou maintenant. */
export function stockMatrix(products, movements, upTo = null) {
  const pmap = new Map(products.map((p) => [p.id, p]));
  const cells = new Map();
  const targets = new Set();
  let total = 0;
  for (const m of movements) {
    if (upTo && (m.date || '') > upTo) continue;
    const p = pmap.get(m.productId);
    if (!p) continue;
    const tg = p.target || NO_TARGET;
    targets.add(tg);
    const key = `${p.category}|${tg}`;
    cells.set(key, (cells.get(key) || 0) + m.qty);
    total += m.qty;
  }
  const byCat = new Map(), byTarget = new Map();
  for (const [key, q] of cells) {
    const [c, tg] = key.split('|');
    byCat.set(c, (byCat.get(c) || 0) + q);
    byTarget.set(tg, (byTarget.get(tg) || 0) + q);
  }
  return { cells, byCat, byTarget, targets: [...targets], total };
}

/** Ordre d'affichage des cibles : celles des paramètres d'abord. */
export const orderTargets = (found, settingsTargets = []) =>
  [...settingsTargets.filter((x) => found.includes(x)), ...found.filter((x) => !settingsTargets.includes(x)).sort()];

/**
 * Rapport d'une période. data : { products, movements, brands: Map, shopName, targets }.
 */
export function buildStockReport(data, period, now = Date.now()) {
  const pmap = new Map(data.products.map((p) => [p.id, p]));
  const brands = data.brands || new Map();
  const name = (p) => [p.brandId ? brands.get(p.brandId)?.name : '', p.ref || p.name, !p.ref && p.target ? p.target : ''].filter(Boolean).join(' ') || 'Produit';
  const inP = data.movements.filter((m) => m.date >= period.from && m.date <= period.to);
  const flow = emptyFlow();
  for (const m of inP) add(flow, m);
  const before = data.movements.filter((m) => (m.date || '') < period.from).reduce((a, m) => a + m.qty, 0);
  const after = data.movements.filter((m) => (m.date || '') <= period.to).reduce((a, m) => a + m.qty, 0);

  // Par catégorie (type) et par cible
  const dim = (keyOf, keys) => {
    const map = new Map(keys.map((k) => [k, emptyFlow()]));
    for (const m of inP) {
      const p = pmap.get(m.productId);
      if (!p) continue;
      const k = keyOf(p);
      if (!map.has(k)) map.set(k, emptyFlow());
      add(map.get(k), m);
    }
    return map;
  };
  const endMatrix = stockMatrix(data.products, data.movements, period.to);
  const targets = orderTargets([...new Set([...endMatrix.targets, ...data.products.map((p) => p.target || NO_TARGET)])], data.targets);
  const byCat = [...dim((p) => p.category, CATEGORIES)].map(([c, f]) => ({ key: c, label: t(`cat.${c}`), ...f, stock: endMatrix.byCat.get(c) || 0 }))
    .filter((r) => r.in || r.sold || r.loss || r.adjust || r.opening || r.stock);
  const byTarget = [...dim((p) => p.target || NO_TARGET, targets)].map(([tg, f]) => ({ key: tg, label: tg, ...f, stock: endMatrix.byTarget.get(tg) || 0 }))
    .filter((r) => r.in || r.sold || r.loss || r.adjust || r.opening || r.stock);

  // Produits les plus vendus (quantité nette)
  const soldBy = new Map();
  for (const m of inP) if (flowKind(m) === 'sold') soldBy.set(m.productId, (soldBy.get(m.productId) || 0) - m.qty);
  const topSold = [...soldBy].filter(([, q]) => q > 0).map(([id, q]) => ({ id, name: pmap.get(id) ? name(pmap.get(id)) : 'Produit', category: pmap.get(id)?.category, target: pmap.get(id)?.target || '', qty: q }))
    .sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name, 'fr')).slice(0, 20);

  // Détail par jour (mois) ou par mois (année)
  let breakdown = [];
  if (period.kind !== 'day') {
    const rows = new Map();
    if (period.kind === 'month') { const last = Number(period.to.slice(8)); for (let d = 1; d <= last; d++) rows.set(`${period.value}-${pad(d)}`, emptyFlow()); }
    else for (let mo = 1; mo <= 12; mo++) rows.set(`${period.value}-${pad(mo)}`, emptyFlow());
    for (const m of inP) { const r = rows.get(period.kind === 'month' ? m.date : m.date.slice(0, 7)); if (r) add(r, m); }
    breakdown = [...rows].map(([key, f]) => ({ key, label: period.kind === 'month' ? `${Number(key.slice(8))} ${MONTHS[Number(key.slice(5, 7)) - 1]}` : MONTHS[Number(key.slice(5)) - 1], ...f }));
  }

  return {
    period, label: periodLabel(period), generatedAt: now, shopName: data.shopName || '',
    startStock: before, endStock: after, ...flow, byCat, byTarget, topSold, breakdown,
    matrix: { cats: CATEGORIES.filter((c) => endMatrix.byCat.has(c)), targets: targets.filter((tg) => endMatrix.byTarget.has(tg)), cells: endMatrix.cells, byCat: endMatrix.byCat, byTarget: endMatrix.byTarget, total: endMatrix.total },
  };
}

// ---------------------------------------------------------------- exports
export const stockReportFileName = (r, ext) => `flux-stock_${r.period.value}.${ext}`;

export function stockReportToXlsx(r) {
  const H = (v) => ({ v, bold: true });
  const sheets = [{
    name: 'Résumé', widths: [40, 14],
    rows: [[H('Flux des produits (quantités)')], ['Magasin', r.shopName || '—'], ['Période', r.label], ['Généré le', new Date(r.generatedAt).toLocaleString('fr-FR')], [],
      ['Stock au début de la période', r.startStock],
      ['Stock de départ (inventaire) créé dans la période', r.opening],
      ['+ Entrées (livraisons, retours)', r.in], ['− Vendues', r.sold], ['− Pertes / casse', r.loss], ['± Ajustements', r.adjust],
      [H('Stock à la fin de la période'), H(r.endStock)], [],
      ['Contrôle : début + départ + entrées − vendues − pertes + ajustements = fin'],
      ['Une ligne compte à la date du mouvement.']],
  }];
  const dimSheet = (nm, label, rows) => ({ name: nm, headerRows: [0], widths: [26, 14, 10, 10, 10, 13, 11],
    rows: [[label, 'Stock départ', 'Entrées', 'Vendues', 'Pertes', 'Ajustements', 'Stock fin'],
      ...rows.map((x) => [x.label, x.opening, x.in, x.sold, x.loss, x.adjust, x.stock]),
      [H('Total'), H(r.opening), H(r.in), H(r.sold), H(r.loss), H(r.adjust), H(r.endStock)]] });
  sheets.push(dimSheet('Par type', 'Type', r.byCat));
  sheets.push(dimSheet('Par cible', 'Cible', r.byTarget));
  sheets.push({ name: 'Stock type x cible', headerRows: [0], widths: [24, ...r.matrix.targets.map(() => 12), 12],
    rows: [['Type \\ Cible', ...r.matrix.targets, 'Total'],
      ...r.matrix.cats.map((c) => [t(`cat.${c}`), ...r.matrix.targets.map((tg) => r.matrix.cells.get(`${c}|${tg}`) || 0), r.matrix.byCat.get(c) || 0]),
      [H('Total'), ...r.matrix.targets.map((tg) => H(r.matrix.byTarget.get(tg) || 0)), H(r.matrix.total)]] });
  sheets.push({ name: 'Plus vendus', headerRows: [0], widths: [6, 34, 22, 12, 10],
    rows: [['#', 'Produit', 'Type', 'Cible', 'Vendues'], ...r.topSold.map((x, i) => [i + 1, x.name, t(`cat.${x.category}`), x.target, x.qty])] });
  if (r.breakdown.length) sheets.push({ name: r.period.kind === 'month' ? 'Par jour' : 'Par mois', headerRows: [0], widths: [14, 10, 10, 10, 13],
    rows: [[r.period.kind === 'month' ? 'Jour' : 'Mois', 'Entrées', 'Vendues', 'Pertes', 'Ajustements'],
      ...r.breakdown.map((b) => [r.period.kind === 'month' ? dateFr(b.key) : b.label, b.in, b.sold, b.loss, b.adjust]),
      [H('Total'), H(r.in), H(r.sold), H(r.loss), H(r.adjust)]] });
  return writeXlsx(sheets);
}

export function stockReportToPdf(r) {
  const doc = new PdfDoc({ title: `Flux des produits — ${r.label}` });
  const L = 40, R = doc.width - 40, BOTTOM = doc.height - 50;
  let y = 50;
  const ensure = (hh) => { if (y + hh > BOTTOM) { doc.addPage(); y = 50; return true; } return false; };
  if (r.shopName) { doc.text(L, y, r.shopName, { size: 18, bold: true }); y += 22; }
  doc.text(L, y, 'Flux des produits (quantités)', { size: r.shopName ? 12 : 18, bold: !r.shopName, color: [0.3, 0.35, 0.4] }); y += 18;
  doc.text(L, y, r.label, { size: 13, bold: true }); y += 16;
  doc.text(L, y, `Généré le ${new Date(r.generatedAt).toLocaleString('fr-FR')}`, { size: 9.5, color: [0.35, 0.4, 0.45] }); y += 18;
  const boxes = [['STOCK DÉBUT', r.startStock], ['ENTRÉES', r.in], ['VENDUES', r.sold], ['PERTES', r.loss], ['STOCK FIN', r.endStock]];
  const bw = (R - L) / boxes.length;
  doc.rect(L, y, R - L, 54, { fill: [0.9, 0.93, 0.97] });
  boxes.forEach(([k, v], i) => {
    doc.text(L + bw * i + 10, y + 18, k, { size: 8, bold: true, color: [0.3, 0.35, 0.4] });
    doc.text(L + bw * i + 10, y + 42, fr(v), { size: 16, bold: true });
  });
  y += 64;
  doc.text(L, y, `Ajustements : ${r.adjust > 0 ? '+' : ''}${fr(r.adjust)}${r.opening ? `   ·   stock de départ créé dans la période : ${fr(r.opening)}` : ''}   ·   Une ligne compte à la date du mouvement.`, { size: 9 }); y += 20;

  function table(title, cols, rows, totalRow) {
    const rowH = 16, size = 9;
    const widths = cols.map((c) => c.w * (R - L));
    const xs = []; let acc = L;
    for (const w of widths) { xs.push(acc); acc += w; }
    const header = () => {
      doc.rect(L, y, R - L, rowH, { fill: [0.11, 0.31, 0.54] });
      cols.forEach((c, i) => { const right = i > 0; doc.text(right ? xs[i] + widths[i] - 4 : xs[i] + 4, y + 11.5, fitText(c.label, size, widths[i] - 8, true), { size, bold: true, align: right ? 'right' : 'left', color: [1, 1, 1] }); });
      y += rowH;
    };
    ensure(24 + rowH * 2);
    doc.text(L, y + 10, title, { size: 12, bold: true }); y += 18;
    header();
    const drawRow = (cells, bold, shade) => {
      if (ensure(rowH)) { doc.text(L, y + 10, `${title} (suite)`, { size: 10, bold: true }); y += 16; header(); }
      if (shade) doc.rect(L, y, R - L, rowH, { fill: [0.96, 0.97, 0.98] });
      cells.forEach((v, i) => { const right = i > 0; doc.text(right ? xs[i] + widths[i] - 4 : xs[i] + 4, y + 11.5, fitText(typeof v === 'number' ? fr(v) : String(v ?? ''), size, widths[i] - 8, bold), { size, bold, align: right ? 'right' : 'left' }); });
      y += rowH; doc.line(L, y, R, y);
    };
    if (!rows.length) drawRow(['Aucune donnée', ...cols.slice(1).map(() => '')]);
    rows.forEach((row, i) => drawRow(row, false, i % 2 === 1));
    if (totalRow) drawRow(totalRow, true);
    y += 14;
  }
  const flowCols = (first) => [{ label: first, w: 0.31 }, { label: 'Départ', w: 0.115 }, { label: 'Entrées', w: 0.115 }, { label: 'Vendues', w: 0.115 }, { label: 'Pertes', w: 0.115 }, { label: 'Ajust.', w: 0.115 }, { label: 'Stock fin', w: 0.115 }];
  const flowRow = (x) => [x.label, x.opening, x.in, x.sold, x.loss, x.adjust, x.stock];
  const totalRow = ['Total', r.opening, r.in, r.sold, r.loss, r.adjust, r.endStock];
  table('Par type', flowCols('Type'), r.byCat.map(flowRow), totalRow);
  table('Par cible', flowCols('Cible'), r.byTarget.map(flowRow), totalRow);
  const tw = 0.7 / (r.matrix.targets.length + 1);
  table('Stock à la fin : type × cible', [{ label: 'Type', w: 0.3 }, ...r.matrix.targets.map((tg) => ({ label: tg, w: tw })), { label: 'Total', w: tw }],
    r.matrix.cats.map((c) => [t(`cat.${c}`), ...r.matrix.targets.map((tg) => r.matrix.cells.get(`${c}|${tg}`) || 0), r.matrix.byCat.get(c) || 0]),
    ['Total', ...r.matrix.targets.map((tg) => r.matrix.byTarget.get(tg) || 0), r.matrix.total]);
  table('Produits les plus vendus', [{ label: 'Produit', w: 0.5 }, { label: 'Type', w: 0.25 }, { label: 'Cible', w: 0.13 }, { label: 'Vendues', w: 0.12 }],
    r.topSold.map((x) => [x.name, t(`cat.${x.category}`), x.target, x.qty]));
  if (r.breakdown.length) {
    const rows = r.breakdown.filter((b) => b.in || b.sold || b.loss || b.adjust);
    table(r.period.kind === 'month' ? 'Par jour (jours avec mouvements)' : 'Par mois', [{ label: r.period.kind === 'month' ? 'Jour' : 'Mois', w: 0.36 }, { label: 'Entrées', w: 0.16 }, { label: 'Vendues', w: 0.16 }, { label: 'Pertes', w: 0.16 }, { label: 'Ajust.', w: 0.16 }],
      (r.period.kind === 'month' ? rows : r.breakdown).map((b) => [r.period.kind === 'month' ? dateFr(b.key) : b.label, b.in, b.sold, b.loss, b.adjust]), ['Total', r.in, r.sold, r.loss, r.adjust]);
  }
  const total = doc.pages.length;
  doc.pages.forEach((p, i) => {
    doc.page = p;
    doc.line(L, doc.height - 34, R, doc.height - 34);
    doc.text(L, doc.height - 22, fitText(`${r.shopName ? r.shopName + ' — ' : ''}Flux des produits — ${r.label}`, 8, 380), { size: 8, color: [0.4, 0.45, 0.5] });
    doc.text(R, doc.height - 22, `Page ${i + 1} / ${total}`, { size: 8, align: 'right', color: [0.4, 0.45, 0.5] });
  });
  return doc.output();
}
