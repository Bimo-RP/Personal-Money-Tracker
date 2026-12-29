import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { applyOptimisticMutations } from "./optimistic";
import { SyncEngine, type MutationStore } from "./sync-engine";
import { isCacheableStaticRequest } from "./sw-policy";
import type { QueuedMutation } from "./db";
import type { BootstrapPayload } from "@/types/domain";

function createMemoryStore(): MutationStore {
  const map = new Map<string, QueuedMutation>();
  return {
    async list() {
      return Array.from(map.values()).sort((a, b) => a.seq - b.seq);
    },
    async put(mutation) {
      map.set(mutation.clientMutationId, { ...mutation });
    },
    async remove(clientMutationId) {
      map.delete(clientMutationId);
    },
  };
}

function makeBaseBootstrap(): BootstrapPayload {
  return {
    userId: "00000000-0000-4000-8000-000000000099",
    email: "user@example.test",
    cycleBounds: {
      cycleKey: "2026-12",
      cycleStartDate: "2026-12-01",
      cycleEndDate: "2026-12-31",
    },
    settings: {
      user_id: "00000000-0000-4000-8000-000000000099",
      timezone: "Asia/Jakarta",
      cycle_start_day: 1,
      bill_variance_sweep_mode: "RINGFENCE",
      default_savings_vault_id: "00000000-0000-4000-8000-000000000010",
      daily_reminder_enabled: false,
      daily_reminder_time_wib: "21:00",
      last_reminded_wib_date: null,
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-01T00:00:00Z",
    },
    safeToSpend: {
      snapshot: {
        id: "00000000-0000-4000-8000-000000000050",
        user_id: "00000000-0000-4000-8000-000000000099",
        snapshot_date: "2026-12-12",
        cycle_key: "2026-12",
        cycle_end_date: "2026-12-31",
        start_liquid_cash: 2_300_000,
        start_unpaid_bills_reserve: 0,
        start_envelopes_reserve: 300_000,
        start_ringfenced_savings: 0,
        start_of_day_free_pool: 2_000_000,
        days_remaining: 20,
        daily_allowance: 100_000,
        created_at: "2026-12-12T00:00:00+07:00",
        updated_at: "2026-12-12T00:00:00+07:00",
      },
      spentToday: 20_000,
      remainingToday: 80_000,
      isPoolDeficit: false,
      isOverToday: false,
    },
    netWorth: {
      liquidCashTotal: 2_280_000,
      savingsVaultTotal: 5_000_000,
      ringfencedSavingsTotal: 0,
      netWorthTotal: 7_280_000,
    },
    wallets: [
      {
        id: "00000000-0000-4000-8000-000000000001",
        user_id: "00000000-0000-4000-8000-000000000099",
        name: "GoPay",
        wallet_type: "E_WALLET",
        current_balance: 500_000,
        is_savings_vault: false,
        is_archived: false,
        sort_order: 0,
        created_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-01T00:00:00Z",
      },
      {
        id: "00000000-0000-4000-8000-000000000002",
        user_id: "00000000-0000-4000-8000-000000000099",
        name: "BCA",
        wallet_type: "BANK",
        current_balance: 1_780_000,
        is_savings_vault: false,
        is_archived: false,
        sort_order: 1,
        created_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-01T00:00:00Z",
      },
      {
        id: "00000000-0000-4000-8000-000000000010",
        user_id: "00000000-0000-4000-8000-000000000099",
        name: "Bibit Vault",
        wallet_type: "BANK",
        current_balance: 5_000_000,
        is_savings_vault: true,
        is_archived: false,
        sort_order: 2,
        created_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-01T00:00:00Z",
      },
    ],
    categories: [],
    envelopes: [
      {
        envelope: {
          id: "00000000-0000-4000-8000-000000000030",
          user_id: "00000000-0000-4000-8000-000000000099",
          name: "Water & Toiletries",
          envelope_type: "RESETTING_BUFFER",
          monthly_allocation: 300_000,
          rollover_unused_to_savings: false,
          is_active: true,
          sort_order: 0,
          created_at: "2026-12-01T00:00:00Z",
          updated_at: "2026-12-01T00:00:00Z",
        },
        spentInCycle: 0,
        remainingAllocation: 300_000,
        isOverCap: false,
      },
    ],
    billInstances: [],
    scheduledFutureBills: [],
    ringfencedSweeps: [],
    quickPresets: [],
    recentTransactions: [],
  };
}

describe("SyncEngine — FIFO replay, idempotent retry & pause safeguards", () => {
  it("replays offline mutations in strict FIFO order upon reconnect", async () => {
    let online = false;
    const sentOrder: string[] = [];

    const engine = new SyncEngine({
      store: createMemoryStore(),
      checkOnline: () => online,
      transport: async (mutation) => {
        sentOrder.push(mutation.clientMutationId);
        return { status: 201, ok: true };
      },
    });

    await engine.enqueue({
      clientMutationId: "11111111-1111-4111-8111-111111111111",
      endpoint: "/api/transactions",
      method: "POST",
      payload: { amount: 20_000 },
    });
    await engine.enqueue({
      clientMutationId: "22222222-2222-4222-8222-222222222222",
      endpoint: "/api/transactions",
      method: "POST",
      payload: { amount: 35_000 },
    });
    await engine.enqueue({
      clientMutationId: "33333333-3333-4333-8333-333333333333",
      endpoint: "/api/transactions",
      method: "POST",
      payload: { amount: 15_000 },
    });

    // While offline, flush must not dispatch
    const offlineRes = await engine.flush();
    assert.equal(offlineRes.stoppedReason, "offline");
    assert.equal(offlineRes.flushedCount, 0);
    assert.equal(engine.getSnapshot().pendingCount, 3);
    assert.deepEqual(sentOrder, []);

    // Reconnect and flush FIFO
    online = true;
    const onlineRes = await engine.flush();
    assert.equal(onlineRes.stoppedReason, "complete");
    assert.equal(onlineRes.flushedCount, 3);
    assert.equal(onlineRes.remainingCount, 0);
    assert.equal(engine.getSnapshot().pendingCount, 0);
    assert.deepEqual(sentOrder, [
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
      "33333333-3333-4333-8333-333333333333",
    ]);
  });

  it("preserves exact client_mutation_id across transient network retries and prevents concurrent duplicate sends", async () => {
    let attempts = 0;
    const receivedIds: string[] = [];

    const engine = new SyncEngine({
      store: createMemoryStore(),
      checkOnline: () => true,
      transport: async (mutation) => {
        attempts += 1;
        receivedIds.push(String(mutation.payload.client_mutation_id));
        if (attempts === 1) {
          throw new TypeError("Failed to fetch");
        }
        await new Promise((r) => setTimeout(r, 15));
        return { status: 201, ok: true };
      },
    });

    const targetUuid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    await engine.enqueue({
      clientMutationId: targetUuid,
      endpoint: "/api/transactions",
      method: "POST",
      payload: { amount: 25_000 },
    });

    // Attempt 1 drops mid-flight
    const first = await engine.flush();
    assert.equal(first.stoppedReason, "network");
    assert.equal(first.remainingCount, 1);
    assert.equal(engine.getSnapshot().pendingMutations[0].retries, 1);
    assert.equal(
      engine.getSnapshot().pendingMutations[0].clientMutationId,
      targetUuid
    );

    // Attempt 2: two concurrent flushes must share one in-flight promise (no double dispatch)
    const [secondA, secondB] = await Promise.all([
      engine.flush(),
      engine.flush(),
    ]);
    assert.equal(secondA.flushedCount, 1);
    assert.equal(secondB.flushedCount, 1);
    assert.equal(engine.getSnapshot().pendingCount, 0);
    assert.deepEqual(receivedIds, [targetUuid, targetUuid]);
  });

  it("honors pause() immediately during Zero-Leak Logout confirmation", async () => {
    let calls = 0;
    const engine = new SyncEngine({
      store: createMemoryStore(),
      checkOnline: () => true,
      transport: async () => {
        calls += 1;
        return { status: 201, ok: true };
      },
    });

    await engine.enqueue({
      endpoint: "/api/transactions",
      method: "POST",
      payload: { amount: 10_000 },
    });

    engine.pause();
    const pausedRes = await engine.flush();
    assert.equal(pausedRes.stoppedReason, "paused");
    assert.equal(calls, 0);
    assert.equal(engine.getSnapshot().pendingCount, 1);
  });
});

describe("optimistic.ts — Whole-Rupiah optimistic Safe-to-Spend & wallet patches", () => {
  it("immediately drops Remaining Today & wallet balance for offline expenses while isolating envelope expenses", () => {
    const base = makeBaseBootstrap();

    const patched = applyOptimisticMutations(base, [
      {
        // "25k meal + 12k delivery" -> drops Remaining Today & GoPay by 37k
        clientMutationId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        endpoint: "/api/transactions",
        method: "POST",
        payload: {
          type: "EXPENSE",
          wallet_id: "00000000-0000-4000-8000-000000000001",
          amount: 25_000,
          fee_amount: 12_000,
          spend_layer: "BASE_NEED",
          note: "meal",
          occurred_at: "2026-12-12T12:00:00+07:00",
        },
        createdAt: "2026-12-12T12:00:00+07:00",
        retries: 0,
        status: "PENDING",
      },
      {
        // 50k Water & Toiletries envelope expense -> drops GoPay & envelope, NOT Remaining Today!
        clientMutationId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        endpoint: "/api/transactions",
        method: "POST",
        payload: {
          type: "EXPENSE",
          wallet_id: "00000000-0000-4000-8000-000000000001",
          envelope_id: "00000000-0000-4000-8000-000000000030",
          amount: 50_000,
          fee_amount: 0,
          spend_layer: "BASE_NEED",
          note: "Galon restock",
          occurred_at: "2026-12-12T13:00:00+07:00",
        },
        createdAt: "2026-12-12T13:00:00+07:00",
        retries: 0,
        status: "PENDING",
      },
    ]);

    // Base must remain immutable
    assert.equal(base.safeToSpend.remainingToday, 80_000);
    assert.equal(base.wallets[0].current_balance, 500_000);

    // Patched state
    assert.equal(patched.safeToSpend.spentToday, 57_000);
    assert.equal(patched.safeToSpend.remainingToday, 43_000);
    assert.equal(patched.safeToSpend.isOverToday, false);
    assert.equal(patched.wallets[0].current_balance, 413_000);
    assert.equal(patched.netWorth.liquidCashTotal, 2_193_000);
    assert.equal(patched.envelopes[0].spentInCycle, 50_000);
    assert.equal(patched.envelopes[0].remainingAllocation, 250_000);
    assert.equal(patched.recentTransactions.length, 2);
  });

  it("never double-applies a mutation already confirmed in recentTransactions", () => {
    const base = makeBaseBootstrap();
    const mutId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    base.recentTransactions.push({
      id: "00000000-0000-4000-8000-000000000777",
      user_id: base.userId,
      wallet_id: base.wallets[0].id,
      destination_wallet_id: null,
      category_id: null,
      envelope_id: null,
      bill_instance_id: null,
      type: "EXPENSE",
      amount: 25_000,
      fee_amount: 0,
      transfer_fee: 0,
      spend_layer: "BASE_NEED",
      is_reconciliation: false,
      affects_daily_meter: true,
      note: "Already synced",
      occurred_at: "2026-12-12T12:00:00+07:00",
      client_mutation_id: mutId,
      created_at: "2026-12-12T12:00:00+07:00",
      updated_at: "2026-12-12T12:00:00+07:00",
    });

    const patched = applyOptimisticMutations(base, [
      {
        clientMutationId: mutId,
        endpoint: "/api/transactions",
        method: "POST",
        payload: {
          type: "EXPENSE",
          wallet_id: base.wallets[0].id,
          amount: 25_000,
          fee_amount: 0,
          spend_layer: "BASE_NEED",
          occurred_at: "2026-12-12T12:00:00+07:00",
        },
        createdAt: "2026-12-12T12:00:00+07:00",
        retries: 0,
        status: "SYNCING",
      },
    ]);

    assert.equal(patched.safeToSpend.remainingToday, 80_000);
    assert.equal(patched.wallets[0].current_balance, 500_000);
  });

  it("deducts Yesterday offline expenses from liquid wallet & history WITHOUT reducing today's Remaining Today", () => {
    const base = makeBaseBootstrap();

    const patched = applyOptimisticMutations(base, [
      {
        clientMutationId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
        endpoint: "/api/transactions",
        method: "POST",
        payload: {
          type: "EXPENSE",
          wallet_id: base.wallets[0].id, // GoPay (500,000)
          amount: 35_000,
          fee_amount: 5_000,
          spend_layer: "BASE_NEED",
          note: "Forgotten yesterday dinner",
          // Snapshot date is 2026-12-12 WIB -> 2026-12-11T12:00:00+07:00 is Yesterday WIB
          occurred_at: "2026-12-11T12:00:00+07:00",
        },
        createdAt: "2026-12-12T09:00:00+07:00",
        retries: 0,
        status: "PENDING",
      },
    ]);

    // Today's Remaining Today and spentToday MUST remain untouched
    assert.equal(patched.safeToSpend.spentToday, 20_000);
    assert.equal(patched.safeToSpend.remainingToday, 80_000);
    // Selected liquid wallet & unified liquid cash still drop by 40,000
    assert.equal(patched.wallets[0].current_balance, 460_000);
    assert.equal(patched.netWorth.liquidCashTotal, 2_240_000);
    // Backdated entry still appears in recentTransactions
    assert.equal(patched.recentTransactions.length, 1);
    assert.equal(patched.recentTransactions[0].note, "Forgotten yesterday dinner");
    assert.equal(
      patched.recentTransactions[0].occurred_at,
      "2026-12-11T12:00:00+07:00"
    );
  });
});

describe("public/sw.js & sw-policy.ts — strict static-only caching policy", () => {
  const ORIGIN = "https://money-tracker.vercel.app";

  // Load and execute the REAL public/sw.js script in an isolated VM context
  const swSource = fs.readFileSync(
    path.resolve(process.cwd(), "public", "sw.js"),
    "utf8"
  );
  const swListeners = new Map<string, Array<(event: unknown) => void>>();
  const shownNotifications: Array<{ title: string; options: Record<string, unknown> }> = [];
  const swContext: Record<string, unknown> = {
    URL,
    Set,
    self: {
      location: { origin: ORIGIN },
      addEventListener: (name: string, fn: (event: unknown) => void) => {
        const list = swListeners.get(name) ?? [];
        list.push(fn);
        swListeners.set(name, list);
      },
      skipWaiting: () => Promise.resolve(),
      clients: {
        claim: () => Promise.resolve(),
        matchAll: () => Promise.resolve([]),
        openWindow: () => Promise.resolve(null),
      },
      registration: {
        showNotification: (title: string, options: Record<string, unknown>) => {
          shownNotifications.push({ title, options });
          return Promise.resolve();
        },
      },
    },
    caches: { open: () => Promise.resolve(), keys: () => Promise.resolve([]) },
  };
  vm.createContext(swContext);
  vm.runInContext(swSource, swContext);

  const swIsCacheable = swContext.isCacheableStaticRequest as (
    req: {
      url: string;
      method: string;
      mode?: string;
      destination?: string;
      headers?: Headers;
    },
    origin: string
  ) => boolean;

  const swIsResponseSafe = swContext.isResponseSafeToCache as (res: {
    ok: boolean;
    type: string;
    headers: Headers;
  }) => boolean;

  const assertBoth = (
    req: {
      url: string;
      method: string;
      mode?: string;
      destination?: string;
      headers?: Headers;
    },
    expected: boolean,
    label: string
  ) => {
    assert.equal(
      isCacheableStaticRequest(req, ORIGIN),
      expected,
      `sw-policy.ts mismatch for ${label}`
    );
    assert.equal(
      swIsCacheable(req, ORIGIN),
      expected,
      `public/sw.js mismatch for ${label}`
    );
  };

  it("STRICTLY DENIES /api/*, *.supabase.co, _rsc, RSC headers, and HTML documents", () => {
    assertBoth(
      { url: `${ORIGIN}/api/bootstrap`, method: "GET" },
      false,
      "/api/bootstrap"
    );
    assertBoth(
      {
        url: `${ORIGIN}/api/transactions/calendar?month=2026-12`,
        method: "GET",
      },
      false,
      "/api/transactions/calendar"
    );
    assertBoth(
      { url: `${ORIGIN}/api/analytics?range=week`, method: "GET" },
      false,
      "/api/analytics"
    );
    assertBoth(
      { url: `${ORIGIN}/api/transactions`, method: "POST" },
      false,
      "POST /api/transactions"
    );
    assertBoth(
      { url: `${ORIGIN}/api/push/subscribe`, method: "GET" },
      false,
      "/api/push/subscribe"
    );
    assertBoth(
      { url: `${ORIGIN}/api/cron/daily-reminder`, method: "GET" },
      false,
      "/api/cron/daily-reminder"
    );
    assertBoth(
      {
        url: "https://sxnclmistswnqksfuwsa.supabase.co/rest/v1/wallets",
        method: "GET",
      },
      false,
      "*.supabase.co REST"
    );
    assertBoth(
      { url: `${ORIGIN}/wallets?_rsc=123abc`, method: "GET" },
      false,
      "?_rsc query param"
    );
    assertBoth(
      {
        url: `${ORIGIN}/_next/static/chunks/app.js?_rsc=sneaky`,
        method: "GET",
      },
      false,
      "static path with _rsc"
    );
    assertBoth(
      {
        url: `${ORIGIN}/_next/static/chunks/app.js`,
        method: "GET",
        headers: new Headers({ RSC: "1" }),
      },
      false,
      "RSC header"
    );
    assertBoth(
      {
        url: `${ORIGIN}/_next/static/chunks/app.js`,
        method: "GET",
        headers: new Headers({ "Next-Router-State-Tree": "%5B%22%22%5D" }),
      },
      false,
      "Next-Router-State-Tree header"
    );
    assertBoth(
      {
        url: `${ORIGIN}/`,
        method: "GET",
        mode: "navigate",
        destination: "document",
      },
      false,
      "authenticated root HTML document"
    );
    assertBoth(
      { url: `${ORIGIN}/sw.js`, method: "GET" },
      false,
      "/sw.js itself"
    );

    assert.equal(
      swIsResponseSafe({
        ok: true,
        type: "basic",
        headers: new Headers({ "Cache-Control": "private, no-store" }),
      }),
      false
    );
  });

  it("ALLOWS ONLY static app-shell assets (/_next/static/*, /icons/*, manifest, fonts)", () => {
    assertBoth(
      { url: `${ORIGIN}/_next/static/chunks/main-abc123.js`, method: "GET" },
      true,
      "/_next/static chunk"
    );
    assertBoth(
      { url: `${ORIGIN}/_next/static/css/app.css`, method: "GET" },
      true,
      "/_next/static css"
    );
    assertBoth(
      { url: `${ORIGIN}/_next/static/media/geist.woff2`, method: "GET" },
      true,
      "self-hosted woff2 font"
    );
    assertBoth(
      { url: `${ORIGIN}/icons/icon-192.png`, method: "GET" },
      true,
      "/icons/icon-192.png"
    );
    assertBoth(
      { url: `${ORIGIN}/manifest.webmanifest`, method: "GET" },
      true,
      "/manifest.webmanifest"
    );

    assert.equal(
      swIsResponseSafe({
        ok: true,
        type: "basic",
        headers: new Headers({
          "Cache-Control": "public, max-age=31536000, immutable",
        }),
      }),
      true
    );
  });

  it("registers push and notificationclick listeners with privacy-safe defaults and safe target routing", async () => {
    assert.ok((swListeners.get("push")?.length ?? 0) >= 1, "sw.js must register a push listener");
    assert.ok(
      (swListeners.get("notificationclick")?.length ?? 0) >= 1,
      "sw.js must register a notificationclick listener"
    );

    const resolveTarget = swContext.resolveNotificationTargetUrl as (
      action: string,
      dataUrl?: string
    ) => string;
    assert.equal(resolveTarget("quick-sync-cash", "/capture"), "/wallets?quickSync=cash");
    assert.equal(resolveTarget("log-expense", "/wallets?quickSync=cash"), "/capture");
    assert.equal(resolveTarget("", "/capture?wallet=cash"), "/capture?wallet=cash");
    assert.equal(resolveTarget("", "https://evil.example/phish"), "/capture");

    const waitPromises: Promise<unknown>[] = [];
    const pushHandler = swListeners.get("push")![0];
    pushHandler({
      data: {
        json: () => ({
          title: "Evening check-in",
          body: "Any cash or e-wallet spending left to log before midnight WIB?",
          url: "/capture",
        }),
      },
      waitUntil: (p: Promise<unknown>) => waitPromises.push(p),
    });
    await Promise.all(waitPromises);

    assert.equal(shownNotifications.length, 1);
    assert.equal(shownNotifications[0].title, "Evening check-in");
    assert.deepEqual(
      JSON.parse(JSON.stringify(shownNotifications[0].options.actions)),
      [
        { action: "log-expense", title: "Log Expense" },
        { action: "quick-sync-cash", title: "Quick Sync Cash" },
      ]
    );
  });
});
