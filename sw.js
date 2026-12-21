// @ts-check
const CACHE = 'fitness-v2';
const sw = /** @type {ServiceWorkerGlobalScope} */ (/** @type {unknown} */ (self));
const ASSETS = [
  './',
  './index.html',
  './app.css',
  './app.js',
  './manifest.webmanifest',
  './assets/icon.svg',
  './assets/icon-192.png',
  './assets/icon-512.png',
];

sw.addEventListener('install', e => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then(c => c.addAll(ASSETS))
      .then(() => sw.skipWaiting()),
  );
});

sw.addEventListener('activate', e => {
  e.waitUntil(
    caches
      .keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => sw.clients.claim()),
  );
});

sw.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  const cache = caches.open(CACHE);
  const fresh = cache.then(c =>
    fetch(req).then(async res => {
      if (res.ok) await c.put(req, res.clone());
      return res;
    }),
  );
  e.respondWith(
    cache.then(c => c.match(req, { ignoreSearch: true })).then(cached => cached || fresh.catch(() => Response.error())),
  );
  e.waitUntil(fresh.catch(() => {}));
});
