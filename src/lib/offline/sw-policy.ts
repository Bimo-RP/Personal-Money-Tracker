const STATIC_FONT_PATTERN = /\.(?:woff2?|ttf|otf)$/i;

export interface SwRequestLike {
  url: string;
  method: string;
  mode?: string;
  destination?: string;
  headers?: Pick<Headers, "has">;
}

/**
 * TypeScript mirror of `public/sw.js` caching allowlist/denylist rules.
 * Guarantees `/api/*`, `*.supabase.co`, Next.js RSC payloads, and HTML documents
 * are NEVER stored in Cache Storage.
 */
export function isCacheableStaticRequest(
  request: SwRequestLike,
  selfOrigin: string
): boolean {
  if (!request || request.method !== "GET") {
    return false;
  }

  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return false;
  }

  if (url.origin !== selfOrigin) {
    return false;
  }

  const host = url.hostname.toLowerCase();
  if (host.endsWith(".supabase.co") || host.endsWith(".supabase.in")) {
    return false;
  }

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

  if (url.searchParams.has("_rsc")) {
    return false;
  }

  if (request.headers) {
    if (
      request.headers.has("RSC") ||
      request.headers.has("Next-Router-State-Tree") ||
      request.headers.has("Next-Router-Prefetch") ||
      request.headers.has("Authorization")
    ) {
      return false;
    }
  }

  if (request.mode === "navigate" || request.destination === "document") {
    return false;
  }

  return (
    pathname.startsWith("/_next/static/") ||
    pathname.startsWith("/icons/") ||
    pathname === "/manifest.webmanifest" ||
    STATIC_FONT_PATTERN.test(pathname)
  );
}
