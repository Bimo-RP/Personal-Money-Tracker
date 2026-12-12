/**
 * Personal Money Tracker — STRICT Static-Only Service Worker
 *
 * Non-negotiable security guardrails (AGENTS.md):
 * - Cache ONLY static app-shell assets: /_next/static/*, /icons/*, /manifest.webmanifest, and same-origin font files.
 * - STRICTLY Network-Only (NEVER stored in Cache Storage):
 *   * /api/* (including /api/bootstrap, /api/transactions/calendar, /api/analytics)
 *   * Any *.supabase.co / *.supabase.in URL
 *   * Any Next.js RSC / App Router payload (RSC, Next-Router-State-Tree, Next-Router-Prefetch headers or _rsc query param)
 *   * Any authenticated or dynamic HTML document (mode === "navigate" or destination === "document")
 */

const CACHE_NAME = "pmt-static-shell-v1";
const STATIC_FONT_PATTERN = /\.(?:woff2?|ttf|otf)$/i;

function isCacheableStaticRequest(request, selfOrigin) {
  if (!request || request.method !== "GET") {
    return false;
  }

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return false;
  }

  // Strictly same-origin only (blocks *.supabase.co and all third-party origins)
  if (url.origin !== selfOrigin) {
    return false;
  }

  // Defense-in-depth denylist for Supabase hosts
  const host = url.hostname.toLowerCase();
  if (host.endsWith(".supabase.co") || host.endsWith(".supabase.in")) {
    return false;
  }

  // NEVER cache API routes, auth routes, or the service worker script itself
  const pathname = url.pathname;
  if (
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    pathname === "/auth" ||
    pathname.startsWith("/auth/") ||
    pathname === "/login" ||
    pathname === "/sw.js"
  ) {
    return false;
  }

  // NEVER cache Next.js RSC payloads or router prefetches
  if (url.searchParams.has("_rsc")) {
    return false;
  }

  if (request.headers && typeof request.headers.has === "function") {
    if (
      request.headers.has("RSC") ||
      request.headers.has("Next-Router-State-Tree") ||
      request.headers.has("Next-Router-Prefetch") ||
      request.headers.has("Authorization")
    ) {
      return false;
    }
  }

  // NEVER cache dynamic/authenticated HTML documents
  if (request.mode === "navigate" || request.destination === "document") {
    return false;
  }

  // STRICT ALLOWLIST: static app-shell assets ONLY
  return (
    pathname.startsWith("/_next/static/") ||
    pathname.startsWith("/icons/") ||
    pathname === "/manifest.webmanifest" ||
    STATIC_FONT_PATTERN.test(pathname)
  );
}

function isResponseSafeToCache(response) {
  if (!response || !response.ok || response.type !== "basic") {
    return false;
  }
  const cacheControl = (response.headers.get("cache-control") || "").toLowerCase();
  if (cacheControl.includes("no-store") || cacheControl.includes("private")) {
    return false;
  }
  return true;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        cache.addAll([
          "/manifest.webmanifest",
          "/icons/icon-192.png",
          "/icons/icon-512.png",
        ])
      )
      .catch(() => undefined)
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "PURGE_ALL_CACHES") {
    event.waitUntil(
      caches
        .keys()
        .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
    );
  }
});

self.addEventListener("fetch", (event) => {
  if (!isCacheableStaticRequest(event.request, self.location.origin)) {
    // STRICTLY Network-Only: do not touch Cache Storage at all
    return;
  }

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(event.request);
      if (cached) {
        return cached;
      }
      const networkResponse = await fetch(event.request);
      if (isResponseSafeToCache(networkResponse)) {
        cache.put(event.request, networkResponse.clone()).catch(() => undefined);
      }
      return networkResponse;
    })
  );
});
