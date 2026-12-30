/* eslint-disable no-restricted-globals */
// Self-contained worker: no CDN dependency, API cache or protected HTML cache.
const OFFLINE_CACHE = 'smartduka-offline-v4';
const OFFLINE_FALLBACK = '/offline.html';
const LEGACY_CACHES = ['smartduka-pos-api', 'smartduka-pos-pages', 'smartduka-public-pages-v3', 'smartduka-pos-offline'];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(OFFLINE_CACHE);
    await cache.add(new Request(OFFLINE_FALLBACK, { cache: 'reload', credentials: 'omit' }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    await Promise.all(LEGACY_CACHES.map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

// All same-origin document navigations have an offline response, but never
// cache their HTML: authenticated pages may contain sensitive shop information.
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || request.mode !== 'navigate' ||
      url.origin !== self.location.origin ||
      /^\/(api(?:\/|$)|_next(?:\/|$))/.test(url.pathname)) return;
  event.respondWith((async () => {
    try {
      // Do not let the browser HTTP cache resurrect protected workspace HTML.
      return await fetch(request, { cache: 'no-store' });
    } catch {
      const cache = await caches.open(OFFLINE_CACHE);
      const fallback = await cache.match(OFFLINE_FALLBACK);
      return fallback || new Response(
        '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1"><title>SmartDuka offline</title><h1>SmartDuka is offline</h1><p>Reconnect to open your workspace. Pending sales are not cleared by this screen.</p><a href="">Try again</a></html>',
        { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }
      );
    }
  })());
});

// Only foreground POS may sync orders, with authenticated shop/user/branch scope.
async function notifyForeground() {
  const clients = await self.clients.matchAll({ includeUncontrolled: false, type: 'window' });
  for (const client of clients) client.postMessage({ type: 'sync-requested' });
}
self.addEventListener('message', event => {
  if (event.data?.type === 'TRIGGER_SYNC') event.waitUntil(notifyForeground());
});
self.addEventListener('sync', event => {
  if (event.tag === 'sync-pending-orders') event.waitUntil(notifyForeground());
});
