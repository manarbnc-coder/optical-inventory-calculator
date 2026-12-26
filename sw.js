// Service worker : met l'application en cache pour un fonctionnement hors ligne.
// Il ne touche JAMAIS aux données d'inventaire (stockées dans IndexedDB).
const CACHE_VERSION = '1.9.1'; // doit être identique à APP_VERSION dans js/version.js
const CACHE = `inventaire-optique-${CACHE_VERSION}`;
const ASSETS = [
  './', './index.html', './manifest.webmanifest', './css/app.css',
  './js/app.js', './js/backup.js', './js/calc.js', './js/cloud.js', './js/config.js', './js/csv.js', './js/db.js', './js/layout.js', './js/pdf.js', './js/reports.js',
  './js/shop-rules.js',
  './js/shop.js',
  './js/i18n.js',
  './js/views-stock.js',
  './js/views-customers.js',
  './js/views-sales.js',
  './js/views-reports.js',
  './js/shop-reports.js',
  './js/stock-reports.js',
  './js/views-flow.js',
  './js/features.js',
  './js/inventory-stock.js',
  './js/dashboard-rules.js',
  './js/views-work.js',
  './js/views-inventory-close.js', './js/store.js', './js/ui.js', './js/version.js', './js/views-count.js', './js/views-data.js', './js/views-main.js',
  './js/sync.js', './js/sync-rules.js', './js/views-account.js', './js/views-settings.js', './js/xlsx.js', './js/zip.js',
  './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png', './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  // cache: 'reload' évite de mettre en cache une ancienne copie du cache HTTP.
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('inventaire-optique-') && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (req.mode === 'navigate') {
      return (await cache.match('./index.html')) || fetch(req);
    }
    return (await cache.match(req, { ignoreSearch: true })) || fetch(req);
  })());
});
