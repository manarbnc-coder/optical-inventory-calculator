// Tableau de bord (règles pures, testables) : travail en attente, activités récentes, chiffres.
import { OPEN_ORDER_STATUSES } from './shop-rules.js';
import { isInventoryCorrection } from './inventory-stock.js';

export const STATUS_LABELS = {
  pending: 'En attente', preparing: 'En préparation', ready: 'Prête', to_deliver: 'À livrer', delivered: 'Livrée', cancelled: 'Annulée',
};

/** Description d'une commande : la remarque, sinon ses lignes. */
export const orderDescription = (o) => o.note || (o.lines || []).map((l) => (l.qty > 1 ? `${l.qty} × ${l.label || ''}` : l.label || '')).filter(Boolean).join(', ') || '—';

/**
 * Travail en attente : commandes personnalisées ni livrées ni annulées (date prévue la plus proche d'abord),
 * et tâches pas encore faites (date la plus proche d'abord, sans date à la fin).
 */
export function pendingWork({ orders, customers, tasks, numbers = new Map(), today }) {
  const cust = new Map(customers.map((c) => [c.id, c]));
  const byDate = (a, b) => (a || '9999').localeCompare(b || '9999');
  const os = orders.filter((o) => o.kind === 'custom' && OPEN_ORDER_STATUSES.includes(o.status))
    .map((o) => ({
      id: o.id, number: numbers.get(o.id) || o.number, customer: cust.get(o.customerId)?.name || '—', phone: cust.get(o.customerId)?.phone || '',
      description: orderDescription(o), date: o.date, expectedDate: o.expectedDate || null, status: o.status,
      late: !!(o.expectedDate && today && o.expectedDate < today),
    }))
    .sort((a, b) => byDate(a.expectedDate, b.expectedDate) || a.date.localeCompare(b.date));
  const ts = tasks.filter((t) => !t.done).sort((a, b) => byDate(a.date, b.date) || a.createdAt - b.createdAt)
    .map((t) => ({ ...t, late: !!(t.date && today && t.date < today) }));
  return { orders: os, tasks: ts, total: os.length + ts.length };
}

const productName = (p, brands) => {
  if (!p) return 'Produit';
  const b = p.brandId ? brands.get(p.brandId)?.name : '';
  return [b || p.name || 'Produit', p.ref, p.target].filter(Boolean).join(' · ');
};
const signed = (n) => (n > 0 ? `+${n}` : `−${-n}`);
const MOVE_TEXT = { purchase: 'Entrée', return: 'Retour client', sale: 'Vente', loss: 'Perte', adjustment: 'Ajustement', cancel: 'Annulation de vente', split: 'Répartition' };

/**
 * Les dernières activités (les plus récentes d'abord) : ventes, entrées, pertes, ajustements, inventaires
 * (stock mis à jour, clôturé, rouvert), commandes (créées, changement de statut), tâches faites.
 * Les lignes de stock d'un même inventaire sont regroupées en une seule activité.
 */
export function recentActivities({ movements, sessions, orders, tasks, products, brands, customers, numbers = new Map() }, limit = 10) {
  const out = [];
  const prod = new Map(products.map((p) => [p.id, p]));
  const cust = new Map(customers.map((c) => [c.id, c]));
  const ses = new Map(sessions.map((s) => [s.id, s]));
  const invGroups = new Map();
  for (const m of movements) {
    if (typeof m.createdAt !== 'number') continue;
    if (isInventoryCorrection(m)) {
      const g = invGroups.get(m.sessionId) || { at: 0, n: 0 };
      g.at = Math.max(g.at, m.createdAt); g.n++;
      invGroups.set(m.sessionId, g);
      continue;
    }
    if (m.orderId) continue; // les ventes liées à une commande apparaissent avec la commande
    out.push({ at: m.createdAt, kind: 'stock', text: `${MOVE_TEXT[m.reason] || 'Mouvement'} ${signed(m.qty)} · ${productName(prod.get(m.productId), brands)}`, href: `#/stock/p/${encodeURIComponent(m.productId)}` });
  }
  for (const [sid, g] of invGroups) {
    out.push({ at: g.at, kind: 'inventory', text: `Stock mis à jour par l’inventaire « ${ses.get(sid)?.title || '?'} »`, href: `#/history/${sid}` });
  }
  for (const s of sessions) {
    if (s.closedAt) out.push({ at: s.closedAt, kind: 'inventory', text: `Inventaire « ${s.title} » clôturé`, href: `#/history/${s.id}` });
    for (const t of s.reopens || []) out.push({ at: t, kind: 'inventory', text: `Inventaire « ${s.title} » rouvert`, href: `#/history/${s.id}` });
    if (s.reopens?.length && s.lastClosedAt && s.lastClosedAt > s.reopens[s.reopens.length - 1]) {
      out.push({ at: s.lastClosedAt, kind: 'inventory', text: `Inventaire « ${s.title} » clôturé de nouveau`, href: `#/history/${s.id}` });
    }
  }
  for (const o of orders) {
    if (o.kind !== 'custom') continue;
    const who = cust.get(o.customerId)?.name || '—';
    const no = numbers.get(o.id) || o.number;
    const log = Array.isArray(o.statusLog) ? o.statusLog : [];
    if (!log.length && o.createdAt) out.push({ at: o.createdAt, kind: 'order', text: `Commande ${no} créée · ${who}`, href: `#/sales/${o.id}` });
    log.forEach((e, i) => out.push({ at: e.at, kind: 'order', text: i === 0 && e.status === 'pending' ? `Commande ${no} créée · ${who}` : `Commande ${no} · ${who} : ${STATUS_LABELS[e.status] || e.status}`, href: `#/sales/${o.id}` }));
  }
  for (const t of tasks) if (t.done && t.doneAt) out.push({ at: t.doneAt, kind: 'task', text: `Tâche faite : ${t.title}`, href: '#/dashboard' });
  return out.filter((a) => Number.isFinite(a.at)).sort((a, b) => b.at - a.at).slice(0, limit);
}

/** Depuis le dernier inventaire clôturé : entrées, vendues, pertes (lignes d'inventaire exclues). */
export function sinceLastInventory(sessions, movements) {
  const last = sessions.filter((s) => s.status === 'closed' && s.closedAt).sort((a, b) => (b.lastClosedAt || b.closedAt) - (a.lastClosedAt || a.closedAt))[0];
  if (!last) return null;
  const from = last.lastClosedAt || last.closedAt;
  const r = { title: last.title, date: last.date, at: from, in: 0, sold: 0, loss: 0 };
  for (const m of movements) {
    if (isInventoryCorrection(m) || !(m.createdAt > from)) continue;
    if (m.reason === 'purchase' || m.reason === 'return') r.in += m.qty;
    else if (m.reason === 'sale' || m.reason === 'cancel') r.sold -= m.qty;
    else if (m.reason === 'loss') r.loss -= m.qty;
  }
  return r;
}
