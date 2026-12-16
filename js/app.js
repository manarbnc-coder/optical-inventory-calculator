// Point d'entrée : démarrage, navigation (routes #/...), gestion globale des erreurs.
import * as store from './store.js';
import { h, fill, showError, state } from './ui.js';
import { homeView, newView, historyView, sessionView, calcView } from './views-main.js';
import { countView, locationView } from './views-count.js';
import { setupView, settingsView, brandsView, locationsView, classesView } from './views-settings.js';

const routes = [
  [/^\/$/, homeView, 'home'],
  [/^\/new$/, newView, 'home'],
  [/^\/count$/, countView, 'count'],
  [/^\/count\/([\w-]+)$/, locationView, 'count'],
  [/^\/calc$/, calcView, 'calc'],
  [/^\/history$/, historyView, 'history'],
  [/^\/history\/([\w-]+)$/, sessionView, 'history'],
  [/^\/setup$/, setupView, 'settings'],
  [/^\/settings$/, settingsView, 'settings'],
  [/^\/settings\/brands$/, brandsView, 'settings'],
  [/^\/settings\/locations$/, locationsView, 'settings'],
  [/^\/settings\/classes$/, classesView, 'settings'],
];

const view = document.getElementById('view');
let renderId = 0;

async function render() {
  const id = ++renderId;
  let path = location.hash.replace(/^#/, '') || '/';
  if (!state.settings.setupDone && path !== '/setup' && !path.startsWith('/settings')) path = '/setup';
  const match = routes.find(([re]) => re.test(path)) || routes[0];
  const params = path.match(match[0])?.slice(1) || [];
  try {
    const el = await match[1](...params);
    if (id !== renderId) return; // une navigation plus récente a eu lieu
    fill(view, el);
    window.scrollTo(0, 0);
  } catch (e) {
    showError(e);
    fill(view, h('section', {}, h('h1', {}, 'Impossible d’afficher cet écran'), h('p', {}, String(e?.message || e)),
      h('a', { class: 'btn', href: '#/' }, 'Accueil')));
  }
  document.querySelectorAll('#tabs a').forEach((a) => a.classList.toggle('active', a.dataset.tab === match[2]));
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
window.addEventListener('hashchange', render);

(async function start() {
  if (window.top !== window.self) {
    fill(view, h('section', {}, h('h1', {}, 'Ouverture refusée'), h('p', {}, 'Ouvrez l’application directement, pas dans une autre page.')));
    return;
  }
  try {
    state.settings = await store.init();
    // Demande au navigateur de ne pas effacer les données automatiquement.
    if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
    await render();
    registerServiceWorker();
  } catch (e) {
    fill(view, h('section', {}, h('h1', {}, 'Stockage local indisponible'),
      h('p', {}, 'L’application ne peut pas enregistrer de données sur cet appareil. Vérifiez que vous n’êtes pas en navigation privée, puis rechargez la page.'),
      h('p', { class: 'muted' }, String(e?.message || e))));
  }
})();
