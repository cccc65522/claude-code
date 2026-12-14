// Offline support for the app itself: network first for freshness, cache as the fallback.
// Market data from CoinGecko is another origin and passes straight through; the app keeps its
// own copy of the last answers in localStorage (js/api.js), so it still shows data offline.
// Only this app's own old caches are cleaned up: other apps on the same origin share Cache Storage.
const CACHE = 'biheng-crypto-v1';
const CORE = [
  './', 'index.html', 'css/app.css', 'manifest.webmanifest',
  'icons/icon.svg', 'icons/apple-touch-icon.png', 'icons/icon-192.png',
  'js/app.js', 'js/api.js', 'js/alerts.js', 'js/chart.js', 'js/csv.js', 'js/dca.js',
  'js/format.js', 'js/ledger.js', 'js/store.js', 'js/ui.js'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('biheng-crypto-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || (e.request.mode === 'navigate' ? caches.match('index.html') : Response.error())))
  );
});
// Tapping a price-alert notification brings the app to the front.
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const win = list.find(c => new URL(c.url).pathname.startsWith(new URL(self.registration.scope).pathname));
    return win ? win.focus() : self.clients.openWindow('./#alerts');
  }));
});
