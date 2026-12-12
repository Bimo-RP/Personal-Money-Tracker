"use client";

import { useState } from "react";
import { AlertTriangle, CloudUpload, LogOut, Trash2, X } from "lucide-react";
import { useOfflineSync } from "@/components/offline/OfflineProvider";
import { countPendingMutations } from "@/lib/offline/db";
import { executeZeroLeakLogout } from "@/lib/offline/logout-wipe";

interface SignOutButtonProps {
  userId?: string;
}

export function SignOutButton({ userId }: SignOutButtonProps) {
  const offline = useOfflineSync();
  const [signingOut, setSigningOut] = useState(false);
  const [pendingDialogCount, setPendingDialogCount] = useState<number | null>(
    null
  );
  const [syncingBeforeLogout, setSyncingBeforeLogout] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);

  async function handleSignOutClick() {
    setDialogError(null);
    const effectiveUserId = userId ?? offline?.userId;

    const liveCount = offline?.state.pendingCount ?? 0;
    const dbCount = effectiveUserId
      ? await countPendingMutations(effectiveUserId)
      : 0;
    const pendingTotal = Math.max(liveCount, dbCount);

    if (pendingTotal > 0) {
      // Step 1 of Zero-Leak Logout: pause SyncEngine while user decides
      offline?.engine?.pause();
      setPendingDialogCount(pendingTotal);
      return;
    }

    setSigningOut(true);
    await executeZeroLeakLogout(effectiveUserId);
  }

  async function handleSyncThenLogout() {
    if (!offline?.engine) {
      setSigningOut(true);
      await executeZeroLeakLogout(userId);
      return;
    }

    setDialogError(null);
    setSyncingBeforeLogout(true);
    try {
      offline.engine.resume();
      const summary = await offline.engine.flush();
      if (summary.remainingCount === 0) {
        setPendingDialogCount(null);
        setSigningOut(true);
        await executeZeroLeakLogout(userId ?? offline.userId);
        return;
      }

      offline.engine.pause();
      setPendingDialogCount(summary.remainingCount);
      setDialogError(
        summary.stoppedReason === "offline"
          ? "Still offline — reconnect to sync, or Force Logout & Wipe Local Data."
          : `${summary.remainingCount} item(s) could not sync yet. Retry or Force Logout.`
      );
    } finally {
      setSyncingBeforeLogout(false);
    }
  }

  async function handleForceLogout() {
    setPendingDialogCount(null);
    setSigningOut(true);
    await executeZeroLeakLogout(userId ?? offline?.userId);
  }

  function handleCancelDialog() {
    setPendingDialogCount(null);
    setDialogError(null);
    offline?.engine?.resume();
  }

  return (
    <>
      <button
        type="button"
        onClick={handleSignOutClick}
        disabled={signingOut}
        className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-zinc-200/80 bg-transparent px-3 py-2 text-xs font-medium text-zinc-600 transition-colors duration-150 hover:bg-zinc-100 hover:text-zinc-950 disabled:opacity-50 dark:border-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-100"
      >
        <LogOut className="h-3.5 w-3.5" />
        <span>
          {signingOut ? "Wiping local caches..." : "Sign Out & Wipe Local Data"}
        </span>
      </button>

      {pendingDialogCount !== null && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
          onClick={handleCancelDialog}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Unsynced offline entries before logout"
            className="w-full max-w-md rounded-t-3xl bg-white p-6 shadow-2xl sm:rounded-3xl dark:bg-[#121215]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400">
                  <AlertTriangle className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-base font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
                    Unsynced Offline Entries
                  </h3>
                  <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                    You have{" "}
                    <strong className="tabular-nums text-zinc-900 dark:text-zinc-100">
                      {pendingDialogCount}
                    </strong>{" "}
                    pending {pendingDialogCount === 1 ? "entry" : "entries"}{" "}
                    stored only on this device.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCancelDialog}
                aria-label="Close logout confirmation"
                className="rounded-full p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {dialogError && (
              <div
                role="alert"
                className="mt-4 rounded-xl bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300"
              >
                {dialogError}
              </div>
            )}

            <div className="mt-5 flex flex-col gap-2">
              <button
                type="button"
                disabled={syncingBeforeLogout}
                onClick={handleSyncThenLogout}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-zinc-950 px-4 text-xs font-semibold text-white transition-colors hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
              >
                <CloudUpload className="h-4 w-4" />
                <span>
                  {syncingBeforeLogout ? "Syncing..." : "Sync & Logout"}
                </span>
              </button>

              <button
                type="button"
                disabled={syncingBeforeLogout}
                onClick={handleForceLogout}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-rose-500/10 px-4 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-500/20 disabled:opacity-50 dark:text-rose-300"
              >
                <Trash2 className="h-4 w-4" />
                <span>Force Logout &amp; Wipe Local Data</span>
              </button>

              <button
                type="button"
                disabled={syncingBeforeLogout}
                onClick={handleCancelDialog}
                className="inline-flex h-10 w-full items-center justify-center rounded-full text-xs font-medium text-zinc-500 transition-colors hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
