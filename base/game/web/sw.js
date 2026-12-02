/* Art Block Puzzle — service worker (app-shell cache, offline play) */
'use strict';
const CACHE = 'abp-v2';
const ASSETS = [
  './', './index.html', './style.css', './config.js',
  './js/rng.js', './js/art.js', './js/game.js', './js/meta.js',
  './manifest.webmanifest', './icon.svg',
  './levels/manifest.json',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys =>
    Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // network-first for level JSON/images so updates win; cache fallback offline
  e.respondWith(
    fetch(e.request).then(res => {
      if (res.ok && (url.pathname.includes('/levels/') || url.pathname.endsWith('.json'))) {
        const clone = res.clone();
        caches.open(CACHE).then(c => c.put(e.request, clone));
      }
      return res;
    }).catch(() => caches.match(e.request).then(r => r || caches.match('./index.html')))
  );
});
