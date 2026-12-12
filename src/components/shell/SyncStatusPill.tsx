"use client";

import { AlertCircle, CloudUpload, RefreshCw, WifiOff } from "lucide-react";
import { useOfflineSync } from "@/components/offline/OfflineProvider";

/**
 * Calm Fintech Minimalism sync status pill:
 * - Completely invisible when online with zero pending items.
 * - Quietly surfaces Offline / Syncing / Pending count with 1-tap manual sync.
 */
export function SyncStatusPill() {
  const offline = useOfflineSync();
  if (!offline) return null;

  const { state, flushNow, retryFailed } = offline;
  const { isOnline, isSyncing, pendingCount, failedCount } = state;

  // Stay completely invisible during calm online idle state
  if (isOnline && !isSyncing && pendingCount === 0) {
    return null;
  }

  if (isSyncing) {
    return (
      <span
        role="status"
        aria-live="polite"
        className="inline-flex h-7 items-center gap-1.5 rounded-full bg-zinc-200/80 px-2.5 text-[11px] font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
      >
        <RefreshCw className="h-3 w-3 animate-spin" />
        <span>Syncing</span>
      </span>
    );
  }

  if (!isOnline) {
    return (
      <span
        role="status"
        aria-live="polite"
        className={`inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-medium tabular-nums ${
          pendingCount > 0
            ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
            : "bg-zinc-200/80 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
        }`}
      >
        <WifiOff className="h-3 w-3 shrink-0" />
        <span>
          {pendingCount > 0 ? `Offline · ${pendingCount} pending` : "Offline"}
        </span>
      </span>
    );
  }

  // Online with pending or failed items -> clickable manual retry pill
  return (
    <button
      type="button"
      onClick={() => void (failedCount > 0 ? retryFailed() : flushNow())}
      title={
        failedCount > 0
          ? "Tap to retry failed offline entries"
          : "Tap to sync pending entries now"
      }
      className={`inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-medium tabular-nums transition-colors duration-150 ${
        failedCount > 0
          ? "bg-rose-500/15 text-rose-700 hover:bg-rose-500/25 dark:text-rose-300"
          : "bg-amber-500/15 text-amber-700 hover:bg-amber-500/25 dark:text-amber-300"
      }`}
    >
      {failedCount > 0 ? (
        <AlertCircle className="h-3 w-3 shrink-0" />
      ) : (
        <CloudUpload className="h-3 w-3 shrink-0" />
      )}
      <span>
        {pendingCount} pending · {failedCount > 0 ? "Retry" : "Sync"}
      </span>
    </button>
  );
}
