import type { PrecacheEntry, RuntimeCaching, SerwistGlobalConfig } from "serwist";
import { CacheFirst, ExpirationPlugin, NetworkFirst, Serwist } from "serwist";

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

const runtimeCaching: RuntimeCaching[] = [
  {
    matcher: ({ request, sameOrigin }) => sameOrigin && request.destination === "document",
    // Network-first so online visitors always get the latest HTML (e.g. the
    // home page's "latest" lists). Stale-while-revalidate served the previously
    // cached document first, so newly published posts were missing until a
    // second visit. The cache is only used when offline or the network stalls.
    handler: new NetworkFirst({ cacheName: "sigint-pages", networkTimeoutSeconds: 5 }),
  },
  {
    matcher: ({ request, sameOrigin }) => sameOrigin && request.destination === "image",
    handler: new CacheFirst({
      cacheName: "sigint-images",
      plugins: [new ExpirationPlugin({ maxEntries: 80, maxAgeSeconds: 60 * 60 * 24 * 30, purgeOnQuotaError: true })],
    }),
  },
];

const OFFLINE_URL = "/offline";
const OFFLINE_CACHE = "sigint-offline";

// The offline page is cached by this worker itself rather than through
// Serwist's precache: @serwist/next drops the whole precache manifest
// (including `additionalPrecacheEntries`) under `next dev`, which left the
// fallback missing in development. Re-fetched on every install, so each
// deploy's worker carries that deploy's offline page.
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(OFFLINE_CACHE).then((cache) => cache.add(OFFLINE_URL)));
});

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  // Activate a new worker as soon as it installs. Pages are fetched
  // network-first, so visitors already get fresh HTML; there is nothing for
  // them to confirm, and a manual "reload to update" step only confused people.
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching,
});

// A document request that neither the network nor the page cache could
// answer (an unvisited page while offline) gets the offline page instead of
// a raw network error.
serwist.setCatchHandler(async ({ request }) => {
  if (request.destination === "document") {
    const offline = await caches.match(OFFLINE_URL, { cacheName: OFFLINE_CACHE });
    if (offline) return offline;
  }
  return Response.error();
});

serwist.addEventListeners();
