import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  assertNonNegativeIdr,
  assertPositiveIdr,
  assertSafeIdrInteger,
  computeDailyAllowanceInt,
  formatIdr,
  parseIdrInput,
} from "../idr";
import {
  computeDaysRemaining,
  formatWibShortDate,
  getBudgetCycleBounds,
  getWibDateString,
  isBillActiveInCycle,
  isBillScheduledFuture,
  resolveBillDueDate,
  wibDateToMidnightIso,
} from "../timezone";
import {
  computeBillVariance,
  computeEnvelopeStates,
  computeNetWorthSummary,
  computeSafeToSpendState,
  projectDailySnapshot,
} from "../safe-to-spend";
import type { DailySnapshotRow, EnvelopeRow } from "@/types/database";

describe("idr.ts — strict whole-Rupiah integer math", () => {
  it("formats positive, zero, negative, plus-prefixed, and compact IDR", () => {
    assert.equal(formatIdr(0), "Rp 0");
    assert.equal(formatIdr(25000), "Rp 25.000");
    assert.equal(formatIdr(3000000), "Rp 3.000.000");
    assert.equal(formatIdr(-25000), "-Rp 25.000");
    assert.equal(formatIdr(15000, { showPlus: true }), "+Rp 15.000");
    assert.equal(formatIdr(25000, { compact: true }), "Rp 25k");
    assert.equal(formatIdr(1500000, { compact: true }), "Rp 1,5jt");
  });

  it("rejects floats, NaN, Infinity, and unsafe integers", () => {
    assert.throws(() => assertSafeIdrInteger(25000.5), RangeError);
    assert.throws(() => assertSafeIdrInteger(Number.NaN), RangeError);
    assert.throws(() => assertSafeIdrInteger(Number.POSITIVE_INFINITY), RangeError);
    assert.throws(() => assertSafeIdrInteger("25000"), RangeError);
    assert.throws(() => assertPositiveIdr(0), RangeError);
    assert.throws(() => assertPositiveIdr(-100), RangeError);
    assert.throws(() => assertNonNegativeIdr(-1), RangeError);
    assert.equal(assertNonNegativeIdr(0), 0);
  });

  it("parses Rupiah inputs cleanly and rejects sub-Rupiah decimals", () => {
    assert.equal(parseIdrInput("25000"), 25000);
    assert.equal(parseIdrInput("25.000"), 25000);
    assert.equal(parseIdrInput("Rp 3.000.000"), 3000000);
    assert.equal(parseIdrInput("25,000"), 25000);
    assert.equal(parseIdrInput("25k"), 25000);
    assert.equal(parseIdrInput("2.5k"), 2500);
    assert.equal(parseIdrInput("1.5jt"), 1500000);
    assert.equal(parseIdrInput("1,5jt"), 1500000);
    assert.equal(parseIdrInput("10.5"), null);
    assert.equal(parseIdrInput("2500.50"), null);
    assert.equal(parseIdrInput("-5000"), null);
    assert.equal(parseIdrInput("-5000", { allowNegative: true }), -5000);
  });

  it("uses exact integer floor division and clamps negative pools to Rp 0", () => {
    assert.equal(computeDailyAllowanceInt(1000000, 3), 333333);
    assert.equal(computeDailyAllowanceInt(2000000, 20), 100000);
    assert.equal(computeDailyAllowanceInt(0, 10), 0);
    assert.equal(computeDailyAllowanceInt(-150000, 10), 0);
    assert.equal(computeDailyAllowanceInt(50000, 0), 50000);
  });
});

describe("timezone.ts — Asia/Jakarta (WIB, UTC+7) boundaries & cycles", () => {
  it("handles WIB midnight rollover cleanly across UTC day boundaries", () => {
    // 2026-12-11T16:59:59Z === 2026-12-11 23:59:59 WIB
    assert.equal(getWibDateString("2026-12-11T16:59:59Z"), "2026-12-11");
    // 2026-12-11T17:00:00Z === 2026-12-12 00:00:00 WIB
    assert.equal(getWibDateString("2026-12-11T17:00:00Z"), "2026-12-12");
    assert.equal(wibDateToMidnightIso("2026-12-12"), "2026-12-12T00:00:00+07:00");
    assert.equal(formatWibShortDate("2026-12-14T16:59:59Z"), "14 Dec 2026");
    assert.equal(formatWibShortDate("2026-12-14T17:00:00Z"), "15 Dec 2026");
    assert.equal(formatWibShortDate("2026-01-05T03:00:00+07:00"), "5 Jan 2026");
  });

  it("matches SQL get_budget_cycle_bounds for calendar and payday cycles", () => {
    const cal = getBudgetCycleBounds("2026-12-12", 1);
    assert.equal(cal.cycleKey, "2026-12");
    assert.equal(cal.cycleStartDate, "2026-12-01");
    assert.equal(cal.cycleEndDate, "2026-12-31");
    assert.equal(computeDaysRemaining("2026-12-12", cal.cycleEndDate), 20);
    assert.equal(computeDaysRemaining("2026-12-31", cal.cycleEndDate), 1);

    // Payday 25th: Dec 12 belongs to Nov 25 .. Dec 24 cycle
    const paydayBefore = getBudgetCycleBounds("2026-12-12", 25);
    assert.equal(paydayBefore.cycleKey, "2026-11");
    assert.equal(paydayBefore.cycleStartDate, "2026-11-25");
    assert.equal(paydayBefore.cycleEndDate, "2026-12-24");

    // Payday 25th: Dec 25 starts Dec 25 .. Jan 24 cycle
    const paydayOn = getBudgetCycleBounds("2026-12-25", 25);
    assert.equal(paydayOn.cycleKey, "2026-12");
    assert.equal(paydayOn.cycleStartDate, "2026-12-25");
    assert.equal(paydayOn.cycleEndDate, "2027-01-24");
  });

  it("clamps billing day in shorter months and isolates scheduled future bills", () => {
    assert.equal(resolveBillDueDate(31, "2027-02-01", "2027-02-28"), "2027-02-28");
    assert.equal(resolveBillDueDate(5, "2026-11-25", "2026-12-24"), "2026-12-05");

    const futureGym = {
      billing_day: 1,
      start_date: "2027-01-01",
      end_date: null,
      is_active: true,
    };
    assert.equal(isBillActiveInCycle(futureGym, "2026-12-01", "2026-12-31"), false);
    assert.equal(isBillScheduledFuture(futureGym, "2026-12-01", "2026-12-31"), true);
    assert.equal(isBillActiveInCycle(futureGym, "2027-01-01", "2027-01-31"), true);
    assert.equal(isBillScheduledFuture(futureGym, "2027-01-01", "2027-01-31"), false);
  });
});

describe("safe-to-spend.ts — Vault exclusion, Bill variance sweep, Envelopes & Layer 2", () => {
  const baseEnvelope = (
    id: string,
    name: string,
    type: "RESETTING_BUFFER" | "HARD_CAP",
    allocation: number
  ): EnvelopeRow => ({
    id,
    user_id: "u1",
    name,
    envelope_type: type,
    monthly_allocation: allocation,
    rollover_unused_to_savings: false,
    is_active: true,
    sort_order: 0,
    created_at: "2026-12-01T00:00:00+07:00",
    updated_at: "2026-12-01T00:00:00+07:00",
  });

  it("excludes Savings Vaults from Liquid Cash while including them in Net Worth", () => {
    const summary = computeNetWorthSummary(
      [
        { current_balance: 3000000, is_savings_vault: false, is_archived: false },
        { current_balance: 5000000, is_savings_vault: true, is_archived: false },
        { current_balance: 999000, is_savings_vault: false, is_archived: true },
      ],
      [{ amount: 97500, status: "RINGFENCED" }]
    );

    assert.equal(summary.liquidCashTotal, 3000000);
    assert.equal(summary.savingsVaultTotal, 5000000);
    assert.equal(summary.ringfencedSavingsTotal, 97500);
    assert.equal(summary.netWorthTotal, 8000000);
  });

  it("proves zero double-subtraction on Rp 300k ceiling bill paid at Rp 200k + Rp 2.5k fee", () => {
    const variance = computeBillVariance(300000, 200000, 2500);
    assert.deepEqual(variance, {
      totalOutflow: 202500,
      varianceAmount: 97500,
      overageAmount: 0,
    });

    const overCeiling = computeBillVariance(300000, 340000, 0);
    assert.deepEqual(overCeiling, {
      totalOutflow: 340000,
      varianceAmount: 0,
      overageAmount: 40000,
    });

    const envelopes = [
      baseEnvelope("e-water", "Water & Toiletries", "RESETTING_BUFFER", 300000),
      baseEnvelope("e-hangout", "Spontaneous Hangouts", "HARD_CAP", 400000),
    ];

    // Before paying bill: Liquid 3,000,000 - Bill 300,000 - Envelopes 700,000 = 2,000,000
    const before = projectDailySnapshot({
      todayWibDate: "2026-12-12",
      cycleStartDay: 1,
      forceRecalculate: false,
      wallets: [
        { id: "w-bca", current_balance: 3000000, is_savings_vault: false, is_archived: false },
        { id: "w-vault", current_balance: 5000000, is_savings_vault: true, is_archived: false },
      ],
      billInstances: [
        { cycle_key: "2026-12", ceiling_amount: 300000, status: "UPCOMING", paid_at: null },
      ],
      envelopes,
      savingsSweeps: [],
      transactions: [],
    });
    assert.equal(before.start_of_day_free_pool, 2000000);
    assert.equal(before.daily_allowance, 100000); // 2,000,000 / 20 days

    // Right after paying PLN 200k + 2.5k fee with 97.5k RINGFENCED sweep:
    // Liquid 2,797,500 - Unpaid Bills 0 - Envelopes 700,000 - Ringfenced 97,500 = 2,000,000!
    const after = projectDailySnapshot({
      todayWibDate: "2026-12-12",
      cycleStartDay: 1,
      forceRecalculate: true,
      wallets: [
        { id: "w-bca", current_balance: 2797500, is_savings_vault: false, is_archived: false },
        { id: "w-vault", current_balance: 5000000, is_savings_vault: true, is_archived: false },
      ],
      billInstances: [
        {
          cycle_key: "2026-12",
          ceiling_amount: 300000,
          status: "PAID",
          paid_at: "2026-12-12T09:00:00+07:00",
        },
      ],
      envelopes,
      savingsSweeps: [
        {
          amount: 97500,
          status: "RINGFENCED",
          created_at: "2026-12-12T09:00:00+07:00",
          transferred_at: null,
        },
      ],
      transactions: [
        {
          type: "EXPENSE",
          wallet_id: "w-bca",
          destination_wallet_id: null,
          amount: 200000,
          fee_amount: 2500,
          transfer_fee: 0,
          envelope_id: null,
          affects_daily_meter: false,
          occurred_at: "2026-12-12T09:00:00+07:00",
        },
      ],
    });
    assert.equal(after.start_of_day_free_pool, 2000000);
    assert.equal(after.daily_allowance, 100000);
  });

  it("isolates envelope spending from Layer 2 daily meter and detects HARD_CAP overage", () => {
    const hangout = baseEnvelope("e-hangout", "Spontaneous Hangouts", "HARD_CAP", 400000);

    const txs = [
      {
        type: "EXPENSE" as const,
        wallet_id: "w-bca",
        amount: 25000,
        fee_amount: 12000,
        envelope_id: null,
        affects_daily_meter: true,
        occurred_at: "2026-12-12T12:30:00+07:00",
      },
      {
        type: "EXPENSE" as const,
        wallet_id: "w-bca",
        amount: 450000,
        fee_amount: 0,
        envelope_id: "e-hangout",
        affects_daily_meter: false,
        occurred_at: "2026-12-12T19:00:00+07:00",
      },
    ];

    const envStates = computeEnvelopeStates(
      [hangout],
      txs,
      "2026-12-01T00:00:00+07:00",
      "2026-12-13T00:00:00+07:00"
    );
    assert.equal(envStates[0].spentInCycle, 450000);
    assert.equal(envStates[0].remainingAllocation, 0);
    assert.equal(envStates[0].isOverCap, true);

    const snap: DailySnapshotRow = {
      id: "s1",
      user_id: "u1",
      snapshot_date: "2026-12-12",
      cycle_key: "2026-12",
      cycle_end_date: "2026-12-31",
      start_liquid_cash: 3000000,
      start_unpaid_bills_reserve: 300000,
      start_envelopes_reserve: 700000,
      start_ringfenced_savings: 0,
      start_of_day_free_pool: 2000000,
      days_remaining: 20,
      daily_allowance: 100000,
      created_at: "2026-12-12T00:00:00+07:00",
      updated_at: "2026-12-12T00:00:00+07:00",
    };

    const meter = computeSafeToSpendState(snap, txs, [
      { id: "w-bca", is_savings_vault: false, is_archived: false },
    ]);
    // Only the 25k meal + 12k delivery hits spentToday; 450k hangout envelope is isolated!
    assert.equal(meter.spentToday, 37000);
    assert.equal(meter.remainingToday, 63000);
    assert.equal(meter.isPoolDeficit, false);
    assert.equal(meter.isOverToday, false);
  });

  it("handles negative Free Pool deficit cleanly and preserves mid-day payday income on recalculate", () => {
    const deficit = projectDailySnapshot({
      todayWibDate: "2026-12-12",
      cycleStartDay: 1,
      forceRecalculate: false,
      wallets: [{ id: "w-bca", current_balance: 500000, is_savings_vault: false, is_archived: false }],
      billInstances: [{ cycle_key: "2026-12", ceiling_amount: 650000, status: "UPCOMING", paid_at: null }],
      envelopes: [],
      savingsSweeps: [],
      transactions: [],
    });
    assert.equal(deficit.start_of_day_free_pool, -150000);
    assert.equal(deficit.daily_allowance, 0);

    // Mid-day payday (+1,000,000) + morning meal (-37,000) => current balance 1,463,000
    const paydayRecalc = projectDailySnapshot({
      todayWibDate: "2026-12-12",
      cycleStartDay: 1,
      forceRecalculate: true,
      wallets: [{ id: "w-bca", current_balance: 1463000, is_savings_vault: false, is_archived: false }],
      billInstances: [{ cycle_key: "2026-12", ceiling_amount: 650000, status: "UPCOMING", paid_at: null }],
      envelopes: [],
      savingsSweeps: [],
      transactions: [
        {
          type: "EXPENSE",
          wallet_id: "w-bca",
          destination_wallet_id: null,
          amount: 25000,
          fee_amount: 12000,
          transfer_fee: 0,
          envelope_id: null,
          affects_daily_meter: true,
          occurred_at: "2026-12-12T08:00:00+07:00",
        },
        {
          type: "INCOME",
          wallet_id: "w-bca",
          destination_wallet_id: null,
          amount: 1000000,
          fee_amount: 0,
          transfer_fee: 0,
          envelope_id: null,
          affects_daily_meter: false,
          occurred_at: "2026-12-12T10:00:00+07:00",
        },
      ],
    });
    // start_liquid_cash = 1,463,000 + 37,000 = 1,500,000; free pool = 1,500,000 - 650,000 = 850,000
    assert.equal(paydayRecalc.start_liquid_cash, 1500000);
    assert.equal(paydayRecalc.start_of_day_free_pool, 850000);
    assert.equal(paydayRecalc.daily_allowance, 42500); // 850,000 / 20
  });

  it("excludes DISMISSED savings sweeps from ring-fenced reserves and snapshot locks", () => {
    const summary = computeNetWorthSummary(
      [
        { current_balance: 2797500, is_savings_vault: false, is_archived: false },
        { current_balance: 5000000, is_savings_vault: true, is_archived: false },
      ],
      [
        { amount: 97500, status: "DISMISSED" },
        { amount: 50000, status: "TRANSFERRED" },
        { amount: 25000, status: "RINGFENCED" },
      ]
    );
    assert.equal(summary.ringfencedSavingsTotal, 25000);
    assert.equal(summary.liquidCashTotal, 2797500);

    const midnightProj = projectDailySnapshot({
      todayWibDate: "2026-12-12",
      cycleStartDay: 1,
      forceRecalculate: false,
      wallets: [
        { id: "w-bca", current_balance: 2797500, is_savings_vault: false, is_archived: false },
      ],
      billInstances: [],
      envelopes: [],
      savingsSweeps: [
        {
          amount: 97500,
          status: "DISMISSED",
          created_at: "2026-12-11T10:00:00+07:00",
          transferred_at: null,
        },
        {
          amount: 25000,
          status: "RINGFENCED",
          created_at: "2026-12-11T11:00:00+07:00",
          transferred_at: null,
        },
      ],
      transactions: [],
    });
    assert.equal(midnightProj.start_ringfenced_savings, 25000);
    assert.equal(midnightProj.start_of_day_free_pool, 2772500);

    const recalcProj = projectDailySnapshot({
      todayWibDate: "2026-12-12",
      cycleStartDay: 1,
      forceRecalculate: true,
      wallets: [
        { id: "w-bca", current_balance: 2797500, is_savings_vault: false, is_archived: false },
      ],
      billInstances: [],
      envelopes: [],
      savingsSweeps: [
        {
          amount: 97500,
          status: "DISMISSED",
          created_at: "2026-12-12T09:00:00+07:00",
          transferred_at: null,
        },
      ],
      transactions: [],
    });
    assert.equal(recalcProj.start_ringfenced_savings, 0);
    assert.equal(recalcProj.start_of_day_free_pool, 2797500);
  });

  it("excludes soft-archived (is_active = false) envelopes from start_envelopes_reserve", () => {
    const activeEnv = baseEnvelope("e-water", "Water & Toiletries", "RESETTING_BUFFER", 300000);
    const archivedEnv: EnvelopeRow = {
      ...baseEnvelope("e-bensin", "Bensin", "RESETTING_BUFFER", 200000),
      is_active: false,
    };

    const proj = projectDailySnapshot({
      todayWibDate: "2026-12-12",
      cycleStartDay: 1,
      forceRecalculate: true,
      wallets: [
        { id: "w-bca", current_balance: 2000000, is_savings_vault: false, is_archived: false },
      ],
      billInstances: [],
      envelopes: [activeEnv, archivedEnv],
      savingsSweeps: [],
      transactions: [
        {
          type: "EXPENSE",
          wallet_id: "w-bca",
          destination_wallet_id: null,
          amount: 50000,
          fee_amount: 0,
          transfer_fee: 0,
          envelope_id: "e-bensin",
          affects_daily_meter: false,
          occurred_at: "2026-12-12T08:00:00+07:00",
        },
      ],
    });

    // Only active Water & Toiletries (300k) is reserved; archived Bensin's 150k remaining is cleared
    assert.equal(proj.start_envelopes_reserve, 300000);
    assert.equal(proj.start_of_day_free_pool, 1700000);
  });
});
