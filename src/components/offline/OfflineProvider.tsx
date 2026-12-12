"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { purgeMismatchedUserDatabases, type QueuedMutation } from "@/lib/offline/db";
import {
  getSyncEngineForUser,
  type EnqueueInput,
  type FlushSummary,
  type SyncEngine,
  type SyncEngineState,
} from "@/lib/offline/sync-engine";

const DEFAULT_SYNC_STATE: SyncEngineState = {
  isOnline: true,
  isSyncing: false,
  isPaused: false,
  pendingCount: 0,
  failedCount: 0,
  pendingMutations: [],
  lastError: null,
  lastSyncedAt: null,
  flushVersion: 0,
};

interface OfflineContextValue {
  userId: string;
  engine: SyncEngine | null;
  state: SyncEngineState;
  enqueueMutation: (input: EnqueueInput) => Promise<QueuedMutation | null>;
  flushNow: () => Promise<FlushSummary | null>;
  retryFailed: () => Promise<FlushSummary | null>;
}

const OfflineContext = createContext<OfflineContextValue | null>(null);

interface OfflineProviderProps {
  userId: string;
  children: ReactNode;
}

export function OfflineProvider({ userId, children }: OfflineProviderProps) {
  const engine = useMemo(() => {
    if (typeof window === "undefined" || !userId) return null;
    return getSyncEngineForUser(userId);
  }, [userId]);

  // On authenticated app mount, immediately delete any mismatched pmt_local_v1_* DBs
  useEffect(() => {
    if (!userId) return;
    void purgeMismatchedUserDatabases(userId);
  }, [userId]);

  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (!engine) return () => {};
      return engine.subscribe(onStoreChange);
    },
    [engine]
  );

  const getSnapshot = useCallback(
    () => (engine ? engine.getSnapshot() : DEFAULT_SYNC_STATE),
    [engine]
  );

  const state = useSyncExternalStore(
    subscribe,
    getSnapshot,
    () => DEFAULT_SYNC_STATE
  );

  const enqueueMutation = useCallback(
    async (input: EnqueueInput) => {
      if (!engine) return null;
      return engine.enqueue(input);
    },
    [engine]
  );

  const flushNow = useCallback(async () => {
    if (!engine) return null;
    return engine.flush();
  }, [engine]);

  const retryFailed = useCallback(async () => {
    if (!engine) return null;
    return engine.retryFailed();
  }, [engine]);

  const value = useMemo<OfflineContextValue>(
    () => ({
      userId,
      engine,
      state,
      enqueueMutation,
      flushNow,
      retryFailed,
    }),
    [userId, engine, state, enqueueMutation, flushNow, retryFailed]
  );

  return (
    <OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>
  );
}

export function useOfflineSync(): OfflineContextValue | null {
  return useContext(OfflineContext);
}
