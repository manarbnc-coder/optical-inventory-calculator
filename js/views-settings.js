// Paramètres : magasin, marques, emplacements, classifications ; assistant de première utilisation.
import * as store from './store.js';
import { parseBrandList, decodeText } from './csv.js';
import { readFirstColumn } from './xlsx.js';
import { backupSection } from './views-data.js';
import { APP_VERSION } from './version.js';
import { cloudEnabled } from './cloud.js';
import { getAccount } from './sync.js';
import { isPrescriptionDevice, setPrescriptionDevice } from './shop.js';
import { FULL_SHOP } from './features.js';
import { h, fill, fmt, safe, toast, confirmDialog, promptDialog, state, go } from './ui.js';

async function refreshSettings() { state.settings = await store.getSettings(); }

/** Montre un aperçu puis importe une liste de noms de marques (les doublons sont ignorés). */
async function importBrandNames(names) {
  if (!names.length) throw new store.UserError('Aucun nom de marque trouvé.');
  const tooLong = names.filter((n) => store.cleanName(n).length > store.MAX_NAME);
  names = names.filter((n) => store.cleanName(n).length <= store.MAX_NAME);
  const existing = new Set((await store.listBrands()).map((b) => store.nameKey(b.name)));
  const seen = new Set();
  const fresh = [], dups = [];
  for (const n of names) {
    const k = store.nameKey(n);
    if (!k) continue;
    if (existing.has(k) || seen.has(k)) dups.push(n); else { fresh.push(n); seen.add(k); }
  }
  if (!fresh.length) throw new store.UserError(`Les ${dups.length} marque(s) existent déjà. Rien à importer.`);
  const ok = await confirmDialog({
    title: 'Importer des marques',
    message: [
      `${fresh.length} nouvelle(s) marque(s) : ${fresh.slice(0, 12).join(', ')}${fresh.length > 12 ? '…' : ''}`,
      dups.length ? `${dups.length} doublon(s) ignoré(s) : ${dups.slice(0, 8).join(', ')}${dups.length > 8 ? '…' : ''}` : 'Aucun doublon.',
      tooLong.length ? `${tooLong.length} nom(s) trop long(s) ignoré(s) (plus de ${store.MAX_NAME} caractères).` : null,
    ].filter(Boolean),
    okText: `Importer ${fresh.length}`,
  });
  if (!ok) return 0;
  const { added } = await store.addBrands(fresh);
  toast(`${added.length} marque(s) importée(s)`);
  return added.length;
}

function brandImportControls(onDone) {
  const area = h('textarea', { rows: 4, placeholder: 'Collez une marque par ligne\nRay-Ban\nDior\nGucci' });
  const file = h('input', {
    type: 'file', accept: '.csv,.txt,.xlsx,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', onchange: safe(async () => {
      const f = file.files[0];
      file.value = '';
      if (!f) return;
      if (f.size > 5_000_000) throw new store.UserError('Fichier trop volumineux pour une liste de marques.');
      if (/\.xls$/i.test(f.name)) throw new store.UserError('Ancien format Excel (.xls) non pris en charge. Enregistrez le fichier en .xlsx ou .csv.');
      const bytes = new Uint8Array(await f.arrayBuffer());
      let names;
      if (/\.xlsx$/i.test(f.name)) {
        try { names = await readFirstColumn(bytes); } catch (err) { throw new store.UserError(`Fichier Excel illisible : ${err.message}`); }
        const head = (names[0] || '').toLowerCase();
        if (['marque', 'marques', 'brand', 'brands', 'nom', 'name'].includes(head)) names = names.slice(1);
      } else {
        names = parseBrandList(decodeText(bytes));
      }
      if (await importBrandNames(names)) await onDone();
    }),
  });
  return h('div', { class: 'card' },
    h('h3', {}, 'Ajouter plusieurs marques'),
    area,
    h('div', { class: 'row wrap' },
      h('button', {
        class: 'btn', type: 'button', onclick: safe(async () => {
          if (await importBrandNames(parseBrandList(area.value))) { area.value = ''; await onDone(); }
        }),
      }, 'Ajouter la liste'),
      h('label', { class: 'btn file-btn' }, 'Importer un fichier Excel ou CSV', file)),
    h('p', { class: 'muted small' }, 'Fichier Excel (.xlsx) ou CSV : la première colonne de la première feuille est utilisée. Une ligne d’en-tête « Marque » est ignorée.'));
}

// ---------------------------------------------------------------- premier lancement
export async function setupView() {
  const shop = h('input', { type: 'text', id: 'shop-name', value: state.settings.shopName, placeholder: 'ex. Optique du Centre' });
  const count = h('p', { class: 'muted' });
  const showCount = async () => { count.textContent = `${(await store.listBrands()).length} marque(s) enregistrée(s).`; };
  await showCount();
  const locs = (await store.listLocations()).filter((l) => !l.archived);
  return h('section', {},
    h('h1', {}, 'Bienvenue'),
    h('p', {}, 'Configuration rapide. Tout pourra être modifié plus tard dans les Paramètres.'),
    h('div', { class: 'card' }, h('h3', {}, '1. Nom du magasin (facultatif)'), shop),
    h('div', { class: 'card' }, h('h3', {}, '2. Marques'), count, brandImportControls(showCount)),
    h('div', { class: 'card' }, h('h3', {}, '3. Emplacements'),
      h('p', {}, `${locs.length} emplacements prêts : E1–E4 (40 positions chacune) et les tiroirs D1–D6 avec les sections S1–S4 (24 positions chacune).`),
      h('p', { class: 'muted' }, 'Ajoutez, renommez ou supprimez des emplacements dans Paramètres › Emplacements.')),
    h('button', {
      class: 'btn primary big', id: 'finish-setup', onclick: safe(async () => {
        await store.saveSettings({ shopName: store.cleanName(shop.value), setupDone: true });
        await refreshSettings();
        go('#/');
      }),
    }, 'Terminer la configuration'));
}

// ---------------------------------------------------------------- menu des paramètres
export async function settingsView() {
  const shop = h('input', { type: 'text', value: state.settings.shopName, placeholder: 'Nom du magasin' });
  const nb = (await store.listBrands()).filter((b) => !b.archived).length;
  const nl = (await store.listLocations()).filter((l) => !l.archived).length;
  const link = (href, title, sub) => h('a', { class: 'card link-row', href }, h('b', {}, title), h('span', { class: 'muted' }, sub), h('span', { class: 'chev' }, '›'));
  return h('section', {},
    h('h1', {}, 'Paramètres'),
    cloudEnabled() ? link('#/account', 'Compte magasin', getAccount() ? `${getAccount().name} – ${getAccount().city}` : 'Non connecté (données sur cet appareil uniquement)') : null,
    h('form', {
      class: 'card', onsubmit: safe(async (e) => {
        e.preventDefault();
        await store.saveSettings({ shopName: store.cleanName(shop.value) });
        await refreshSettings();
        toast('Nom du magasin enregistré');
      }),
    }, h('label', { class: 'field' }, h('span', {}, 'Nom du magasin (affiché sur les rapports)'), shop),
    h('button', { class: 'btn', type: 'submit' }, 'Enregistrer')),
    link('#/settings/brands', 'Marques', `${nb} active(s)`),
    link('#/settings/locations', 'Emplacements', `${nl} actif(s)`),
    link('#/settings/classes', 'Classifications', `${state.settings.targets.join(', ')} · ${state.settings.types.join(', ')}`),
    FULL_SHOP ? await rxDeviceSection() : null,
    await backupSection(),
    h('div', { class: 'card notice' },
      h('h3', {}, 'Confidentialité et sécurité'),
      getAccount()
        ? h('p', {}, 'Les données de ce magasin sont enregistrées sur cet appareil ET en ligne (Supabase), envoyées uniquement par connexion chiffrée (HTTPS). Toute personne qui a le nom du magasin, la ville et la clé peut les voir et les modifier. Aucune statistique ni aucun suivi.')
        : h('p', {}, 'Sans compte magasin, toutes les données d’inventaire restent sur cet appareil. Rien n’est envoyé sur Internet : ni cloud, ni statistiques.'),
      h('p', {}, h('b', {}, 'Important : '), 'l’application ne demande pas de mot de passe à l’ouverture. Toute personne qui a accès au téléphone déverrouillé peut voir et modifier l’inventaire. Le stockage local du navigateur n’est pas chiffré par l’application : protégez le téléphone avec un verrouillage d’écran.'),
      h('p', {}, 'Effacer les données du navigateur ou désinstaller l’application supprime l’inventaire. Faites des sauvegardes régulières.')),
    h('p', { class: 'muted small center' }, `Version ${APP_VERSION}`));
}

// ---------------------------------------------------------------- menu « Plus »
export async function moreView() {
  const link = (href, title, sub, id) => h('a', { class: 'card link-row', href, id }, h('b', {}, title), h('span', { class: 'muted' }, sub), h('span', { class: 'chev' }, '›'));
  return h('section', {}, h('h1', {}, 'Plus'),
    link('#/', 'Inventaire', 'Inventaire en cours, nouvel inventaire', 'more-inventory'),
    link('#/reports', FULL_SHOP ? 'Rapports des ventes' : 'Rapports du stock', 'Jour, mois, année · Excel, PDF', 'more-reports'),
    link('#/count', 'Comptage', 'Compter les emplacements de l’inventaire en cours', 'more-count'),
    link('#/calc', 'Calculatrice', 'Totaux par marque, cible et type', 'more-calc'),
    link('#/history', 'Historique des inventaires', 'Rapports et exports', 'more-history'),
    link('#/settings', 'Paramètres', 'Magasin, marques, emplacements, sauvegardes, compte', 'more-settings'));
}

// ---------------------------------------------------------------- ordinateur des ordonnances
async function rxDeviceSection() {
  const on = await isPrescriptionDevice();
  return h('div', { class: 'card', id: 'rx-device' },
    h('h3', {}, 'Ordonnances'),
    h('p', { class: 'small' }, on
      ? 'Cet appareil est l’ordinateur des ordonnances : elles sont saisies et gardées ICI uniquement (jamais envoyées en ligne). Pensez aux sauvegardes régulières de cet ordinateur.'
      : 'Les ordonnances ne sont pas envoyées en ligne : elles restent sur un seul ordinateur du magasin. Activez cette option uniquement sur cet ordinateur.'),
    h('button', {
      class: 'btn', id: 'rx-device-toggle', onclick: safe(async () => {
        if (on && !(await confirmDialog({ title: 'Désactiver ?', message: 'Les ordonnances déjà enregistrées restent sur cet appareil, mais ne seront plus affichées ici.', okText: 'Désactiver' }))) return;
        await setPrescriptionDevice(!on);
        toast(on ? 'Ordonnances désactivées sur cet appareil' : 'Cet appareil est maintenant l’ordinateur des ordonnances');
        go('#/settings');
      }),
    }, on ? 'Ne plus utiliser cet appareil pour les ordonnances' : 'Utiliser cet appareil pour les ordonnances'));
}

// ---------------------------------------------------------------- marques
export async function brandsView() {
  const root = h('section', {});
  const search = h('input', { type: 'search', placeholder: 'Rechercher une marque…', 'aria-label': 'Rechercher' });
  const list = h('div', {});
  const name = h('input', { type: 'text', id: 'new-brand', placeholder: 'Nom de la marque', autocomplete: 'off' });

  async function draw() {
    const brands = await store.listBrands();
    const q = store.nameKey(search.value);
    const shown = brands.filter((b) => !q || store.nameKey(b.name).includes(q));
    const row = (b) => h('li', { class: 'list-row' + (b.archived ? ' archived' : '') },
      h('span', { class: 'grow' }, b.name, b.archived ? h('small', { class: 'muted' }, ' (archivée)') : null),
      b.archived
        ? h('button', { class: 'btn small', onclick: safe(async () => { await store.restoreBrand(b.id); toast('Marque restaurée'); await draw(); }) }, 'Restaurer')
        : [
          h('button', {
            class: 'btn small', onclick: safe(async () => {
              const v = await promptDialog({ title: 'Renommer la marque', label: 'Nom de la marque', value: b.name });
              if (v == null) return;
              await store.renameBrand(b.id, v);
              toast('Marque renommée');
              await draw();
            }),
          }, 'Renommer'),
          h('button', {
            class: 'btn small danger-text', onclick: safe(async () => {
              const ok = await confirmDialog({
                title: `Supprimer « ${b.name} » ?`,
                message: 'Si cette marque a déjà été comptée, elle sera archivée (masquée) afin de conserver l’historique des inventaires.',
                okText: 'Supprimer', danger: true,
              });
              if (!ok) return;
              const r = await store.removeBrand(b.id);
              toast(r === 'archived' ? 'Marque archivée (utilisée dans des inventaires)' : 'Marque supprimée');
              await draw();
            }),
          }, 'Supprimer'),
        ]);
    fill(list, 
      h('p', { class: 'muted' }, `${brands.filter((b) => !b.archived).length} marque(s) active(s)`),
      shown.length ? h('ul', { class: 'plain card' }, shown.map(row)) : h('p', { class: 'muted' }, 'Aucune marque.'));
  }
  search.addEventListener('input', safe(draw));
  await draw();
  root.append(
    h('a', { class: 'back', href: '#/settings' }, '‹ Paramètres'),
    h('h1', {}, 'Marques'),
    h('form', {
      class: 'card row', onsubmit: safe(async (e) => {
        e.preventDefault();
        const b = await store.addBrand(name.value);
        name.value = '';
        toast(`« ${b.name} » ajoutée`);
        await draw();
      }),
    }, name, h('button', { class: 'btn primary', type: 'submit' }, 'Ajouter')),
    brandImportControls(draw),
    search, list);
  return root;
}

// ---------------------------------------------------------------- emplacements
function locationDialogFields(loc, groups) {
  const code = h('input', { type: 'text', value: loc?.code || '', placeholder: 'ex. E5 ou D7-S1', autocomplete: 'off' });
  const group = h('input', { type: 'text', value: loc?.group || '', placeholder: 'ex. Exposition, Tiroir D7, Vitrine', list: 'groups' });
  const cap = h('input', { type: 'text', inputmode: 'numeric', value: loc?.capacity ?? '', placeholder: 'ex. 24' });
  const dl = h('datalist', { id: 'groups' }, groups.map((g) => h('option', { value: g })));
  return { code, group, cap, dl };
}

export async function locationsView() {
  const root = h('section', {});
  const list = h('div', {});
  let groups = [];

  async function editDialog(loc) {
    const f = locationDialogFields(loc, groups);
    const dlg = h('dialog', { class: 'dialog' });
    const done = new Promise((resolve) => {
      const close = (v) => { dlg.close(); dlg.remove(); resolve(v); };
      dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(null); });
      dlg.append(h('h2', {}, loc ? `Modifier ${loc.code}` : 'Nouvel emplacement'),
        h('form', { onsubmit: (e) => { e.preventDefault(); close({ code: f.code.value, group: f.group.value, capacity: f.cap.value }); } },
          h('label', { class: 'field' }, h('span', {}, 'Code'), f.code),
          h('label', { class: 'field' }, h('span', {}, 'Groupe / zone'), f.group, f.dl),
          h('label', { class: 'field' }, h('span', {}, 'Capacité estimée (positions, facultatif)'), f.cap),
          h('p', { class: 'muted small' }, 'La capacité est indicative : elle ne limite jamais la quantité de lunettes.'),
          h('div', { class: 'row end' },
            h('button', { type: 'button', class: 'btn', onclick: () => close(null) }, 'Annuler'),
            h('button', { type: 'submit', class: 'btn primary' }, 'Enregistrer'))));
    });
    document.body.append(dlg);
    dlg.showModal();
    f.code.focus();
    return done;
  }

  async function draw() {
    const locs = await store.listLocations();
    groups = [...new Set(locs.map((l) => l.group))];
    const active = locs.filter((l) => !l.archived);
    const archived = locs.filter((l) => l.archived);
    const byGroup = new Map();
    for (const l of active) { if (!byGroup.has(l.group)) byGroup.set(l.group, []); byGroup.get(l.group).push(l); }
    fill(list, 
      h('p', { class: 'muted' }, `${active.length} emplacement(s) actif(s)`),
      [...byGroup].map(([g, ls]) => h('div', { class: 'card' }, h('h3', {}, g),
        h('ul', { class: 'plain' }, ls.map((l) => h('li', { class: 'list-row' },
          h('b', { class: 'grow' }, l.code, h('small', { class: 'muted' }, l.capacity != null ? ` · ${l.capacity} positions` : '')),
          h('button', {
            class: 'btn small', onclick: safe(async () => {
              const v = await editDialog(l);
              if (!v) return;
              await store.updateLocation(l.id, v);
              toast('Emplacement enregistré');
              await draw();
            }),
          }, 'Modifier'),
          h('button', {
            class: 'btn small danger-text', onclick: safe(async () => {
              const ok = await confirmDialog({
                title: `Supprimer ${l.code} ?`,
                message: 'Il ne sera plus proposé pour les comptages. S’il apparaît dans d’anciens inventaires, il est archivé pour conserver l’historique.',
                okText: 'Supprimer', danger: true,
              });
              if (!ok) return;
              const r = await store.removeLocation(l.id);
              toast(r === 'archived' ? `${l.code} archivé` : `${l.code} supprimé`);
              await draw();
            }),
          }, 'Supprimer')))))),
      archived.length ? h('div', { class: 'card' }, h('h3', {}, 'Archivés'),
        h('ul', { class: 'plain' }, archived.map((l) => h('li', { class: 'list-row archived' },
          h('span', { class: 'grow' }, `${l.code} (${l.group})`),
          h('button', { class: 'btn small', onclick: safe(async () => { await store.restoreLocation(l.id); toast(`${l.code} restauré`); await draw(); }) }, 'Restaurer'))))) : null);
  }
  await draw();
  root.append(
    h('a', { class: 'back', href: '#/settings' }, '‹ Paramètres'),
    h('h1', {}, 'Emplacements'),
    h('p', { class: 'muted' }, 'Les nouveaux emplacements sont aussi ajoutés à l’inventaire en cours.'),
    h('button', {
      class: 'btn primary', id: 'add-location', onclick: safe(async () => {
        const v = await editDialog(null);
        if (!v) return;
        const l = await store.addLocation(v);
        toast(`${l.code} ajouté`);
        await draw();
      }),
    }, '+ Ajouter un emplacement'),
    list);
  return root;
}

// ---------------------------------------------------------------- classifications
export async function classesView() {
  const root = h('section', {});
  const body = h('div', {});
  const block = (kind, title) => {
    const input = h('input', { type: 'text', placeholder: 'Nouvelle valeur' });
    return h('div', { class: 'card' }, h('h3', {}, title),
      h('ul', { class: 'plain' }, state.settings[kind].map((v) => h('li', { class: 'list-row' },
        h('span', { class: 'grow' }, v),
        h('button', {
          class: 'btn small danger-text', onclick: safe(async () => {
            if (!(await confirmDialog({ title: `Retirer « ${v} » ?`, message: 'Les inventaires passés gardent cette valeur.', okText: 'Retirer', danger: true }))) return;
            await store.removeClassValue(kind, v);
            await refreshSettings();
            draw();
          }),
        }, 'Retirer')))),
      h('form', {
        class: 'row', onsubmit: safe(async (e) => {
          e.preventDefault();
          await store.addClassValue(kind, input.value);
          await refreshSettings();
          draw();
        }),
      }, input, h('button', { class: 'btn', type: 'submit' }, 'Ajouter')));
  };
  const draw = () => fill(body, block('targets', 'Cibles'), block('types', 'Types'));
  draw();
  root.append(h('a', { class: 'back', href: '#/settings' }, '‹ Paramètres'), h('h1', {}, 'Classifications'), body);
  return root;
}

export { fmt };
