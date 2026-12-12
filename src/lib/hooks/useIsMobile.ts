"use client";

import { useSyncExternalStore } from "react";

const MOBILE_QUERY = "(max-width: 767px)";

function subscribe(callback: () => void) {
  if (typeof window === "undefined") return () => {};
  const mql = window.matchMedia(MOBILE_QUERY);
  mql.addEventListener("change", callback);
  return () => mql.removeEventListener("change", callback);
}

function getSnapshot(): boolean {
  if (typeof window === "undefined") return true;
  return window.matchMedia(MOBILE_QUERY).matches;
}

/**
 * Hydration-safe mobile (<768px) viewport detector.
 * Defaults to `true` on SSR so Savings Vault-only items are fail-safe hidden until
 * a desktop viewport (>=768px) is confirmed on the client.
 */
export function useIsMobile(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, () => true);
}
