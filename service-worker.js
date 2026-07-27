'use strict';

const CACHE_NAME = 'aithereal-nutrition-v1.1.2';

const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './pdf-report.js',
  './manifest.json',
  './icon-192.png',
  './icon-512.png'
];

// App code is fetched from the network first, so a deployment is picked up on
// the next load instead of being masked by an old cached copy. Icons and the
// PDF libraries stay cache-first, because they rarely change and they are big.
const ALWAYS_FRESH = ['/index.html', '/app.js', '/pdf-report.js', '/styles.css', '/manifest.json'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

function isFreshTarget(request) {
  if (request.mode === 'navigate') return true;
  const path = new URL(request.url).pathname;
  return path.endsWith('/') || ALWAYS_FRESH.some((name) => path.endsWith(name));
}

function storeCopy(request, response) {
  if (!response || response.status !== 200 || response.type === 'opaque') return response;
  const copy = response.clone();
  caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
  return response;
}

async function networkFirst(request) {
  try {
    return storeCopy(request, await fetch(request));
  } catch (error) {
    return (await caches.match(request)) || caches.match('./index.html');
  }
}

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  try {
    return storeCopy(request, await fetch(request));
  } catch (error) {
    return caches.match('./index.html');
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(isFreshTarget(request) ? networkFirst(request) : cacheFirst(request));
});
