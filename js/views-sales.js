// Écrans des ventes : liste, vente directe, commande personnalisée, suivi et paiements.
import * as shop from './shop.js';
import * as store from './store.js';
import { formatMoney, PAY_METHODS, ORDER_STATUSES, orderTotal } from './shop-rules.js';
import { t } from './i18n.js';
import { h, fill, fmt, fmtDate, today, safe, toast, confirmDialog, go } from './ui.js';
import { productLabel, moneyInput, readMoney } from './views-stock.js';
import { statusBadge, rxTable } from './views-customers.js';

const field = (label, input, hint) => h('label', { class: 'field' }, h('span', {}, label), input, hint ? h('small', { class: 'muted' }, hint) : null);
const methodSelect = (id) => h('select', { id }, PAY_METHODS.map((m) => h('option', { value: m }, t(`pay.${m}`))));

// ---------------------------------------------------------------- liste
export async function salesView(query = {}) {
  const orders = await shop.listOrders();
  const filter = h('select', { id: 'sales-filter' },
    h('option', { value: 'open' }, 'Commandes en cours'), h('option', { value: 'due' }, 'Avec un reste à payer'), h('option', { value: 'all' }, 'Toutes les ventes'));
  const list = h('div', { id: 'sales-list' });
  const redraw = () => {
    const f = filter.value;
    const rows = orders.filter((o) => f === 'all' || (f === 'due' ? o.balance.due > 0 : (o.kind === 'custom' && !['delivered', 'cancelled'].includes(o.status))));
    fill(list, rows.length ? rows.slice(0, 300).map((o) => h('a', { class: 'list-row link-row', href: `#/sales/${encodeURIComponent(o.id)}`, 'data-order': o.number },
      h('span', { class: 'grow' }, h('b', {}, o.number), ' · ', o.customer?.name || 'Client de passage', h('br'),
        h('small', { class: 'muted' }, fmtDate(o.date), ' · ', t(`order.${o.kind}`), ' · ', formatMoney(o.balance.total), o.balance.due > 0 ? ` · reste ${formatMoney(o.balance.due)}` : '')),
      statusBadge(o.status)))
      : h('p', { class: 'muted' }, 'Aucune vente dans cette liste.'));
  };
  filter.addEventListener('input', redraw);
  if (['open', 'due', 'all'].includes(query.filter)) filter.value = query.filter;
  else if (!orders.some((o) => o.kind === 'custom' && !['delivered', 'cancelled'].includes(o.status))) filter.value = 'all';
  redraw();
  const totalDue = orders.reduce((a, o) => a + Math.max(0, o.balance.due), 0);
  return h('section', {}, h('h1', {}, 'Ventes'),
    h('div', { class: 'row wrap' },
      h('a', { class: 'btn primary', href: '#/sales/new/direct', id: 'sale-direct' }, '+ Vente directe'),
      h('a', { class: 'btn primary', href: '#/sales/new/custom', id: 'sale-custom' }, '+ Commande personnalisée')),
    totalDue ? h('p', { class: 'muted' }, `Total restant à encaisser : `, h('b', { id: 'sales-due' }, formatMoney(totalDue))) : null,
    h('div', { class: 'card' }, filter, list));
}

// ---------------------------------------------------------------- nouvelle vente / commande
export async function newOrderView(kind, params = {}) {
  const isCustom = kind === 'custom';
  const orderId = store.uid(); // fixé à l'ouverture de l'écran : un double clic ne crée pas deux ventes
  const [{ products, levels, brands }, customers, rxDevice] = await Promise.all([shop.listProducts(), shop.listCustomers(), shop.isPrescriptionDevice()]);
  const active = products.filter((p) => !p.archived).map((p) => ({ p, l: productLabel(p, brands), n: levels.get(p.id) || 0 }))
    .sort((a, b) => a.l.main.localeCompare(b.l.main, 'fr'));
  const byId = new Map(active.map((x) => [x.p.id, x]));
  const custSel = h('select', { id: 'o-customer' }, h('option', { value: '' }, isCustom ? '— Choisir le client —' : 'Client de passage (aucun)'),
    customers.filter((c) => !c.archived || c.id === params.customer).sort((a, b) => a.name.localeCompare(b.name, 'fr'))
      .map((c) => h('option', { value: c.id, selected: c.id === params.customer }, `${c.name}${c.phone ? ' · ' + c.phone : ''}`)));
  const rxSel = h('select', { id: 'o-rx' }, h('option', { value: '' }, '— Aucune —'));
  const rxHint = h('small', { class: 'muted' });
  const loadRx = async () => {
    if (!isCustom) return;
    if (!rxDevice) { rxHint.textContent = 'Les ordonnances se lient depuis l’ordinateur des ordonnances.'; rxSel.disabled = true; return; }
    const d = custSel.value ? await shop.getCustomer(custSel.value) : null;
    fill(rxSel, h('option', { value: '' }, '— Aucune —'), (d?.prescriptions || []).map((r, i) => h('option', { value: r.id, selected: i === 0 }, `Ordonnance du ${fmtDate(r.date)}`)));
  };
  custSel.addEventListener('input', loadRx);

  const lines = h('div', { id: 'o-lines' });
  const totalEl = h('p', { class: 'big-total' });
  const options = (selected) => [h('option', { value: '' }, isCustom ? '— Ligne libre (sans produit) —' : '— Choisir un produit —'),
    active.filter((x) => isCustom || x.n > 0 || x.p.id === selected).map(({ p, l, n }) => h('option', { value: p.id, selected: p.id === selected }, `${l.main}${l.extra ? ' · ' + l.extra : ''} — stock ${n}`))];
  const lineRows = [];
  const addLine = (productId = '') => {
    const sel = h('select', { class: 'l-product' }, options(productId));
    const label = h('input', { type: 'text', class: 'l-label', maxlength: 200, placeholder: isCustom ? 'Ex. Verres progressifs antireflet' : 'Remarque (facultatif)' });
    const qty = h('input', { type: 'text', class: 'l-qty', inputmode: 'numeric', value: '1', size: 3 });
    const price = moneyInput('', null); price.classList.add('l-price');
    const fromStock = h('input', { type: 'checkbox', class: 'l-from-stock', checked: true });
    const stockLine = h('label', { class: 'small l-stock' }, fromStock, ' Pris dans le stock maintenant (décoché : à commander, sortira du stock à la livraison)');
    const info = h('small', { class: 'muted l-info' });
    const sync = () => {
      const x = byId.get(sel.value);
      if (x && !price.value && x.p.salePrice != null) price.value = formatMoney(x.p.salePrice, { unit: false }).replace(/\s|\u202f/g, '');
      info.textContent = x ? `En stock : ${x.n}` : '';
      stockLine.hidden = !isCustom || !x;
      if (isCustom && x && x.n === 0) fromStock.checked = false;
      update();
    };
    sel.addEventListener('input', () => { price.value = ''; sync(); });
    for (const el of [qty, price, fromStock, label]) el.addEventListener('input', update);
    const row = h('div', { class: 'card line' },
      field(isCustom ? 'Produit (monture du stock…) ou ligne libre' : 'Produit', sel), info,
      isCustom ? field('Désignation', label) : null,
      h('div', { class: 'row' }, field('Qté', qty), field('Prix unitaire (DT)', price)),
      stockLine,
      h('button', { type: 'button', class: 'btn small danger-text', onclick: () => { row.remove(); lineRows.splice(lineRows.indexOf(entry), 1); update(); } }, 'Retirer la ligne'));
    const entry = { row, sel, label, qty, price, fromStock };
    lineRows.push(entry);
    lines.append(row);
    sync();
  };
  const readLines = () => lineRows.map((r, i) => {
    const q = store.parseQty(r.qty.value);
    if (!q) throw new store.UserError(`Ligne ${i + 1} : quantité incorrecte.`);
    const unitPrice = readMoney(r.price, { required: true, what: `Ligne ${i + 1} : prix` });
    return { id: `l${i + 1}`, productId: r.sel.value || null, label: r.label.value, qty: q, unitPrice, fromStock: isCustom ? r.fromStock.checked : true };
  });
  const update = () => {
    let total = 0;
    for (const r of lineRows) { const q = store.parseQty(r.qty.value) || 0; let p = 0; try { p = readMoney(r.price) || 0; } catch { p = 0; } total += q * p; }
    fill(totalEl, h('span', {}, 'Total'), h('b', { id: 'o-total' }, formatMoney(total)));
  };
  addLine(params.product || '');

  const lens = h('textarea', { id: 'o-lens', rows: 3, maxlength: 1000, placeholder: 'Type de verres, indice, traitements, teinte…' });
  const expected = h('input', { type: 'date', id: 'o-expected' });
  const note = h('input', { type: 'text', id: 'o-note', maxlength: 1000 });
  const paid = moneyInput('o-paid', null);
  const method = methodSelect('o-method');
  const btn = h('button', { class: 'btn primary big', type: 'submit', id: 'o-save' }, isCustom ? 'Enregistrer la commande' : 'Enregistrer la vente');
  await loadRx();
  return h('section', {},
    h('a', { class: 'back', href: '#/sales' }, '‹ Ventes'),
    h('h1', {}, isCustom ? 'Commande personnalisée' : 'Vente directe'),
    h('form', {
      novalidate: true, onsubmit: safe(async (e) => {
        e.preventDefault();
        if (isCustom && !custSel.value) throw new store.UserError('Choisissez le client de la commande.');
        const d = { id: orderId, kind, customerId: custSel.value || null, lines: readLines(), date: today(), payment: { amount: readMoney(paid, { what: 'Montant payé' }), method: method.value } };
        if (isCustom) Object.assign(d, { lens: lens.value, expectedDate: expected.value, prescriptionId: rxSel.value || null, note: note.value });
        btn.disabled = true;
        try {
          const o = await shop.saveNewOrder(d);
          toast(isCustom ? `Commande ${o.number} enregistrée` : `Vente ${o.number} enregistrée`);
          go(`#/sales/${encodeURIComponent(o.id)}`);
        } finally { btn.disabled = false; }
      }),
    },
    h('div', { class: 'card' }, field('Client', custSel, h('a', { href: '#/clients/new' }, 'Nouveau client'))),
    lines,
    h('button', { type: 'button', class: 'btn', id: 'o-add-line', onclick: () => addLine() }, '+ Ajouter une ligne'),
    isCustom ? h('div', { class: 'card' }, field('Verres et détails', lens), field('Ordonnance liée', rxSel, rxHint), field('Livraison prévue (facultatif)', expected), field('Remarque', note)) : null,
    h('div', { class: 'card' }, totalEl,
      h('div', { class: 'row wrap' }, field(isCustom ? 'Acompte payé maintenant (DT)' : 'Montant payé maintenant (DT)', paid), field('Mode de paiement', method)),
      h('p', { class: 'muted small' }, isCustom ? 'Le reste pourra être payé en plusieurs fois.' : 'Laissez vide si rien n’est payé maintenant ; le reste pourra être payé plus tard.')),
    btn));
}

// ---------------------------------------------------------------- détail d'une vente / commande
export async function orderView(id) {
  const data = await shop.getOrder(id);
  if (!data) return h('section', {}, h('h1', {}, 'Vente introuvable'), h('a', { class: 'btn', href: '#/sales' }, 'Ventes'));
  const { order: o, payments, customer, products, moves, brands, balance } = data;
  const cancelled = o.status === 'cancelled';
  const taken = new Set(moves.filter((m) => m.reason === 'sale').map((m) => m.id.split(':').pop()));
  const lineName = (l) => {
    const p = l.productId ? products.get(l.productId) : null;
    return [p ? productLabel(p, brands).main : null, l.label].filter(Boolean).join(' — ') || 'Ligne';
  };
  let rx = null;
  if (o.prescriptionId && await shop.isPrescriptionDevice() && customer) rx = (await shop.getCustomer(customer.id))?.prescriptions.find((r) => r.id === o.prescriptionId);

  const statusSel = h('select', { id: 'o-status' }, ORDER_STATUSES.filter((s) => s !== 'cancelled').map((s) => h('option', { value: s, selected: s === o.status }, t(`status.${s}`))));
  const amount = moneyInput('pay-amount', null);
  const method = methodSelect('pay-method');
  const pdate = h('input', { type: 'date', id: 'pay-date', value: today() });
  return h('section', {},
    h('a', { class: 'back', href: '#/sales' }, '‹ Ventes'),
    h('div', { class: 'row between' }, h('h1', { id: 'o-number' }, o.number), statusBadge(o.status)),
    h('p', { class: 'muted' }, t(`order.${o.kind}`), ' · ', fmtDate(o.date), ' · ',
      customer ? h('a', { href: `#/clients/${customer.id}` }, customer.name) : 'Client de passage',
      o.expectedDate ? ` · livraison prévue le ${fmtDate(o.expectedDate)}` : ''),
    h('div', { class: 'card' },
      h('div', { class: 'table-wrap' }, h('table', { class: 'table', id: 'o-lines-table' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Désignation'), h('th', { class: 'num' }, 'Qté'), h('th', { class: 'num' }, 'Prix'), h('th', { class: 'num' }, 'Total'))),
        h('tbody', {}, o.lines.map((l) => h('tr', {},
          h('td', {}, lineName(l), l.productId ? h('small', { class: 'muted' }, taken.has(l.id) ? (cancelled ? ' · remis en stock' : ' · sorti du stock') : ' · à commander') : null),
          h('td', { class: 'num' }, fmt(l.qty)), h('td', { class: 'num' }, formatMoney(l.unitPrice)), h('td', { class: 'num' }, formatMoney(l.qty * l.unitPrice))))),
        h('tfoot', {}, h('tr', {}, h('td', { colspan: 3 }, 'Total'), h('td', { class: 'num' }, formatMoney(orderTotal(o))))))),
      o.lens ? h('p', {}, h('b', {}, 'Verres : '), o.lens) : null,
      o.note ? h('p', { class: 'muted' }, o.note) : null,
      rx ? h('div', {}, h('p', { class: 'small' }, h('b', {}, `Ordonnance du ${fmtDate(rx.date)}`)), rxTable(rx)) : (o.prescriptionId ? h('p', { class: 'muted small' }, 'Ordonnance liée (visible sur l’ordinateur des ordonnances).') : null)),
    h('div', { class: 'card', id: 'o-balance' },
      h('div', { class: 'stats' },
        h('div', { class: 'stat' }, h('b', {}, formatMoney(balance.total)), h('span', {}, 'Total')),
        h('div', { class: 'stat ok' }, h('b', { id: 'o-paid' }, formatMoney(balance.paid)), h('span', {}, 'Payé')),
        h('div', { class: `stat${balance.due > 0 ? ' warn' : ''}` }, h('b', { id: 'o-due' }, formatMoney(Math.abs(balance.due))), h('span', {}, balance.due < 0 ? 'À rembourser' : 'Reste à payer'))),
      payments.length ? h('table', { class: 'table', id: 'o-payments' }, h('tbody', {}, payments.map((p) => h('tr', { class: p.cancelledAt ? 'cancelled' : '' },
        h('td', {}, fmtDate(p.date)), h('td', {}, t(`pay.${p.method}`)), h('td', { class: 'num' }, formatMoney(p.amount)),
        h('td', { class: 'acts' }, p.cancelledAt ? h('small', { class: 'muted' }, 'annulé') : h('button', {
          class: 'btn small danger-text', onclick: safe(async () => {
            if (!(await confirmDialog({ title: 'Annuler ce paiement ?', message: `${formatMoney(p.amount)} du ${fmtDate(p.date)}. Il restera visible, barré, dans l’historique.`, okText: 'Annuler le paiement', cancelText: 'Garder', danger: true }))) return;
            await shop.cancelPayment(p.id); toast('Paiement annulé'); go(`#/sales/${encodeURIComponent(o.id)}`);
          }),
        }, 'Annuler')))))) : h('p', { class: 'muted small' }, 'Aucun paiement.'),
      !cancelled && balance.due > 0 ? h('form', {
        class: 'pay-form', novalidate: true, onsubmit: safe(async (e) => {
          e.preventDefault();
          await shop.addPayment(o.id, { amount: readMoney(amount, { required: true, what: 'Montant' }), method: method.value, date: pdate.value });
          toast('Paiement enregistré'); go(`#/sales/${encodeURIComponent(o.id)}`);
        }),
      }, h('h3', {}, 'Nouveau paiement'), h('div', { class: 'row wrap' }, field('Montant (DT)', amount), field('Mode', method), field('Date', pdate)),
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn primary', type: 'submit', id: 'pay-save' }, 'Enregistrer le paiement'),
        h('button', { type: 'button', class: 'btn', id: 'pay-all', onclick: () => { amount.value = formatMoney(balance.due, { unit: false }).replace(/\s|\u202f/g, ''); } }, 'Tout le reste'))) : null),
    o.kind === 'custom' && !cancelled ? h('div', { class: 'card' }, h('h3', {}, 'Avancement'),
      h('div', { class: 'row' }, statusSel, h('button', {
        class: 'btn primary', id: 'o-status-save', onclick: safe(async () => {
          if (statusSel.value === 'delivered' && !(await confirmDialog({ title: 'Marquer comme livrée ?', message: 'Les produits « à commander » sortiront maintenant du stock.', okText: 'Livrée' }))) return;
          await shop.setOrderStatus(o.id, statusSel.value); toast('Statut enregistré'); go(`#/sales/${encodeURIComponent(o.id)}`);
        }),
      }, 'Enregistrer'))) : null,
    !cancelled ? h('div', { class: 'card' }, h('button', {
      class: 'btn danger-text', id: 'o-cancel', onclick: safe(async () => {
        const ok = await confirmDialog({
          title: o.kind === 'direct' ? 'Annuler cette vente ?' : 'Annuler cette commande ?',
          message: ['Les produits sortis du stock y reviendront. La vente reste visible dans l’historique, marquée « Annulée ».',
            balance.paid > 0 ? `${formatMoney(balance.paid)} ont été payés : ils apparaîtront « à rembourser ».` : ''].filter(Boolean),
          okText: 'Annuler la vente', cancelText: 'Garder', danger: true,
        });
        if (!ok) return;
        await shop.setOrderStatus(o.id, 'cancelled'); toast('Vente annulée, stock remis'); go(`#/sales/${encodeURIComponent(o.id)}`);
      }),
    }, o.kind === 'direct' ? 'Annuler cette vente (retour client)' : 'Annuler cette commande')) : null);
}
