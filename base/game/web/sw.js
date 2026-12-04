/* =========================================================================
   Art Block Puzzle — service worker
   Offline-first app shell. ONE place to bump on deploy: BUILD below.
   Shell assets are cache-first (precached, URLs match index.html exactly).
   Level JSON/images are network-first so new content wins, cached for offline.
   ========================================================================= */
'use strict';

const BUILD = '15';                 // CI stamps a unique id per deploy; this is the baseline
const CACHE = 'abp-shell-' + BUILD;

/* App shell — these URLs must match exactly what index.html requests
   (no ?v= query strings anymore, so precache hits on offline load). */
const SHELL = [
  './',
  './index.html',
  './style.css',
  './config.js',
  './manifest.webmanifest',
  './icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-512-any.png',
  './icons/apple-touch-180.png',
  './icons/favicon-32.png',
  './js/rng.js',
  './js/art.js',
  './js/game.js',
  './js/meta.js',
  './fonts/fredoka-400.woff2',
  './fonts/fredoka-500.woff2',
  './fonts/fredoka-600.woff2',
  './fonts/fredoka-700.woff2',
  './levels/manifest.json',
];

self.addEventListener('install', e => {
  // Note: no skipWaiting() here — a new SW waits so the client can offer an
  // "update ready" refresh instead of swapping assets mid-game. A first-ever
  // install still activates immediately (nothing is controlling the page).
  e.waitUntil(
    caches.open(CACHE)
      // addAll is atomic; use individual puts so one missing asset can't abort install
      .then(c => Promise.all(SHELL.map(u => c.add(u).catch(() => {}))))
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', e => {
  if (e.data === 'skipWaiting') self.skipWaiting();
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;   // never touch cross-origin (CDN levels etc.)

  const isLevel = url.pathname.includes('/levels/');

  if (isLevel) {
    // network-first: fresh content wins, fall back to cache offline
    e.respondWith(
      fetch(req).then(res => {
        if (res && res.ok) {
          const clone = res.clone();
          caches.open(CACHE).then(c => c.put(req, clone));
        }
        return res;
      }).catch(() => caches.match(req))
    );
    return;
  }

  // app shell: cache-first, then network, with index.html as navigation fallback
  e.respondWith(
    caches.match(req).then(hit => hit || fetch(req).then(res => {
      if (res && res.ok) {
        const clone = res.clone();
        caches.open(CACHE).then(c => c.put(req, clone));
      }
      return res;
    }).catch(() => {
      if (req.mode === 'navigate') return caches.match('./index.html');
      return Response.error();
    }))
  );
});
