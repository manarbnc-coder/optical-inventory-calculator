// Clôture d'un inventaire : comparaison Compté / En stock / Nouveau stock, puis mise à jour du stock.
import * as shop from './shop.js';
import * as store from './store.js';
import { summarize } from './calc.js';
import { h, fmt, fmtDate, safe, toast, go } from './ui.js';

const signed = (n) => (n > 0 ? `+${fmt(n)}` : n < 0 ? `−${fmt(-n)}` : '0');
const label = (r) => `${r.brand} · ${r.target} · ${r.type}`;
const cell = (r) => h('td', {}, h('b', {}, r.brand), h('br'), h('small', { class: 'muted' }, `${r.target} · ${r.type}`));

export async function closeView(id, query = {}) {
  const data = await store.getSessionData(id);
  if (!data) return h('section', {}, h('h1', {}, 'Inventaire introuvable'), h('a', { class: 'btn', href: '#/history' }, 'Historique'));
  const ses = data.session;
  const status = await shop.inventoryStatus();
  const closing = ses.status === 'open';
  if (!closing && status.pending?.id !== ses.id) {
    return h('section', {},
      h('a', { class: 'back', href: `#/history/${ses.id}` }, '‹ Inventaire'),
      h('h1', {}, ses.title),
      h('div', { class: 'card' }, h('p', {}, 'Cet inventaire est clôturé et ses quantités sont déjà dans le stock.'),
        h('a', { class: 'btn primary', href: '#/stock' }, 'Voir le stock')));
  }
  const { plan, opening } = await shop.previewInventory(id);
  const r = summarize(data);
  const left = r.locationsTotal - r.locationsCompleted;
  const changed = plan.rows.filter((x) => x.diff !== 0).length;
  return h('section', { id: 'close-page' },
    h('a', { class: 'back', href: closing ? '#/' : '#/stock' }, '‹ Retour'),
    h('h1', {}, closing ? 'Clôturer l’inventaire' : 'Mettre à jour le stock'),
    h('p', { class: 'muted' }, `${ses.title} · ${fmtDate(ses.date)}`),
    left ? h('div', { class: 'card warn-card' },
      h('b', {}, `${left} emplacement(s) ne sont pas terminés : ils ne sont pas comptés.`),
      h('p', { class: 'small' }, 'L’inventaire sera marqué INCOMPLET dans l’Historique.')) : null,
    h('div', { class: 'card' },
      h('p', {}, opening
        ? 'Les quantités comptées deviennent votre stock de départ.'
        : 'Le stock de chaque produit devient la quantité comptée. Les ventes, entrées et pertes restent dans l’historique ; la différence est enregistrée comme « Correction d’inventaire ».'),
      h('p', { class: 'muted small' }, 'Rien n’est supprimé : l’inventaire reste dans l’Historique. Refaire cette opération ne double jamais le stock.'),
      plan.rows.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table compact', id: 'close-table' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Produit'), h('th', { class: 'num' }, 'Compté'), h('th', { class: 'num' }, 'En stock'), h('th', { class: 'num' }, 'Nouveau'), h('th', { class: 'num' }, 'Écart'))),
        h('tbody', {}, plan.rows.map((x) => h('tr', { class: x.diff ? 'diff' : '' },
          cell(x), h('td', { class: 'num' }, fmt(x.counted)), h('td', { class: 'num' }, fmt(x.inStock)),
          h('td', { class: 'num' }, h('b', {}, fmt(x.newStock))), h('td', { class: 'num' }, signed(x.diff)))))))
        : h('p', { class: 'muted' }, 'Aucune lunette comptée dans les emplacements terminés.'),
      h('p', {}, h('b', { id: 'close-total' }, `${fmt(plan.total)} pièce(s)`), ` en stock après la mise à jour · ${changed} produit(s) modifié(s).`)),
    plan.notFound.length ? h('div', { class: 'card notice', id: 'close-notfound' },
      h('h3', {}, 'Non trouvés pendant l’inventaire'),
      h('p', { class: 'small' }, 'Ces produits sont en stock mais n’ont été comptés dans aucun emplacement terminé. Leur stock est GARDÉ et marqué « non trouvé ». La marque disparaît quand vous les vendez, ou quand vous touchez « Retrouvé » sur la fiche du produit.'),
      h('div', { class: 'table-wrap' }, h('table', { class: 'table compact' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Produit'), h('th', { class: 'num' }, 'En stock'), h('th', { class: 'num' }, 'Non trouvés'))),
        h('tbody', {}, plan.notFound.map((x) => h('tr', {}, cell(x), h('td', { class: 'num' }, fmt(x.inStock)), h('td', { class: 'num' }, fmt(x.missing)))))))) : null,
    h('div', { class: 'card' },
      h('button', {
        class: 'btn primary big', id: 'close-confirm', onclick: safe(async (e) => {
          e.target.disabled = true;
          try {
            const res = await shop.applyInventory(id);
            toast(closing ? `Inventaire clôturé. Stock mis à jour : ${fmt(res.total)} pièce(s)` : `Stock mis à jour : ${fmt(res.total)} pièce(s)`);
            go(query.next === 'new' ? '#/new' : '#/stock');
          } finally { e.target.disabled = false; }
        }),
      }, closing ? 'Clôturer et mettre à jour le stock' : 'Mettre à jour le stock'),
      h('a', { class: 'btn', href: closing ? '#/' : '#/stock' }, 'Annuler')));
}
