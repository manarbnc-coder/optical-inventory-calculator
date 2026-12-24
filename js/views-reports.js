// Tableau de bord (Accueil) et rapports des ventes.
import * as shop from './shop.js';
import { formatMoney } from './shop-rules.js';
import { buildDashboard, buildSalesReport, periodRange, salesReportToXlsx, salesReportToPdf, reportFileName } from './shop-reports.js';
import { t } from './i18n.js';
import { h, fill, fmt, fmtDate, today, safe, state, deliverFile } from './ui.js';

const stat = (label, value, id, cls = '') => h('div', { class: `stat ${cls}` }, h('b', { id }, value), h('span', {}, label));

// ---------------------------------------------------------------- tableau de bord
export async function dashboardView() {
  const data = await shop.loadReportData();
  const d = buildDashboard(data, today(), data.levels);
  const orderRow = (o) => h('a', { class: 'list-row link-row', href: `#/sales/${encodeURIComponent(o.id)}` },
    h('span', { class: 'grow' }, h('b', {}, o.number), ' · ', o.customerName, h('br'),
      h('small', { class: 'muted' }, t(`status.${o.status}`), o.expectedDate ? ` · prévue le ${fmtDate(o.expectedDate)}` : '')),
    h('span', { class: 'chev' }, '›'));
  return h('section', {},
    h('h1', {}, state.settings.shopName || 'OptiStock'),
    h('p', { class: 'muted' }, new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })),
    h('div', { class: 'row wrap' },
      h('a', { class: 'btn primary', href: '#/sales/new/direct' }, '+ Vente directe'),
      h('a', { class: 'btn primary', href: '#/sales/new/custom' }, '+ Commande'),
      h('a', { class: 'btn', href: '#/clients/new' }, '+ Client')),
    h('div', { class: 'card', id: 'dash-today' }, h('h3', {}, 'Aujourd’hui'),
      h('div', { class: 'stats' },
        stat('Ventes', String(d.today.count), 'dash-today-count'),
        stat('Chiffre d’affaires', formatMoney(d.today.total), 'dash-today-total', 'money'),
        stat('Encaissé', formatMoney(d.today.collected), 'dash-today-collected', 'ok money')),
      d.today.collected ? h('p', { class: 'small muted' }, d.today.byMethod.filter((m) => m.total).map((m) => `${m.label} : ${formatMoney(m.total)}`).join(' · ')) : null),
    h('div', { class: 'card', id: 'dash-month' }, h('h3', {}, `Ce mois-ci (${d.month.label})`),
      h('div', { class: 'stats' },
        stat('Ventes', String(d.month.count), 'dash-month-count'),
        stat('Chiffre d’affaires', formatMoney(d.month.total), 'dash-month-total', 'money'),
        stat('Encaissé', formatMoney(d.month.collected), 'dash-month-collected', 'ok money'))),
    h('a', { class: 'card link-row', href: '#/sales?filter=due', id: 'dash-due' },
      h('b', {}, 'Reste à payer'), h('span', { class: 'muted' }, d.outstandingTotal ? `${formatMoney(d.outstandingTotal)} · ${d.outstandingCount} vente(s)` : 'Rien'), h('span', { class: 'chev' }, '›')),
    h('div', { class: 'card', id: 'dash-orders' }, h('h3', {}, 'Commandes en cours'),
      h('div', { class: 'stats' },
        stat(t('status.pending'), String(d.openCounts.pending), 'dash-pending'),
        stat(t('status.preparing'), String(d.openCounts.preparing), 'dash-preparing'),
        stat('Prêtes à remettre', String(d.openCounts.ready), 'dash-ready', d.openCounts.ready ? 'ok' : '')),
      d.ready.length ? [h('p', { class: 'small' }, h('b', {}, 'Prêtes : prévenir le client')), d.ready.slice(0, 8).map(orderRow)] : null,
      d.late.length ? [h('p', { class: 'small error-text' }, `En retard (date prévue dépassée) : ${d.late.length}`), d.late.slice(0, 8).map(orderRow)] : null),
    h('a', { class: 'card link-row', href: '#/stock' }, h('b', {}, 'Stock'), h('span', { class: 'muted', id: 'dash-pieces' }, `${fmt(d.pieces)} pièce(s)`), h('span', { class: 'chev' }, '›')),
    h('a', { class: 'card link-row', href: '#/reports', id: 'dash-reports' }, h('b', {}, 'Rapports des ventes'), h('span', { class: 'muted' }, 'Jour, mois, année · Excel, PDF'), h('span', { class: 'chev' }, '›')));
}

// ---------------------------------------------------------------- rapports
export async function reportsView(query = {}) {
  const data = await shop.loadReportData();
  const kind = h('select', { id: 'rep-kind' }, h('option', { value: 'day' }, 'Jour'), h('option', { value: 'month', selected: true }, 'Mois'), h('option', { value: 'year' }, 'Année'));
  const dayIn = h('input', { type: 'date', id: 'rep-day', value: today() });
  const monthIn = h('input', { type: 'month', id: 'rep-month', value: today().slice(0, 7) });
  const yearIn = h('input', { type: 'number', id: 'rep-year', value: today().slice(0, 4), min: 2000, max: 2100, inputmode: 'numeric' });
  if (query.kind) kind.value = query.kind;
  if (query.value) ({ day: dayIn, month: monthIn, year: yearIn })[kind.value].value = query.value;
  const out = h('div', { id: 'rep-out' });
  let report = null;
  const current = () => {
    const input = { day: dayIn, month: monthIn, year: yearIn }[kind.value];
    for (const [k, el] of [['day', dayIn], ['month', monthIn], ['year', yearIn]]) el.hidden = k !== kind.value;
    try { return periodRange(kind.value, input.value.trim()); } catch { return null; }
  };
  const redraw = () => {
    const p = current();
    if (!p) { report = null; fill(out, h('p', { class: 'muted' }, 'Choisissez une période.')); return; }
    report = buildSalesReport({ ...data, shopName: state.settings.shopName }, p);
    fill(out, renderReport(report));
  };
  for (const el of [kind, dayIn, monthIn, yearIn]) el.addEventListener('input', redraw);
  redraw();
  return h('section', {},
    h('a', { class: 'back', href: '#/dashboard' }, '‹ Accueil'),
    h('h1', {}, 'Rapports des ventes'),
    h('div', { class: 'card' }, h('div', { class: 'row wrap' }, kind, dayIn, monthIn, yearIn),
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn primary', id: 'rep-xlsx', onclick: safe(async () => { if (report) await deliverFile(reportFileName(report, 'xlsx'), salesReportToXlsx(report), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); }) }, 'Exporter en Excel'),
        h('button', { class: 'btn', id: 'rep-pdf', onclick: safe(async () => { if (report) await deliverFile(reportFileName(report, 'pdf'), salesReportToPdf(report), 'application/pdf'); }) }, 'Exporter en PDF')),
      h('p', { class: 'muted small' }, 'Les fichiers sont créés sur cet appareil. Une vente compte à la date de la commande, un paiement à la date du paiement ; les ventes annulées ne sont pas comptées.')),
    out);
}

function table(head, rows, foot, id) {
  return h('div', { class: 'table-wrap' }, h('table', { class: 'table', id },
    h('thead', {}, h('tr', {}, head.map((c, i) => h('th', { class: i ? 'num' : '' }, c)))),
    h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c, i) => h('td', { class: i ? 'num' : '' }, c))))),
    foot ? h('tfoot', {}, h('tr', {}, foot.map((c, i) => h('td', { class: i ? 'num' : '' }, c)))) : null));
}

function renderReport(r) {
  const activeDays = r.breakdown.filter((b) => b.count || b.collected);
  return [
    h('div', { class: 'card' }, h('h2', { id: 'rep-label' }, r.label),
      h('div', { class: 'stats' },
        stat('Ventes', String(r.count), 'rep-count'),
        stat('Chiffre d’affaires', formatMoney(r.total), 'rep-total', 'money'),
        stat('Encaissé', formatMoney(r.collected), 'rep-collected', 'ok money')),
      h('p', { class: 'small' }, `${t('order.direct')} : ${r.byKind.direct.count} (${formatMoney(r.byKind.direct.total)}) · ${t('order.custom')} : ${r.byKind.custom.count} (${formatMoney(r.byKind.custom.total)})`),
      r.cancelled.length ? h('p', { class: 'small muted' }, `${r.cancelled.length} vente(s) annulée(s), non comptée(s).`) : null),
    h('div', { class: 'card' }, h('h3', {}, 'Paiements reçus'),
      table(['Mode', 'Montant'], r.byMethod.map((m) => [m.label, formatMoney(m.total)]), ['Total', formatMoney(r.collected)], 'rep-methods')),
    r.breakdown.length ? h('div', { class: 'card' }, h('h3', {}, r.period.kind === 'month' ? 'Par jour' : 'Par mois'),
      (r.period.kind === 'month' ? activeDays : r.breakdown).length
        ? table([r.period.kind === 'month' ? 'Jour' : 'Mois', 'Ventes', 'CA', 'Encaissé'], (r.period.kind === 'month' ? activeDays : r.breakdown).map((b) => [b.label, String(b.count), formatMoney(b.total), formatMoney(b.collected)]), null, 'rep-breakdown')
        : h('p', { class: 'muted' }, 'Aucune activité.')) : null,
    h('div', { class: 'card' }, h('h3', {}, 'Ventes par catégorie'),
      table(['Catégorie', 'Qté', 'CA'], r.categories.map((c) => [c.label, fmt(c.qty), formatMoney(c.total)]), ['Total', fmt(r.categories.reduce((a, c) => a + c.qty, 0)), formatMoney(r.total)], 'rep-cats')),
    h('div', { class: 'card' }, h('h3', {}, 'Meilleures ventes'),
      r.bestSellers.length ? table(['Produit', 'Qté', 'CA'], r.bestSellers.map((b) => [b.name, fmt(b.qty), formatMoney(b.total)]), null, 'rep-best') : h('p', { class: 'muted' }, 'Aucune vente de produit sur cette période.')),
    h('div', { class: 'card' }, h('h3', {}, `Reste à payer aujourd’hui : ${formatMoney(r.outstandingTotal)}`),
      h('p', { class: 'small muted' }, 'Toutes les ventes non soldées, quelle que soit la période.'),
      r.outstanding.length ? r.outstanding.map((o) => h('a', { class: 'list-row link-row', href: `#/sales/${encodeURIComponent(o.id)}` },
        h('span', { class: 'grow' }, h('b', {}, o.number), ' · ', o.customer, h('br'), h('small', { class: 'muted' }, `${fmtDate(o.date)} · total ${formatMoney(o.total)}`)),
        h('b', {}, formatMoney(o.due)))) : h('p', { class: 'muted' }, 'Rien à encaisser.'),
      r.refunds.length ? h('p', { class: 'small error-text' }, `À rembourser : ${r.refunds.map((x) => `${x.number} (${formatMoney(x.due)})`).join(', ')}`) : null),
  ];
}
