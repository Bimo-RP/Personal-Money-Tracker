import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import type { Database } from "@/types/database";
import { getSupabaseEnv } from "@/lib/supabase/env";
import { PRIVATE_NO_STORE_HEADERS } from "@/lib/http/response";

const PUBLIC_PATHS = ["/login", "/auth/callback"];

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

function applyPrivateHeaders(response: NextResponse): NextResponse {
  response.headers.set("Cache-Control", PRIVATE_NO_STORE_HEADERS["Cache-Control"]);
  response.headers.set("X-Robots-Tag", PRIVATE_NO_STORE_HEADERS["X-Robots-Tag"]);
  return response;
}

function copyCookies(from: NextResponse, to: NextResponse): NextResponse {
  for (const cookie of from.cookies.getAll()) {
    to.cookies.set(cookie);
  }
  return to;
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // Server-to-server cron routes authenticate strictly via Bearer CRON_SECRET inside the route handler
  if (pathname.startsWith("/api/cron/")) {
    return applyPrivateHeaders(NextResponse.next({ request }));
  }

  let supabaseResponse = NextResponse.next({ request });

  const { url, anonKey } = getSupabaseEnv();
  const supabase = createServerClient<Database>(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });
        supabaseResponse = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => {
          supabaseResponse.cookies.set(name, value, options);
        });
      },
    },
  });

  // Always verify user with Supabase Auth server — never rely on getSession()
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const publicRoute = isPublicPath(pathname);

  if (!user && !publicRoute) {
    if (pathname.startsWith("/api/")) {
      const unauthorized = NextResponse.json(
        { error: "Authentication required" },
        { status: 401 }
      );
      return applyPrivateHeaders(copyCookies(supabaseResponse, unauthorized));
    }

    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    const nextPath = `${pathname}${search}`;
    if (nextPath && nextPath !== "/") {
      loginUrl.searchParams.set("next", nextPath);
    }
    const redirectResponse = NextResponse.redirect(loginUrl);
    return applyPrivateHeaders(copyCookies(supabaseResponse, redirectResponse));
  }

  if (user && pathname === "/login") {
    const homeUrl = request.nextUrl.clone();
    homeUrl.pathname = "/";
    homeUrl.search = "";
    const redirectResponse = NextResponse.redirect(homeUrl);
    return applyPrivateHeaders(copyCookies(supabaseResponse, redirectResponse));
  }

  return applyPrivateHeaders(supabaseResponse);
}

export const config = {
  matcher: [
    /*
     * Match all request paths except static app-shell assets & crawlers file:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico, robots.txt, manifest.webmanifest, sw.js
     * - common static image extensions
     */
    "/((?!_next/static|_next/image|favicon\\.ico|robots\\.txt|manifest\\.webmanifest|sw\\.js|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
