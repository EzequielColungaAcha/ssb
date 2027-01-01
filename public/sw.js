const CACHE_NAME = 'ssb-pos-app-v__APP_VERSION__';
const CACHE_PREFIX = 'ssb-pos-app-';
const SHELL_URLS = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
];
const PRECACHE_URLS = ['__SSB_PRECACHE__'];
const acceptedClients = new Set();

function injectedPrecacheUrls() {
  if (PRECACHE_URLS.length === 1 && PRECACHE_URLS[0] === '__SSB_PRECACHE__') {
    return null;
  }
  return PRECACHE_URLS;
}

async function precacheBuild() {
  const cache = await caches.open(CACHE_NAME);
  const injected = injectedPrecacheUrls();
  if (injected) {
    await cache.addAll(injected);
    return;
  }

  await cache.addAll(SHELL_URLS);
  try {
    const response = await fetch('./index.html', { cache: 'no-store' });
    if (!response.ok) return;
    const html = await response.clone().text();
    await cache.put('./index.html', response);
    const assetUrls = [
      ...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g),
    ].map((match) => match[1]);
    if (assetUrls.length > 0) {
      await cache.addAll(assetUrls);
    }
  } catch {
    // Offline install keeps the static shell.
  }
}

async function deleteOldSsbCachesIfReady() {
  const windows = await self.clients.matchAll({
    type: 'window',
    includeUncontrolled: true,
  });
  if (windows.length === 0) return;
  if (!windows.every((client) => acceptedClients.has(client.id))) return;

  const cacheNames = await caches.keys();
  await Promise.all(
    cacheNames
      .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
      .map((name) => caches.delete(name))
  );
}

function rememberClient(event) {
  const clientId = event.source && event.source.id;
  if (clientId) acceptedClients.add(clientId);
}

self.addEventListener('install', (event) => {
  event.waitUntil(precacheBuild());
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('message', (event) => {
  if (event.data !== 'ssb-accept-update' && event.data !== 'ssb-client-ready') {
    return;
  }
  rememberClient(event);
  event.waitUntil(deleteOldSsbCachesIfReady());
});

async function matchFromCaches(request) {
  const current = await caches.open(CACHE_NAME);
  const currentMatch = await current.match(request);
  if (currentMatch) return currentMatch;
  const cacheNames = await caches.keys();
  for (const name of cacheNames) {
    if (name === CACHE_NAME || !name.startsWith(CACHE_PREFIX)) continue;
    const cached = await caches.open(name).then((cache) => cache.match(request));
    if (cached) return cached;
  }
  return undefined;
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const request = event.request;
  const url = new URL(request.url);

  if (
    url.pathname.startsWith('/api/') ||
    url.pathname === '/health' ||
    url.pathname.endsWith('/version.json')
  ) {
    event.respondWith(fetch(request));
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const responseToCache = response.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put('./index.html', responseToCache);
          });
          return response;
        })
        .catch(() => matchFromCaches('./index.html'))
    );
    return;
  }

  event.respondWith(
    matchFromCaches(request).then((cachedResponse) => {
      if (cachedResponse) return cachedResponse;

      return fetch(request).then((response) => {
        if (!response || response.status !== 200 || response.type === 'opaque') {
          return response;
        }

        const responseToCache = response.clone();
        caches.open(CACHE_NAME).then((cache) => {
          cache.put(request, responseToCache);
        });

        return response;
      });
    })
  );
});
