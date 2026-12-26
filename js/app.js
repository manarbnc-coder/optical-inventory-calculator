// Point d'entrée : démarrage, navigation (routes #/...), gestion globale des erreurs.
import * as store from './store.js';
import { h, fill, showError, state, toast } from './ui.js';
import { homeView, newView, historyView, sessionView, calcView } from './views-main.js';
import { countView, locationView } from './views-count.js';
import { setupView, settingsView, brandsView, locationsView, classesView } from './views-settings.js';
import { accountView, forgotView, resetView, renderSyncBar, setRecoverySession, welcomeView, loginPageView, signupPageView } from './views-account.js';
import * as sync from './sync.js';
import { onRecordedWrite } from './db.js';
import { readAuthHash, cloudEnabled } from './cloud.js';
import { stockView, productView, productFormView, stockInView, stockOutView, splitView } from './views-stock.js';
import { customersView, customerView, customerFormView, prescriptionFormView, glassesFormView } from './views-customers.js';
import { salesView, newOrderView, orderView } from './views-sales.js';
import { moreView } from './views-settings.js';
import { dashboardView, reportsView } from './views-reports.js';
import { flowDashboardView, flowReportsView, underUpdateView } from './views-flow.js';
import { closeView } from './views-inventory-close.js';
import { workDashboardView, shopInfoView, simpleOrdersView, simpleOrderNewView, simpleOrderView, taskNewView, tasksDoneView } from './views-work.js';
import { FULL_SHOP } from './features.js';

const routes = [
  [/^\/$/, homeView, 'home'],
  [/^\/new$/, newView, 'home'],
  [/^\/count$/, countView, 'count'],
  [/^\/count\/([\w-]+)$/, locationView, 'count'],
  [/^\/calc$/, calcView, 'calc'],
  [/^\/history$/, historyView, 'history'],
  [/^\/history\/([\w-]+)$/, sessionView, 'history'],
  [/^\/close\/([\w-]+)$/, closeView, 'home'],
  [/^\/setup$/, setupView, 'settings'],
  [/^\/settings$/, settingsView, 'settings'],
  [/^\/settings\/brands$/, brandsView, 'settings'],
  [/^\/settings\/locations$/, locationsView, 'settings'],
  [/^\/settings\/classes$/, classesView, 'settings'],
  [/^\/welcome$/, welcomeView, 'public'],
  [/^\/account\/login$/, loginPageView, 'public'],
  [/^\/account\/signup$/, signupPageView, 'public'],
  [/^\/account$/, accountView, 'settings'],
  [/^\/account\/forgot$/, forgotView, 'settings'],
  [/^\/account\/reset$/, resetView, 'settings'],
  [/^\/more$/, moreView, 'more'],
  [/^\/dashboard$/, FULL_SHOP ? dashboardView : workDashboardView, 'dashboard'],
  [/^\/settings\/shop$/, shopInfoView, 'settings'],
  [/^\/tasks$/, tasksDoneView, 'dashboard'],
  [/^\/tasks\/new$/, taskNewView, 'dashboard'],
  [/^\/reports$/, (q) => (FULL_SHOP ? reportsView(q) : flowReportsView(q)), 'dashboard'],
  [/^\/stock$/, stockView, 'stock'],
  [/^\/stock\/new$/, () => productFormView(null), 'stock'],
  [/^\/stock\/edit\/([^/]+)$/, productFormView, 'stock'],
  [/^\/stock\/p\/([^/]+)$/, productView, 'stock'],
  [/^\/stock\/in$/, (q) => stockInView(q), 'stock'],
  [/^\/stock\/out\/([^/]+)$/, stockOutView, 'stock'],
  [/^\/stock\/split\/([^/]+)$/, splitView, 'stock'],
  [/^\/clients$/, customersView, 'clients'],
  [/^\/clients\/new$/, () => customerFormView(null), 'clients'],
  [/^\/clients\/edit\/([\w-]+)$/, customerFormView, 'clients'],
  [/^\/clients\/([\w-]+)\/glasses\/new$/, (c) => glassesFormView(c, null), 'clients'],
  [/^\/clients\/([\w-]+)\/glasses\/([\w-]+)$/, (c, g) => glassesFormView(c, g), 'clients'],
  [/^\/clients\/([\w-]+)\/rx\/new$/, (c) => prescriptionFormView(c, null), 'clients'],
  [/^\/clients\/([\w-]+)\/rx\/([\w-]+)$/, prescriptionFormView, 'clients'],
  [/^\/clients\/([\w-]+)$/, customerView, 'clients'],
  [/^\/sales$/, salesView, 'sales'],
  [/^\/sales\/new\/(direct|custom)$/, (k, q) => newOrderView(k, q), 'sales'],
  [/^\/sales\/([\w-]+)$/, orderView, 'sales'],
];
const MORE_TABS = new Set(['count', 'calc', 'history', 'settings']);
// Parties cachées pour l'instant : l'écran « en cours de mise à jour » remplace ventes et clients.
// Version simple : Ventes = commandes simples (sans prix ni paiement) ; ordonnances en cours de mise à jour.
if (!FULL_SHOP) {
  for (const r of routes) {
    // v1.9 : Clients rouverts (sans prix) ; les ordonnances restent cachées.
    if (r[2] === 'clients' && r[0].source.includes('rx')) r[1] = underUpdateView;
    if (r[2] !== 'sales') continue;
    const src = r[0].source;
    if (src === '^\\/sales$') r[1] = simpleOrdersView;
    else if (src === '^\\/sales\\/([\\w-]+)$') r[1] = simpleOrderView;
    else if (src.startsWith('^\\/sales\\/new')) r[1] = (k, q) => (k === 'custom' ? simpleOrderNewView(q) : underUpdateView());
    else r[1] = underUpdateView;
  }
  const tab = document.querySelector('#tabs a[data-tab=sales] span');
  if (tab) tab.textContent = 'Commandes';
}

// Pages ouvertes sans être connecté (accueil, connexion, création, mot de passe oublié, nouveau mot de passe).
const PUBLIC = /^\/(welcome|account\/(login|signup|forgot|reset))$/;
const view = document.getElementById('view');
let renderId = 0;

async function render() {
  const id = ++renderId;
  let [path, qs] = (location.hash.replace(/^#/, '') || '/dashboard').split('?');
  try { path = decodeURIComponent(path || '/'); } catch { path = '/'; }
  const query = Object.fromEntries(new URLSearchParams(qs || ''));
  // Personne n'est connecté sur cet appareil : seules les pages d'accueil et de connexion sont ouvertes.
  const signedOut = cloudEnabled() && !sync.getAccount();
  document.body.classList.toggle('signed-out', signedOut);
  if (signedOut && !PUBLIC.test(path)) { path = '/welcome'; history.replaceState(null, '', `${location.pathname}${location.search}#/welcome`); }
  else if (!signedOut && (path === '/welcome' || path === '/account/login' || path === '/account/signup')) path = '/dashboard';
  if (!signedOut && !state.settings.setupDone && path !== '/setup' && !path.startsWith('/settings') && !path.startsWith('/account')) path = '/setup';
  const match = routes.find(([re]) => re.test(path)) || routes[0];
  const params = path.match(match[0])?.slice(1) || [];
  try {
    const el = await match[1](...params, query);
    if (id !== renderId) return; // une navigation plus récente a eu lieu
    fill(view, el);
    window.scrollTo(0, 0);
  } catch (e) {
    showError(e);
    fill(view, h('section', {}, h('h1', {}, 'Impossible d’afficher cet écran'), h('p', {}, String(e?.message || e)),
      h('a', { class: 'btn', href: '#/dashboard' }, 'Accueil')));
  }
  document.querySelectorAll('#tabs a').forEach((a) => a.classList.toggle('active', a.dataset.tab === (MORE_TABS.has(match[2]) ? 'more' : match[2])));
}

window.addEventListener('unhandledrejection', (e) => showError(e.reason));

// ---------------------------------------------------------------- hors ligne et mises à jour
function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  let updating = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (updating) location.reload(); });
  const offer = (worker) => {
    const bar = document.getElementById('update');
    fill(bar,
      h('span', {}, 'Une nouvelle version de l’application est disponible. Vos données d’inventaire sont conservées.'),
      h('button', { class: 'btn small', onclick: () => { updating = true; worker.postMessage('skipWaiting'); } }, 'Mettre à jour'));
    bar.hidden = false;
  };
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w); });
    });
    // Vérifie les mises à jour quand l'application revient au premier plan (si Internet est disponible).
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  }).catch((e) => console.warn('Service worker non enregistré', e));
}
window.addEventListener('hashchange', () => { if (!handleAuthHash()) render(); });

// ---------------------------------------------------------------- compte magasin et synchronisation
/**
 * Retour d'un lien reçu par e-mail (confirmation du compte ou nouvelle clé) : les jetons sont lus,
 * gardés en mémoire seulement, puis retirés de l'adresse. Retourne true si l'écran a été affiché.
 */
function handleAuthHash() {
  if (!cloudEnabled()) return false;
  const auth = readAuthHash(location.hash);
  if (!auth) return false;
  let target = sync.getAccount() ? '#/account' : '#/account/login';
  if (auth.error) setTimeout(() => showError(Object.assign(new Error(`Lien refusé : ${auth.error}. Demandez un nouveau lien.`), { name: 'CloudError' })), 0);
  else if (auth.type === 'recovery' && auth.session) { setRecoverySession(auth.session); target = '#/account/reset'; }
  else setTimeout(() => toast('Adresse e-mail confirmée. Connectez-vous avec le nom du magasin, la ville et le mot de passe.'), 0);
  history.replaceState(null, '', location.pathname + location.search + target);
  render();
  return true;
}

async function setupCloud() {
  await sync.load();
  onRecordedWrite(() => sync.schedule());
  sync.onChange(async (ev) => {
    renderSyncBar();
    if (ev.type !== 'data') return;
    state.settings = await store.getSettings();
    const el = document.activeElement;
    const typing = el && ['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName);
    if (document.querySelector('dialog[open]') || typing) toast('Nouvelles données reçues d’un autre appareil.');
    else render();
  });
  renderSyncBar();
  sync.startAutoSync();
}

(async function start() {
  if (window.top !== window.self) {
    fill(view, h('section', {}, h('h1', {}, 'Ouverture refusée'), h('p', {}, 'Ouvrez l’application directement, pas dans une autre page.')));
    return;
  }
  try {
    state.settings = await store.init();
    if (cloudEnabled()) await setupCloud();
    // Demande au navigateur de ne pas effacer les données automatiquement.
    if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
    if (!handleAuthHash()) await render();
    registerServiceWorker();
  } catch (e) {
    fill(view, h('section', {}, h('h1', {}, 'Stockage local indisponible'),
      h('p', {}, 'L’application ne peut pas enregistrer de données sur cet appareil. Vérifiez que vous n’êtes pas en navigation privée, puis rechargez la page.'),
      h('p', { class: 'muted' }, String(e?.message || e))));
  }
})();
