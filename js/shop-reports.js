// Tableau de bord et rapports des ventes (calculs purs, sans accès à la base) + export Excel et PDF.
// Règles : une vente compte à la date de la commande ; un paiement à sa date ; les ventes annulées
// et les paiements annulés ne comptent pas dans les totaux (les ventes annulées sont listées à part).
import { orderBalance, lineTotal, CATEGORIES, formatMoney, MILLIMES } from './shop-rules.js';
import { writeXlsx } from './xlsx.js';
import { PdfDoc, fitText } from './pdf.js';
import { t } from './i18n.js';

export const OTHER_CATEGORY = 'other';
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const pad = (n) => String(n).padStart(2, '0');
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const catLabel = (c) => (c === OTHER_CATEGORY ? 'Autres (verres sur mesure, services…)' : t(`cat.${c}`));

/** Période : kind = 'day' | 'month' | 'year', value = '2026-12-24' | '2026-12' | '2026'. */
export function periodRange(kind, value) {
  if (kind === 'day' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return { from: value, to: value, kind, value };
  if (kind === 'month' && /^\d{4}-\d{2}$/.test(value)) {
    const [y, m] = value.split('-').map(Number);
    return { from: `${value}-01`, to: isoOf(new Date(y, m, 0)), kind, value };
  }
  if (kind === 'year' && /^\d{4}$/.test(value)) return { from: `${value}-01-01`, to: `${value}-12-31`, kind, value };
  throw new Error('période incorrecte');
}

export function periodLabel(p) {
  if (p.kind === 'day') { const [y, m, d] = p.value.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; }
  if (p.kind === 'month') { const [y, m] = p.value.split('-').map(Number); return `${MONTHS[m - 1]} ${y}`; }
  return `Année ${p.value}`;
}

const inRange = (date, p) => !!date && date >= p.from && date <= p.to;

/**
 * Rapport d'une période.
 * data : { orders, payments, products, customers, brands: Map }
 */
export function buildSalesReport(data, period, now = Date.now()) {
  const products = new Map(data.products.map((p) => [p.id, p]));
  const customers = new Map(data.customers.map((c) => [c.id, c]));
  const brands = data.brands || new Map();
  const productName = (p) => {
    if (!p) return 'Produit supprimé';
    const b = p.brandId ? brands.get(p.brandId)?.name : '';
    return [b, p.ref || p.name, !p.ref && p.target ? p.target : ''].filter(Boolean).join(' ') || 'Produit';
  };
  const inPeriod = data.orders.filter((o) => inRange(o.date, period));
  const sales = inPeriod.filter((o) => o.status !== 'cancelled');
  const cancelled = inPeriod.filter((o) => o.status === 'cancelled');

  const totalOf = (list) => list.reduce((a, o) => a + o.lines.reduce((s, l) => s + lineTotal(l), 0), 0);
  const byKind = { direct: { count: 0, total: 0 }, custom: { count: 0, total: 0 } };
  for (const o of sales) { byKind[o.kind].count++; byKind[o.kind].total += totalOf([o]); }

  // Catégories et meilleures ventes
  const cats = new Map([...CATEGORIES, OTHER_CATEGORY].map((c) => [c, { qty: 0, total: 0 }]));
  const best = new Map();
  for (const o of sales) for (const l of o.lines) {
    const p = l.productId ? products.get(l.productId) : null;
    const c = cats.get(p?.category) || cats.get(OTHER_CATEGORY);
    c.qty += l.qty; c.total += lineTotal(l);
    if (p) {
      const b = best.get(p.id) || { id: p.id, name: productName(p), category: p.category, qty: 0, total: 0 };
      b.qty += l.qty; b.total += lineTotal(l);
      best.set(p.id, b);
    }
  }
  const bestSellers = [...best.values()].sort((a, b) => b.qty - a.qty || b.total - a.total || a.name.localeCompare(b.name, 'fr')).slice(0, 20);

  // Paiements reçus dans la période (selon la date du paiement)
  const pays = data.payments.filter((p) => !p.cancelledAt && inRange(p.date, period));
  const byMethod = new Map([['cash', 0], ['card', 0], ['other', 0]]);
  for (const p of pays) byMethod.set(p.method, (byMethod.get(p.method) || 0) + p.amount);
  const collected = pays.reduce((a, p) => a + p.amount, 0);

  // Reste à payer : situation actuelle de toutes les commandes (pas seulement la période)
  const paysByOrder = new Map();
  for (const p of data.payments) { if (!paysByOrder.has(p.orderId)) paysByOrder.set(p.orderId, []); paysByOrder.get(p.orderId).push(p); }
  const balances = data.orders.map((o) => ({ o, b: orderBalance(o, paysByOrder.get(o.id) || []) }));
  const outstanding = balances.filter((x) => x.b.due > 0)
    .map(({ o, b }) => ({ id: o.id, number: o.number, date: o.date, customer: customers.get(o.customerId)?.name || 'Client de passage', phone: customers.get(o.customerId)?.phone || '', status: o.status, total: b.total, paid: b.paid, due: b.due }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const refunds = balances.filter((x) => x.b.due < 0)
    .map(({ o, b }) => ({ id: o.id, number: o.number, date: o.date, customer: customers.get(o.customerId)?.name || 'Client de passage', due: -b.due }));

  // Détail : par jour (mois), par mois (année), aucun pour un jour
  let breakdown = [];
  if (period.kind !== 'day') {
    const keyOf = period.kind === 'month' ? (d) => d : (d) => d.slice(0, 7);
    const rows = new Map();
    if (period.kind === 'month') {
      const last = Number(period.to.slice(8));
      for (let d = 1; d <= last; d++) rows.set(`${period.value}-${pad(d)}`, { count: 0, total: 0, collected: 0 });
    } else for (let m = 1; m <= 12; m++) rows.set(`${period.value}-${pad(m)}`, { count: 0, total: 0, collected: 0 });
    for (const o of sales) { const r = rows.get(keyOf(o.date)); if (r) { r.count++; r.total += totalOf([o]); } }
    for (const p of pays) { const r = rows.get(keyOf(p.date)); if (r) r.collected += p.amount; }
    breakdown = [...rows].map(([key, r]) => ({ key, label: period.kind === 'month' ? `${Number(key.slice(8))} ${MONTHS[Number(key.slice(5, 7)) - 1].slice(0, 4)}.` : MONTHS[Number(key.slice(5)) - 1], ...r }));
  }

  return {
    period, label: periodLabel(period), generatedAt: now, shopName: data.shopName || '',
    count: sales.length, total: totalOf(sales), byKind,
    cancelled: cancelled.map((o) => ({ id: o.id, number: o.number, date: o.date, total: totalOf([o]), customer: customers.get(o.customerId)?.name || 'Client de passage' })),
    categories: [...cats].map(([c, v]) => ({ category: c, label: catLabel(c), ...v })),
    bestSellers, collected, byMethod: [...byMethod].map(([m, v]) => ({ method: m, label: t(`pay.${m}`), total: v })),
    outstanding, outstandingTotal: outstanding.reduce((a, x) => a + x.due, 0), refunds, breakdown,
  };
}

/** Chiffres du tableau de bord. today = 'AAAA-MM-JJ'. */
export function buildDashboard(data, today, levels) {
  const day = buildSalesReport(data, periodRange('day', today));
  const month = buildSalesReport(data, periodRange('month', today.slice(0, 7)));
  const customers = new Map(data.customers.map((c) => [c.id, c]));
  const open = data.orders.filter((o) => o.kind === 'custom' && !['delivered', 'cancelled'].includes(o.status))
    .map((o) => ({ ...o, customerName: customers.get(o.customerId)?.name || 'Client', late: !!o.expectedDate && o.expectedDate < today && o.status !== 'ready' }))
    .sort((a, b) => (a.expectedDate || '9999').localeCompare(b.expectedDate || '9999'));
  let pieces = 0;
  for (const p of data.products) if (!p.archived) pieces += Math.max(0, levels.get(p.id) || 0);
  return {
    today: { count: day.count, total: day.total, collected: day.collected, byMethod: day.byMethod },
    month: { label: month.label, count: month.count, total: month.total, collected: month.collected },
    outstandingTotal: month.outstandingTotal, outstandingCount: month.outstanding.length,
    ready: open.filter((o) => o.status === 'ready'), late: open.filter((o) => o.late),
    openCounts: { pending: open.filter((o) => o.status === 'pending').length, preparing: open.filter((o) => o.status === 'preparing').length, ready: open.filter((o) => o.status === 'ready').length },
    pieces,
  };
}

// ---------------------------------------------------------------- exports
const dt = (m) => Math.round(m / 100) / (MILLIMES / 100); // millimes → dinars (1 décimale), nombre pour Excel
const dateFr = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const genFr = (ms) => new Date(ms).toLocaleString('fr-FR');
const STATUS = (s) => t(`status.${s}`);

export function reportFileName(r, ext) {
  return `ventes_${r.period.value}.${ext}`;
}

export function salesReportToXlsx(r) {
  const H = (v) => ({ v, bold: true });
  const summary = [
    [H('Rapport des ventes')],
    ['Magasin', r.shopName || '—'],
    ['Période', r.label],
    ['Généré le', genFr(r.generatedAt)],
    ['Montants en dinars (DT)'],
    [],
    [H('Ventes (nombre)'), H(r.count)],
    [H('Chiffre d’affaires (DT)'), H(dt(r.total))],
    [t('order.direct'), r.byKind.direct.count, dt(r.byKind.direct.total)],
    [t('order.custom'), r.byKind.custom.count, dt(r.byKind.custom.total)],
    ['Ventes annulées (non comptées)', r.cancelled.length],
    [],
    [H('Paiements reçus (DT)'), H(dt(r.collected))],
    ...r.byMethod.map((m) => [m.label, dt(m.total)]),
    [],
    [H('Reste à payer aujourd’hui (toutes périodes, DT)'), H(dt(r.outstandingTotal))],
    [],
    ['Une vente compte à la date de la commande, un paiement à la date du paiement.'],
  ];
  const sheets = [{ name: 'Résumé', rows: summary, widths: [44, 16, 16] }];
  if (r.breakdown.length) {
    sheets.push({ name: r.period.kind === 'month' ? 'Par jour' : 'Par mois', headerRows: [0], widths: [16, 12, 18, 20],
      rows: [[r.period.kind === 'month' ? 'Jour' : 'Mois', 'Ventes', 'Chiffre d’affaires (DT)', 'Paiements reçus (DT)'],
        ...r.breakdown.map((b) => [r.period.kind === 'month' ? dateFr(b.key) : b.label, b.count, dt(b.total), dt(b.collected)]),
        [H('Total'), H(r.count), H(dt(r.total)), H(dt(r.collected))]] });
  }
  sheets.push({ name: 'Par catégorie', headerRows: [0], widths: [36, 12, 22],
    rows: [['Catégorie', 'Quantité', 'Chiffre d’affaires (DT)'], ...r.categories.map((c) => [c.label, c.qty, dt(c.total)]),
      [H('Total'), H(r.categories.reduce((a, c) => a + c.qty, 0)), H(dt(r.total))]] });
  sheets.push({ name: 'Meilleures ventes', headerRows: [0], widths: [6, 34, 24, 12, 22],
    rows: [['#', 'Produit', 'Catégorie', 'Quantité', 'Chiffre d’affaires (DT)'], ...r.bestSellers.map((b, i) => [i + 1, b.name, t(`cat.${b.category}`), b.qty, dt(b.total)])] });
  sheets.push({ name: 'Reste à payer', headerRows: [0], widths: [14, 12, 28, 18, 16, 12, 12, 14],
    rows: [['N°', 'Date', 'Client', 'Téléphone', 'Statut', 'Total (DT)', 'Payé (DT)', 'Reste (DT)'],
      ...r.outstanding.map((o) => [o.number, dateFr(o.date), o.customer, o.phone, STATUS(o.status), dt(o.total), dt(o.paid), dt(o.due)]),
      [H('Total'), '', '', '', '', '', '', H(dt(r.outstandingTotal))],
      ...(r.refunds.length ? [[], [H('À rembourser (ventes annulées déjà payées)')], ...r.refunds.map((x) => [x.number, dateFr(x.date), x.customer, '', '', '', '', dt(x.due)])] : [])] });
  if (r.cancelled.length) {
    sheets.push({ name: 'Ventes annulées', headerRows: [0], widths: [14, 12, 28, 14],
      rows: [['N°', 'Date', 'Client', 'Montant (DT)'], ...r.cancelled.map((o) => [o.number, dateFr(o.date), o.customer, dt(o.total)])] });
  }
  return writeXlsx(sheets);
}

export function salesReportToPdf(r) {
  const doc = new PdfDoc({ title: `Rapport des ventes — ${r.label}` });
  const L = 40, R = doc.width - 40, BOTTOM = doc.height - 50;
  let y = 50;
  const ensure = (hgt) => { if (y + hgt > BOTTOM) { doc.addPage(); y = 50; return true; } return false; };
  const money = (m) => formatMoney(m);

  if (r.shopName) { doc.text(L, y, r.shopName, { size: 18, bold: true }); y += 22; }
  doc.text(L, y, 'Rapport des ventes', { size: r.shopName ? 12 : 18, bold: !r.shopName, color: [0.3, 0.35, 0.4] }); y += 18;
  doc.text(L, y, r.label, { size: 13, bold: true }); y += 16;
  doc.text(L, y, `Généré le ${genFr(r.generatedAt)}`, { size: 9.5, color: [0.35, 0.4, 0.45] }); y += 18;

  const boxes = [['VENTES', String(r.count)], ['CHIFFRE D’AFFAIRES', money(r.total)], ['PAIEMENTS REÇUS', money(r.collected)], ['RESTE À PAYER (TOTAL)', money(r.outstandingTotal)]];
  const bw = (R - L) / boxes.length;
  doc.rect(L, y, R - L, 54, { fill: [0.9, 0.93, 0.97] });
  boxes.forEach(([k, v], i) => {
    doc.text(L + bw * i + 10, y + 18, fitText(k, 8, bw - 16, true), { size: 8, bold: true, color: [0.3, 0.35, 0.4] });
    doc.text(L + bw * i + 10, y + 42, fitText(v, 15, bw - 16, true), { size: 15, bold: true });
  });
  y += 64;
  doc.text(L, y, `${t('order.direct')} : ${r.byKind.direct.count} (${money(r.byKind.direct.total)})   ·   ${t('order.custom')} : ${r.byKind.custom.count} (${money(r.byKind.custom.total)})   ·   annulées : ${r.cancelled.length}`, { size: 9.5 }); y += 12;
  doc.text(L, y, 'Une vente compte à la date de la commande, un paiement à sa date. Les ventes annulées ne sont pas comptées.', { size: 8.5, color: [0.35, 0.4, 0.45] }); y += 18;

  function table(title, cols, rows, totalRow) {
    const rowH = 16, size = 9;
    const widths = cols.map((c) => c.w * (R - L));
    const xs = []; let acc = L;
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
        doc.text(right ? xs[i] + widths[i] - 4 : xs[i] + 4, y + 11.5, fitText(String(v ?? ''), size, widths[i] - 8, bold), { size, bold, align: right ? 'right' : 'left' });
      });
      y += rowH;
      doc.line(L, y, R, y);
    };
    if (!rows.length) drawRow(['Aucune donnée', ...cols.slice(1).map(() => '')], false, false);
    rows.forEach((row, i) => drawRow(row, false, i % 2 === 1));
    if (totalRow) drawRow(totalRow, true, false);
    y += 14;
  }

  table('Paiements reçus par mode', [{ label: 'Mode', w: 0.6 }, { label: 'Montant', w: 0.4, align: 'right' }],
    r.byMethod.map((m) => [m.label, money(m.total)]), ['Total', money(r.collected)]);
  if (r.breakdown.length) {
    const rows = r.breakdown.filter((b) => b.count || b.collected);
    table(r.period.kind === 'month' ? 'Par jour (jours avec activité)' : 'Par mois',
      [{ label: r.period.kind === 'month' ? 'Jour' : 'Mois', w: 0.3 }, { label: 'Ventes', w: 0.15, align: 'right' }, { label: 'Chiffre d’affaires', w: 0.275, align: 'right' }, { label: 'Paiements reçus', w: 0.275, align: 'right' }],
      (r.period.kind === 'month' ? rows : r.breakdown).map((b) => [r.period.kind === 'month' ? dateFr(b.key) : b.label, String(b.count), money(b.total), money(b.collected)]),
      ['Total', String(r.count), money(r.total), money(r.collected)]);
  }
  table('Ventes par catégorie', [{ label: 'Catégorie', w: 0.55 }, { label: 'Quantité', w: 0.18, align: 'right' }, { label: 'Chiffre d’affaires', w: 0.27, align: 'right' }],
    r.categories.filter((c) => c.qty).map((c) => [c.label, String(c.qty), money(c.total)]), ['Total', String(r.categories.reduce((a, c) => a + c.qty, 0)), money(r.total)]);
  table('Meilleures ventes', [{ label: '#', w: 0.06 }, { label: 'Produit', w: 0.44 }, { label: 'Catégorie', w: 0.2 }, { label: 'Qté', w: 0.1, align: 'right' }, { label: 'Montant', w: 0.2, align: 'right' }],
    r.bestSellers.map((b, i) => [String(i + 1), b.name, t(`cat.${b.category}`), String(b.qty), money(b.total)]));
  table(`Reste à payer aujourd’hui (${r.outstanding.length})`, [{ label: 'N°', w: 0.15 }, { label: 'Date', w: 0.13 }, { label: 'Client', w: 0.3 }, { label: 'Total', w: 0.14, align: 'right' }, { label: 'Payé', w: 0.14, align: 'right' }, { label: 'Reste', w: 0.14, align: 'right' }],
    r.outstanding.map((o) => [o.number, dateFr(o.date), o.customer, money(o.total), money(o.paid), money(o.due)]), ['Total', '', '', '', '', money(r.outstandingTotal)]);
  if (r.refunds.length) table('À rembourser (ventes annulées déjà payées)', [{ label: 'N°', w: 0.2 }, { label: 'Date', w: 0.2 }, { label: 'Client', w: 0.4 }, { label: 'Montant', w: 0.2, align: 'right' }],
    r.refunds.map((x) => [x.number, dateFr(x.date), x.customer, money(x.due)]));
  if (r.cancelled.length) table('Ventes annulées (non comptées)', [{ label: 'N°', w: 0.2 }, { label: 'Date', w: 0.2 }, { label: 'Client', w: 0.4 }, { label: 'Montant', w: 0.2, align: 'right' }],
    r.cancelled.map((o) => [o.number, dateFr(o.date), o.customer, money(o.total)]));

  const total = doc.pages.length;
  doc.pages.forEach((p, i) => {
    doc.page = p;
    doc.line(L, doc.height - 34, R, doc.height - 34);
    doc.text(L, doc.height - 22, fitText(`${r.shopName ? r.shopName + ' — ' : ''}Ventes — ${r.label}`, 8, 380), { size: 8, color: [0.4, 0.45, 0.5] });
    doc.text(R, doc.height - 22, `Page ${i + 1} / ${total}`, { size: 8, align: 'right', color: [0.4, 0.45, 0.5] });
  });
  return doc.output();
}
