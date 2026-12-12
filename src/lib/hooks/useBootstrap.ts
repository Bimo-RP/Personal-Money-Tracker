"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useOfflineSync } from "@/components/offline/OfflineProvider";
import {
  purgeMismatchedUserDatabases,
  readBootstrapCache,
  writeBootstrapCache,
} from "@/lib/offline/db";
import { applyOptimisticMutations } from "@/lib/offline/optimistic";
import type { BootstrapPayload } from "@/types/domain";

async function fetchBootstrapFromServer(): Promise<
  | { ok: true; data: BootstrapPayload }
  | { ok: false; error: string; isNetworkError: boolean }
> {
  try {
    const res = await fetch("/api/bootstrap", {
      method: "GET",
      cache: "no-store",
    });
    const json = await res.json();
    if (!res.ok) {
      return {
        ok: false,
        error: json.error ?? "Failed to load financial workspace",
        isNetworkError: false,
      };
    }
    return { ok: true, data: json as BootstrapPayload };
  } catch {
    return {
      ok: false,
      error: "Offline — showing cached local snapshot",
      isNetworkError: true,
    };
  }
}

export function useBootstrap(enabled = true) {
  const offline = useOfflineSync();
  const userId = offline?.userId;
  const pendingMutations = offline?.state.pendingMutations;
  const flushVersion = offline?.state.flushVersion ?? 0;

  const [baseData, setBaseData] = useState<BootstrapPayload | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);

  const loadWithOfflineFallback = useCallback(async () => {
    const result = await fetchBootstrapFromServer();
    if (result.ok) {
      setBaseData(result.data);
      setError(null);
      setLoading(false);
      void purgeMismatchedUserDatabases(result.data.userId).then(() =>
        writeBootstrapCache(result.data.userId, result.data)
      );
      return;
    }

    if (result.isNetworkError && userId) {
      const cached = await readBootstrapCache(userId);
      if (cached) {
        setBaseData(cached);
        setError(null);
        setLoading(false);
        return;
      }
    }

    setError(result.error);
    setLoading(false);
  }, [userId]);

  const reload = useCallback(async () => {
    await loadWithOfflineFallback();
  }, [loadWithOfflineFallback]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;

    const run = async () => {
      // Seed immediately from user-scoped IndexedDB cache if offline
      if (userId && typeof navigator !== "undefined" && navigator.onLine === false) {
        const cached = await readBootstrapCache(userId);
        if (!cancelled && cached) {
          setBaseData(cached);
          setError(null);
          setLoading(false);
          return;
        }
      }

      const result = await fetchBootstrapFromServer();
      if (cancelled) return;

      if (result.ok) {
        setBaseData(result.data);
        setError(null);
        setLoading(false);
        void purgeMismatchedUserDatabases(result.data.userId).then(() =>
          writeBootstrapCache(result.data.userId, result.data)
        );
        return;
      }

      if (result.isNetworkError && userId) {
        const cached = await readBootstrapCache(userId);
        if (!cancelled && cached) {
          setBaseData(cached);
          setError(null);
          setLoading(false);
          return;
        }
      }

      setError(result.error);
      setLoading(false);
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [enabled, userId, flushVersion]);

  const data = useMemo(() => {
    if (!baseData) return null;
    if (!pendingMutations || pendingMutations.length === 0) {
      return baseData;
    }
    return applyOptimisticMutations(baseData, pendingMutations);
  }, [baseData, pendingMutations]);

  return { data, loading, error, reload };
}
