import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  aggregateMonthlyCalendar,
  buildCalendarMonthGrid,
  computeLeakageAnalytics,
  formatCalendarCompactIdr,
  getWibTimeBlock,
  isVaultOnlyTransaction,
} from "./analytics";
import type { TransactionRow } from "@/types/database";

let txSeq = 0;

function makeTx(
  overrides: Partial<TransactionRow> & {
    type: "INCOME" | "EXPENSE" | "TRANSFER";
    amount: number;
    occurred_at: string;
  }
): TransactionRow {
  txSeq += 1;
  return {
    id: `00000000-0000-4000-8000-${String(txSeq).padStart(12, "0")}`,
    user_id: "00000000-0000-4000-8000-000000000099",
    wallet_id: "00000000-0000-4000-8000-000000000001",
    destination_wallet_id: null,
    category_id: null,
    envelope_id: null,
    bill_instance_id: null,
    spend_layer: overrides.type === "EXPENSE" ? "BASE_NEED" : null,
    fee_amount: 0,
    transfer_fee: 0,
    is_reconciliation: false,
    affects_daily_meter: overrides.type === "EXPENSE",
    note: null,
    client_mutation_id: null,
    created_at: overrides.occurred_at,
    updated_at: overrides.occurred_at,
    ...overrides,
  };
}

describe("analytics.ts — WIB Calendar Aggregation & Leakage Engine", () => {
  it("groups transactions accurately across WIB midnight boundaries (23:30 WIB vs 00:15 WIB)", () => {
    // 2026-12-11T16:30:00Z = 2026-12-11 23:30 WIB
    // 2026-12-11T17:15:00Z = 2026-12-12 00:15 WIB (same UTC date, NEXT WIB date!)
    // 2026-11-30T17:05:00Z = 2026-12-01 00:05 WIB (Nov in UTC, Dec 1 in WIB!)
    // 2026-12-31T17:00:00Z = 2027-01-01 00:00 WIB (Dec in UTC, Jan 1 in WIB -> excluded from 2026-12)
    const txs = [
      makeTx({
        type: "EXPENSE",
        amount: 20_000,
        occurred_at: "2026-12-11T16:30:00Z",
        note: "Late night snack",
      }),
      makeTx({
        type: "EXPENSE",
        amount: 15_000,
        occurred_at: "2026-12-11T17:15:00Z",
        note: "After midnight Martabak",
      }),
      makeTx({
        type: "INCOME",
        amount: 3_000_000,
        occurred_at: "2026-11-30T17:05:00Z",
        note: "Payday right after WIB midnight",
      }),
      makeTx({
        type: "EXPENSE",
        amount: 99_000,
        occurred_at: "2026-12-31T17:00:00Z",
        note: "New Year WIB midnight (belongs to 2027-01)",
      }),
    ];

    const cal = aggregateMonthlyCalendar("2026-12", txs, {
      todayWib: "2026-12-12",
    });

    assert.equal(cal.monthIncome, 3_000_000);
    assert.equal(cal.monthExpense, 35_000);
    assert.equal(cal.monthNet, 2_965_000);
    assert.equal(cal.transactionCount, 3);

    assert.equal(cal.days["2026-12-01"]?.totalIncome, 3_000_000);
    assert.equal(cal.days["2026-12-11"]?.totalExpense, 20_000);
    assert.equal(cal.days["2026-12-12"]?.totalExpense, 15_000);
    assert.equal(cal.days["2027-01-01"], undefined);
  });

  it("keeps neutral TRANSFER principal out of calendar income/expense while counting transfer_fee", () => {
    const txs = [
      makeTx({
        type: "TRANSFER",
        amount: 500_000,
        transfer_fee: 6_500,
        destination_wallet_id: "00000000-0000-4000-8000-000000000002",
        occurred_at: "2026-12-10T10:00:00+07:00",
        note: "Top up GoPay",
      }),
      makeTx({
        type: "TRANSFER",
        amount: 1_000_000,
        transfer_fee: 0,
        destination_wallet_id: "00000000-0000-4000-8000-000000000003",
        occurred_at: "2026-12-10T11:00:00+07:00",
        note: "Free BI-FAST transfer",
      }),
    ];

    const cal = aggregateMonthlyCalendar("2026-12", txs);
    assert.equal(cal.monthIncome, 0);
    assert.equal(cal.monthExpense, 6_500);
    assert.equal(cal.monthNet, -6_500);
    assert.equal(cal.days["2026-12-10"]?.totalExpense, 6_500);
    assert.equal(cal.days["2026-12-10"]?.transactionCount, 2);

    const analytics = computeLeakageAnalytics(txs, "2026-12-01", "2026-12-31");
    assert.equal(analytics.baseNeedTotal, 0);
    assert.equal(analytics.convenienceTaxTotal, 6_500);
    assert.equal(analytics.transferFeesTotal, 6_500);
    assert.equal(analytics.uncountedMicroLeakTotal, 0);
  });

  it('attributes "25k meal + 12k delivery", convenience snacks, transfer fees & Quick Sync cleanly', () => {
    const txs = [
      // "25k meal + 12k delivery" -> 25k Base Need, 12k Convenience Tax (delivery fee)
      makeTx({
        type: "EXPENSE",
        amount: 25_000,
        fee_amount: 12_000,
        spend_layer: "BASE_NEED",
        occurred_at: "2026-12-11T12:30:00+07:00", // Friday 10-13 WIB
        note: "meal",
      }),
      // Convenience coffee + 5k fee -> full 23k Convenience Tax
      makeTx({
        type: "EXPENSE",
        amount: 18_000,
        fee_amount: 5_000,
        spend_layer: "CONVENIENCE_LEAK",
        occurred_at: "2026-12-11T21:45:00+07:00", // Friday 21-23 WIB
        note: "kopi susu",
      }),
      // Transfer with 2.5k admin fee -> 2.5k Convenience Tax
      makeTx({
        type: "TRANSFER",
        amount: 200_000,
        transfer_fee: 2_500,
        destination_wallet_id: "00000000-0000-4000-8000-000000000002",
        occurred_at: "2026-12-11T22:10:00+07:00", // Friday 21-23 WIB
        note: "ewallet topup",
      }),
      // Quick Sync reconciliation -> Uncounted Micro-Leak (never Convenience Tax or Base Need)
      makeTx({
        type: "EXPENSE",
        amount: 42_000,
        spend_layer: "BASE_NEED",
        is_reconciliation: true,
        occurred_at: "2026-12-12T08:00:00+07:00",
        note: "Uncounted Restock / Micro-Leak",
      }),
      // Income -> excluded from outflow breakdown
      makeTx({
        type: "INCOME",
        amount: 5_000_000,
        occurred_at: "2026-12-10T09:00:00+07:00",
        note: "Salary",
      }),
    ];

    const res = computeLeakageAnalytics(txs, "2026-12-06", "2026-12-12");

    assert.equal(res.baseNeedTotal, 25_000);
    assert.equal(res.convenienceTaxTotal, 12_000 + 23_000 + 2_500);
    assert.equal(res.deliveryAndAdminFeesTotal, 12_000 + 5_000);
    assert.equal(res.transferFeesTotal, 2_500);
    assert.equal(res.uncountedMicroLeakTotal, 42_000);
    assert.equal(res.totalTrackedOutflow, 25_000 + 37_500 + 42_000);

    // 2026-12-11 is Friday (dayOfWeek = 4 in Mon=0..Sun=6)
    const friMidday = res.heatmapBuckets.find(
      (b) => b.dayOfWeek === 4 && b.timeBlock === "10-13"
    );
    const friLate = res.heatmapBuckets.find(
      (b) => b.dayOfWeek === 4 && b.timeBlock === "21-23"
    );

    assert.equal(friMidday?.totalLeakage, 12_000);
    assert.equal(friMidday?.transactionCount, 1);
    assert.equal(friLate?.totalLeakage, 25_500);
    assert.equal(friLate?.transactionCount, 2);
    assert.equal(res.maxBucketLeakage, 25_500);
    assert.deepEqual(res.peakBucket, friLate);
  });

  it("filters Savings Vault-only transactions cleanly on mobile without hiding liquid-to-vault transfers", () => {
    const vaultA = "00000000-0000-4000-8000-000000000010";
    const vaultB = "00000000-0000-4000-8000-000000000011";
    const liquid = "00000000-0000-4000-8000-000000000001";
    const vaults = new Set([vaultA, vaultB]);

    const vaultDividend = makeTx({
      type: "INCOME",
      wallet_id: vaultA,
      amount: 1_000_000,
      occurred_at: "2026-12-12T10:00:00+07:00",
    });
    const vaultToVault = makeTx({
      type: "TRANSFER",
      wallet_id: vaultA,
      destination_wallet_id: vaultB,
      amount: 500_000,
      transfer_fee: 2_500,
      occurred_at: "2026-12-12T11:00:00+07:00",
    });
    const liquidToVault = makeTx({
      type: "TRANSFER",
      wallet_id: liquid,
      destination_wallet_id: vaultA,
      amount: 97_500,
      transfer_fee: 0,
      occurred_at: "2026-12-12T12:00:00+07:00",
    });
    const liquidLunch = makeTx({
      type: "EXPENSE",
      wallet_id: liquid,
      amount: 25_000,
      occurred_at: "2026-12-12T13:00:00+07:00",
    });

    assert.equal(isVaultOnlyTransaction(vaultDividend, vaults), true);
    assert.equal(isVaultOnlyTransaction(vaultToVault, vaults), true);
    assert.equal(isVaultOnlyTransaction(liquidToVault, vaults), false);
    assert.equal(isVaultOnlyTransaction(liquidLunch, vaults), false);

    const mobileCal = aggregateMonthlyCalendar(
      "2026-12",
      [vaultDividend, vaultToVault, liquidToVault, liquidLunch],
      { excludeVaultOnly: true, vaultWalletIds: vaults }
    );
    assert.equal(mobileCal.monthIncome, 0);
    assert.equal(mobileCal.monthExpense, 25_000);
    assert.equal(mobileCal.transactionCount, 2);

    const desktopCal = aggregateMonthlyCalendar(
      "2026-12",
      [vaultDividend, vaultToVault, liquidToVault, liquidLunch],
      { excludeVaultOnly: false, vaultWalletIds: vaults }
    );
    assert.equal(desktopCal.monthIncome, 1_000_000);
    assert.equal(desktopCal.monthExpense, 27_500);
    assert.equal(desktopCal.transactionCount, 4);
  });

  it("formats compact calendar Rupiah labels & builds exact Mon-Sun padded month grids", () => {
    assert.equal(formatCalendarCompactIdr(3_000_000, "income"), "+3jt");
    assert.equal(formatCalendarCompactIdr(1_500_000, "income"), "+1,5jt");
    assert.equal(formatCalendarCompactIdr(45_000, "expense"), "-45k");
    assert.equal(formatCalendarCompactIdr(2_500, "expense"), "-2,5k");
    assert.equal(formatCalendarCompactIdr(202_500, "expense"), "-202k");
    assert.equal(formatCalendarCompactIdr(500, "expense"), "-500");

    assert.equal(getWibTimeBlock(0), "00-04");
    assert.equal(getWibTimeBlock(4), "00-04");
    assert.equal(getWibTimeBlock(5), "05-09");
    assert.equal(getWibTimeBlock(13), "10-13");
    assert.equal(getWibTimeBlock(17), "14-17");
    assert.equal(getWibTimeBlock(20), "18-20");
    assert.equal(getWibTimeBlock(23), "21-23");

    // 2026-12-01 is Tuesday -> 1 leading Monday cell (2026-11-30), 31 days, 3 trailing cells = 35 cells
    const grid = buildCalendarMonthGrid("2026-12");
    assert.equal(grid.length, 35);
    assert.equal(grid[0].date, "2026-11-30");
    assert.equal(grid[0].inCurrentMonth, false);
    assert.equal(grid[1].date, "2026-12-01");
    assert.equal(grid[1].inCurrentMonth, true);
    assert.equal(grid[31].date, "2026-12-31");
    assert.equal(grid[31].inCurrentMonth, true);
    assert.equal(grid[34].date, "2027-01-03");
    assert.equal(grid[34].inCurrentMonth, false);
  });
});
