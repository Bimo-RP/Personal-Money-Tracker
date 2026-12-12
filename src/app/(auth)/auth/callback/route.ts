import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { PRIVATE_NO_STORE_HEADERS } from "@/lib/http/response";

function getSafeNextPath(rawNext: string | null): string {
  if (!rawNext || !rawNext.startsWith("/") || rawNext.startsWith("//")) {
    return "/";
  }
  return rawNext;
}

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const nextPath = getSafeNextPath(searchParams.get("next"));

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);

    if (!error) {
      const response = NextResponse.redirect(`${origin}${nextPath}`);
      response.headers.set("Cache-Control", PRIVATE_NO_STORE_HEADERS["Cache-Control"]);
      response.headers.set("X-Robots-Tag", PRIVATE_NO_STORE_HEADERS["X-Robots-Tag"]);
      return response;
    }
  }

  const errorUrl = new URL("/login", origin);
  errorUrl.searchParams.set("error", "auth_callback_failed");
  const response = NextResponse.redirect(errorUrl);
  response.headers.set("Cache-Control", PRIVATE_NO_STORE_HEADERS["Cache-Control"]);
  response.headers.set("X-Robots-Tag", PRIVATE_NO_STORE_HEADERS["X-Robots-Tag"]);
  return response;
}
