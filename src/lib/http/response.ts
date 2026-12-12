import { NextResponse } from "next/server";

export const PRIVATE_NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow",
} as const;

/**
 * Builds a JSON NextResponse that unconditionally sets `Cache-Control: private, no-store`
 * and `X-Robots-Tag: noindex, nofollow`. Use for EVERY authenticated API response.
 */
export function jsonNoStore<T>(
  data: T,
  init?: ResponseInit
): NextResponse<T> {
  const headers = new Headers(init?.headers);
  headers.set("Cache-Control", PRIVATE_NO_STORE_HEADERS["Cache-Control"]);
  headers.set("X-Robots-Tag", PRIVATE_NO_STORE_HEADERS["X-Robots-Tag"]);

  return NextResponse.json(data, {
    ...init,
    headers,
  });
}

export function jsonErrorNoStore(
  error: string,
  status = 400
): NextResponse<{ error: string }> {
  return jsonNoStore({ error }, { status });
}
