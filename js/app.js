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
window.addEventListener('hashchange', render);

(async function start() {
  try {
    state.settings = await store.init();
    // Demande au navigateur de ne pas effacer les données automatiquement.
    if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
    await render();
  } catch (e) {
    fill(view, h('section', {}, h('h1', {}, 'Stockage local indisponible'),
      h('p', {}, 'L’application ne peut pas enregistrer de données sur cet appareil. Vérifiez que vous n’êtes pas en navigation privée, puis rechargez la page.'),
      h('p', { class: 'muted' }, String(e?.message || e))));
  }
})();
