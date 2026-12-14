// Offline support: network first for freshness, cache as the fallback.
// Only this app's own old caches are cleaned up: other apps on the same origin share Cache Storage.
const CACHE = 'groove-studio-v4';
const CORE = [
  './', 'index.html', 'css/app.css', 'manifest.webmanifest', 'icons/icon.svg', 'icons/apple-touch-icon.png',
  'js/app.js',
  'js/core/theory.js', 'js/core/song.js', 'js/core/patches.js', 'js/core/schedule.js', 'js/core/wav.js',
  'js/core/analysis.js', 'js/core/history.js', 'js/core/demos.js', 'js/core/midi.js', 'js/core/share.js', 'js/core/arp.js', 'js/core/transcribe.js',
  'js/core/harmony.js', 'js/core/accompany.js',
  'js/audio/engine.js', 'js/audio/synth.js', 'js/audio/drums.js', 'js/audio/pluck.js', 'js/audio/pluck-dsp.js',
  'js/audio/pluck-worklet.js', 'js/audio/render.js', 'js/audio/mic.js', 'js/audio/mic-worklet.js',
  'js/ui/dom.js', 'js/ui/arrange.js', 'js/ui/edit.js', 'js/ui/drum-grid.js', 'js/ui/piano-roll.js',
  'js/ui/sound.js', 'js/ui/mixer.js', 'js/ui/keyboard.js', 'js/ui/hum.js', 'js/ui/compose.js'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('groove-studio-') && k !== CACHE).map(k => caches.delete(k))))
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
