const CACHE_NAME = 'ssb-pos-app-v1.3.10';
const CACHE_PREFIX = 'ssb-pos-app-';
const SHELL_URLS = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
];
const PRECACHE_URLS = ["./","./index.html","./manifest.json","./icon-192.png","./icon-512.png","./assets/CashDrawerView-Db5w7FYJ.js","./assets/MateriaPrimaView-Dl__Wdha.js","./assets/MetricsView-BQl81pci.js","./assets/PriceHistoryAccordion-BEcJWpsV.js","./assets/ProductsView-ZSYbUQ-W.js","./assets/SalesView-BWyuxgto.js","./assets/SettingsView-C9G_ulrf.js","./assets/button-BNDjKxr6.js","./assets/dataBackup-CvQgMTOn.js","./assets/download-BCl6yEXQ.js","./assets/filter-G-NVeSGl.js","./assets/index-4SUfVrB8.css","./assets/index-raZQ0JRO.js","./assets/kdsQueue-BH2Tvear.js","./assets/kdsResend-xGMkfPwd.js","./assets/monitor-B66ulgJj.js","./assets/plus-B6z4CQgA.js"];
const acceptedClients = new Set();

function injectedPrecacheUrls() {
  if (PRECACHE_URLS.length === 1 && PRECACHE_URLS[0] === '__SSB_PRECACHE__') {
    return null;
  }
  return PRECACHE_URLS;
}

function isImmutableAsset(url) {
  return /\/assets\/[^/]+-[A-Za-z0-9_-]{6,}\.(?:js|css)$/.test(url);
}

async function copyImmutableFromOldCaches(cache, url) {
  if (!isImmutableAsset(url)) return false;
  const cacheNames = await caches.keys();
  for (const name of cacheNames) {
    if (name === CACHE_NAME || !name.startsWith(CACHE_PREFIX)) continue;
    const hit = await caches.open(name).then((old) => old.match(url));
    if (hit) {
      await cache.put(url, hit);
      return true;
    }
  }
  return false;
}

async function precacheUrls(cache, urls) {
  for (const url of urls) {
    if (await cache.match(url)) continue;
    if (await copyImmutableFromOldCaches(cache, url)) continue;
    await cache.add(url);
  }
}

async function precacheBuild() {
  const cache = await caches.open(CACHE_NAME);
  const injected = injectedPrecacheUrls();
  if (injected) {
    await precacheUrls(cache, injected);
    return;
  }

  await precacheUrls(cache, SHELL_URLS);
  try {
    const response = await fetch('./index.html', { cache: 'no-store' });
    if (!response.ok) return;
    const html = await response.clone().text();
    await cache.put('./index.html', response);
    const assetUrls = [
      ...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g),
    ].map((match) => match[1]);
    if (assetUrls.length > 0) {
      await precacheUrls(cache, assetUrls);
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

let shellWriteGeneration = 0;

function isShellNavigation(url) {
  const path = url.pathname.replace(/\/+$/, '') || '/';
  return (
    path === '/ssb' ||
    path === '/ssb/index.html' ||
    path === '/' ||
    path === '/index.html' ||
    path.endsWith('/ssb') ||
    path.endsWith('/index.html')
  );
}

async function isValidShellResponse(response) {
  if (!response || !response.ok) return false;
  const type = response.headers.get('content-type') || '';
  if (!type.includes('text/html')) return false;
  const html = await response.clone().text();
  return (
    html.includes('id="root"') &&
    (html.includes('/ssb/') || html.includes('src="/src/main.tsx"') || html.includes('Súper Smash Burger'))
  );
}

async function rememberShell(response, generation) {
  if (generation !== shellWriteGeneration) return;
  if (!(await isValidShellResponse(response))) return;
  if (generation !== shellWriteGeneration) return;
  const cache = await caches.open(CACHE_NAME);
  await cache.put('./index.html', response.clone());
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
      (async () => {
        const cached = await matchFromCaches('./index.html');
        const generation = ++shellWriteGeneration;
        const network = fetch(request).then(async (response) => {
          if (isShellNavigation(url)) {
            event.waitUntil(rememberShell(response, generation));
          }
          return response;
        });
        try {
          if (self.navigator.onLine) {
            const response = await network;
            if (response && response.ok) return response;
            return cached || response;
          }
          const response = await Promise.race([
            network,
            new Promise((_, reject) =>
              setTimeout(() => reject(new Error('navigate-timeout')), 4000)
            ),
          ]);
          if (response && response.ok) return response;
          return cached || response;
        } catch {
          return cached || network;
        }
      })()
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
