// Counting workflow: location dashboard and the location (zone) counting screen.
import * as store from './store.js';
import { statusMap, progressCounts, locationTotals } from './calc.js';
import { h, fill, fmt, fmtDate, safe, toast, confirmDialog, promptDialog, progressBar, badge, STATUS_LABEL, state, noSession } from './ui.js';

// Remembered between entries and locations so repeated counting is fast.
const last = { brandId: '', target: '', type: '' };

export async function countView() {
  const ses = await store.getOpenSession();
  if (!ses) return noSession();
  const data = await store.getSessionData(ses.id);
  const st = statusMap(ses, data.progress);
  const c = progressCounts(ses, data.progress);
  const live = locationTotals(data.entries);

  const groups = new Map();
  for (const id of ses.locationIds) {
    const loc = data.locations.get(id);
    if (!loc) continue;
    if (!groups.has(loc.group)) groups.set(loc.group, []);
    groups.get(loc.group).push(loc);
  }

  return h('section', {},
    h('h1', {}, 'Emplacements'),
    h('p', { class: 'muted' }, `${ses.title} · ${fmtDate(ses.date)}`),
    h('div', { class: 'card' },
      h('div', { class: 'stats' },
        h('div', { class: 'stat ok' }, h('b', {}, fmt(c.completed)), h('span', {}, 'Terminés')),
        h('div', { class: 'stat warn' }, h('b', {}, fmt(c.in_progress)), h('span', {}, 'En cours')),
        h('div', { class: 'stat' }, h('b', {}, fmt(c.pending)), h('span', {}, 'En attente'))),
      progressBar(c.completed, c.total),
      h('p', { class: 'muted center' }, `${c.completed} sur ${c.total} emplacements terminés · ${c.total - c.completed} restant(s)`)),
    [...groups].map(([group, locs]) => h('div', { class: 'group' },
      h('h2', {}, group),
      h('div', { class: 'tiles' }, locs.map((l) => {
        const s = st.get(l.id);
        return h('a', { class: `tile ${s}`, href: `#/count/${l.id}`, 'data-code': l.code },
          h('b', {}, l.code),
          h('span', {}, s === 'pending' ? STATUS_LABEL[s] : `${fmt(live.get(l.id) || 0)} pcs`),
          h('small', {}, s === 'pending' ? '' : STATUS_LABEL[s]));
      }))),
    ));
}

export async function locationView(locationId) {
  const ses = await store.getOpenSession();
  if (!ses) return noSession();
  const loc = await store.getLocation(locationId);
  if (!loc || !ses.locationIds.includes(locationId)) {
    return h('section', {}, h('h1', {}, 'Emplacement introuvable'), h('a', { class: 'btn', href: '#/count' }, 'Retour aux emplacements'));
  }
  const allBrands = await store.listBrands();
  const brandName = (id) => allBrands.find((b) => b.id === id)?.name ?? '(marque inconnue)';
  const { targets, types } = state.settings;

  let entries = [], status = 'pending', editing = null;

  // ---- entry form (built once, so typed values survive list refreshes)
  const brandSelect = h('select', { id: 'brand', 'aria-label': 'Marque' });
  function fillBrands(selectId) {
    const active = allBrands.filter((b) => !b.archived);
    fill(brandSelect, 
      h('option', { value: '' }, active.length ? 'Choisir une marque…' : 'Aucune marque — ajoutez-en une'),
      active.map((b) => h('option', { value: b.id }, b.name)));
    brandSelect.value = active.some((b) => b.id === selectId) ? selectId : '';
  }
  fillBrands(last.brandId);

  const segment = (name, values, current) => h('div', { class: 'segment', role: 'radiogroup', 'aria-label': name },
    values.map((v) => h('label', {},
      h('input', { type: 'radio', name, value: v, checked: v === current }), h('span', {}, v))));
  const targetSeg = segment('target', targets, last.target);
  const typeSeg = segment('type', types, last.type);
  const picked = (seg) => seg.querySelector('input:checked')?.value || '';
  const setPicked = (seg, v) => seg.querySelectorAll('input').forEach((i) => { i.checked = i.value === v; });

  const qty = h('input', { id: 'qty', type: 'text', inputmode: 'numeric', pattern: '[0-9]*', autocomplete: 'off', placeholder: '0', 'aria-label': 'Quantité' });
  const step = (d) => { const n = store.parseQty(qty.value) ?? 0; qty.value = String(Math.max(0, n + d)); };
  const submitBtn = h('button', { type: 'submit', class: 'btn primary big' }, 'Ajouter la ligne');
  const cancelEditBtn = h('button', { type: 'button', class: 'btn', hidden: true, onclick: () => stopEdit() }, 'Annuler la modification');
  const formTitle = h('h3', {}, 'Ajouter une ligne');

  const newBrandBtn = h('button', {
    type: 'button', class: 'btn small', onclick: safe(async () => {
      const name = await promptDialog({ title: 'Nouvelle marque', label: 'Nom de la marque', okText: 'Ajouter' });
      if (name == null) return;
      const b = await store.addBrand(name);
      allBrands.push(b);
      allBrands.sort((a, c) => a.name.localeCompare(c.name, undefined, { sensitivity: 'base' }));
      fillBrands(b.id);
      toast(`Marque « ${b.name} » ajoutée`);
    }),
  }, '+ Nouvelle marque');

  const form = h('form', { class: 'card entry-form', novalidate: true, onsubmit: safe(submit) },
    formTitle,
    h('label', { class: 'field' }, h('span', {}, 'Marque'), h('div', { class: 'row' }, brandSelect, newBrandBtn)),
    h('div', { class: 'field' }, h('span', {}, 'Cible'), targetSeg),
    h('div', { class: 'field' }, h('span', {}, 'Type'), typeSeg),
    h('div', { class: 'field' }, h('span', {}, 'Quantité'),
      h('div', { class: 'qty' },
        h('button', { type: 'button', class: 'btn step', 'aria-label': 'Moins un', onclick: () => step(-1) }, '−'),
        qty,
        h('button', { type: 'button', class: 'btn step', 'aria-label': 'Plus un', onclick: () => step(1) }, '+'))),
    h('div', { class: 'row' }, submitBtn, cancelEditBtn));

  function readForm() {
    const d = { brandId: brandSelect.value, target: picked(targetSeg), type: picked(typeSeg), qty: store.parseQty(qty.value) };
    if (!d.brandId) throw new store.UserError('Choisissez une marque.');
    if (!d.target) throw new store.UserError('Choisissez une cible (Homme, Femme…).');
    if (!d.type) throw new store.UserError('Choisissez un type (Médical ou Solaire).');
    if (d.qty === null) throw new store.UserError('La quantité doit être un nombre entier (0 ou plus), sans lettres, décimales ni signe moins.');
    return d;
  }

  async function submit(e) {
    e.preventDefault();
    const d = readForm();
    const label = `${brandName(d.brandId)} · ${d.target} · ${d.type}`;
    try {
      if (editing) await store.updateEntry(editing.id, d);
      else await store.addEntry({ sessionId: ses.id, locationId, ...d });
    } catch (err) {
      if (!(err instanceof store.DuplicateEntryError)) throw err;
      const ex = err.existing;
      const ok = await confirmDialog({
        title: 'Déjà compté ici',
        message: [`${label} a déjà ${fmt(ex.qty)} dans ${loc.code}.`,
          `Ajouter ${fmt(d.qty)} ? La ligne passera à ${fmt(ex.qty + d.qty)}.`],
        okText: 'Ajouter à la ligne existante',
      });
      if (!ok) return;
      if (editing) await store.updateEntry(editing.id, d, { merge: true });
      else await store.addEntry({ sessionId: ses.id, locationId, ...d }, { merge: true });
    }
    Object.assign(last, { brandId: d.brandId, target: d.target, type: d.type });
    toast(editing ? 'Ligne modifiée' : `Enregistré : ${label} = ${fmt(d.qty)}`);
    stopEdit();
    await load();
  }

  function startEdit(en) {
    editing = en;
    fillBrands(en.brandId);
    setPicked(targetSeg, en.target);
    setPicked(typeSeg, en.type);
    qty.value = String(en.qty);
    formTitle.textContent = 'Modifier la ligne';
    submitBtn.textContent = 'Enregistrer';
    cancelEditBtn.hidden = false;
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function stopEdit() {
    editing = null;
    qty.value = '';
    formTitle.textContent = 'Ajouter une ligne';
    submitBtn.textContent = 'Ajouter la ligne';
    cancelEditBtn.hidden = true;
  }

  // ---- dynamic parts
  const head = h('div', {});
  const list = h('div', { class: 'card' });
  const actions = h('div', { class: 'finish-bar' });

  function draw() {
    const total = entries.reduce((a, e) => a + e.qty, 0);
    const done = status === 'completed';
    fill(head, 
      h('div', { class: 'row between' }, h('h1', {}, loc.code), badge(status)),
      h('p', { class: 'muted' }, `${loc.group}${loc.capacity != null ? ` · capacité estimée ${loc.capacity} positions` : ''}`),
      h('div', { class: 'big-total' }, h('span', {}, 'Total de l’emplacement'), h('b', { id: 'loc-total' }, fmt(total)), h('span', {}, 'lunettes')));
    fill(list, 
      h('h3', {}, `Lignes (${entries.length})`),
      entries.length
        ? h('div', { class: 'table-wrap' }, h('table', { class: 'table entries' },
          h('thead', {}, h('tr', {}, h('th', {}, 'Marque'), h('th', {}, 'Cible'), h('th', {}, 'Type'), h('th', { class: 'num' }, 'Qté'), done ? null : h('th', {}, ''))),
          h('tbody', {}, entries.map((en) => h('tr', { class: editing?.id === en.id ? 'editing' : '' },
            h('td', {}, brandName(en.brandId)), h('td', {}, en.target), h('td', {}, en.type),
            h('td', { class: 'num' }, fmt(en.qty)),
            done ? null : h('td', { class: 'acts' },
              h('button', { class: 'btn small icon', 'aria-label': 'Modifier', title: 'Modifier', onclick: () => startEdit(en) }, '✎'),
              h('button', {
                class: 'btn small icon danger-text', 'aria-label': 'Supprimer', title: 'Supprimer', onclick: safe(async () => {
                  const ok = await confirmDialog({ title: 'Supprimer la ligne ?', message: `${brandName(en.brandId)} · ${en.target} · ${en.type} · ${fmt(en.qty)}`, okText: 'Supprimer', danger: true });
                  if (!ok) return;
                  await store.deleteEntry(en.id);
                  if (editing?.id === en.id) stopEdit();
                  toast('Ligne supprimée');
                  await load();
                }),
              }, '✕'))))),
          h('tfoot', {}, h('tr', {}, h('td', { colspan: 3 }, 'Total'), h('td', { class: 'num' }, fmt(total)), done ? null : h('td', {})))))
        : h('p', { class: 'muted' }, done ? 'Terminé avec zéro lunette.' : 'Aucune ligne pour l’instant.'));
    form.hidden = done;
    fill(actions, done
      ? h('button', { class: 'btn big', onclick: safe(reopen) }, 'Rouvrir pour corriger')
      : h('button', { class: 'btn ok big', id: 'finish', onclick: safe(finish) }, 'Terminer et enregistrer la zone'));
  }

  async function load() {
    ({ entries, status } = await store.getLocationData(ses.id, locationId));
    draw();
  }

  async function finish() {
    if (editing || qty.value.trim() !== '') {
      const ok = await confirmDialog({
        title: 'Ligne non ajoutée',
        message: 'Vous avez saisi une quantité qui n’a pas été ajoutée à la liste. Terminer quand même ? La valeur saisie sera perdue.',
        okText: 'Terminer quand même', danger: true,
      });
      if (!ok) return;
      stopEdit();
    }
    if (!entries.length) {
      const ok = await confirmDialog({
        title: `${loc.code} est vide`,
        message: `Confirmez que ${loc.code} contient zéro lunette. Il sera marqué comme terminé.`,
        okText: 'Oui, zéro lunette',
      });
      if (!ok) return;
    }
    await store.finishLocation(ses.id, locationId);
    const total = entries.reduce((a, e) => a + e.qty, 0);
    toast(`${loc.code} terminé — ${fmt(total)} lunettes enregistrées`);
    location.hash = '#/count';
  }

  async function reopen() {
    const ok = await confirmDialog({
      title: `Rouvrir ${loc.code} ?`,
      message: `${loc.code} sera retiré des totaux confirmés jusqu’à ce que vous appuyiez à nouveau sur « Terminer et enregistrer la zone ».`,
      okText: 'Rouvrir',
    });
    if (!ok) return;
    await store.reopenLocation(ses.id, locationId);
    toast(`${loc.code} rouvert`);
    await load();
  }

  await load();
  return h('section', { class: 'location' },
    h('a', { class: 'back', href: '#/count' }, '‹ Tous les emplacements'),
    head, list, form, actions);
}
