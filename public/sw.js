const CACHE_VERSION = 'anidub-static-v7';
const PRECACHE_ASSETS = [
  '/',
  '/index.html',
  '/theme-init.js',
  '/manifest.webmanifest?v=3',
  '/anidub-icon.svg?v=3',
  '/anidub-icon-48.png?v=3',
  '/anidub-icon-96.png?v=3',
  '/anidub-icon-192.png?v=3',
  '/anidub-icon-512.png?v=3',
  '/apple-touch-icon.png?v=3',
  '/favicon.ico',
];

const OFFLINE_FALLBACK_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Offline — AniDub India</title>
  <style>
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #0B0A10;
      color: #F4F3FA;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      padding: 24px;
      text-align: center;
    }
    .card {
      max-width: 400px;
      padding: 28px 24px;
      border-radius: 20px;
      background: #12141E;
      border: 1px solid #292B39;
    }
    h1 { font-size: 20px; margin: 0 0 8px; }
    p { font-size: 14px; color: #A1A5B5; line-height: 1.5; margin: 0 0 18px; }
    button {
      height: 44px;
      padding: 0 20px;
      border-radius: 12px;
      border: none;
      background: #7C5CFF;
      color: #fff;
      font-weight: 700;
      cursor: pointer;
    }
  </style>
</head>
<body>
  <div class="card">
    <h1>You're currently offline</h1>
    <p>Reconnect to the internet to browse live regional dubbed anime updates on AniDub India.</p>
    <button onclick="window.location.reload()">Try Again</button>
  </div>
</body>
</html>`;

/**
 * Ensures cached/returned HTML responses are clean (non-redirected, status 200,
 * non-empty text/html). Browsers reject redirected responses returned directly
 * for navigation requests from a Service Worker.
 */
async function normalizeHtmlShellResponse(response) {
  if (!response || !response.ok) return null;
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (contentType && !contentType.includes('text/html')) return null;

  const body = await response.clone().text();
  if (!body || !body.trim()) return null;

  if (!response.redirected && response.status === 200) {
    return response.clone();
  }

  const headers = new Headers(response.headers);
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'text/html; charset=utf-8');
  }
  return new Response(body, {
    status: 200,
    statusText: 'OK',
    headers,
  });
}

async function cacheAppShell(cache, response) {
  const clean = await normalizeHtmlShellResponse(response);
  if (!clean) return false;
  await Promise.all([
    cache.put('/index.html', clean.clone()),
    cache.put('/', clean.clone()),
  ]);
  return true;
}

async function getCachedAppShell() {
  const candidates = [
    await caches.match('/index.html', { ignoreSearch: true }),
    await caches.match('/', { ignoreSearch: true }),
  ];

  for (const candidate of candidates) {
    if (!candidate) continue;
    const clean = await normalizeHtmlShellResponse(candidate);
    if (clean) return clean;
  }

  return null;
}

async function precacheAppAssets() {
  const cache = await caches.open(CACHE_VERSION);

  await Promise.allSettled(
    PRECACHE_ASSETS.map(async (assetUrl) => {
      try {
        const isShellPath = assetUrl === '/' || assetUrl === '/index.html';
        const response = await fetch(assetUrl, {
          cache: isShellPath ? 'reload' : 'default',
        });
        if (!response || !response.ok) return;

        if (isShellPath) {
          await cacheAppShell(cache, response);
          return;
        }

        if (response.redirected) {
          const body = await response.arrayBuffer();
          const headers = new Headers(response.headers);
          await cache.put(
            assetUrl,
            new Response(body, { status: 200, statusText: 'OK', headers })
          );
          return;
        }

        await cache.put(assetUrl, response);
      } catch {
        // Ignore individual asset precache errors so the app shell still caches
      }
    })
  );
}

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING' && typeof self.skipWaiting === 'function') {
    self.skipWaiting();
  }
});

self.addEventListener('install', (event) => {
  if (typeof self.skipWaiting === 'function') {
    self.skipWaiting();
  }
  event.waitUntil(precacheAppAssets().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_VERSION)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

/**
 * CRITICAL CACHE SAFETY:
 * Strictly BYPASS /api/* (including /api/profiles/* and /api/community/*), /ws/*, Clerk auth URLs,
 * and non-GET requests (network-only).
 * Never cache API or auth responses so Admin Dashboard, Community Hub D1 data, and login sessions never go stale.
 */
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Never intercept cross-origin, API, Profiles, Community, or Clerk authentication requests
  if (
    url.origin !== self.location.origin ||
    url.hostname.includes('clerk') ||
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/api/profiles/') ||
    url.pathname.startsWith('/api/community/') ||
    url.pathname.startsWith('/ws/') ||
    url.pathname.includes('clerk')
  ) {
    return;
  }

  // Network-first for HTML SPA navigation with robust cached app-shell fallback
  if (
    request.mode === 'navigate' ||
    (request.headers.get('accept') || '').includes('text/html')
  ) {
    event.respondWith(
      fetch(request)
        .then(async (response) => {
          if (response && response.ok && response.type === 'basic') {
            const clean = await normalizeHtmlShellResponse(response.clone());
            if (clean) {
              caches
                .open(CACHE_VERSION)
                .then((cache) => cacheAppShell(cache, clean.clone()))
                .catch(() => {});
              return response;
            }
          }

          // Fall back to cached shell on 5xx or empty/broken navigation responses
          if (!response || response.status >= 500) {
            const cachedShell = await getCachedAppShell();
            if (cachedShell) return cachedShell;
          }

          return response;
        })
        .catch(async () => {
          const cachedShell = await getCachedAppShell();
          if (cachedShell) return cachedShell;
          return new Response(OFFLINE_FALLBACK_HTML, {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          });
        })
    );
    return;
  }

  // Lightweight cache-first with background update for static same-origin assets
  const isStaticAsset = /\.(js|css|png|jpg|jpeg|svg|webp|woff2?|ico|webmanifest)$/i.test(
    url.pathname
  );
  if (!isStaticAsset) return;

  event.respondWith(
    caches.match(request).then((cachedResponse) => {
      const fetchPromise = fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.ok && networkResponse.type === 'basic') {
            const responseClone = networkResponse.clone();
            caches
              .open(CACHE_VERSION)
              .then((cache) => cache.put(request, responseClone))
              .catch(() => {});
          }
          return networkResponse;
        })
        .catch(() => cachedResponse);

      return cachedResponse || fetchPromise;
    })
  );
});
