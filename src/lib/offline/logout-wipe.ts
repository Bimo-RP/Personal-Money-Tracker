"use client";

import { createClient } from "@/lib/supabase/client";
import { unsubscribeCurrentDevicePush } from "@/lib/push/client-push";
import {
  closeAllOpenLocalDbs,
  deleteUserDatabase,
  purgeMismatchedUserDatabases,
} from "./db";
import { getActiveSyncEngine, resetActiveSyncEngine } from "./sync-engine";

export async function purgeAllBrowserCaches(): Promise<void> {
  if (typeof window === "undefined") return;

  // Notify and unregister active Service Workers so /login never re-populates Cache Storage
  if ("serviceWorker" in navigator) {
    try {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(
        registrations.map(async (reg) => {
          try {
            reg.active?.postMessage({ type: "PURGE_ALL_CACHES" });
          } catch {
            // ignore
          }
          await reg.unregister().catch(() => false);
        })
      );
    } catch {
      // Ignore SW messaging/unregister failures
    }
  }

  if ("caches" in window) {
    try {
      const keys = await window.caches.keys();
      await Promise.all(keys.map((key) => window.caches.delete(key)));
    } catch {
      // Ignore Cache Storage errors in restricted contexts
    }
  }
}

/**
 * Guardrail-enforced Zero-Leak Logout Sequence (AGENTS.md):
 * 1. Pause active SyncEngine (callers should check pending mutations & prompt first).
 * 2. Sign out local Supabase Auth session (`scope: 'local'`).
 * 3. Close all open IndexedDB handles and delete every `pmt_local_v1*` database.
 * 4. Clear `window.localStorage` and `window.sessionStorage`.
 * 5. Delete every Service Worker Cache Storage bucket (`caches.keys()`).
 * 6. Hard-navigate via `window.location.replace('/login')` to purge all React/JS memory.
 */
export async function executeZeroLeakLogout(
  currentUserId?: string
): Promise<void> {
  const engine = getActiveSyncEngine();
  if (engine) {
    engine.pause();
  }
  resetActiveSyncEngine();

  // Best-effort: unsubscribe this device from Web Push BEFORE revoking session or unregistering SW
  if (typeof window !== "undefined") {
    try {
      await unsubscribeCurrentDevicePush({ disableReminderSetting: false });
    } catch {
      // Never block Zero-Leak Logout if push unsubscribe fails or device is offline
    }
  }

  const supabase = createClient();
  try {
    await supabase.auth.signOut({ scope: "local" });
  } catch {
    // Continue wiping local device data even while offline
  }

  if (typeof window !== "undefined") {
    closeAllOpenLocalDbs();

    if (currentUserId) {
      await deleteUserDatabase(currentUserId);
    }
    await purgeMismatchedUserDatabases();

    try {
      window.localStorage.clear();
      window.sessionStorage.clear();
    } catch {
      // Ignore restricted storage environments
    }

    await purgeAllBrowserCaches();

    window.location.replace("/login");
  }
}
