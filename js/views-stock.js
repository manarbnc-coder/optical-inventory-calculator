// Écrans du stock : stock de départ, liste et recherche, fiche produit, mouvements, répartition en références.
import * as shop from './shop.js';
import * as store from './store.js';
import { CATEGORIES, parseMoney, formatMoney } from './shop-rules.js';
import { t } from './i18n.js';
import { h, fill, fmt, fmtDate, today, safe, toast, confirmDialog, state, go } from './ui.js';
import { FULL_SHOP } from './features.js';
import { stockMatrixTable } from './views-flow.js';
import { isGroupId, isInventoryCorrection } from './inventory-stock.js';

export const productLabel = (p, brands) => {
  const b = p.brandId ? brands.get(p.brandId)?.name : '';
  const main = [b, p.ref].filter(Boolean).join(' ') || p.name || 'Produit';
  const extra = p.ref ? p.name : '';
  return { main, extra: [extra && extra !== b ? extra : '', p.target].filter(Boolean).join(' · ') };
};
const field = (label, input, hint) => h('label', { class: 'field' }, h('span', {}, label), input, hint ? h('small', { class: 'muted' }, hint) : null);
export const moneyInput = (id, value) => h('input', { type: 'text', id, inputmode: 'decimal', placeholder: '0,0', value: value != null ? formatMoney(value, { unit: false }).replace(/\s|\u202f/g, '') : '', autocomplete: 'off' });
export function readMoney(input, { required = false, what = 'Prix' } = {}) {
  const v = input.value.trim();
  if (!v) { if (required) throw new store.UserError(`${what} : obligatoire.`); return null; }
  const m = parseMoney(v);
  if (m == null) throw new store.UserError(`${what} incorrect : nombre avec 1 décimale au maximum (ex. 125,5).`);
  return m;
}
/** Pendant un inventaire en cours : « l'emplacement de ces lunettes a-t-il déjà été compté ? » (obligatoire). */
function countedQuestion(open, prefix, outgoing) {
  if (!open) return { el: null, read: () => undefined };
  const name = `${prefix}-counted`;
  const opt = (value, text) => h('label', { class: 'radio' }, h('input', { type: 'radio', name, value, id: `${name}-${value}` }), ' ', text);
  const el = h('fieldset', { class: 'field counted-q', id: name },
    h('legend', {}, `Inventaire en cours (« ${open.title} ») : l’emplacement de ${outgoing ? 'cette paire' : 'ces lunettes'} a-t-il déjà été compté ?`),
    opt('yes', outgoing ? 'Oui, elle avait déjà été comptée' : 'Oui, leur emplacement est déjà compté (elles ne sont pas dans le comptage)'),
    opt('no', outgoing ? 'Non, pas encore comptée' : 'Non, elles seront comptées avec leur emplacement'));
  return {
    el,
    read: () => {
      const v = el.querySelector('input:checked')?.value;
      if (!v) throw new store.UserError('Un inventaire est en cours : répondez à la question « déjà compté ? ».');
      return v === 'yes';
    },
  };
}
const qtyInput = (id) => h('input', { type: 'text', id, inputmode: 'numeric', placeholder: '1', autocomplete: 'off' });
function readQty(input) {
  const q = store.parseQty(input.value);
  if (!q) throw new store.UserError('La quantité doit être un nombre entier supérieur à 0.');
  return q;
}

// ---------------------------------------------------------------- liste
export async function stockView() {
  const [{ products, levels, brands }, inv] = await Promise.all([shop.listProducts(), shop.inventoryStatus()]);
  const q = h('input', { type: 'search', id: 'stock-search', placeholder: 'Rechercher : marque, référence, désignation…', autocomplete: 'off' });
  const cat = h('select', { id: 'stock-cat' }, h('option', { value: '' }, 'Toutes catégories'), CATEGORIES.map((c) => h('option', { value: c }, t(`cat.${c}`))));
  const brandSel = h('select', { id: 'stock-brand' }, h('option', { value: '' }, 'Toutes marques'),
    [...brands.values()].sort((a, b) => a.name.localeCompare(b.name)).map((b) => h('option', { value: b.id }, b.name)));
  const showArchived = h('input', { type: 'checkbox', id: 'stock-archived' });
  const list = h('div', { id: 'stock-list' });
  const totalEl = h('p', { class: 'muted small', id: 'stock-total' });
  const redraw = () => {
    const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
    const rows = products.filter((p) => (showArchived.checked || !p.archived) && (!cat.value || p.category === cat.value) && (!brandSel.value || p.brandId === brandSel.value))
      .map((p) => ({ p, l: productLabel(p, brands), n: levels.get(p.id) || 0 }))
      .filter(({ p, l }) => words.every((w) => `${l.main} ${l.extra} ${p.ref} ${p.name}`.toLowerCase().includes(w)))
      .sort((a, b) => a.l.main.localeCompare(b.l.main, 'fr'));
    totalEl.textContent = `${rows.length} produit(s) · ${fmt(rows.reduce((a, r) => a + r.n, 0))} pièce(s) en stock`;
    fill(list, rows.length ? rows.map(({ p, l, n }) => h('a', { class: `list-row link-row${p.archived ? ' archived' : ''}`, href: `#/stock/p/${encodeURIComponent(p.id)}`, 'data-product': p.id },
      h('span', { class: 'grow' }, h('b', {}, l.main), l.extra ? h('small', { class: 'muted' }, ` · ${l.extra}`) : null, h('br'), h('small', { class: 'muted' }, t(`cat.${p.category}`), p.salePrice != null ? ` · ${formatMoney(p.salePrice)}` : '')),
      p.notFound?.qty && n > 0 ? h('span', { class: 'badge warn small' }, 'non trouvé') : null,
      h('b', { class: n > 0 ? 'stock-n' : 'stock-n zero' }, fmt(n)), h('span', { class: 'chev' }, '›')))
      : h('p', { class: 'muted' }, products.length ? 'Aucun produit ne correspond.' : 'Aucun produit pour l’instant.'));
    stockMatrixRedraw();
  };
  // Résumé : combien de lunettes par type et par cible (tous produits actifs)
  const matrixBox = h('div', { id: 'stock-summary' });
  function stockMatrixRedraw() {
    const movements = [...levels].map(([productId, qty]) => ({ productId, qty }));
    fill(matrixBox, stockMatrixTable(products.filter((p) => !p.archived), movements, 'stock-matrix'));
  }
  for (const el of [q, cat, brandSel, showArchived]) el.addEventListener('input', redraw);
  redraw();
  return h('section', {},
    h('h1', {}, 'Stock'),
    pendingCard(inv),
    h('div', { class: 'row wrap' },
      h('a', { class: 'btn primary', href: '#/stock/in', id: 'stock-in' }, '+ Entrée de stock'),
      h('a', { class: 'btn', href: '#/stock/new', id: 'product-new' }, '+ Nouveau produit')),
    h('div', { class: 'card' }, h('h3', {}, 'En stock : par type et par cible'), matrixBox),
    h('div', { class: 'card' }, q, h('div', { class: 'row wrap filters' }, cat, brandSel),
      h('label', { class: 'small' }, showArchived, ' Afficher les produits archivés'), totalEl, list));
}

/** Dernier inventaire clôturé pas encore passé dans le stock (inventaires clôturés avant cette version). */
function pendingCard(inv) {
  if (!inv.pending) return null;
  return h('div', { class: 'card notice', id: 'pending-card' }, h('h3', {}, 'Inventaire à reporter dans le stock'),
    h('p', {}, 'Le dernier inventaire clôturé, ', h('b', {}, inv.pending.title), ` (${fmtDate(inv.pending.date)}), n’est pas encore dans le stock.`),
    h('p', { class: 'muted small' }, 'Vous verrez la comparaison avant de confirmer. L’inventaire n’est pas modifié, et le stock n’est jamais doublé.'),
    h('a', { class: 'btn primary', id: 'pending-apply', href: `#/close/${inv.pending.id}` }, 'Mettre à jour le stock'));
}

// ---------------------------------------------------------------- produit : création / modification
/** Version simple : un produit = marque + cible + type, comme dans l'inventaire (pas de référence). */
async function groupFormView() {
  const brands = (await store.listBrands()).filter((b) => !b.archived);
  const brand = h('select', { id: 'g-brand' }, h('option', { value: '' }, '— Choisir —'), brands.map((b) => h('option', { value: b.id }, b.name)));
  const target = h('select', { id: 'g-target' }, h('option', { value: '' }, '— Choisir —'), state.settings.targets.map((x) => h('option', { value: x }, x)));
  const type = h('select', { id: 'g-type' }, h('option', { value: '' }, '— Choisir —'), state.settings.types.map((x) => h('option', { value: x }, x)));
  return h('section', {},
    h('a', { class: 'back', href: '#/stock' }, '‹ Retour'),
    h('h1', {}, 'Nouveau produit'),
    h('p', { class: 'muted small' }, 'Comme dans l’inventaire : une marque, une cible et un type. Marque absente ? Ajoutez-la dans Paramètres → Marques.'),
    h('form', {
      class: 'card', novalidate: true, onsubmit: safe(async (e) => {
        e.preventDefault();
        const r = await shop.addGroupProduct({ brandId: brand.value, target: target.value, type: type.value });
        toast(r.existed ? 'Ce produit existe déjà : le voici' : 'Produit créé');
        go(`#/stock/p/${encodeURIComponent(r.product.id)}`);
      }),
    }, field('Marque', brand), field('Cible', target), field('Type', type),
    h('button', { class: 'btn primary', type: 'submit', id: 'g-save' }, 'Créer le produit')));
}

export async function productFormView(id) {
  if (!id && !FULL_SHOP) return groupFormView();
  const data = id ? await shop.getProduct(id) : null;
  if (id && !data) return h('section', {}, h('h1', {}, 'Produit introuvable'));
  const p = data?.product || {};
  const brands = (await store.listBrands()).filter((b) => !b.archived || b.id === p.brandId);
  const ref = h('input', { type: 'text', id: 'p-ref', value: p.ref || '', maxlength: 60, autocomplete: 'off' });
  const name = h('input', { type: 'text', id: 'p-name', value: p.name || '', maxlength: 120 });
  const brand = h('select', { id: 'p-brand' }, h('option', { value: '' }, '— Aucune —'), brands.map((b) => h('option', { value: b.id, selected: b.id === p.brandId }, b.name)));
  const category = h('select', { id: 'p-cat' }, CATEGORIES.map((c) => h('option', { value: c, selected: c === p.category }, t(`cat.${c}`))));
  const target = h('select', { id: 'p-target' }, h('option', { value: '' }, '—'), state.settings.targets.map((x) => h('option', { value: x, selected: x === p.target }, x)));
  const sale = moneyInput('p-sale', p.salePrice);
  const buy = moneyInput('p-buy', p.purchasePrice);
  return h('section', {},
    h('a', { class: 'back', href: id ? `#/stock/p/${encodeURIComponent(id)}` : '#/stock' }, '‹ Retour'),
    h('h1', {}, id ? 'Modifier le produit' : 'Nouveau produit'),
    h('form', {
      class: 'card', novalidate: true, onsubmit: safe(async (e) => {
        e.preventDefault();
        const d = { ref: ref.value, name: name.value, brandId: brand.value || null, category: category.value, target: target.value || null, salePrice: readMoney(sale, { what: 'Prix de vente' }), purchasePrice: readMoney(buy, { what: 'Prix d’achat' }) };
        if (id) { await shop.updateProduct(id, d); toast('Produit enregistré'); go(`#/stock/p/${encodeURIComponent(id)}`); }
        else { const np = await shop.addProduct(d); toast('Produit créé'); go(`#/stock/p/${encodeURIComponent(np.id)}`); }
      }),
    },
    field('Référence', ref, 'Ex. RB5154. Vide pour un groupe sans référence.'),
    field('Marque', brand), field('Catégorie', category), field('Cible', target),
    field('Désignation (facultatif)', name, 'Ex. modèle, couleur, puissance des lentilles…'),
    h('div', { class: 'row wrap' }, field('Prix de vente (DT)', sale), field('Prix d’achat (DT, facultatif)', buy)),
    h('button', { class: 'btn primary', type: 'submit', id: 'p-save' }, 'Enregistrer')));
}

// ---------------------------------------------------------------- fiche produit
export async function productView(id) {
  const data = await shop.getProduct(id);
  if (!data) return h('section', {}, h('h1', {}, 'Produit introuvable'), h('a', { class: 'btn', href: '#/stock' }, 'Stock'));
  const { product: p, brand, moves, stock, children, notFound } = data;
  const brands = new Map(brand ? [[brand.id, brand]] : []);
  const l = productLabel(p, brands);
  const isGroup = !p.ref;
  return h('section', {},
    h('a', { class: 'back', href: '#/stock' }, '‹ Stock'),
    h('h1', { id: 'p-title' }, l.main),
    h('p', { class: 'muted' }, [t(`cat.${p.category}`), l.extra, p.archived ? 'ARCHIVÉ' : ''].filter(Boolean).join(' · ')),
    h('div', { class: 'card' },
      h('div', { class: 'big-total' }, h('span', {}, 'En stock'), h('b', { id: 'p-stock' }, fmt(stock)), h('span', {}, stock === 0 && FULL_SHOP ? 'Rupture : vous pouvez le commander pour un client' : 'pièce(s)')),
      !FULL_SHOP ? null : h('p', { class: 'center' }, p.salePrice != null ? `Prix de vente : ${formatMoney(p.salePrice)}` : 'Prix de vente non renseigné',
        p.purchasePrice != null ? ` · Achat : ${formatMoney(p.purchasePrice)}` : ''),
      h('div', { class: 'row wrap' },
        FULL_SHOP && stock > 0 ? h('a', { class: 'btn primary', href: `#/sales/new/direct?product=${encodeURIComponent(p.id)}`, id: 'p-sell' }, 'Vendre') : null,
        FULL_SHOP ? h('a', { class: `btn${stock > 0 ? '' : ' primary'}`, href: `#/sales/new/custom?product=${encodeURIComponent(p.id)}`, id: 'p-order' }, 'Commander ce produit pour un client') : null,
        !FULL_SHOP && stock > 0 ? h('a', { class: 'btn primary', href: `#/stock/out/${encodeURIComponent(p.id)}?reason=sale`, id: 'p-sell' }, 'Vente') : null,
        h('a', { class: 'btn', href: `#/stock/in?product=${encodeURIComponent(p.id)}` }, '+ Entrée'),
        h('a', { class: 'btn', href: `#/stock/out/${encodeURIComponent(p.id)}`, id: 'p-out' }, FULL_SHOP ? 'Sortie / ajustement' : 'Perte / ajustement'),
        FULL_SHOP || !isGroupId(p.id) ? h('a', { class: 'btn', href: `#/stock/edit/${encodeURIComponent(p.id)}`, id: 'p-edit' }, 'Modifier') : null)),
    notFound > 0 ? h('div', { class: 'card warn-card', id: 'p-notfound' },
      h('b', {}, `${fmt(notFound)} non trouvé(s) à l’inventaire`),
      h('p', { class: 'small' }, 'Ces pièces sont dans le stock mais n’ont pas été trouvées pendant le dernier inventaire. Si vous les retrouvez, touchez « Retrouvé ».'),
      h('button', {
        class: 'btn', id: 'p-found', onclick: safe(async () => { await shop.clearNotFound(p.id); toast('Marque « non trouvé » retirée'); go(`#/stock/p/${encodeURIComponent(p.id)}`); }),
      }, 'Retrouvé')) : null,
    FULL_SHOP && isGroup && stock > 0 ? h('div', { class: 'card notice' }, h('h3', {}, 'Préciser les références'),
      h('p', { class: 'small' }, `Ce produit vient de l’inventaire (marque + cible + type). Vous pouvez répartir ses ${fmt(stock)} pièce(s) entre des références précises.`),
      h('a', { class: 'btn', href: `#/stock/split/${encodeURIComponent(p.id)}`, id: 'p-split' }, 'Répartir en références')) : null,
    children.length ? h('div', { class: 'card' }, h('h3', {}, 'Références issues de ce groupe'),
      children.map((c) => h('a', { class: 'list-row link-row', href: `#/stock/p/${encodeURIComponent(c.id)}` }, h('span', { class: 'grow' }, c.ref), h('span', { class: 'chev' }, '›')))) : null,
    h('div', { class: 'card' }, h('h3', {}, 'Historique des mouvements'),
      moves.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table', id: 'p-moves' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Date'), h('th', {}, 'Mouvement'), h('th', { class: 'num' }, 'Qté'))),
        h('tbody', {}, moves.map((m) => h('tr', {},
          h('td', {}, fmtDate(m.date)),
          h('td', {}, isInventoryCorrection(m) && m.reason !== 'opening' ? 'Correction d’inventaire' : t(`move.${m.reason}`), m.orderId ? h('a', { href: `#/sales/${encodeURIComponent(m.orderId)}`, class: 'small' }, ' · voir la vente') : null, m.note ? h('small', { class: 'muted' }, ` · ${m.note}`) : null),
          h('td', { class: 'num' }, m.qty > 0 ? `+${fmt(m.qty)}` : `−${fmt(-m.qty)}`))))))
        : h('p', { class: 'muted' }, 'Aucun mouvement.')),
    h('div', { class: 'card' },
      h('button', {
        class: 'btn', id: 'p-archive', onclick: safe(async () => {
          await shop.setProductArchived(p.id, !p.archived);
          toast(p.archived ? 'Produit réactivé' : 'Produit archivé (son historique est conservé)');
          go(`#/stock/p/${encodeURIComponent(p.id)}`);
        }),
      }, p.archived ? 'Réactiver ce produit' : 'Archiver ce produit')));
}

// ---------------------------------------------------------------- entrée de stock (livraison)
export async function stockInView(params = {}) {
  const [{ products, brands, levels }, open] = await Promise.all([shop.listProducts(), shop.openInventory()]);
  const cq = countedQuestion(open, 'in', false);
  const active = products.filter((p) => !p.archived).map((p) => ({ p, l: productLabel(p, brands) })).sort((a, b) => a.l.main.localeCompare(b.l.main, 'fr'));
  const sel = h('select', { id: 'in-product' }, h('option', { value: '' }, '— Choisir un produit —'),
    active.map(({ p, l }) => h('option', { value: p.id, selected: p.id === params.product }, `${l.main}${l.extra ? ' · ' + l.extra : ''} (stock ${levels.get(p.id) || 0})`)));
  const reason = h('select', { id: 'in-reason' }, h('option', { value: 'purchase' }, t('move.purchase')), h('option', { value: 'return' }, t('move.return')));
  const qty = qtyInput('in-qty');
  const date = h('input', { type: 'date', id: 'in-date', value: today() });
  const note = h('input', { type: 'text', id: 'in-note', maxlength: 300, placeholder: 'Fournisseur, n° de bon… (facultatif)' });
  return h('section', {},
    h('a', { class: 'back', href: params.product ? `#/stock/p/${encodeURIComponent(params.product)}` : '#/stock' }, '‹ Retour'),
    h('h1', {}, 'Entrée de stock'),
    h('p', { class: 'muted small' }, 'Produit absent de la liste ? ', h('a', { href: '#/stock/new' }, 'Créez-le d’abord'), '.'),
    h('form', {
      class: 'card', novalidate: true, onsubmit: safe(async (e) => {
        e.preventDefault();
        if (!sel.value) throw new store.UserError('Choisissez un produit.');
        await shop.recordMovement({ productId: sel.value, reason: reason.value, qty: readQty(qty), date: date.value, note: note.value, afterCount: cq.read() });
        toast('Entrée enregistrée');
        go(`#/stock/p/${encodeURIComponent(sel.value)}`);
      }),
    }, field('Produit', sel), field('Type', reason), field('Quantité', qty), field('Date', date), field('Remarque', note), cq.el,
    h('button', { class: 'btn primary', type: 'submit', id: 'in-save' }, 'Enregistrer l’entrée')));
}

// ---------------------------------------------------------------- sortie / ajustement
export async function stockOutView(id, query = {}) {
  const [data, open] = await Promise.all([shop.getProduct(id), shop.openInventory()]);
  if (!data) return h('section', {}, h('h1', {}, 'Produit introuvable'));
  const cq = countedQuestion(open, 'out', true);
  const reason = h('select', { id: 'out-reason' },
    FULL_SHOP ? null : h('option', { value: 'sale' }, 'Vente'),
    h('option', { value: 'loss' }, t('move.loss')),
    h('option', { value: 'adjust-minus' }, 'Ajustement (−) : il y en a moins'),
    h('option', { value: 'adjust-plus' }, 'Ajustement (+) : il y en a plus'));
  if (query.reason && [...reason.options].some((o) => o.value === query.reason)) reason.value = query.reason;
  else if (!FULL_SHOP) reason.value = 'loss';
  const qty = qtyInput('out-qty');
  const note = h('input', { type: 'text', id: 'out-note', maxlength: 300, placeholder: 'Remarque (facultatif)' });
  return h('section', {},
    h('a', { class: 'back', href: `#/stock/p/${encodeURIComponent(id)}` }, '‹ Retour'),
    h('h1', {}, FULL_SHOP ? 'Sortie ou ajustement' : 'Vente, sortie ou ajustement'),
    h('p', {}, `Stock actuel : `, h('b', {}, fmt(data.stock))),
    FULL_SHOP ? h('p', { class: 'muted small' }, 'Les ventes et les retours de commandes se font depuis l’écran Ventes.') : null,
    h('form', {
      class: 'card', novalidate: true, onsubmit: safe(async (e) => {
        e.preventDefault();
        const r = reason.value;
        await shop.recordMovement({ productId: id, reason: r === 'loss' || r === 'sale' ? r : 'adjustment', sign: r === 'adjust-plus' ? 1 : -1, qty: readQty(qty), note: note.value, afterCount: cq.read() });
        toast(r === 'sale' ? 'Vente enregistrée' : 'Mouvement enregistré');
        go(`#/stock/p/${encodeURIComponent(id)}`);
      }),
    }, field('Type', reason), field('Quantité', qty), field('Remarque', note), cq.el,
    h('button', { class: 'btn primary', type: 'submit', id: 'out-save' }, 'Enregistrer')));
}

// ---------------------------------------------------------------- répartition en références
export async function splitView(id) {
  const data = await shop.getProduct(id);
  if (!data) return h('section', {}, h('h1', {}, 'Produit introuvable'));
  const rows = h('div', { id: 'split-rows' });
  const sumEl = h('p', { id: 'split-sum' });
  const addRow = () => {
    const r = h('div', { class: 'row split-row' },
      h('input', { type: 'text', class: 'split-ref', placeholder: 'Référence', maxlength: 60 }),
      h('input', { type: 'text', class: 'split-qty', inputmode: 'numeric', placeholder: 'Qté', size: 4 }),
      h('button', { type: 'button', class: 'btn icon', 'aria-label': 'Retirer', onclick: () => { r.remove(); update(); } }, '✕'));
    r.addEventListener('input', update);
    rows.append(r);
  };
  const update = () => {
    const sum = [...rows.querySelectorAll('.split-qty')].reduce((a, i) => a + (store.parseQty(i.value) || 0), 0);
    sumEl.textContent = `Réparti : ${fmt(sum)} sur ${fmt(data.stock)} · reste dans le groupe : ${fmt(data.stock - sum)}`;
    sumEl.className = sum > data.stock ? 'error-text' : 'muted';
  };
  addRow(); addRow(); update();
  return h('section', {},
    h('a', { class: 'back', href: `#/stock/p/${encodeURIComponent(id)}` }, '‹ Retour'),
    h('h1', {}, 'Répartir en références'),
    h('p', {}, productLabel(data.product, new Map(data.brand ? [[data.brand.id, data.brand]] : [])).main, ' · ', h('b', {}, `${fmt(data.stock)} en stock`)),
    h('p', { class: 'muted small' }, 'Chaque référence reprend la marque, la cible et la catégorie du groupe. Ce qui n’est pas réparti reste dans le groupe.'),
    h('form', {
      class: 'card', novalidate: true, onsubmit: safe(async (e) => {
        e.preventDefault();
        const parts = [...rows.querySelectorAll('.split-row')].map((r) => ({ ref: r.querySelector('.split-ref').value, qtyText: r.querySelector('.split-qty').value }))
          .filter((x) => x.ref.trim() || x.qtyText.trim())
          .map((x) => { const q = store.parseQty(x.qtyText); if (!q) throw new store.UserError(`Quantité incorrecte pour « ${x.ref || '?'} ».`); return { ref: x.ref, qty: q }; });
        if (!parts.length) throw new store.UserError('Ajoutez au moins une référence.');
        await shop.splitIntoReferences(id, parts);
        toast('Références créées');
        go(`#/stock/p/${encodeURIComponent(id)}`);
      }),
    }, rows, h('button', { type: 'button', class: 'btn small', id: 'split-add', onclick: addRow }, '+ Ligne'), sumEl,
    h('button', { class: 'btn primary', type: 'submit', id: 'split-save' }, 'Enregistrer la répartition')));
}
