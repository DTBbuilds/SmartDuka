/* eslint-disable no-restricted-globals */
importScripts('https://storage.googleapis.com/workbox-cdn/releases/7.0.0/workbox-sw.js');

const SW_VERSION = '3.0.0'; // Public navigation only; no shared API cache
const OFFLINE_FALLBACK = '/offline.html';

const sendMessageToClients = async (type, payload) => {
  const clients = await self.clients.matchAll({ includeUncontrolled: true, type: 'window' });
  for (const client of clients) {
    client.postMessage({ type, payload });
  }
};

/**
 * MULTI-TENANCY SECURITY NOTE:
 * 
 * Background sync of pending orders is DISABLED in the service worker.
 * This is intentional for multi-tenancy security reasons:
 * 
 * 1. The service worker doesn't have access to the current user's shopId
 * 2. Syncing orders without shopId verification could leak data between shops
 * 3. Manual sync from the POS page has proper shopId context and auth token
 * 
 * Authenticated foreground POS handles reconnect and periodic sync. The worker only sends a wake-up signal.
 * This ensures proper multi-tenant isolation.
 */

self.addEventListener('message', (event) => {
  const data = event?.data;
  if (!data || typeof data !== 'object') return;
  
  if (data.type === 'TRIGGER_SYNC') {
    // Notify client to handle sync with proper shopId context
    // The actual sync is handled by the POS page with proper auth
    sendMessageToClients('sync-requested', { 
      message: 'Foreground sync requested.' 
    });
  }
});

self.addEventListener('sync', (event) => {
  if (event.tag === 'sync-pending-orders') {
    // Don't auto-sync - notify client instead for multi-tenancy safety
    event.waitUntil(
      sendMessageToClients('sync-requested', { 
        message: 'Foreground sync requested.' 
      })
    );
  }
});

self.workbox?.core?.setCacheNameDetails({ prefix: 'smartduka-pos', suffix: SW_VERSION });
self.workbox?.core?.clientsClaim();
// Use self.skipWaiting() instead of workbox.core.skipWaiting() (recommended in Workbox v6+)
self.skipWaiting();

// Pre-cache the offline fallback page on install
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open('smartduka-pos-offline').then((cache) => cache.add(OFFLINE_FALLBACK))
  );
});

if (self.workbox) {
  const { routing, strategies, expiration } = self.workbox;

  // Authenticated API responses must never enter a shared browser cache.
  // The application owns tenant-scoped local storage and the sales outbox.
  // Cache only explicitly public navigations. A protected workspace cannot
  // be bootstrapped using a stale cached HTML response.
  routing.registerRoute(
    ({ request, url }) => request.mode === 'navigate' &&
      url.origin === self.location.origin &&
      ['/', '/about', '/contact', '/privacy', '/terms', '/pricing'].includes(url.pathname),
    new strategies.NetworkFirst({
      cacheName: 'smartduka-public-pages-v3',
      networkTimeoutSeconds: 3,
      plugins: [{ handlerDidError: async () => caches.match(OFFLINE_FALLBACK) }],
    }),
    'GET',
  );
} else {
  console.warn('Workbox could not be loaded. Offline caching disabled.');
}

// Remove legacy shared API and protected-navigation cache entries only.
// Never touch IndexedDB or any unsynchronised sale.
self.addEventListener('activate', event => {
  event.waitUntil(Promise.all(['smartduka-pos-api','smartduka-pos-pages'].map(name=>caches.delete(name))));
});
