// Écrans des clients et des ordonnances.
import * as shop from './shop.js';
import * as store from './store.js';
import { formatMoney } from './shop-rules.js';
import { t } from './i18n.js';
import { h, fill, fmtDate, safe, toast, confirmDialog, go, today } from './ui.js';
import { FULL_SHOP } from './features.js';
import { STATUS_LABELS, orderDescription } from './dashboard-rules.js';

const field = (label, input, hint) => h('label', { class: 'field' }, h('span', {}, label), input, hint ? h('small', { class: 'muted' }, hint) : null);
export const statusBadge = (s) => h('span', { class: `badge order-${s}` }, t(`status.${s}`));
const fmtNum = (v, signed = true) => (v == null ? '—' : `${signed && v > 0 ? '+' : ''}${v.toFixed(2).replace('.', ',')}`);

// ---------------------------------------------------------------- liste
export async function customersView() {
  const all = await shop.listCustomers();
  const q = h('input', { type: 'search', id: 'cust-search', placeholder: 'Nom ou téléphone…', autocomplete: 'off' });
  const showArchived = h('input', { type: 'checkbox', id: 'cust-archived' });
  const list = h('div', { id: 'cust-list' });
  const redraw = () => {
    const w = q.value.toLowerCase().trim();
    const digits = w.replace(/\D/g, '');
    const rows = all.filter((c) => (showArchived.checked || !c.archived)
      && (!w || c.name.toLowerCase().includes(w) || (digits && (c.phone || '').replace(/\D/g, '').includes(digits))))
      .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
    fill(list, rows.length ? rows.slice(0, 200).map((c) => h('a', { class: `list-row link-row${c.archived ? ' archived' : ''}`, href: `#/clients/${c.id}` },
      h('span', { class: 'grow' }, h('b', {}, c.name), h('br'), h('small', { class: 'muted' }, c.phone || 'Pas de téléphone')), h('span', { class: 'chev' }, '›')))
      : h('p', { class: 'muted' }, all.length ? 'Aucun client ne correspond.' : 'Aucun client pour l’instant.'));
  };
  q.addEventListener('input', redraw); showArchived.addEventListener('input', redraw);
  redraw();
  return h('section', {}, h('h1', {}, 'Clients'),
    h('a', { class: 'btn primary', href: '#/clients/new', id: 'cust-new' }, '+ Nouveau client'),
    h('div', { class: 'card' }, q, h('label', { class: 'small' }, showArchived, ' Afficher les clients archivés'), list));
}

// ---------------------------------------------------------------- formulaire
export async function customerFormView(id) {
  const data = id ? await shop.getCustomer(id) : null;
  if (id && !data) return h('section', {}, h('h1', {}, 'Client introuvable'));
  const c = data?.customer || {};
  const name = h('input', { type: 'text', id: 'c-name', value: c.name || '', maxlength: 120, autocomplete: 'off' });
  const phone = h('input', { type: 'tel', id: 'c-phone', value: c.phone || '', maxlength: 30, autocomplete: 'off' });
  const address = h('input', { type: 'text', id: 'c-address', value: c.address || '', maxlength: 300, autocomplete: 'off' });
  const birth = h('input', { type: 'date', id: 'c-birth', value: c.birthDate || '' });
  return h('section', {},
    h('a', { class: 'back', href: id ? `#/clients/${id}` : '#/clients' }, '‹ Retour'),
    h('h1', {}, id ? 'Modifier le client' : 'Nouveau client'),
    h('form', {
      class: 'card', novalidate: true, onsubmit: safe(async (e) => {
        e.preventDefault();
        const d = { name: name.value, phone: phone.value, address: address.value, birthDate: birth.value };
        if (!id && d.phone) {
          // Compare les 8 derniers chiffres : « +216 98 123 456 » et « 98123456 » sont le même numéro.
          const tail = (p) => (p || '').replace(/\D/g, '').slice(-8);
          const same = tail(d.phone).length >= 6 && (await shop.listCustomers()).find((x) => tail(x.phone) === tail(d.phone));
          if (same && !(await confirmDialog({ title: 'Téléphone déjà enregistré', message: `Ce numéro est déjà celui de « ${same.name} ». Créer quand même un nouveau client ?`, okText: 'Créer quand même' }))) return;
        }
        if (id) { await shop.updateCustomer(id, d); toast('Client enregistré'); go(`#/clients/${id}`); }
        else { const nc = await shop.addCustomer(d); toast('Client créé'); go(`#/clients/${nc.id}`); }
      }),
    }, field('Nom complet', name), field('Téléphone', phone), field('Adresse (facultatif)', address), field('Date de naissance (facultatif)', birth),
    h('button', { class: 'btn primary', type: 'submit', id: 'c-save' }, 'Enregistrer')));
}

// ---------------------------------------------------------------- fiche client
export async function customerView(id) {
  const data = await shop.getCustomer(id);
  if (!data) return h('section', {}, h('h1', {}, 'Client introuvable'), h('a', { class: 'btn', href: '#/clients' }, 'Clients'));
  if (!FULL_SHOP) return simpleCustomerView(data);
  const { customer: c, orders, prescriptions } = data;
  const rxDevice = await shop.isPrescriptionDevice();
  const due = orders.reduce((a, o) => a + Math.max(0, o.balance.due), 0);
  return h('section', {},
    h('a', { class: 'back', href: '#/clients' }, '‹ Clients'),
    h('h1', { id: 'c-title' }, c.name, c.archived ? ' (archivé)' : ''),
    h('div', { class: 'card' },
      h('p', {}, c.phone ? h('a', { href: `tel:${c.phone.replace(/[^\d+]/g, '')}` }, c.phone) : 'Pas de téléphone'),
      c.address ? h('p', {}, c.address) : null,
      c.birthDate ? h('p', { class: 'muted' }, `Né(e) le ${fmtDate(c.birthDate)}`) : null,
      h('p', { class: 'muted small' }, `Client depuis le ${new Date(c.createdAt).toLocaleDateString('fr-FR')}`),
      due ? h('p', { class: 'error-text', id: 'c-due' }, `Reste à payer : ${formatMoney(due)}`) : null,
      h('div', { class: 'row wrap' },
        h('a', { class: 'btn primary', href: `#/sales/new/direct?customer=${c.id}` }, 'Vente directe'),
        h('a', { class: 'btn primary', href: `#/sales/new/custom?customer=${c.id}`, id: 'c-new-order' }, 'Commande personnalisée'),
        h('a', { class: 'btn', href: `#/clients/edit/${c.id}` }, 'Modifier'))),
    h('div', { class: 'card' }, h('h3', {}, 'Achats et commandes'),
      orders.length ? orders.map((o) => h('a', { class: 'list-row link-row', href: `#/sales/${o.id}` },
        h('span', { class: 'grow' }, h('b', {}, o.number), ' · ', t(`order.${o.kind}`), h('br'), h('small', { class: 'muted' }, fmtDate(o.date), ' · ', formatMoney(o.balance.total), o.balance.due > 0 ? ` · reste ${formatMoney(o.balance.due)}` : '')),
        statusBadge(o.status)))
        : h('p', { class: 'muted' }, 'Aucun achat pour l’instant.')),
    h('div', { class: 'card', id: 'rx-card' }, h('h3', {}, 'Ordonnances'),
      rxDevice
        ? [
          prescriptions.length ? prescriptions.map((rx, i) => rxBlock(rx, i === 0)) : h('p', { class: 'muted' }, 'Aucune ordonnance enregistrée.'),
          h('a', { class: 'btn', href: `#/clients/${c.id}/rx/new`, id: 'rx-new' }, '+ Nouvelle ordonnance'),
        ]
        : h('p', { class: 'muted small', id: 'rx-elsewhere' }, 'Les ordonnances sont enregistrées uniquement sur l’ordinateur des ordonnances du magasin.')),
    h('div', { class: 'card' },
      h('button', {
        class: 'btn', id: 'c-archive', onclick: safe(async () => {
          if (!c.archived && !(await confirmDialog({ title: 'Archiver ce client ?', message: 'Il sera caché des listes. Ses achats, paiements et ordonnances sont conservés. Vous pourrez le réactiver.', okText: 'Archiver' }))) return;
          await shop.setCustomerArchived(c.id, !c.archived);
          toast(c.archived ? 'Client réactivé' : 'Client archivé');
          go(`#/clients/${c.id}`);
        }),
      }, c.archived ? 'Réactiver ce client' : 'Archiver ce client')));
}

export function rxTable(rx) {
  const row = (label, k, signed = true) => h('tr', {}, h('th', {}, label),
    h('td', { class: 'num' }, k === 'axe' ? (rx.od.axe ?? '—') + (rx.od.axe != null ? '°' : '') : fmtNum(rx.od[k], signed)),
    h('td', { class: 'num' }, k === 'axe' ? (rx.og.axe ?? '—') + (rx.og.axe != null ? '°' : '') : fmtNum(rx.og[k], signed)));
  return h('table', { class: 'table rx-table' },
    h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', { class: 'num' }, 'OD (droit)'), h('th', { class: 'num' }, 'OG (gauche)'))),
    h('tbody', {}, row('SPH', 'sph'), row('CYL', 'cyl'), row('AXE', 'axe'), row('ADD', 'add')));
}

function rxBlock(rx, latest) {
  return h('div', { class: 'rx', 'data-rx': rx.id },
    h('p', {}, h('b', {}, `Ordonnance du ${fmtDate(rx.date)}`), latest ? h('span', { class: 'badge completed' }, ' la plus récente') : null),
    rxTable(rx),
    h('p', { class: 'small' }, `Écart pupillaire : ${rx.pd != null ? String(rx.pd).replace('.', ',') + ' mm' : '—'}`, rx.doctor ? ` · Dr ${rx.doctor}` : ''),
    rx.notes ? h('p', { class: 'small muted' }, rx.notes) : null,
    rx.history?.length ? h('p', { class: 'small muted' }, `Corrigée ${rx.history.length} fois (versions précédentes conservées).`) : null,
    h('a', { class: 'btn small', href: `#/clients/${rx.customerId}/rx/${rx.id}` }, 'Corriger'));
}

// ---------------------------------------------------------------- ordonnance : saisie / correction
export async function prescriptionFormView(customerId, rxId) {
  const data = await shop.getCustomer(customerId);
  if (!data) return h('section', {}, h('h1', {}, 'Client introuvable'));
  if (!(await shop.isPrescriptionDevice())) {
    return h('section', {}, h('h1', {}, 'Ordonnances'), h('p', {}, 'Cet appareil n’est pas l’ordinateur des ordonnances. Voir Paramètres.'));
  }
  const cur = rxId ? data.prescriptions.find((r) => r.id === rxId) : null;
  if (rxId && !cur) return h('section', {}, h('h1', {}, 'Ordonnance introuvable'));
  const v = (x) => (x == null ? '' : String(x).replace('.', ','));
  const inp = (id, val, ph) => h('input', { type: 'text', id, inputmode: 'decimal', value: v(val), placeholder: ph, autocomplete: 'off', class: 'rx-in' });
  const eye = (k) => ({ sph: inp(`rx-${k}-sph`, cur?.[k].sph, '-1,25'), cyl: inp(`rx-${k}-cyl`, cur?.[k].cyl, '-0,50'), axe: inp(`rx-${k}-axe`, cur?.[k].axe, '90'), add: inp(`rx-${k}-add`, cur?.[k].add, '') });
  const od = eye('od'), og = eye('og');
  const date = h('input', { type: 'date', id: 'rx-date', value: cur?.date || '' });
  const pd = inp('rx-pd', cur?.pd, '63');
  const doctor = h('input', { type: 'text', id: 'rx-doctor', value: cur?.doctor || '', maxlength: 120 });
  const notes = h('textarea', { id: 'rx-notes', maxlength: 1000, rows: 3 }, cur?.notes || '');
  const grid = h('table', { class: 'table rx-table' },
    h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, 'OD (droit)'), h('th', {}, 'OG (gauche)'))),
    h('tbody', {}, [['SPH', 'sph'], ['CYL', 'cyl'], ['AXE (°)', 'axe'], ['ADD (facultatif)', 'add']].map(([l, k]) => h('tr', {}, h('th', {}, l), h('td', {}, od[k]), h('td', {}, og[k])))));
  const read = (e) => Object.fromEntries(Object.entries(e).map(([k, i]) => [k, i.value]));
  return h('section', {},
    h('a', { class: 'back', href: `#/clients/${customerId}` }, '‹ Retour'),
    h('h1', {}, cur ? 'Corriger l’ordonnance' : 'Nouvelle ordonnance'),
    h('p', { class: 'muted' }, data.customer.name),
    h('p', { class: 'muted small' }, 'Enregistrement des valeurs de l’ordonnance uniquement : l’application ne calcule ni ne modifie aucune correction. ',
      cur ? 'La version actuelle sera conservée dans l’historique.' : 'Les anciennes ordonnances restent enregistrées.'),
    h('form', {
      class: 'card', novalidate: true, onsubmit: safe(async (e) => {
        e.preventDefault();
        const d = { od: read(od), og: read(og), date: date.value, pd: pd.value, doctor: doctor.value, notes: notes.value };
        if (cur) await shop.updatePrescription(cur.id, d); else await shop.addPrescription(customerId, d);
        toast('Ordonnance enregistrée');
        go(`#/clients/${customerId}`);
      }),
    }, field('Date de l’ordonnance', date), h('div', { class: 'table-wrap' }, grid), field('Écart pupillaire (mm)', pd),
    field('Ophtalmologue (facultatif)', doctor), field('Notes', notes),
    h('button', { class: 'btn primary', type: 'submit', id: 'rx-save' }, 'Enregistrer l’ordonnance')));
}

export { store };

// ---------------------------------------------------------------- version simple (v1.9) : sans prix, sans ordonnances
function simpleCustomerView({ customer: c, orders, glasses }) {
  const glRow = (g) => h('a', { class: 'list-row link-row', href: `#/clients/${c.id}/glasses/${g.id}`, 'data-glasses': g.id },
    h('span', { class: 'grow' }, h('b', {}, [g.brand, g.ref].filter(Boolean).join(' · ')), h('br'),
      h('small', { class: 'muted' }, fmtDate(g.date), g.note ? ` · ${g.note}` : '',
        g.orderId ? ` · commande ${orders.find((o) => o.id === g.orderId)?.number || ''}` : '')),
    h('span', { class: 'chev' }, '›'));
  return h('section', {},
    h('a', { class: 'back', href: '#/clients' }, '‹ Clients'),
    h('h1', { id: 'c-title' }, c.name, c.archived ? ' (archivé)' : ''),
    h('div', { class: 'card' },
      h('p', {}, c.phone ? h('a', { href: `tel:${c.phone.replace(/[^\d+]/g, '')}`, id: 'c-phone-link' }, c.phone) : 'Pas de téléphone'),
      c.address ? h('p', {}, c.address) : null,
      c.birthDate ? h('p', { class: 'muted' }, `Né(e) le ${fmtDate(c.birthDate)}`) : null,
      h('p', { class: 'muted small' }, `Client depuis le ${new Date(c.createdAt).toLocaleDateString('fr-FR')}`),
      h('div', { class: 'row wrap' },
        h('a', { class: 'btn primary', href: `#/sales/new/custom?customer=${c.id}`, id: 'c-new-order' }, '+ Commande'),
        h('a', { class: 'btn', href: `#/clients/edit/${c.id}`, id: 'c-edit' }, 'Modifier'))),
    h('div', { class: 'card', id: 'gl-card' }, h('h3', {}, 'Références de lunettes'),
      glasses.length ? glasses.map(glRow) : h('p', { class: 'muted' }, 'Aucune référence enregistrée.'),
      h('a', { class: 'btn', href: `#/clients/${c.id}/glasses/new`, id: 'gl-new' }, '+ Ajouter une référence')),
    h('div', { class: 'card', id: 'c-orders' }, h('h3', {}, 'Commandes'),
      orders.length ? orders.map((o) => h('a', { class: 'list-row link-row', href: `#/sales/${o.id}`, 'data-order': o.id },
        h('span', { class: 'grow' }, h('b', {}, o.number), ` · ${orderDescription(o)}`, h('br'), h('small', { class: 'muted' }, fmtDate(o.date))),
        h('span', { class: `badge order-${o.status}` }, STATUS_LABELS[o.status] || o.status)))
        : h('p', { class: 'muted' }, 'Aucune commande pour l’instant.')),
    h('div', { class: 'card' },
      h('button', {
        class: 'btn', id: 'c-archive', onclick: safe(async () => {
          if (!c.archived && !(await confirmDialog({ title: 'Archiver ce client ?', message: 'Il sera caché des listes. Ses commandes et ses références de lunettes sont conservées. Vous pourrez le réactiver.', okText: 'Archiver' }))) return;
          await shop.setCustomerArchived(c.id, !c.archived);
          toast(c.archived ? 'Client réactivé' : 'Client archivé');
          go(`#/clients/${c.id}`);
        }),
      }, c.archived ? 'Réactiver ce client' : 'Archiver ce client')));
}

/** Ajouter ou corriger une référence de lunettes : marque (liste) + texte libre, date, remarque, commande liée. */
export async function glassesFormView(customerId, glassesId) {
  const data = await shop.getCustomer(customerId);
  if (!data) return h('section', {}, h('h1', {}, 'Client introuvable'));
  const cur = glassesId ? data.glasses.find((g) => g.id === glassesId) : null;
  if (glassesId && !cur) return h('section', {}, h('h1', {}, 'Référence introuvable'), h('a', { class: 'btn', href: `#/clients/${customerId}` }, 'Retour au client'));
  const brands = (await store.listBrands()).filter((b) => !b.archived || b.id === cur?.brandId).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  const brand = h('select', { id: 'gl-brand' }, h('option', { value: '' }, '— Sans marque / autre —'),
    brands.map((b) => h('option', { value: b.id, selected: b.id === cur?.brandId }, b.name)));
  const ref = h('input', { type: 'text', id: 'gl-ref', maxlength: 250, value: cur?.ref || '', placeholder: 'ex. RB5154 2000 51□21 noir', autocomplete: 'off' });
  const date = h('input', { type: 'date', id: 'gl-date', value: cur?.date || today() });
  const note = h('input', { type: 'text', id: 'gl-note', maxlength: 800, value: cur?.note || '', placeholder: 'ex. verres progressifs, monture choisie' });
  const order = h('select', { id: 'gl-order' }, h('option', { value: '' }, '— Aucune —'),
    data.orders.map((o) => h('option', { value: o.id, selected: o.id === cur?.orderId }, `${o.number} · ${fmtDate(o.date)} · ${orderDescription(o).slice(0, 40)}`)));
  const back = `#/clients/${customerId}`;
  return h('section', {},
    h('a', { class: 'back', href: back }, `‹ ${data.customer.name}`),
    h('h1', {}, cur ? 'Corriger la référence' : 'Nouvelle référence de lunettes'),
    h('form', {
      class: 'card', novalidate: true, onsubmit: safe(async (e) => {
        e.preventDefault();
        const d = { brandId: brand.value || null, ref: ref.value, date: date.value, note: note.value, orderId: order.value || null };
        if (cur) await shop.updateGlasses(cur.id, d); else await shop.addGlasses(customerId, d);
        toast('Référence enregistrée');
        go(back);
      }),
    }, field('Marque', brand), field('Référence (modèle, couleur, taille) *', ref), field('Date', date), field('Remarque (facultatif)', note),
    field('Commande liée (facultatif)', order, data.orders.length ? null : 'Ce client n’a pas encore de commande.'),
    h('button', { class: 'btn primary', type: 'submit', id: 'gl-save' }, 'Enregistrer')),
    cur ? h('div', { class: 'card' }, h('button', {
      class: 'btn danger-text', id: 'gl-delete', onclick: safe(async () => {
        if (!(await confirmDialog({ title: 'Supprimer cette référence ?', message: `« ${[cur.brand, cur.ref].filter(Boolean).join(' · ')} » sera supprimée sur tous les appareils du magasin.`, okText: 'Supprimer', danger: true }))) return;
        await shop.deleteGlasses(cur.id);
        toast('Référence supprimée');
        go(back);
      }),
    }, 'Supprimer cette référence')) : null);
}
