// Version simple : tableau de bord du stock, rapports du flux des produits, écran « en cours de mise à jour ».
import * as shop from './shop.js';
import { buildStockReport, stockMatrix, orderTargets, stockReportToXlsx, stockReportToPdf, stockReportFileName } from './stock-reports.js';
import { periodRange } from './shop-reports.js';
import { CATEGORIES } from './shop-rules.js';
import { t } from './i18n.js';
import { h, fill, fmt, today, safe, state, deliverFile } from './ui.js';

const stat = (label, value, id, cls = '') => h('div', { class: `stat ${cls}` }, h('b', { id }, value), h('span', {}, label));

export function underUpdateView() {
  return h('section', { id: 'under-update' },
    h('h1', {}, 'En cours de mise à jour'),
    h('div', { class: 'card notice' },
      h('p', {}, 'Cette partie de l’application est en cours de mise à jour et sera bientôt disponible.'),
      h('p', { class: 'small muted' }, 'Les informations déjà enregistrées sont conservées.')),
    h('a', { class: 'btn primary', href: '#/stock' }, 'Aller au stock'));
}

/** Tableau : type (catégorie) × cible, avec totaux. */
export function stockMatrixTable(products, movements, id = 'stock-matrix') {
  const m = stockMatrix(products, movements);
  const targets = orderTargets(m.targets, state.settings.targets).filter((tg) => m.byTarget.get(tg));
  const cats = CATEGORIES.filter((c) => m.byCat.get(c));
  if (!cats.length) return h('p', { class: 'muted' }, 'Aucune pièce en stock.');
  return h('div', { class: 'table-wrap' }, h('table', { class: 'table matrix', id },
    h('thead', {}, h('tr', {}, h('th', {}, 'Type'), targets.map((tg) => h('th', { class: 'num' }, tg)), h('th', { class: 'num' }, 'Total'))),
    h('tbody', {}, cats.map((c) => h('tr', {}, h('td', {}, t(`cat.${c}`)),
      targets.map((tg) => h('td', { class: 'num' }, fmt(m.cells.get(`${c}|${tg}`) || 0))), h('td', { class: 'num' }, h('b', {}, fmt(m.byCat.get(c))))))),
    h('tfoot', {}, h('tr', {}, h('td', {}, 'Total'), targets.map((tg) => h('td', { class: 'num' }, fmt(m.byTarget.get(tg)))), h('td', { class: 'num' }, fmt(m.total))))));
}

export async function flowDashboardView() {
  const d = await shop.loadReportData();
  const movements = await shop.listMovements();
  const base = { products: d.products, movements, brands: d.brands, targets: state.settings.targets };
  const day = buildStockReport(base, periodRange('day', today()));
  const month = buildStockReport(base, periodRange('month', today().slice(0, 7)));
  return h('section', {},
    h('h1', {}, state.settings.shopName || 'OptiStock'),
    h('p', { class: 'muted' }, new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })),
    h('div', { class: 'row wrap' },
      h('a', { class: 'btn primary', href: '#/stock/in' }, '+ Entrée'),
      h('a', { class: 'btn primary', href: '#/stock' }, 'Vente / sortie'),
      h('a', { class: 'btn', href: '#/' }, 'Inventaire')),
    h('div', { class: 'card' }, h('div', { class: 'big-total' }, h('span', {}, 'En stock'), h('b', { id: 'flow-total' }, fmt(day.endStock)), h('span', {}, 'lunettes et articles')),
      stockMatrixTable(d.products, movements, 'flow-matrix')),
    h('div', { class: 'card', id: 'flow-today' }, h('h3', {}, 'Aujourd’hui'),
      h('div', { class: 'stats' }, stat('Entrées', fmt(day.in), 'flow-today-in'), stat('Vendues', fmt(day.sold), 'flow-today-sold', 'ok'), stat('Pertes', fmt(day.loss), 'flow-today-loss'))),
    h('div', { class: 'card', id: 'flow-month' }, h('h3', {}, `Ce mois-ci (${month.label})`),
      h('div', { class: 'stats' }, stat('Entrées', fmt(month.in), 'flow-month-in'), stat('Vendues', fmt(month.sold), 'flow-month-sold', 'ok'), stat('Pertes', fmt(month.loss), 'flow-month-loss'))),
    h('a', { class: 'card link-row', href: '#/reports', id: 'flow-reports' }, h('b', {}, 'Rapports du stock'), h('span', { class: 'muted' }, 'Jour, mois, année · Excel, PDF'), h('span', { class: 'chev' }, '›')));
}

export async function flowReportsView(query = {}) {
  const d = await shop.loadReportData();
  const movements = await shop.listMovements();
  const base = { products: d.products, movements, brands: d.brands, targets: state.settings.targets, shopName: state.settings.shopName };
  const kind = h('select', { id: 'rep-kind' }, h('option', { value: 'day' }, 'Jour'), h('option', { value: 'month', selected: true }, 'Mois'), h('option', { value: 'year' }, 'Année'));
  const inputs = {
    day: h('input', { type: 'date', id: 'rep-day', value: today() }),
    month: h('input', { type: 'month', id: 'rep-month', value: today().slice(0, 7) }),
    year: h('input', { type: 'number', id: 'rep-year', value: today().slice(0, 4), min: 2000, max: 2100, inputmode: 'numeric' }),
  };
  if (query.kind && inputs[query.kind]) { kind.value = query.kind; if (query.value) inputs[query.kind].value = query.value; }
  const out = h('div', { id: 'rep-out' });
  let report = null;
  const redraw = () => {
    for (const [k, el] of Object.entries(inputs)) el.hidden = k !== kind.value;
    try { report = buildStockReport(base, periodRange(kind.value, inputs[kind.value].value.trim())); } catch { report = null; }
    fill(out, report ? renderFlow(report) : h('p', { class: 'muted' }, 'Choisissez une période.'));
  };
  for (const el of [kind, ...Object.values(inputs)]) el.addEventListener('input', redraw);
  redraw();
  return h('section', {},
    h('a', { class: 'back', href: '#/dashboard' }, '‹ Accueil'),
    h('h1', {}, 'Rapports du stock'),
    h('div', { class: 'card' }, h('div', { class: 'row wrap' }, kind, ...Object.values(inputs)),
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn primary', id: 'rep-xlsx', onclick: safe(async () => { if (report) await deliverFile(stockReportFileName(report, 'xlsx'), stockReportToXlsx(report), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); }) }, 'Exporter en Excel'),
        h('button', { class: 'btn', id: 'rep-pdf', onclick: safe(async () => { if (report) await deliverFile(stockReportFileName(report, 'pdf'), stockReportToPdf(report), 'application/pdf'); }) }, 'Exporter en PDF')),
      h('p', { class: 'muted small' }, 'Quantités seulement. Une ligne compte à la date du mouvement. Les fichiers sont créés sur cet appareil.')),
    out);
}

function table(head, rows, foot, id) {
  return h('div', { class: 'table-wrap' }, h('table', { class: 'table', id },
    h('thead', {}, h('tr', {}, head.map((c, i) => h('th', { class: i ? 'num' : '' }, c)))),
    h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c, i) => h('td', { class: i ? 'num' : '' }, c))))),
    foot ? h('tfoot', {}, h('tr', {}, foot.map((c, i) => h('td', { class: i ? 'num' : '' }, c)))) : null));
}

function renderFlow(r) {
  const flowRow = (x) => [x.label, fmt(x.in), fmt(x.sold), fmt(x.loss), fmt(x.adjust), fmt(x.stock)];
  const foot = ['Total', fmt(r.in), fmt(r.sold), fmt(r.loss), fmt(r.adjust), fmt(r.endStock)];
  const head = (first) => [first, 'Entrées', 'Vendues', 'Pertes', 'Ajust.', 'Stock fin'];
  const days = r.period.kind === 'month' ? r.breakdown.filter((b) => b.in || b.sold || b.loss || b.adjust) : r.breakdown;
  return [
    h('div', { class: 'card' }, h('h2', { id: 'rep-label' }, r.label),
      h('div', { class: 'stats' }, stat('Stock début', fmt(r.startStock), 'rep-start'), stat('Entrées', fmt(r.in), 'rep-in'), stat('Vendues', fmt(r.sold), 'rep-sold', 'ok')),
      h('div', { class: 'stats', style: 'margin-top:8px' }, stat('Pertes', fmt(r.loss), 'rep-loss'), stat('Ajustements', `${r.adjust > 0 ? '+' : ''}${fmt(r.adjust)}`, 'rep-adjust'), stat('Stock fin', fmt(r.endStock), 'rep-end')),
      r.opening ? h('p', { class: 'small muted' }, `Dont stock de départ créé dans la période : ${fmt(r.opening)}`) : null),
    h('div', { class: 'card' }, h('h3', {}, 'Par type'), table(head('Type'), r.byCat.map(flowRow), foot, 'rep-bycat')),
    h('div', { class: 'card' }, h('h3', {}, 'Par cible'), table(head('Cible'), r.byTarget.map(flowRow), foot, 'rep-bytarget')),
    h('div', { class: 'card' }, h('h3', {}, 'Les plus vendus'),
      r.topSold.length ? table(['Produit', 'Vendues'], r.topSold.map((x) => [x.name, fmt(x.qty)]), null, 'rep-top') : h('p', { class: 'muted' }, 'Aucune vente sur cette période.')),
    r.breakdown.length ? h('div', { class: 'card' }, h('h3', {}, r.period.kind === 'month' ? 'Par jour' : 'Par mois'),
      days.length ? table([r.period.kind === 'month' ? 'Jour' : 'Mois', 'Entrées', 'Vendues', 'Pertes', 'Ajust.'], days.map((b) => [b.label, fmt(b.in), fmt(b.sold), fmt(b.loss), fmt(b.adjust)]), null, 'rep-days') : h('p', { class: 'muted' }, 'Aucun mouvement.')) : null,
  ];
}
