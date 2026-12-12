"use client";

import type { TransactionRow } from "@/types/database";
import type { BootstrapPayload, SyncMutation } from "@/types/domain";

export const LOCAL_DB_PREFIX = "pmt_local_v1";
const DB_VERSION = 1;

export const STORE_SNAPSHOT_CACHE = "snapshot_cache";
export const STORE_RECENT_TRANSACTIONS = "recent_transactions";
export const STORE_PENDING_MUTATIONS = "pending_mutations";

export interface QueuedMutation extends SyncMutation {
  seq: number;
}

interface SnapshotCacheRecord {
  key: "bootstrap";
  payload: BootstrapPayload;
  updatedAt: string;
}

const openConnections = new Map<string, IDBDatabase>();

export function getUserDbName(userId: string): string {
  return `${LOCAL_DB_PREFIX}_${userId}`;
}

export function isIndexedDbAvailable(): boolean {
  return typeof window !== "undefined" && typeof window.indexedDB !== "undefined";
}

export function closeLocalDb(dbName: string): void {
  const existing = openConnections.get(dbName);
  if (existing) {
    try {
      existing.close();
    } catch {
      // Ignore already-closed handle
    }
    openConnections.delete(dbName);
  }
}

export function closeAllOpenLocalDbs(): void {
  for (const name of Array.from(openConnections.keys())) {
    closeLocalDb(name);
  }
}

function openUserDb(userId: string): Promise<IDBDatabase | null> {
  if (!isIndexedDbAvailable() || !userId) {
    return Promise.resolve(null);
  }

  const dbName = getUserDbName(userId);
  const cached = openConnections.get(dbName);
  if (cached) {
    return Promise.resolve(cached);
  }

  return new Promise((resolve) => {
    try {
      const request = window.indexedDB.open(dbName, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_SNAPSHOT_CACHE)) {
          db.createObjectStore(STORE_SNAPSHOT_CACHE, { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains(STORE_RECENT_TRANSACTIONS)) {
          db.createObjectStore(STORE_RECENT_TRANSACTIONS, { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains(STORE_PENDING_MUTATIONS)) {
          db.createObjectStore(STORE_PENDING_MUTATIONS, {
            keyPath: "clientMutationId",
          });
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          closeLocalDb(dbName);
        };
        openConnections.set(dbName, db);
        resolve(db);
      };

      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function deleteIndexedDbByName(name: string): Promise<void> {
  closeLocalDb(name);
  return new Promise((resolve) => {
    if (!isIndexedDbAvailable()) {
      resolve();
      return;
    }
    try {
      const req = window.indexedDB.deleteDatabase(name);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Deletes every `pmt_local_v1*` IndexedDB database that does not belong to `keepUserId`.
 * When `keepUserId` is omitted (e.g., on logout), deletes ALL local user databases.
 */
export async function purgeMismatchedUserDatabases(
  keepUserId?: string
): Promise<string[]> {
  if (!isIndexedDbAvailable()) {
    return [];
  }

  const keepName = keepUserId ? getUserDbName(keepUserId) : null;
  const targets = new Set<string>();

  if (!keepName) {
    // Also clean up any legacy unscoped name if present
    targets.add(LOCAL_DB_PREFIX);
  }

  for (const openName of Array.from(openConnections.keys())) {
    if (openName.startsWith(LOCAL_DB_PREFIX) && openName !== keepName) {
      targets.add(openName);
    }
  }

  if (typeof window.indexedDB.databases === "function") {
    try {
      const dbs = await window.indexedDB.databases();
      for (const db of dbs) {
        if (
          db.name &&
          db.name.startsWith(LOCAL_DB_PREFIX) &&
          db.name !== keepName
        ) {
          targets.add(db.name);
        }
      }
    } catch {
      // Safari / restricted contexts may disallow indexedDB.databases()
    }
  }

  const targetList = Array.from(targets);
  await Promise.all(targetList.map((name) => deleteIndexedDbByName(name)));
  return targetList;
}

export async function deleteUserDatabase(userId: string): Promise<void> {
  if (!userId) return;
  await deleteIndexedDbByName(getUserDbName(userId));
}

export async function writeBootstrapCache(
  userId: string,
  payload: BootstrapPayload
): Promise<void> {
  const db = await openUserDb(userId);
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(
        [STORE_SNAPSHOT_CACHE, STORE_RECENT_TRANSACTIONS],
        "readwrite"
      );

      const snapshotStore = tx.objectStore(STORE_SNAPSHOT_CACHE);
      const record: SnapshotCacheRecord = {
        key: "bootstrap",
        payload,
        updatedAt: new Date().toISOString(),
      };
      snapshotStore.put(record);

      const recentStore = tx.objectStore(STORE_RECENT_TRANSACTIONS);
      recentStore.clear();
      for (const item of payload.recentTransactions) {
        recentStore.put(item);
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function readBootstrapCache(
  userId: string
): Promise<BootstrapPayload | null> {
  const db = await openUserDb(userId);
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_SNAPSHOT_CACHE, "readonly");
      const req = tx.objectStore(STORE_SNAPSHOT_CACHE).get("bootstrap");
      req.onsuccess = () => {
        const rec = req.result as SnapshotCacheRecord | undefined;
        resolve(rec?.payload ?? null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function readCachedRecentTransactions(
  userId: string
): Promise<TransactionRow[]> {
  const db = await openUserDb(userId);
  if (!db) return [];

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_RECENT_TRANSACTIONS, "readonly");
      const req = tx.objectStore(STORE_RECENT_TRANSACTIONS).getAll();
      req.onsuccess = () => {
        const rows = (req.result as TransactionRow[] | undefined) ?? [];
        rows.sort(
          (a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at)
        );
        resolve(rows);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function listPendingMutations(
  userId: string
): Promise<QueuedMutation[]> {
  const db = await openUserDb(userId);
  if (!db) return [];

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_PENDING_MUTATIONS, "readonly");
      const req = tx.objectStore(STORE_PENDING_MUTATIONS).getAll();
      req.onsuccess = () => {
        const rows = (req.result as QueuedMutation[] | undefined) ?? [];
        rows.sort((a, b) => {
          if (a.seq !== b.seq) return a.seq - b.seq;
          return Date.parse(a.createdAt) - Date.parse(b.createdAt);
        });
        resolve(rows);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function putPendingMutation(
  userId: string,
  mutation: QueuedMutation
): Promise<void> {
  const db = await openUserDb(userId);
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_PENDING_MUTATIONS, "readwrite");
      tx.objectStore(STORE_PENDING_MUTATIONS).put(mutation);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function deletePendingMutation(
  userId: string,
  clientMutationId: string
): Promise<void> {
  const db = await openUserDb(userId);
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_PENDING_MUTATIONS, "readwrite");
      tx.objectStore(STORE_PENDING_MUTATIONS).delete(clientMutationId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function countPendingMutations(userId: string): Promise<number> {
  const items = await listPendingMutations(userId);
  return items.length;
}
