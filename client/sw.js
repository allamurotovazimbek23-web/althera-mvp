'use strict';

/* ALTHERA service worker: offline app shell + lesson caching.
   Strategy: precache shell; stale-while-revalidate for module/lesson GETs;
   network-only for everything else (auth, payments, mentor). */
const CACHE = 'althera-v1';
const SHELL = [
  'index.html', 'manifest.webmanifest', 'icon.svg',
  'css/style.css', 'js/i18n.js', 'js/tg.js', 'js/api.js', 'js/ui.js', 'js/app.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const isLessonApi = (url) =>
  url.pathname.startsWith('/api/modules') || (url.pathname.startsWith('/api/lessons/') && !url.pathname.endsWith('/complete'));

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return; // never cache writes
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html')) {
    event.respondWith(
      fetch(req).then((res) => { caches.open(CACHE).then((c) => c.put('index.html', res.clone())); return res; })
        .catch(() => caches.match('index.html'))
    );
    return;
  }

  if (isLessonApi(url)) {
    // Stale-while-revalidate: answer from cache instantly, refresh in background.
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        const refresh = fetch(req).then((res) => {
          if (res.ok) cache.put(req, res.clone());
          return res;
        }).catch(() => cached);
        return cached || refresh;
      })
    );
    return;
  }

  if (url.pathname.startsWith('/api/')) return; // network-only for auth/payments/mentor

  event.respondWith(
    caches.match(req).then((cached) => cached || fetch(req))
  );
});
