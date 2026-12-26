// v1.8 : tableau de bord (informations du magasin, chiffres, travail en attente, activités récentes),
// commandes simples, tâches manuelles, informations du magasin.
import * as shop from './shop.js';
import { getAccount } from './sync.js';
import { pendingWork, recentActivities, sinceLastInventory, STATUS_LABELS, orderDescription } from './dashboard-rules.js';
import { buildStockReport } from './stock-reports.js';
import { periodRange } from './shop-reports.js';
import { OPEN_ORDER_STATUSES } from './shop-rules.js';
import { stockMatrixTable } from './views-flow.js';
import { h, fill, fmt, fmtDate, today, safe, toast, confirmDialog, state, go } from './ui.js';

const field = (label, input, hint) => h('label', { class: 'field' }, h('span', {}, label), input, hint ? h('small', { class: 'muted' }, hint) : null);
const stat = (label, value, id, cls = '') => h('div', { class: `stat ${cls}` }, h('b', { id }, value), h('span', {}, label));
const when = (t) => new Date(t).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const STATUS_FLOW = ['pending', 'preparing', 'ready', 'to_deliver', 'delivered'];
const statusBadge = (s) => h('span', { class: `badge order-${s}` }, STATUS_LABELS[s] || s);

function statusSelect(o, onDone) {
  const sel = h('select', { class: 'status-select', id: `ord-status-${o.id}`, 'aria-label': 'Statut' },
    [...STATUS_FLOW, 'cancelled'].map((s) => h('option', { value: s, selected: s === o.status }, STATUS_LABELS[s])));
  sel.addEventListener('change', safe(async () => {
    const v = sel.value;
    if (v === 'cancelled' && !(await confirmDialog({ title: 'Annuler cette commande ?', message: ['Elle restera dans l’historique des commandes, marquée « Annulée ». Une commande annulée ne peut plus changer.'], okText: 'Annuler la commande', cancelText: 'Retour', danger: true }))) { sel.value = o.status; return; }
    await shop.setOrderStatus(o.id, v);
    toast(`Statut : ${STATUS_LABELS[v]}`);
    onDone();
  }));
  return sel;
}

// ---------------------------------------------------------------- tableau de bord
export async function workDashboardView() {
  const d = await shop.loadDashboard();
  const st = state.settings;
  const base = { products: d.products, movements: d.movements, brands: d.brands, targets: st.targets };
  const day = buildStockReport(base, periodRange('day', today()));
  const month = buildStockReport(base, periodRange('month', today().slice(0, 7)));
  const work = pendingWork({ ...d, today: today() });
  const since = sinceLastInventory(d.sessions, d.movements);
  const acts = recentActivities(d, 10);
  const refresh = () => go('#/dashboard');

  // 1. Informations du magasin
  const hasInfo = !!(st.ownerName && st.shopName);
  const info = h('div', { class: 'card shop-card', id: 'shop-info' },
    hasInfo ? [
      h('h1', { id: 'shop-name-title' }, st.shopName),
      h('p', { class: 'shop-owner', id: 'shop-owner' }, `Responsable : ${st.ownerName}`),
      h('div', { class: 'shop-contact' },
        st.shopEmail ? h('a', { href: `mailto:${st.shopEmail}`, id: 'shop-email' }, `✉ ${st.shopEmail}`) : null,
        st.shopPhone ? h('a', { href: `tel:${st.shopPhone.replace(/\s/g, '')}`, id: 'shop-phone' }, `☎ ${st.shopPhone}`) : null),
      st.shopAddress ? h('p', { class: 'muted small', id: 'shop-address' }, st.shopAddress) : null,
      h('a', { class: 'small', href: '#/settings/shop' }, 'Modifier les informations'),
    ] : [
      h('h1', {}, st.shopName || 'OptiStock'),
      h('p', {}, 'Renseignez les informations de votre magasin : nom, responsable, e-mail, téléphone.'),
      h('a', { class: 'btn primary', href: '#/settings/shop', id: 'shop-info-fill' }, 'Renseigner les informations'),
    ],
    h('p', { class: 'muted small' }, new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })));

  // 2. Chiffres importants
  const stats = h('div', { class: 'card', id: 'dash-stats' }, h('h2', {}, 'Chiffres importants'),
    h('div', { class: 'big-total' }, h('span', {}, 'En stock'), h('b', { id: 'flow-total' }, fmt(day.endStock)), h('span', {}, 'lunettes et articles')),
    h('div', { class: 'stats' },
      stat('Vendues aujourd’hui', fmt(day.sold), 'flow-today-sold', 'ok'),
      stat(`Vendues ce mois`, fmt(month.sold), 'flow-month-sold', 'ok'),
      stat('Entrées ce mois', fmt(month.in), 'flow-month-in'),
      stat('Commandes en attente', fmt(work.orders.length), 'stat-orders'),
      stat('Tâches à faire', fmt(work.tasks.length), 'stat-tasks')),
    h('p', { class: 'small muted', id: 'flow-today' }, `Aujourd’hui : `, h('span', { id: 'flow-today-in' }, fmt(day.in)), ' entrée(s) · ', h('span', {}, fmt(day.sold)), ' vendue(s) · ', h('span', { id: 'flow-today-loss' }, fmt(day.loss)), ' perte(s)'),
    since ? h('p', { class: 'small', id: 'since-inventory' }, h('b', {}, `Depuis l’inventaire « ${since.title} » : `), `${fmt(since.in)} entrée(s), ${fmt(since.sold)} vendue(s), ${fmt(since.loss)} perte(s).`) : null,
    h('details', {}, h('summary', {}, 'Stock par type et par cible'), stockMatrixTable(d.products, d.movements, 'flow-matrix')),
    h('div', { class: 'row wrap' },
      h('a', { class: 'btn', href: '#/stock/in' }, '+ Entrée'),
      h('a', { class: 'btn', href: '#/stock' }, 'Vente / sortie'),
      h('a', { class: 'btn', href: '#/reports', id: 'flow-reports' }, 'Rapports du stock')));

  // 3. Travail en attente
  const orderRow = (o) => h('div', { class: `work-row${o.late ? ' late' : ''}`, 'data-order': o.id },
    h('div', { class: 'grow' },
      h('a', { href: `#/sales/${o.id}`, class: 'work-title' }, h('b', {}, o.customer), ` · ${o.description}`),
      h('div', { class: 'small muted' }, `N° ${o.number} · commandée le ${fmtDate(o.date)}`, o.expectedDate ? [' · prévue le ', h('b', { class: o.late ? 'error-text' : '' }, fmtDate(o.expectedDate))] : '')),
    h('div', { class: 'work-acts' }, statusSelect(o, refresh),
      h('button', { class: 'btn small', id: `ord-done-${o.id}`, onclick: safe(async () => { await shop.setOrderStatus(o.id, 'delivered'); toast('Commande livrée : elle reste dans l’historique'); refresh(); }) }, 'Terminée')));
  const taskRow = (t) => h('div', { class: `work-row${t.late ? ' late' : ''}`, 'data-task': t.id },
    h('label', { class: 'grow task-check' }, h('input', { type: 'checkbox', id: `task-done-${t.id}`, onchange: safe(async () => { await shop.setTaskDone(t.id, true); toast('Tâche faite'); refresh(); }) }),
      h('span', {}, h('b', {}, t.title), t.note ? h('small', { class: 'muted' }, ` · ${t.note}`) : null,
        t.date ? h('small', { class: t.late ? 'error-text' : 'muted' }, ` · pour le ${fmtDate(t.date)}`) : null,
        t.orderId ? [h('small', { class: 'muted' }, ' · '), h('a', { class: 'small', href: `#/sales/${t.orderId}` }, 'commande')] : null)),
    h('button', { class: 'btn small', 'aria-label': 'Supprimer', id: `task-del-${t.id}`, onclick: safe(async () => {
      if (!(await confirmDialog({ title: 'Supprimer cette tâche ?', message: [`« ${t.title} » sera supprimée sur tous les appareils du magasin.`], okText: 'Supprimer', danger: true }))) return;
      await shop.deleteTask(t.id); toast('Tâche supprimée'); refresh();
    }) }, '✕'));
  const pending = h('div', { class: 'card', id: 'pending-work' },
    h('div', { class: 'row between' }, h('h2', {}, 'Travail en attente'), h('span', { class: 'badge in_progress', id: 'pending-count' }, `${work.total} à faire`)),
    h('h3', {}, `Commandes (${work.orders.length})`),
    work.orders.length ? work.orders.map(orderRow) : h('p', { class: 'muted small' }, 'Aucune commande en attente.'),
    h('h3', {}, `Tâches (${work.tasks.length})`),
    work.tasks.length ? work.tasks.map(taskRow) : h('p', { class: 'muted small' }, 'Aucune tâche.'),
    h('div', { class: 'row wrap' },
      h('a', { class: 'btn primary', href: '#/sales/new/custom', id: 'new-order' }, '+ Commande'),
      h('a', { class: 'btn', href: '#/tasks/new', id: 'new-task' }, '+ Tâche'),
      h('a', { class: 'btn', href: '#/sales' }, 'Toutes les commandes'),
      h('a', { class: 'btn', href: '#/tasks' }, 'Tâches terminées')));

  // 4. Activités récentes
  const recent = h('div', { class: 'card', id: 'recent' }, h('h2', {}, 'Activités récentes'),
    acts.length ? h('ul', { class: 'plain activity' }, acts.map((a) => h('li', { class: `act-${a.kind}` },
      h('span', { class: 'muted small act-time' }, when(a.at)), ' ', h('a', { href: a.href }, a.text))))
      : h('p', { class: 'muted small' }, 'Rien pour l’instant.'));

  return h('section', { id: 'dashboard' }, info, stats, pending, recent);
}

// ---------------------------------------------------------------- informations du magasin
export async function shopInfoView(query = {}) {
  const st = state.settings;
  const acc = getAccount();
  const inp = (id, value, type = 'text', extra = {}) => h('input', { type, id, value: value || '', maxlength: 200, ...extra });
  const name = inp('si-name', st.shopName || (acc ? acc.name : ''), 'text', { autocomplete: 'organization' });
  const owner = inp('si-owner', st.ownerName, 'text', { autocomplete: 'name' });
  const email = inp('si-email', st.shopEmail ?? acc?.email ?? '', 'email', { autocomplete: 'email' });
  const phone = inp('si-phone', st.shopPhone, 'tel', { autocomplete: 'tel', inputmode: 'tel' });
  const address = h('textarea', { id: 'si-address', rows: 2, maxlength: 300 }, st.shopAddress || '');
  const first = query.first === '1';
  return h('section', {},
    first ? null : h('a', { class: 'back', href: '#/settings' }, '‹ Paramètres'),
    h('h1', {}, 'Informations du magasin'),
    first ? h('p', {}, 'Bienvenue ! Indiquez les informations de votre magasin. Elles s’affichent sur le tableau de bord et pourront être modifiées dans les Paramètres.') : null,
    h('form', {
      class: 'card', novalidate: true, onsubmit: safe(async (e) => {
        e.preventDefault();
        state.settings = await shop.saveShopInfo({ shopName: name.value, ownerName: owner.value, shopEmail: email.value, shopPhone: phone.value, shopAddress: address.value });
        toast('Informations du magasin enregistrées');
        go('#/dashboard');
      }),
    },
    field('Nom du magasin *', name, 'Affiché sur le tableau de bord et les rapports. Ne change pas le nom utilisé pour se connecter.'),
    field('Responsable / gérant *', owner),
    field('E-mail', email, acc?.email ? 'Pré-rempli avec l’e-mail de récupération ; le changer ici ne change pas l’e-mail de récupération.' : null),
    field('Téléphone', phone),
    field('Adresse (facultatif)', address),
    h('button', { class: 'btn primary', type: 'submit', id: 'si-save' }, 'Enregistrer')));
}

// ---------------------------------------------------------------- commandes simples
export async function simpleOrdersView(query = {}) {
  const d = await shop.loadDashboard();
  const cust = new Map(d.customers.map((c) => [c.id, c]));
  const showAll = query.all === '1';
  const orders = d.orders.filter((o) => o.kind === 'custom' && (showAll || OPEN_ORDER_STATUSES.includes(o.status)))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  const done = d.orders.filter((o) => o.kind === 'custom' && !OPEN_ORDER_STATUSES.includes(o.status)).length;
  return h('section', {},
    h('h1', {}, 'Commandes'),
    h('div', { class: 'row wrap' },
      h('a', { class: 'btn primary', href: '#/sales/new/custom', id: 'order-new' }, '+ Nouvelle commande'),
      showAll ? h('a', { class: 'btn', href: '#/sales' }, 'En attente seulement') : h('a', { class: 'btn', href: '#/sales?all=1', id: 'orders-all' }, `Historique (${done} livrée(s) ou annulée(s))`)),
    h('div', { class: 'card', id: 'orders-list' },
      orders.length ? orders.map((o) => h('a', { class: 'list-row link-row', href: `#/sales/${o.id}`, 'data-order': o.id },
        h('span', { class: 'grow' }, h('b', {}, cust.get(o.customerId)?.name || '—'), ` · ${orderDescription(o)}`, h('br'),
          h('small', { class: 'muted' }, `N° ${d.numbers.get(o.id) || o.number} · ${fmtDate(o.date)}${o.expectedDate ? ` · prévue le ${fmtDate(o.expectedDate)}` : ''}`)),
        statusBadge(o.status), h('span', { class: 'chev' }, '›')))
        : h('p', { class: 'muted' }, showAll ? 'Aucune commande.' : 'Aucune commande en attente.')),
    h('p', { class: 'muted small' }, 'Les ventes en magasin se font depuis le Stock (bouton « Vente » d’un produit).'));
}

export async function simpleOrderNewView(query = {}) {
  // Depuis la fiche d'un client (v1.9) : le client est déjà choisi.
  const known = query.customer ? (await shop.getCustomer(query.customer))?.customer : null;
  const name = h('input', { type: 'text', id: 'so-name', maxlength: 120, autocomplete: 'off', value: known?.name || '', readonly: !!known });
  const phone = h('input', { type: 'tel', id: 'so-phone', maxlength: 30, inputmode: 'tel', autocomplete: 'off', value: known?.phone || '', readonly: !!known });
  const desc = h('textarea', { id: 'so-desc', rows: 3, maxlength: 1000, placeholder: 'ex. Monture Ray-Ban RB5154 + verres progressifs' });
  const date = h('input', { type: 'date', id: 'so-date', value: today() });
  const due = h('input', { type: 'date', id: 'so-due' });
  return h('section', {},
    h('a', { class: 'back', href: known ? `#/clients/${known.id}` : '#/sales' }, known ? `‹ ${known.name}` : '‹ Commandes'),
    h('h1', {}, 'Nouvelle commande'),
    h('form', {
      class: 'card', novalidate: true, onsubmit: safe(async (e) => {
        e.preventDefault();
        const o = await shop.addSimpleOrder({ customerId: known?.id || null, customerName: name.value, phone: phone.value, description: desc.value, date: date.value, expectedDate: due.value });
        toast(`Commande ${o.number} enregistrée`);
        go(known ? `#/clients/${known.id}` : '#/dashboard');
      }),
    },
    field('Client *', name), field('Téléphone du client', phone), field('Description *', desc),
    h('div', { class: 'row wrap' }, field('Date de la commande', date), field('Livraison prévue (facultatif)', due)),
    h('button', { class: 'btn primary', type: 'submit', id: 'so-save' }, 'Enregistrer la commande')));
}

export async function simpleOrderView(id) {
  const d = await shop.loadDashboard();
  const o = d.orders.find((x) => x.id === id);
  if (!o) return h('section', {}, h('h1', {}, 'Commande introuvable'), h('a', { class: 'btn', href: '#/sales' }, 'Commandes'));
  const c = d.customers.find((x) => x.id === o.customerId);
  const tasks = d.tasks.filter((t) => t.orderId === id);
  const glasses = (await shop.listGlasses()).filter((g) => g.orderId === id);
  const open = OPEN_ORDER_STATUSES.includes(o.status);
  const due = h('input', { type: 'date', id: 'od-due', value: o.expectedDate || '' });
  const note = h('textarea', { id: 'od-desc', rows: 3, maxlength: 1000 }, o.note || orderDescription(o));
  const reload = () => go(`#/sales/${id}`);
  return h('section', {},
    h('a', { class: 'back', href: '#/dashboard' }, '‹ Accueil'),
    h('h1', {}, `Commande ${d.numbers.get(o.id) || o.number}`),
    h('div', { class: 'card' },
      h('p', {}, c ? h('a', { href: `#/clients/${c.id}`, id: 'od-customer-link' }, h('b', { id: 'od-customer' }, c.name)) : h('b', { id: 'od-customer' }, '—'), c?.phone ? [' · ', h('a', { href: `tel:${c.phone.replace(/\s/g, '')}` }, c.phone)] : null),
      h('p', { class: 'muted small' }, `Commandée le ${fmtDate(o.date)}`),
      h('div', { class: 'row wrap' }, h('span', {}, 'Statut : '), open ? statusSelect(o, reload) : statusBadge(o.status)),
      open ? h('button', { class: 'btn primary', id: 'od-done', onclick: safe(async () => { await shop.setOrderStatus(id, 'delivered'); toast('Commande livrée'); reload(); }) }, 'Marquer comme terminée (livrée)') : null),
    open ? h('form', {
      class: 'card', novalidate: true, onsubmit: safe(async (e) => {
        e.preventDefault();
        await shop.updateOrderInfo(id, { expectedDate: due.value, note: note.value, lens: o.lens });
        toast('Commande enregistrée'); reload();
      }),
    }, field('Description', note), field('Livraison prévue', due), h('button', { class: 'btn', type: 'submit', id: 'od-save' }, 'Enregistrer'))
      : h('div', { class: 'card' }, h('p', {}, orderDescription(o))),
    h('div', { class: 'card' }, h('h3', {}, 'Historique du statut'),
      h('ul', { class: 'plain', id: 'od-log' }, (o.statusLog || [{ status: o.status, at: o.updatedAt || o.createdAt }]).map((e) => h('li', {}, `${when(e.at)} · ${STATUS_LABELS[e.status] || e.status}`)))),
    h('div', { class: 'card', id: 'od-glasses' }, h('h3', {}, 'Références de lunettes'),
      glasses.length ? h('ul', { class: 'plain' }, glasses.map((g) => h('li', {}, h('a', { href: `#/clients/${g.customerId}/glasses/${g.id}` }, [d.brands.get(g.brandId)?.name, g.ref].filter(Boolean).join(' · '))))) : h('p', { class: 'muted small' }, 'Aucune.'),
      c ? h('a', { class: 'btn small', href: `#/clients/${c.id}/glasses/new` }, '+ Référence pour ce client') : null),
    h('div', { class: 'card' }, h('h3', {}, 'Tâches liées'),
      tasks.length ? h('ul', { class: 'plain' }, tasks.map((t) => h('li', {}, `${t.done ? '✔ ' : ''}${t.title}`))) : h('p', { class: 'muted small' }, 'Aucune.'),
      h('a', { class: 'btn small', href: `#/tasks/new?order=${encodeURIComponent(id)}`, id: 'od-task' }, '+ Tâche pour cette commande')));
}

// ---------------------------------------------------------------- tâches
export async function taskNewView(query = {}) {
  const title = h('input', { type: 'text', id: 'tk-title', maxlength: 150, placeholder: 'ex. Appeler Mme Ben Salah' });
  const note = h('input', { type: 'text', id: 'tk-note', maxlength: 800, placeholder: 'Remarque (facultatif)' });
  const date = h('input', { type: 'date', id: 'tk-date' });
  const orders = (await shop.loadDashboard());
  const cust = new Map(orders.customers.map((c) => [c.id, c]));
  const order = h('select', { id: 'tk-order' }, h('option', { value: '' }, '— Aucune —'),
    orders.orders.filter((o) => o.kind === 'custom' && OPEN_ORDER_STATUSES.includes(o.status))
      .map((o) => h('option', { value: o.id, selected: o.id === query.order }, `${orders.numbers.get(o.id) || o.number} · ${cust.get(o.customerId)?.name || '—'}`)));
  return h('section', {},
    h('a', { class: 'back', href: '#/dashboard' }, '‹ Accueil'),
    h('h1', {}, 'Nouvelle tâche'),
    h('form', {
      class: 'card', novalidate: true, onsubmit: safe(async (e) => {
        e.preventDefault();
        await shop.addTask({ title: title.value, note: note.value, date: date.value, orderId: order.value || null });
        toast('Tâche ajoutée');
        go('#/dashboard');
      }),
    }, field('Tâche *', title), field('Remarque', note), field('Pour le (facultatif)', date), field('Commande liée (facultatif)', order),
    h('button', { class: 'btn primary', type: 'submit', id: 'tk-save' }, 'Ajouter la tâche')));
}

export async function tasksDoneView() {
  const tasks = (await shop.listTasks()).filter((t) => t.done).sort((a, b) => b.doneAt - a.doneAt);
  return h('section', {},
    h('a', { class: 'back', href: '#/dashboard' }, '‹ Accueil'),
    h('h1', {}, 'Tâches terminées'),
    h('div', { class: 'card', id: 'tasks-done' }, tasks.length ? tasks.map((t) => h('div', { class: 'work-row', 'data-task': t.id },
      h('span', { class: 'grow' }, h('b', {}, t.title), h('br'), h('small', { class: 'muted' }, `Faite le ${when(t.doneAt)}`)),
      h('button', { class: 'btn small', id: `task-undo-${t.id}`, onclick: safe(async () => { await shop.setTaskDone(t.id, false); toast('Tâche remise à faire'); go('#/tasks'); }) }, 'Remettre à faire')))
      : h('p', { class: 'muted' }, 'Aucune tâche terminée.')));
}

