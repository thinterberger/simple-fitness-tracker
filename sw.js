// @ts-check
// Offline support: serve the app from cache instantly, refresh the cache in the background.
// A new deploy is picked up on the next launch after the one that fetched it.
const CACHE = 'fitness-v1';
// Tell TypeScript this file runs as a service worker (not a page or plain worker).
const sw = /** @type {ServiceWorkerGlobalScope} */ (/** @type {unknown} */ (self));
const ASSETS = [
  './',
  './index.html',
  './app.css',
  './app.js',
  './manifest.webmanifest',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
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
  // Keep the worker alive until the background refresh is written to the cache.
  e.waitUntil(fresh.catch(() => {}));
});
