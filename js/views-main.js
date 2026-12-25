// Home, new inventory, history and calculator screens.
import * as store from './store.js';
import * as shop from './shop.js';
import { reopenProblem } from './inventory-stock.js';
import { summarize, statusMap } from './calc.js';
import {
  fill,
  h, fmt, fmtDate, today, safe, toast, confirmDialog, progressBar, badge, breakdownTable, state, noSession, go,
} from './ui.js';
import { exportButtons, backupReminder, exportCalcResult } from './views-data.js';
import { currentLayout, checkLayout, layoutCount, describeLayout, ZONE_RE, SECTION_RE } from './layout.js';

const brandLabel = (data) => (id) => data.brands.get(id)?.name ?? '(marque inconnue)';
const locLabel = (data) => (id) => data.locations.get(id)?.code ?? '(emplacement supprimé)';

/** La clôture se fait sur l'écran de comparaison (Compté / En stock), qui met aussi le stock à jour. */
async function closeInventory(ses, next) {
  go(`#/close/${ses.id}${next ? `?next=${next}` : ''}`);
  return false;
}

// ---------------------------------------------------------------- home
export async function homeView() {
  const ses = await store.getOpenSession();
  const shop = state.settings.shopName;
  const header = h('div', {}, h('h1', {}, shop || 'OptiStock'), h('p', { class: 'muted' }, 'Inventaire'));
  if (!ses) {
    const past = (await store.listSessions())[0];
    return h('section', {}, header, await backupReminder(),
      h('div', { class: 'card' },
        h('h2', {}, 'Aucun inventaire en cours'),
        h('p', {}, 'Démarrez un nouvel inventaire quand vous êtes prêt à compter.'),
        h('a', { class: 'btn primary big', href: '#/new' }, 'Nouvel inventaire')),
      past ? h('div', { class: 'card' }, h('h3', {}, 'Dernier inventaire'),
        h('p', {}, `${past.title} · ${fmtDate(past.date)}`),
        h('a', { class: 'btn', href: `#/history/${past.id}` }, 'Voir le rapport')) : null);
  }
  const data = await store.getSessionData(ses.id);
  const r = summarize(data);
  const left = r.locationsTotal - r.locationsCompleted;
  const openCount = (await store.listSessions()).filter((s) => s.status === 'open').length;
  return h('section', {}, header, await backupReminder(),
    openCount > 1 ? h('div', { class: 'card warn', id: 'two-open' }, h('h3', {}, 'Plusieurs inventaires en cours'),
      h('p', { class: 'small' }, `${openCount} inventaires sont en cours (démarrés sur deux appareils sans Internet). Ouvrez l’Historique et clôturez celui qui ne sert pas.`)) : null,
    h('div', { class: 'card current' },
      h('div', { class: 'row between' }, h('h2', {}, ses.title), h('span', { class: 'badge in_progress' }, 'En cours')),
      h('p', { class: 'muted' }, fmtDate(ses.date)),
      progressBar(r.locationsCompleted, r.locationsTotal),
      h('p', {}, h('b', {}, `${r.locationsCompleted} sur ${r.locationsTotal}`), ' emplacements terminés · ', h('b', {}, String(left)), ' restant(s)'),
      h('div', { class: 'big-total' }, h('span', {}, 'Total confirmé'), h('b', { id: 'home-total' }, fmt(r.total)), h('span', {}, 'lunettes dans les emplacements terminés')),
      h('div', { class: 'stats' }, state.settings.types.map((t) =>
        h('div', { class: 'stat' }, h('b', {}, fmt(r.byType.get(t) || 0)), h('span', {}, t)))),
      h('div', { class: 'row wrap' },
        h('a', { class: 'btn primary big', href: '#/count' }, 'Continuer le comptage'),
        h('a', { class: 'btn big', href: '#/calc' }, 'Calculatrice'))),
    h('div', { class: 'card' },
      h('h3', {}, 'Terminer l’inventaire'),
      h('p', { class: 'muted' }, 'Quand tous les emplacements sont comptés, clôturez l’inventaire pour le conserver dans l’Historique.'),
      h('button', {
        class: 'btn', onclick: safe(async () => { if (await closeInventory(ses)) go(`#/history/${ses.id}`); }),
      }, 'Clôturer l’inventaire')));
}

// ---------------------------------------------------------------- new inventory
export async function newView() {
  const open = await store.getOpenSession();
  const title = h('input', { type: 'text', id: 'ses-title', placeholder: 'ex. Inventaire de fin d’année' });
  const date = h('input', { type: 'date', id: 'ses-date', value: today() });
  const locs = await store.listLocations();
  const lay = currentLayout(locs);
  const customs = locs.filter((l) => !l.archived && !ZONE_RE.test(l.code) && !SECTION_RE.test(l.code));
  const numInput = (id, value) => h('input', { type: 'text', inputmode: 'numeric', pattern: '[0-9]*', id, value: String(value), autocomplete: 'off', class: 'num-input' });
  const zones = numInput('lay-zones', lay.zones);
  const drawers = numInput('lay-drawers', lay.drawers);
  const sections = numInput('lay-sections', lay.sections);
  const preview = h('p', { id: 'lay-preview', class: 'muted' });
  const readLayout = () => {
    const v = (el) => (/^\d+$/.test(el.value.trim()) ? Number(el.value.trim()) : NaN);
    return { zones: v(zones), drawers: v(drawers), sections: v(sections) };
  };
  const updatePreview = () => {
    const l = readLayout();
    const err = checkLayout(l);
    if (err) { fill(preview, h('span', { class: 'error-text' }, err)); return; }
    const total = layoutCount(l) + customs.length;
    fill(preview, h('b', {}, `${total} emplacement(s) à compter`), ` : ${describeLayout(l)}`,
      customs.length ? ` + ${customs.length} autre(s) (${customs.map((c) => c.code).join(', ')})` : '', '.');
  };
  for (const el of [zones, drawers, sections]) el.addEventListener('input', updatePreview);
  updatePreview();

  const form = h('form', {
    class: 'card', novalidate: true, onsubmit: safe(async (e) => {
      e.preventDefault();
      const layout = readLayout();
      const err = checkLayout(layout);
      if (err) throw new store.UserError(err);
      if (layoutCount(layout) + customs.length === 0) throw new store.UserError('Il faut au moins un emplacement à compter.');
      const cur = await store.getOpenSession();
      if (cur) { toast('Clôturez d’abord l’inventaire en cours.'); await closeInventory(cur, 'new'); return; }
      await store.applyLayout(layout);
      const ses = await store.startSession({ title: title.value, date: date.value });
      toast(`Inventaire « ${ses.title} » démarré`);
      go('#/count');
    }),
  },
  h('label', { class: 'field' }, h('span', {}, 'Titre (facultatif)'), title),
  h('label', { class: 'field' }, h('span', {}, 'Date'), date),
  h('h3', {}, 'Emplacements à compter'),
  h('div', { class: 'layout-grid' },
    h('label', { class: 'field' }, h('span', {}, 'Zones d’exposition (E)'), zones),
    h('label', { class: 'field' }, h('span', {}, 'Tiroirs (D)'), drawers),
    h('label', { class: 'field' }, h('span', {}, 'Sections par tiroir (S)'), sections)),
  preview,
  h('p', { class: 'muted small' }, 'Les inventaires précédents restent intacts dans l’Historique. Capacités et emplacements spéciaux : Paramètres › Emplacements.'),
  h('button', { type: 'submit', class: 'btn primary big' }, 'Démarrer l’inventaire'));

  let warn = null;
  if (open) {
    const r = summarize(await store.getSessionData(open.id));
    warn = h('div', { class: 'card warn-card' },
      h('h3', {}, 'Un inventaire est déjà en cours'),
      h('p', {}, `« ${open.title} » — ${r.locationsCompleted} sur ${r.locationsTotal} emplacements terminés.`),
      h('p', {}, 'Pour en démarrer un nouveau, clôturez d’abord celui-ci : vous verrez la comparaison avec le stock, puis vous reviendrez ici. Il reste dans l’Historique.'),
      h('div', { class: 'row wrap' },
        h('a', { class: 'btn primary', href: '#/count' }, 'Continuer l’inventaire en cours'),
        h('a', { class: 'btn', id: 'new-close-first', href: `#/close/${open.id}?next=new` }, 'Clôturer l’inventaire en cours')));
    return h('section', {}, h('h1', {}, 'Nouvel inventaire'), warn);
  }
  return h('section', {}, h('h1', {}, 'Nouvel inventaire'), form);
}

// ---------------------------------------------------------------- history
export async function historyView() {
  const list = await store.listSessions();
  if (!list.length) return h('section', {}, h('h1', {}, 'Historique'), h('p', { class: 'muted' }, 'Aucun inventaire pour l’instant.'));
  const rows = [];
  for (const ses of list) {
    const r = summarize(await store.getSessionData(ses.id));
    const complete = r.locationsCompleted === r.locationsTotal;
    rows.push(h('a', { class: 'card session-row', href: `#/history/${ses.id}` },
      h('div', { class: 'row between' }, h('b', {}, ses.title),
        ses.status === 'open' ? h('span', { class: 'badge in_progress' }, 'En cours')
          : h('span', { class: `badge ${complete ? 'completed' : 'incomplete'}` }, complete ? 'Clôturé' : 'Clôturé · incomplet')),
      h('div', { class: 'row between muted' }, h('span', {}, fmtDate(ses.date)),
        h('span', {}, `${fmt(r.total)} lunettes · ${r.locationsCompleted}/${r.locationsTotal} emplacements`))));
  }
  return h('section', {}, h('h1', {}, 'Historique et rapports'), rows);
}

export async function sessionView(id) {
  const data = await store.getSessionData(id);
  if (!data) return h('section', {}, h('h1', {}, 'Inventaire introuvable'));
  const { session: ses } = data;
  const r = summarize(data);
  const st = statusMap(ses, data.progress);
  const notDone = ses.locationIds.filter((l) => st.get(l) !== 'completed');
  return h('section', {},
    h('a', { class: 'back', href: '#/history' }, '‹ Historique'),
    h('h1', {}, ses.title),
    h('p', { class: 'muted' }, `${fmtDate(ses.date)} · ${ses.status === 'open' ? (ses.reopens?.length ? 'Inventaire ROUVERT, en cours' : 'Inventaire EN COURS') : 'Inventaire clôturé (lecture seule)'}`),
    datesLine(ses),
    ses.status === 'closed' ? reopenCard(ses, await store.listSessions()) : null,
    notDone.length ? h('div', { class: 'card warn-card' },
      h('b', {}, `Incomplet : ${notDone.length} emplacement(s) non terminé(s) — non inclus dans les totaux.`)) : null,
    h('div', { class: 'card' },
      h('div', { class: 'big-total' }, h('span', {}, 'Total confirmé'), h('b', {}, fmt(r.total)), h('span', {}, 'lunettes')),
      h('p', { class: 'muted center' }, `${r.locationsCompleted} sur ${r.locationsTotal} emplacements terminés`)),
    breakdownTable('Par type', r.byType, (k) => k, { total: r.total }),
    breakdownTable('Par cible', r.byTarget, (k) => k, { total: r.total }),
    breakdownTable('Par marque', r.byBrand, brandLabel(data), { total: r.total }),
    breakdownTable('Par emplacement (terminés)', r.byLocation, locLabel(data)),
    notDone.length ? h('div', { class: 'card' }, h('h3', {}, 'Non terminés'),
      h('ul', { class: 'plain' }, notDone.map((l) => h('li', {}, `${locLabel(data)(l)} — `, badge(st.get(l)))))) : null,
    exportButtons(ses.id),
    ses.status === 'open' ? h('div', { class: 'card' }, h('button', {
      class: 'btn', id: 'close-session', onclick: safe(async () => { if (await closeInventory(ses)) go('#/history'); }),
    }, 'Clôturer cet inventaire')) : null);
}

const when = (t) => new Date(t).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
/** Dates : première clôture (conservée), réouvertures, dernière clôture. */
function datesLine(ses) {
  const parts = [];
  if (ses.closedAt) parts.push(`Clôturé le ${when(ses.closedAt)}`);
  for (const t of ses.reopens || []) parts.push(`rouvert le ${when(t)}`);
  if (ses.reopens?.length && ses.lastClosedAt && ses.lastClosedAt > ses.reopens[ses.reopens.length - 1]) parts.push(`clôturé de nouveau le ${when(ses.lastClosedAt)}`);
  return parts.length ? h('p', { class: 'small muted', id: 'ses-dates' }, parts.join(' · ')) : null;
}

/** « Rouvrir l'inventaire » : seulement le plus récent, sans inventaire en cours ni plus récent. */
function reopenCard(ses, sessions) {
  const problem = reopenProblem(sessions, ses.id);
  if (problem) return h('p', { class: 'small muted', id: 'reopen-why' }, `Rouvrir : impossible. ${problem}`);
  return h('div', { class: 'card', id: 'reopen-card' },
    h('h3', {}, 'Corriger cet inventaire'),
    h('p', { class: 'small' }, 'Vous pouvez le rouvrir pour ajouter, corriger ou supprimer des lignes, puis le clôturer de nouveau.'),
    h('button', {
      class: 'btn', id: 'reopen-session', onclick: safe(async () => {
        const ok = await confirmDialog({
          title: 'Rouvrir cet inventaire ?',
          message: [
            `« ${ses.title} » repassera « en cours ». Toutes ses lignes sont conservées.`,
            'Le stock ne change pas maintenant : à la nouvelle clôture, seule la différence de comptage sera appliquée. Les ventes faites entre-temps restent comptées.',
            'Une fois un nouvel inventaire démarré, celui-ci ne pourra plus être rouvert.',
          ],
          okText: 'Rouvrir l’inventaire',
        });
        if (!ok) return;
        await shop.reopenInventory(ses.id);
        toast('Inventaire rouvert');
        go('#/count');
      }),
    }, 'Rouvrir l’inventaire'));
}

// ---------------------------------------------------------------- calculator
export async function calcView() {
  const sessions = await store.listSessions();
  if (!sessions.length) return noSession();
  const sesSelect = h('select', { id: 'calc-session' }, sessions.map((s) =>
    h('option', { value: s.id }, `${s.status === 'open' ? 'EN COURS — ' : 'Historique — '}${s.title} (${fmtDate(s.date)})`)));
  const brandSel = h('select', { id: 'f-brand' });
  const targetSel = h('select', { id: 'f-target' });
  const typeSel = h('select', { id: 'f-type' });
  const out = h('div', {});
  let data;

  const opts = (sel, values, label) => {
    const keep = sel.value;
    fill(sel, h('option', { value: 'all' }, `${label}`), values.map(([v, t]) => h('option', { value: v }, t)));
    sel.value = values.some(([v]) => v === keep) ? keep : 'all';
  };

  async function loadSession() {
    data = await store.getSessionData(sesSelect.value);
    const usedBrands = new Set(data.entries.map((e) => e.brandId));
    const brands = [...data.brands.values()].filter((b) => !b.archived || usedBrands.has(b.id))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    const uniq = (field, defaults) => [...new Set([...defaults, ...data.entries.map((e) => e[field])])];
    opts(brandSel, brands.map((b) => [b.id, b.name]), 'Toutes les marques');
    opts(targetSel, uniq('target', state.settings.targets).map((v) => [v, v]), 'Toutes les cibles');
    opts(typeSel, uniq('type', state.settings.types).map((v) => [v, v]), 'Tous les types');
    compute();
  }

  function compute() {
    const filter = { brandId: brandSel.value, target: targetSel.value, type: typeSel.value };
    const r = summarize({ ...data, filter });
    const pending = r.locationsTotal - r.locationsCompleted;
    const desc = [
      brandSel.value === 'all' ? 'Toutes les marques' : brandSel.selectedOptions[0].textContent,
      targetSel.value === 'all' ? 'Toutes les cibles' : targetSel.value,
      typeSel.value === 'all' ? 'Tous les types' : typeSel.value].join(' · ');
    fill(out, 
      h('div', { class: 'card result' },
        h('p', { class: 'muted center' }, desc),
        h('div', { class: 'big-total' }, h('b', { id: 'calc-total' }, fmt(r.total)), h('span', {}, 'lunettes')),
        h('p', { class: 'center', id: 'calc-basis' },
          `Calculé sur ${r.locationsCompleted} emplacement(s) terminé(s) sur ${r.locationsTotal}`,
          pending ? ` — ${pending} non terminé(s), non inclus` : ''),
        r.byLocation.size ? h('p', { class: 'muted center' }, `Présent dans ${r.byLocation.size} emplacement(s)`) : null),
      typeSel.value === 'all' ? breakdownTable('Par type', r.byType, (k) => k, { total: r.total }) : null,
      targetSel.value === 'all' ? breakdownTable('Par cible', r.byTarget, (k) => k, { total: r.total }) : null,
      brandSel.value === 'all' ? breakdownTable('Par marque', r.byBrand, brandLabel(data), { total: r.total }) : null,
      breakdownTable('Par emplacement', r.byLocation, locLabel(data)));
  }

  const exportCard = h('div', { class: 'card' },
      h('h3', {}, 'Enregistrer ce résultat'),
      h('p', { class: 'muted small' }, 'Fichier Excel avec les filtres, le total, toutes les répartitions, les lignes détaillées et les emplacements non inclus.'),
      h('button', {
        class: 'btn primary big', id: 'calc-export', type: 'button',
        onclick: safe(() => exportCalcResult(sesSelect.value, { brandId: brandSel.value, target: targetSel.value, type: typeSel.value })),
      }, 'Exporter en Excel (.xlsx)'));

  sesSelect.addEventListener('change', safe(loadSession));
  for (const s of [brandSel, targetSel, typeSel]) s.addEventListener('change', compute);
  await loadSession();

  return h('section', {},
    h('h1', {}, 'Calculatrice'),
    h('div', { class: 'card filters' },
      sessions.length > 1 ? h('label', { class: 'field' }, h('span', {}, 'Inventaire'), sesSelect) : null,
      h('label', { class: 'field' }, h('span', {}, 'Marque'), brandSel),
      h('label', { class: 'field' }, h('span', {}, 'Cible'), targetSel),
      h('label', { class: 'field' }, h('span', {}, 'Type'), typeSel),
      h('div', { class: 'row wrap' },
        h('button', {
          class: 'btn small', type: 'button',
          onclick: () => { for (const s of [brandSel, targetSel, typeSel]) s.value = 'all'; compute(); },
        }, 'Réinitialiser les filtres'))),
    exportCard,
    out);
}
