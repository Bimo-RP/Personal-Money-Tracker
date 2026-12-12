import {
  deletePendingMutation,
  listPendingMutations,
  putPendingMutation,
  type QueuedMutation,
} from "./db";

export interface MutationStore {
  list(): Promise<QueuedMutation[]>;
  put(mutation: QueuedMutation): Promise<void>;
  remove(clientMutationId: string): Promise<void>;
}

export interface TransportResult {
  status: number;
  ok: boolean;
  errorMessage?: string;
}

export type MutationTransport = (
  mutation: QueuedMutation
) => Promise<TransportResult>;

export interface SyncEngineState {
  isOnline: boolean;
  isSyncing: boolean;
  isPaused: boolean;
  pendingCount: number;
  failedCount: number;
  pendingMutations: QueuedMutation[];
  lastError: string | null;
  lastSyncedAt: string | null;
  flushVersion: number;
}

export interface EnqueueInput {
  clientMutationId?: string;
  endpoint: string;
  method: "POST" | "PATCH" | "DELETE";
  payload: Record<string, unknown>;
  createdAt?: string;
}

export interface FlushSummary {
  flushedCount: number;
  remainingCount: number;
  failedCount: number;
  stoppedReason: "complete" | "offline" | "paused" | "auth" | "network";
}

function defaultIsOnline(): boolean {
  if (typeof navigator === "undefined") return true;
  return navigator.onLine !== false;
}

async function defaultTransport(
  mutation: QueuedMutation
): Promise<TransportResult> {
  const res = await fetch(mutation.endpoint, {
    method: mutation.method,
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    body: JSON.stringify({
      ...mutation.payload,
      client_mutation_id: mutation.clientMutationId,
    }),
  });

  let errorMessage: string | undefined;
  if (!res.ok) {
    try {
      const json = (await res.json()) as { error?: string };
      errorMessage = json.error ?? `Request failed (${res.status})`;
    } catch {
      errorMessage = `Request failed (${res.status})`;
    }
  }

  return { status: res.status, ok: res.ok, errorMessage };
}

function createIndexedDbStore(userId: string): MutationStore {
  return {
    list: () => listPendingMutations(userId),
    put: (mutation) => putPendingMutation(userId, mutation),
    remove: (clientMutationId) => deletePendingMutation(userId, clientMutationId),
  };
}

export class SyncEngine {
  private readonly store: MutationStore;
  private readonly transport: MutationTransport;
  private readonly checkOnline: () => boolean;
  private readonly listeners = new Set<() => void>();

  private state: SyncEngineState;
  private nextSeq = 1;
  private initialized = false;
  private inflightFlush: Promise<FlushSummary> | null = null;
  private detachWindowListeners: (() => void) | null = null;

  constructor(options: {
    store: MutationStore;
    transport?: MutationTransport;
    checkOnline?: () => boolean;
  }) {
    this.store = options.store;
    this.transport = options.transport ?? defaultTransport;
    this.checkOnline = options.checkOnline ?? defaultIsOnline;

    this.state = {
      isOnline: this.checkOnline(),
      isSyncing: false,
      isPaused: false,
      pendingCount: 0,
      failedCount: 0,
      pendingMutations: [],
      lastError: null,
      lastSyncedAt: null,
      flushVersion: 0,
    };
  }

  private emit(patch: Partial<SyncEngineState>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) {
      listener();
    }
  }

  private updateQueueSnapshot(items: QueuedMutation[], extra: Partial<SyncEngineState> = {}) {
    const failedCount = items.filter((m) => m.status === "FAILED").length;
    this.emit({
      pendingMutations: items,
      pendingCount: items.length,
      failedCount,
      ...extra,
    });
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): SyncEngineState => this.state;

  async hydrate(): Promise<QueuedMutation[]> {
    const items = await this.store.list();
    let maxSeq = 0;
    for (const item of items) {
      if (item.seq > maxSeq) maxSeq = item.seq;
    }
    this.nextSeq = Math.max(this.nextSeq, maxSeq + 1);
    this.initialized = true;
    this.updateQueueSnapshot(items, { isOnline: this.checkOnline() });
    return items;
  }

  attachBrowserListeners(): void {
    if (typeof window === "undefined" || this.detachWindowListeners) {
      return;
    }

    const handleOnline = () => {
      this.emit({ isOnline: true, lastError: null });
      void this.flush();
    };
    const handleOffline = () => {
      this.emit({ isOnline: false });
    };
    const handleFocusOrVisible = () => {
      const online = this.checkOnline();
      this.emit({ isOnline: online });
      if (online && !this.state.isPaused && this.state.pendingCount > 0) {
        void this.flush();
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        handleFocusOrVisible();
      }
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    window.addEventListener("focus", handleFocusOrVisible);
    document.addEventListener("visibilitychange", handleVisibility);

    this.detachWindowListeners = () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("focus", handleFocusOrVisible);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }

  detach(): void {
    if (this.detachWindowListeners) {
      this.detachWindowListeners();
      this.detachWindowListeners = null;
    }
  }

  pause(): void {
    this.emit({ isPaused: true });
  }

  resume(): void {
    this.emit({ isPaused: false });
  }

  async enqueue(input: EnqueueInput): Promise<QueuedMutation> {
    if (!this.initialized) {
      await this.hydrate();
    }

    const clientMutationId = input.clientMutationId ?? crypto.randomUUID();
    const mutation: QueuedMutation = {
      clientMutationId,
      endpoint: input.endpoint,
      method: input.method,
      payload: {
        ...input.payload,
        client_mutation_id: clientMutationId,
      },
      createdAt: input.createdAt ?? new Date().toISOString(),
      retries: 0,
      status: "PENDING",
      seq: this.nextSeq,
    };
    this.nextSeq += 1;

    await this.store.put(mutation);
    const updated = await this.store.list();
    this.updateQueueSnapshot(updated, { isOnline: this.checkOnline() });

    return mutation;
  }

  async discardMutation(clientMutationId: string): Promise<void> {
    await this.store.remove(clientMutationId);
    const remaining = await this.store.list();
    this.updateQueueSnapshot(remaining);
  }

  async retryFailed(): Promise<FlushSummary> {
    const items = await this.store.list();
    for (const item of items) {
      if (item.status === "FAILED") {
        await this.store.put({
          ...item,
          status: "PENDING",
          lastError: undefined,
        });
      }
    }
    const refreshed = await this.store.list();
    this.updateQueueSnapshot(refreshed, { lastError: null });
    return this.flush();
  }

  async flush(): Promise<FlushSummary> {
    if (this.inflightFlush) {
      return this.inflightFlush;
    }

    this.inflightFlush = this.runFlushInternal().finally(() => {
      this.inflightFlush = null;
    });
    return this.inflightFlush;
  }

  private async runFlushInternal(): Promise<FlushSummary> {
    if (!this.initialized) {
      await this.hydrate();
    }

    const online = this.checkOnline();
    if (!online) {
      this.emit({ isOnline: false, isSyncing: false });
      return {
        flushedCount: 0,
        remainingCount: this.state.pendingCount,
        failedCount: this.state.failedCount,
        stoppedReason: "offline",
      };
    }

    if (this.state.isPaused) {
      return {
        flushedCount: 0,
        remainingCount: this.state.pendingCount,
        failedCount: this.state.failedCount,
        stoppedReason: "paused",
      };
    }

    const queue = await this.store.list();
    const pendingToSend = queue.filter((m) => m.status !== "FAILED");
    if (pendingToSend.length === 0) {
      this.updateQueueSnapshot(queue, { isOnline: true, isSyncing: false });
      return {
        flushedCount: 0,
        remainingCount: queue.length,
        failedCount: queue.filter((m) => m.status === "FAILED").length,
        stoppedReason: "complete",
      };
    }

    this.emit({ isOnline: true, isSyncing: true, lastError: null });

    let flushedCount = 0;
    let stoppedReason: FlushSummary["stoppedReason"] = "complete";

    for (const item of pendingToSend) {
      if (this.state.isPaused) {
        stoppedReason = "paused";
        break;
      }

      if (!this.checkOnline()) {
        this.emit({ isOnline: false });
        stoppedReason = "offline";
        break;
      }

      const syncingItem: QueuedMutation = { ...item, status: "SYNCING" };
      await this.store.put(syncingItem);

      try {
        const res = await this.transport(syncingItem);

        if (res.ok) {
          await this.store.remove(item.clientMutationId);
          flushedCount += 1;
          const nextItems = await this.store.list();
          this.updateQueueSnapshot(nextItems, {
            lastSyncedAt: new Date().toISOString(),
          });
          continue;
        }

        if (res.status === 401 || res.status === 403) {
          await this.store.put({
            ...item,
            status: "PENDING",
            lastError: "Session expired — sign in to sync",
          });
          stoppedReason = "auth";
          this.emit({ lastError: "Session expired — sign in to sync" });
          break;
        }

        if (res.status >= 400 && res.status < 500) {
          await this.store.put({
            ...item,
            status: "FAILED",
            retries: item.retries + 1,
            lastError: res.errorMessage ?? `Validation error (${res.status})`,
          });
          const nextItems = await this.store.list();
          this.updateQueueSnapshot(nextItems, {
            lastError: res.errorMessage ?? `Sync error (${res.status})`,
          });
          continue;
        }

        // 5xx transient server failure: keep FIFO order and stop until retry
        await this.store.put({
          ...item,
          status: "PENDING",
          retries: item.retries + 1,
          lastError: res.errorMessage ?? `Server error (${res.status})`,
        });
        stoppedReason = "network";
        this.emit({
          lastError: res.errorMessage ?? "Temporary server error — will retry",
        });
        break;
      } catch {
        // Network error / offline drop: preserve FIFO order & retry automatically on reconnect
        await this.store.put({
          ...item,
          status: "PENDING",
          retries: item.retries + 1,
          lastError: "Waiting for connection",
        });
        stoppedReason = this.checkOnline() ? "network" : "offline";
        this.emit({
          isOnline: this.checkOnline(),
          lastError: "Waiting for connection",
        });
        break;
      }
    }

    const remaining = await this.store.list();
    this.updateQueueSnapshot(remaining, {
      isSyncing: false,
      isOnline: this.checkOnline(),
      flushVersion:
        flushedCount > 0 ? this.state.flushVersion + 1 : this.state.flushVersion,
    });

    return {
      flushedCount,
      remainingCount: remaining.length,
      failedCount: remaining.filter((m) => m.status === "FAILED").length,
      stoppedReason,
    };
  }
}

// Per-user browser singleton registry
let activeEngineUserId: string | null = null;
let activeEngineInstance: SyncEngine | null = null;

export function getSyncEngineForUser(userId: string): SyncEngine {
  if (activeEngineInstance && activeEngineUserId === userId) {
    return activeEngineInstance;
  }

  if (activeEngineInstance) {
    activeEngineInstance.pause();
    activeEngineInstance.detach();
  }

  const engine = new SyncEngine({
    store: createIndexedDbStore(userId),
  });
  engine.attachBrowserListeners();
  void engine.hydrate().then((items) => {
    if (items.length > 0 && defaultIsOnline()) {
      void engine.flush();
    }
  });

  activeEngineUserId = userId;
  activeEngineInstance = engine;
  return engine;
}

export function getActiveSyncEngine(): SyncEngine | null {
  return activeEngineInstance;
}

export function resetActiveSyncEngine(): void {
  if (activeEngineInstance) {
    activeEngineInstance.pause();
    activeEngineInstance.detach();
    activeEngineInstance = null;
    activeEngineUserId = null;
  }
}
