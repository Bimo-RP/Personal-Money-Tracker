/**
 * Personal Money Tracker — STRICT Static-Only Service Worker + Privacy-Safe Web Push
 *
 * Non-negotiable security guardrails (AGENTS.md):
 * - Cache ONLY static app-shell assets: /_next/static/*, /icons/*, /manifest.webmanifest, and same-origin font files.
 * - STRICTLY Network-Only (NEVER stored in Cache Storage):
 *   * /api/* (including /api/bootstrap, /api/transactions/calendar, /api/analytics, /api/push/*, /api/cron/*)
 *   * Any *.supabase.co / *.supabase.in URL
 *   * Any Next.js RSC / App Router payload (RSC, Next-Router-State-Tree, Next-Router-Prefetch headers or _rsc query param)
 *   * Any authenticated or dynamic HTML document (mode === "navigate" or destination === "document")
 * - Web Push payloads MUST remain generic and privacy-safe (zero balances or Rupiah amounts).
 */

const CACHE_NAME = "pmt-static-shell-v1";
const STATIC_FONT_PATTERN = /\.(?:woff2?|ttf|otf)$/i;

const DEFAULT_PUSH_TITLE = "Evening check-in";
const DEFAULT_PUSH_BODY =
  "Any cash or e-wallet spending left to log before midnight WIB?";
const ALLOWED_PUSH_URLS = new Set(["/capture", "/capture?wallet=cash", "/wallets?quickSync=cash"]);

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

function resolveNotificationTargetUrl(action, dataUrl) {
  if (action === "quick-sync-cash") {
    return "/wallets?quickSync=cash";
  }
  if (action === "log-expense") {
    return "/capture";
  }
  if (typeof dataUrl === "string" && ALLOWED_PUSH_URLS.has(dataUrl)) {
    return dataUrl;
  }
  return "/capture";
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

self.addEventListener("push", (event) => {
  let title = DEFAULT_PUSH_TITLE;
  let body = DEFAULT_PUSH_BODY;
  let tag = "pmt-daily-reminder";
  let url = "/capture";

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed.title === "string" && parsed.title.trim()) {
        title = parsed.title.trim().slice(0, 80);
      }
      if (parsed && typeof parsed.body === "string" && parsed.body.trim()) {
        body = parsed.body.trim().slice(0, 180);
      }
      if (parsed && typeof parsed.tag === "string" && parsed.tag.trim()) {
        tag = parsed.tag.trim().slice(0, 64);
      }
      if (parsed && typeof parsed.url === "string" && ALLOWED_PUSH_URLS.has(parsed.url)) {
        url = parsed.url;
      }
    } catch {
      // Fallback safely to generic defaults
    }
  }

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      tag,
      renotify: false,
      data: { url },
      actions: [
        { action: "log-expense", title: "Log Expense" },
        { action: "quick-sync-cash", title: "Quick Sync Cash" },
      ],
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const targetPath = resolveNotificationTargetUrl(
    event.action,
    event.notification.data && event.notification.data.url
  );
  const targetAbsoluteUrl = new URL(targetPath, self.location.origin).href;

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if (
            client.url &&
            client.url.startsWith(self.location.origin) &&
            "focus" in client
          ) {
            return client
              .navigate(targetAbsoluteUrl)
              .catch(() => client)
              .then(() => client.focus());
          }
        }
        return self.clients.openWindow(targetAbsoluteUrl);
      })
  );
});
