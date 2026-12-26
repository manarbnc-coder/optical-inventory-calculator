// Écrans du compte magasin : connexion, création, clé oubliée, nouvelle clé, état de la synchronisation.
import * as store from './store.js';
import * as cloud from './cloud.js';
import * as sync from './sync.js';
import { checkStoreForm, cleanStorePart, maskEmail } from './sync-rules.js';
import { h, fill, safe, toast, confirmDialog, alertDialog, state, go } from './ui.js';
import { createBackup, typedConfirm } from './views-data.js';

// Session reçue par un lien « clé oubliée » (gardée en mémoire seulement, jamais enregistrée).
let recoverySession = null;
export function setRecoverySession(s) { recoverySession = s; }

const field = (label, input, err) => h('label', { class: 'field' }, h('span', {}, label), input, err);
const errEl = () => h('span', { class: 'error-text', hidden: true });
function showErrors(map, errors) {
  for (const [k, el] of Object.entries(map)) { el.textContent = errors[k] || ''; el.hidden = !errors[k]; }
  return Object.keys(errors).length === 0;
}
function busy(btn, on, text) {
  btn.disabled = on;
  if (on) { btn.dataset.label = btn.textContent; btn.textContent = text || 'Patientez…'; }
  else if (btn.dataset.label) btn.textContent = btn.dataset.label;
}
const storeLabel = (s) => `${s.name} – ${s.city}`;

async function localHasData() {
  return (await store.hasInventoryData()) || (await store.listBrands()).length > 0;
}

/** Après une connexion réussie : relie l'appareil au magasin, sans jamais écraser des données en silence. */
async function finishLogin(session) {
  const st = await cloud.myStore(session.accessToken);
  if (!st) throw new cloud.CloudError('Ce compte n’a pas de magasin.');
  let cur = sync.getAccount();
  // Même nom + même ville mais autre magasin : l'ancien magasin a été supprimé en ligne (un nom + une ville =
  // un seul magasin) et recréé. L'appareil se détache de l'ancien compte SANS effacer ses données, puis la
  // connexion continue avec les protections habituelles (sauvegarde + REMPLACER si le magasin a des données).
  const sameName = (a, b) => cleanStorePart(a).toLocaleLowerCase('fr') === cleanStorePart(b).toLocaleLowerCase('fr');
  if (cur && cur.storeId !== st.id && cur.needsLogin && sameName(cur.name, st.name) && sameName(cur.city, st.city)) {
    await sync.forgetDeadAccount();
    cur = null;
  }
  if (cur) {
    if (cur.storeId !== st.id) throw new cloud.CloudError(`Cet appareil est relié au magasin ${storeLabel(cur)}. Déconnectez-vous d’abord.`);
    await sync.relogin(session);
    toast('Reconnecté. Synchronisation reprise.');
    go('#/account');
    return;
  }
  const remoteHas = await cloud.storeHasData(session.accessToken, st.id);
  const localHas = await localHasData();
  let mode;
  if (!remoteHas) {
    mode = 'upload';
    if (localHas) {
      const ok = await confirmDialog({
        title: 'Déplacer les données vers le magasin',
        message: [`Le magasin ${storeLabel(st)} est vide en ligne.`,
          'Les inventaires, marques et emplacements déjà sur cet appareil vont devenir les données de ce magasin, visibles sur tous les appareils connectés à ce magasin.'],
        okText: 'Déplacer les données',
      });
      if (!ok) return;
    }
  } else {
    mode = 'download';
    if (localHas) {
      const keep = await confirmDialog({
        title: 'Données déjà présentes sur cet appareil',
        message: [`Le magasin ${storeLabel(st)} a déjà des données en ligne.`,
          'Les données de cet appareil vont être REMPLACÉES par celles du magasin. Enregistrez d’abord une sauvegarde de cet appareil pour ne rien perdre.'],
        okText: 'Enregistrer une sauvegarde', cancelText: 'Annuler',
      });
      if (!keep) return;
      if (!(await createBackup({ prefix: 'sauvegarde-avant-connexion' }))) {
        await alertDialog('Connexion annulée', 'La sauvegarde n’a pas été enregistrée : les données de cet appareil n’ont pas été modifiées.');
        return;
      }
      const ok = await typedConfirm({
        title: 'Remplacer les données de cet appareil',
        message: [`Les données de cet appareil seront remplacées par celles de ${storeLabel(st)}.`],
        word: 'REMPLACER', okText: 'Remplacer',
      });
      if (!ok) return;
    }
  }
  try {
    await sync.link(session, st, mode);
  } catch (e) {
    if (e.offline) toast('Connecté. La synchronisation reprendra dès le retour d’Internet.');
    else throw e;
  }
  state.settings = await store.getSettings();
  toast(`Connecté au magasin ${storeLabel(st)}`);
  go('#/dashboard');
}

// ---------------------------------------------------------------- écran principal du compte
export async function accountView() {
  if (!cloud.cloudEnabled()) {
    return h('section', {}, h('h1', {}, 'Compte magasin'),
      h('div', { class: 'card' }, h('p', {}, 'Les comptes magasins ne sont pas encore activés sur cette installation. L’application fonctionne en mode local (données sur cet appareil uniquement).')));
  }
  const acc = sync.getAccount();
  return acc ? linkedView(acc) : welcomeView();
}

function syncText() {
  const s = sync.status;
  const n = s.pending;
  switch (s.state) {
    case 'syncing': return 'Synchronisation en cours…';
    case 'synced': return 'Synchronisé';
    case 'pending': return `${n} modification(s) en attente d’envoi`;
    case 'offline': return n ? `Hors ligne — ${n} modification(s) seront envoyées au retour d’Internet` : 'Hors ligne';
    case 'relogin': return 'Reconnexion nécessaire';
    case 'error': return `Erreur de synchronisation : ${s.message}`;
    default: return '';
  }
}

async function linkedView(acc) {
  const statusEl = h('p', { id: 'acc-status' }, syncText());
  const lastEl = h('p', { class: 'muted small' }, sync.status.lastSync ? `Dernière synchronisation : ${new Date(sync.status.lastSync).toLocaleString('fr-FR')}` : 'Pas encore synchronisé.');
  const off = sync.onChange(() => {
    if (!statusEl.isConnected) return off();
    if (sync.getAccount()?.needsLogin && !document.getElementById('relogin-key')) { off(); go('#/account'); return; }
    statusEl.textContent = syncText();
    lastEl.textContent = sync.status.lastSync ? `Dernière synchronisation : ${new Date(sync.status.lastSync).toLocaleString('fr-FR')}` : 'Pas encore synchronisé.';
  });
  const syncBtn = h('button', { class: 'btn primary', id: 'sync-now', onclick: safe(async () => { busy(syncBtn, true); try { await sync.syncNow(); } finally { busy(syncBtn, false); } }) }, 'Synchroniser maintenant');
  const logoutBtn = h('button', { class: 'btn danger', id: 'logout', onclick: safe(logout) }, 'Se déconnecter');
  return h('section', {}, h('h1', {}, 'Compte magasin'),
    h('div', { class: 'card' },
      h('h2', { id: 'acc-store' }, storeLabel(acc)),
      statusEl, lastEl,
      h('div', { class: 'row wrap' }, syncBtn)),
    acc.needsLogin ? reloginCard(acc) : null,
    h('div', { class: 'card' },
      h('h3', {}, 'Comment ça marche'),
      h('p', { class: 'small' }, 'Toute personne qui a le nom du magasin, la ville et le mot de passe peut voir et modifier les données de ce magasin depuis n’importe quel téléphone ou ordinateur.'),
      h('p', { class: 'small' }, 'Le comptage marche aussi sans Internet : les changements sont envoyés automatiquement au retour de la connexion.')),
    h('div', { class: 'card' },
      h('h3', {}, 'Se déconnecter'),
      h('p', { class: 'small' }, 'Les données du magasin seront retirées de cet appareil. Elles restent en ligne et réapparaissent à la prochaine connexion.'),
      logoutBtn));
}

/** Le magasin n'existe plus en ligne : proposer de détacher l'appareil en gardant ses données. */
function deadShopBlock(acc) {
  return h('div', { id: 'dead-shop' },
    h('p', {}, h('b', {}, `Le magasin ${storeLabel(acc)} n’existe plus en ligne`), ' (compte supprimé). Les données de cet appareil sont intactes.'),
    h('p', { class: 'small' }, 'Vous pouvez créer un nouveau compte : les données de cet appareil y seront déplacées. Rien n’est effacé.'),
    h('button', {
      class: 'btn primary', type: 'button', id: 'dead-shop-continue', onclick: safe(async () => {
        if (await cloud.loginEmail(acc.name, acc.city)) throw new cloud.CloudError('Ce magasin existe encore en ligne : reconnectez-vous avec son mot de passe.');
        const ok = await confirmDialog({
          title: 'Détacher cet appareil de l’ancien compte ?',
          message: [`Le magasin ${storeLabel(acc)} a été supprimé en ligne.`,
            'Cet appareil garde TOUTES ses données (inventaires, stock, clients, commandes). Vous pourrez ensuite « Créer un compte » : ces données seront déplacées dans le nouveau magasin.'],
          okText: 'Continuer',
        });
        if (!ok) return;
        await sync.forgetDeadAccount();
        toast('Données gardées sur cet appareil. Créez maintenant le nouveau compte.');
        go('#/account/signup');
      }),
    }, 'Créer un nouveau compte avec les données de cet appareil'));
}

function reloginCard(acc) {
  const key = h('input', { type: 'password', id: 'relogin-key', autocomplete: 'current-password' });
  const e = errEl();
  const btn = h('button', { type: 'submit', class: 'btn primary' }, 'Se reconnecter');
  const dead = h('div', {});
  // Vérifie (sans mot de passe) si le magasin existe encore en ligne.
  cloud.loginEmail(acc.name, acc.city).then((email) => { if (!email && dead.isConnected !== false) fill(dead, deadShopBlock(acc)); }).catch(() => {});
  return h('div', { class: 'card warn' }, dead,
    h('h3', {}, 'Reconnexion nécessaire'),
    h('p', { class: 'small' }, 'La connexion a expiré (ou le mot de passe a été changé). Vos changements restent sur cet appareil et seront envoyés après la reconnexion.'),
    h('form', { novalidate: true, onsubmit: safe(async (ev) => {
      ev.preventDefault();
      if (!showErrors({ key: e }, checkStoreForm({ name: acc.name, city: acc.city, key: key.value }))) return;
      busy(btn, true);
      try {
        const email = await cloud.loginEmail(acc.name, acc.city);
        if (!email) { fill(dead, deadShopBlock(acc)); throw new cloud.CloudError('Ce magasin n’existe plus en ligne. Utilisez « Créer un nouveau compte avec les données de cet appareil ».'); }
        await finishLogin(await cloud.signIn(email, key.value));
      } finally { busy(btn, false); }
    }) }, field('Mot de passe du magasin', key, e), btn));
}

async function logout() {
  await sync.syncNow();
  const pending = await sync.pendingCount();
  const ok = pending
    ? await confirmDialog({
      title: 'Modifications non envoyées',
      message: [`${pending} modification(s) n’ont pas encore été envoyées au magasin (pas d’Internet ?).`,
        'Si vous vous déconnectez maintenant, elles seront PERDUES. Il vaut mieux attendre le retour d’Internet.'],
      okText: 'Se déconnecter quand même', danger: true,
    })
    : await confirmDialog({
      title: 'Se déconnecter',
      message: 'Les données du magasin seront retirées de cet appareil. Elles restent en ligne.',
      okText: 'Se déconnecter', danger: true,
    });
  if (!ok) return;
  await sync.logout();
  state.settings = await store.init();
  toast('Déconnecté');
  go('#/welcome');
}

/** Page d'accueil quand personne n'est connecté sur cet appareil. */
export function welcomeView() {
  return h('section', { class: 'welcome', id: 'welcome' },
    h('div', { class: 'welcome-brand' }, h('img', { src: 'icons/icon-192.png', alt: '', width: 72, height: 72 }), h('h1', {}, 'OptiStock')),
    h('p', { class: 'welcome-text' }, 'Bienvenue sur OptiStock – Votre magasin d’optique, organisé en un seul endroit.'),
    h('div', { class: 'welcome-actions' },
      h('a', { class: 'btn primary big', href: '#/account/login', id: 'welcome-login' }, 'Se connecter'),
      h('a', { class: 'btn big', href: '#/account/signup', id: 'welcome-signup' }, 'Créer un compte')),
    h('p', { class: 'muted small center' }, 'Un compte par magasin. Une fois connecté, l’application marche aussi sans Internet.'));
}

export function loginPageView() {
  return h('section', { class: 'auth-page' }, h('a', { class: 'back', href: '#/welcome' }, '‹ Retour'), loginCard(),
    h('p', { class: 'center small' }, 'Pas encore de compte ? ', h('a', { href: '#/account/signup' }, 'Créer un compte')));
}

export function signupPageView() {
  return h('section', { class: 'auth-page' }, h('a', { class: 'back', href: '#/welcome' }, '‹ Retour'), signupCard(),
    h('p', { class: 'center small' }, 'Déjà un compte ? ', h('a', { href: '#/account/login' }, 'Se connecter')));
}

function loginCard() {
  const name = h('input', { type: 'text', id: 'login-name', autocomplete: 'organization', maxlength: 80 });
  const city = h('input', { type: 'text', id: 'login-city', autocomplete: 'address-level2', maxlength: 80 });
  const key = h('input', { type: 'password', id: 'login-key', autocomplete: 'current-password' });
  const errs = { name: errEl(), city: errEl(), key: errEl() };
  const btn = h('button', { type: 'submit', class: 'btn primary', id: 'login-submit' }, 'Se connecter');
  const form = h('form', { novalidate: true, onsubmit: safe(async (ev) => {
    ev.preventDefault();
    const v = { name: cleanStorePart(name.value), city: cleanStorePart(city.value), key: key.value };
    if (!showErrors(errs, checkStoreForm(v))) return;
    busy(btn, true, 'Connexion…');
    try {
      const email = await cloud.loginEmail(v.name, v.city);
      if (!email) throw new cloud.CloudError('Nom du magasin, ville ou mot de passe incorrects.');
      await finishLogin(await cloud.signIn(email, v.key));
    } finally { busy(btn, false); }
  }) },
  field('Nom du magasin', name, errs.name),
  field('Ville', city, errs.city),
  field('Mot de passe', key, errs.key),
  h('div', { class: 'row wrap between' }, btn, h('a', { href: '#/account/forgot', id: 'forgot-link' }, 'Mot de passe oublié ?')));
  return h('div', { class: 'card' }, h('h2', {}, 'Se connecter'), form);
}

function signupCard() {
  const name = h('input', { type: 'text', id: 'su-name', autocomplete: 'organization', maxlength: 80 });
  const city = h('input', { type: 'text', id: 'su-city', autocomplete: 'address-level2', maxlength: 80 });
  const email = h('input', { type: 'email', id: 'su-email', autocomplete: 'email', maxlength: 200 });
  const key = h('input', { type: 'password', id: 'su-key', autocomplete: 'new-password' });
  const key2 = h('input', { type: 'password', id: 'su-key2', autocomplete: 'new-password' });
  const errs = { name: errEl(), city: errEl(), email: errEl(), key: errEl(), key2: errEl() };
  const btn = h('button', { type: 'submit', class: 'btn primary', id: 'su-submit' }, 'Créer le compte du magasin');
  const done = h('div', { id: 'su-done', hidden: true });
  const form = h('form', { novalidate: true, onsubmit: safe(async (ev) => {
    ev.preventDefault();
    const v = { name: cleanStorePart(name.value), city: cleanStorePart(city.value), email: email.value.trim(), key: key.value, key2: key2.value };
    if (!showErrors(errs, checkStoreForm(v))) return;
    busy(btn, true, 'Création…');
    try {
      if (await cloud.nameTaken(v.name, v.city)) {
        showErrors(errs, { name: `Un compte existe déjà pour ${v.name} – ${v.city}. Un magasin ne peut avoir qu’un seul compte : connectez-vous, ou utilisez « Mot de passe oublié ? ».` });
        return;
      }
      const session = await cloud.signUp({ email: v.email, key: v.key, name: v.name, city: v.city });
      if (session) { await finishLogin(session); if (sync.getAccount()) go('#/settings/shop?first=1'); return; }
      form.hidden = true;
      fill(done,
        h('p', {}, h('b', {}, 'Presque terminé !')),
        h('p', {}, `Un e-mail de confirmation a été envoyé à ${v.email}. Ouvrez le lien qu’il contient, puis revenez ici et connectez-vous avec le nom du magasin, la ville et le mot de passe.`),
        h('p', { class: 'muted small' }, 'Pas d’e-mail après quelques minutes ? Regardez dans les indésirables (spam). Si cette adresse est déjà utilisée par un autre magasin, aucun e-mail n’est envoyé.'));
      done.hidden = false;
    } finally { busy(btn, false); }
  }) },
  field('Nom du magasin', name, errs.name),
  field('Ville', city, errs.city),
  field('E-mail de récupération', email, errs.email),
  h('p', { class: 'muted small' }, 'Sert uniquement à confirmer le compte et à choisir un nouveau mot de passe s’il est oublié. Toute personne qui connaît le nom et la ville du magasin peut apprendre cette adresse : utilisez de préférence l’adresse e-mail professionnelle du magasin.'),
  field('Mot de passe (au moins 8 caractères)', key, errs.key),
  field('Confirmer le mot de passe', key2, errs.key2),
  h('p', { class: 'muted small' }, 'Toute personne qui a le nom, la ville et le mot de passe verra les données du magasin. Choisissez un mot de passe difficile à deviner et ne la donnez qu’à votre équipe.'),
  btn);
  return h('div', { class: 'card' }, h('h2', {}, 'Créer un compte magasin'),
    h('p', { class: 'small' }, 'Un seul compte par magasin (nom + ville).'), form, done);
}

// ---------------------------------------------------------------- clé oubliée
export function forgotView() {
  const name = h('input', { type: 'text', id: 'fg-name', maxlength: 80 });
  const city = h('input', { type: 'text', id: 'fg-city', maxlength: 80 });
  const errs = { name: errEl(), city: errEl() };
  const out = h('p', { id: 'fg-done', hidden: true });
  const btn = h('button', { type: 'submit', class: 'btn primary', id: 'fg-submit' }, 'Envoyer le lien');
  const form = h('form', { novalidate: true, onsubmit: safe(async (ev) => {
    ev.preventDefault();
    const v = { name: cleanStorePart(name.value), city: cleanStorePart(city.value) };
    if (!showErrors(errs, checkStoreForm(v))) return;
    busy(btn, true, 'Envoi…');
    try {
      const email = await cloud.loginEmail(v.name, v.city);
      if (email) await cloud.sendRecovery(email);
      out.textContent = email
        ? `Un lien pour choisir un nouveau mot de passe a été envoyé à ${maskEmail(email)}. Ouvrez-le sur l’appareil où vous voulez vous connecter.`
        : 'Aucun magasin trouvé avec ce nom et cette ville.';
      out.hidden = false;
    } finally { busy(btn, false); }
  }) }, field('Nom du magasin', name, errs.name), field('Ville', city, errs.city), btn);
  return h('section', {}, h('h1', {}, 'Mot de passe oublié'),
    h('div', { class: 'card' },
      h('p', { class: 'small' }, 'Un lien sera envoyé à l’adresse e-mail de récupération du magasin.'), form, out),
    h('a', { class: 'btn', href: '#/account/login' }, 'Retour'));
}

export function resetView() {
  if (!recoverySession) {
    return h('section', {}, h('h1', {}, 'Nouveau mot de passe'),
      h('div', { class: 'card' }, h('p', {}, 'Ce lien n’est plus valable. Demandez un nouveau lien avec « Mot de passe oublié ? ».'),
        h('a', { class: 'btn', href: '#/account/forgot' }, 'Mot de passe oublié ?')));
  }
  const key = h('input', { type: 'password', id: 'rs-key', autocomplete: 'new-password' });
  const key2 = h('input', { type: 'password', id: 'rs-key2', autocomplete: 'new-password' });
  const errs = { key: errEl(), key2: errEl() };
  const btn = h('button', { type: 'submit', class: 'btn primary', id: 'rs-submit' }, 'Enregistrer le nouveau mot de passe');
  const form = h('form', { novalidate: true, onsubmit: safe(async (ev) => {
    ev.preventDefault();
    const errors = checkStoreForm({ name: 'x', city: 'x', key: key.value, key2: key2.value });
    if (!showErrors(errs, errors)) return;
    busy(btn, true);
    try {
      const s = recoverySession;
      await cloud.setKey(s.accessToken, key.value);
      const user = await cloud.getUser(s.accessToken);
      recoverySession = null;
      toast('Nouveau mot de passe enregistré');
      await finishLogin({ ...s, userId: user.id, email: user.email || '' });
    } finally { busy(btn, false); }
  }) }, field('Nouveau mot de passe (au moins 8 caractères)', key, errs.key), field('Confirmer le nouveau mot de passe', key2, errs.key2), btn);
  return h('section', {}, h('h1', {}, 'Nouveau mot de passe'),
    h('div', { class: 'card' }, h('p', { class: 'small' }, 'Donnez ensuite le nouveau mot de passe à votre équipe : l’ancienne ne marche plus pour se connecter.'), form));
}

// ---------------------------------------------------------------- barre d'état
export function renderSyncBar() {
  const bar = document.getElementById('sync');
  if (!bar) return;
  const acc = sync.getAccount();
  if (!acc) { bar.hidden = true; return; }
  const s = sync.status.state;
  bar.className = `syncbar ${s}`;
  fill(bar, h('a', { href: '#/account' }, h('b', {}, storeLabel(acc)), ' · ', syncText()));
  bar.hidden = false;
}

