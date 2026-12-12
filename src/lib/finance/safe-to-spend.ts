import type {
  BillInstanceRow,
  DailySnapshotRow,
  EnvelopeRow,
  SavingsSweepRow,
  TransactionRow,
  WalletRow,
} from "@/types/database";
import type {
  EnvelopeWithSpend,
  IdrAmount,
  NetWorthSummary,
  SafeToSpendState,
} from "@/types/domain";
import {
  assertNonNegativeIdr,
  assertPositiveIdr,
  assertSafeIdrInteger,
  computeDailyAllowanceInt,
} from "./idr";
import {
  addDaysToIsoDate,
  computeDaysRemaining,
  getBudgetCycleBounds,
  getWibDateString,
  wibDateToMidnightMs,
} from "./timezone";

export interface BillVarianceResult {
  totalOutflow: IdrAmount;
  varianceAmount: IdrAmount;
  overageAmount: IdrAmount;
}

/**
 * Standardized bill ceiling math (Safeguard #1):
 * - totalOutflow = actualPaid + feeAmount (deducted from liquid wallet)
 * - varianceAmount = MAX(0, ceilingAmount - totalOutflow) (routed to Savings, never Free Pool)
 * - overageAmount = MAX(0, totalOutflow - ceilingAmount)
 */
export function computeBillVariance(
  ceilingAmount: IdrAmount,
  actualPaid: IdrAmount,
  feeAmount: IdrAmount = 0
): BillVarianceResult {
  const ceiling = assertPositiveIdr(ceilingAmount, "ceilingAmount");
  const paid = assertPositiveIdr(actualPaid, "actualPaid");
  const fee = assertNonNegativeIdr(feeAmount, "feeAmount");

  const totalOutflow = paid + fee;
  const varianceAmount = Math.max(0, ceiling - totalOutflow);
  const overageAmount = Math.max(0, totalOutflow - ceiling);

  return { totalOutflow, varianceAmount, overageAmount };
}

/**
 * Computes Liquid Cash (excluding Savings Vaults) and Net Worth (including Savings Vaults).
 * Guardrail: is_savings_vault = true is STRICTLY excluded from Liquid Cash and Safe-to-Spend.
 */
export function computeNetWorthSummary(
  wallets: Pick<WalletRow, "current_balance" | "is_savings_vault" | "is_archived">[],
  ringfencedSweeps: Pick<SavingsSweepRow, "amount" | "status">[]
): NetWorthSummary {
  let liquidCashTotal = 0;
  let savingsVaultTotal = 0;

  for (const w of wallets) {
    if (w.is_archived) continue;
    const bal = assertSafeIdrInteger(w.current_balance, "wallet.current_balance");
    if (w.is_savings_vault) {
      savingsVaultTotal += bal;
    } else {
      liquidCashTotal += bal;
    }
  }

  let ringfencedSavingsTotal = 0;
  for (const s of ringfencedSweeps) {
    if (s.status === "RINGFENCED") {
      ringfencedSavingsTotal += assertPositiveIdr(s.amount, "sweep.amount");
    }
  }

  return {
    liquidCashTotal,
    savingsVaultTotal,
    ringfencedSavingsTotal,
    netWorthTotal: liquidCashTotal + savingsVaultTotal,
  };
}

/**
 * Computes per-envelope spending and remaining allocation inside [cycleStartIso, windowEndExclusiveIso).
 * Remaining reserve is clamped to >= 0 so an overspent HARD_CAP never creates a negative reserve
 * that artificially inflates Free Pool.
 */
export function computeEnvelopeStates(
  envelopes: EnvelopeRow[],
  transactions: Pick<
    TransactionRow,
    "type" | "envelope_id" | "amount" | "fee_amount" | "occurred_at"
  >[],
  cycleStartIso: string,
  windowEndExclusiveIso: string
): EnvelopeWithSpend[] {
  const startMs = Date.parse(cycleStartIso);
  const endMs = Date.parse(windowEndExclusiveIso);

  const spendByEnvelope = new Map<string, IdrAmount>();
  for (const tx of transactions) {
    if (tx.type !== "EXPENSE" || !tx.envelope_id) continue;
    const ts = Date.parse(tx.occurred_at);
    if (ts < startMs || ts >= endMs) continue;
    const total =
      assertPositiveIdr(tx.amount, "tx.amount") +
      assertNonNegativeIdr(tx.fee_amount, "tx.fee_amount");
    spendByEnvelope.set(
      tx.envelope_id,
      (spendByEnvelope.get(tx.envelope_id) ?? 0) + total
    );
  }

  return envelopes.map((envelope) => {
    const spentInCycle = spendByEnvelope.get(envelope.id) ?? 0;
    const allocation = assertPositiveIdr(
      envelope.monthly_allocation,
      "envelope.monthly_allocation"
    );
    const remainingAllocation = Math.max(0, allocation - spentInCycle);
    return {
      envelope,
      spentInCycle,
      remainingAllocation,
      isOverCap: spentInCycle > allocation,
    };
  });
}

export interface SnapshotProjectionInput {
  todayWibDate: string;
  cycleStartDay: number;
  forceRecalculate: boolean;
  wallets: Pick<
    WalletRow,
    "id" | "current_balance" | "is_savings_vault" | "is_archived"
  >[];
  billInstances: Pick<
    BillInstanceRow,
    "cycle_key" | "ceiling_amount" | "status" | "paid_at"
  >[];
  envelopes: EnvelopeRow[];
  savingsSweeps: Pick<
    SavingsSweepRow,
    "amount" | "status" | "created_at" | "transferred_at"
  >[];
  transactions: Pick<
    TransactionRow,
    | "type"
    | "wallet_id"
    | "destination_wallet_id"
    | "amount"
    | "fee_amount"
    | "transfer_fee"
    | "envelope_id"
    | "affects_daily_meter"
    | "occurred_at"
  >[];
}

export interface SnapshotProjectionResult {
  snapshot_date: string;
  cycle_key: string;
  cycle_end_date: string;
  start_liquid_cash: IdrAmount;
  start_unpaid_bills_reserve: IdrAmount;
  start_envelopes_reserve: IdrAmount;
  start_ringfenced_savings: IdrAmount;
  start_of_day_free_pool: IdrAmount;
  days_remaining: number;
  daily_allowance: IdrAmount;
}

/**
 * Pure TypeScript mirror of SQL `public.ensure_daily_snapshot(p_force_recalculate)`.
 * Used for deterministic unit testing and Phase 6 offline optimistic projections.
 */
export function projectDailySnapshot(
  input: SnapshotProjectionInput
): SnapshotProjectionResult {
  const {
    todayWibDate,
    cycleStartDay,
    forceRecalculate,
    wallets,
    billInstances,
    envelopes,
    savingsSweeps,
    transactions,
  } = input;

  const bounds = getBudgetCycleBounds(todayWibDate, cycleStartDay);
  const midnightMs = wibDateToMidnightMs(todayWibDate);
  const nextDayWibDate = addDaysToIsoDate(todayWibDate, 1);
  const nextDayMs = wibDateToMidnightMs(nextDayWibDate);
  const nextDayIso = `${nextDayWibDate}T00:00:00+07:00`;
  const midnightIso = `${todayWibDate}T00:00:00+07:00`;

  const liquidWalletIds = new Set<string>();
  let currentLiquidCash = 0;

  for (const w of wallets) {
    if (!w.is_archived && !w.is_savings_vault) {
      liquidWalletIds.add(w.id);
      currentLiquidCash += assertSafeIdrInteger(
        w.current_balance,
        "wallet.current_balance"
      );
    }
  }

  let startLiquidCash = 0;
  let unpaidBillsReserve = 0;
  let envelopesReserve = 0;
  let ringfencedSavings = 0;

  if (forceRecalculate) {
    // Mid-day recalculation: include today's INCOME + current reserves,
    // add back only today's affects_daily_meter expenses so Layer 2 subtracts spent_today cleanly.
    let spentTodayMeter = 0;
    for (const tx of transactions) {
      if (tx.type !== "EXPENSE" || !tx.affects_daily_meter) continue;
      if (!liquidWalletIds.has(tx.wallet_id)) continue;
      const ts = Date.parse(tx.occurred_at);
      if (ts >= midnightMs && ts < nextDayMs) {
        spentTodayMeter += tx.amount + tx.fee_amount;
      }
    }

    startLiquidCash = currentLiquidCash + spentTodayMeter;

    for (const bi of billInstances) {
      if (bi.cycle_key === bounds.cycleKey && bi.status === "UPCOMING") {
        unpaidBillsReserve += bi.ceiling_amount;
      }
    }

    const activeEnvelopes = envelopes.filter((e) => e.is_active);
    const envStates = computeEnvelopeStates(
      activeEnvelopes,
      transactions,
      bounds.cycleStartIso,
      nextDayIso
    );
    for (const st of envStates) {
      envelopesReserve += st.remainingAllocation;
    }

    for (const ss of savingsSweeps) {
      if (ss.status === "RINGFENCED") {
        ringfencedSavings += ss.amount;
      }
    }
  } else {
    // Standard midnight lock anchored strictly to today 00:00:00+07 (Asia/Jakarta)
    let liquidDeltaToday = 0;
    for (const tx of transactions) {
      const ts = Date.parse(tx.occurred_at);
      if (ts < midnightMs) continue;

      if (tx.type === "INCOME" && liquidWalletIds.has(tx.wallet_id)) {
        liquidDeltaToday += tx.amount;
      } else if (tx.type === "EXPENSE" && liquidWalletIds.has(tx.wallet_id)) {
        liquidDeltaToday -= tx.amount + tx.fee_amount;
      } else if (tx.type === "TRANSFER") {
        if (liquidWalletIds.has(tx.wallet_id)) {
          liquidDeltaToday -= tx.amount + tx.transfer_fee;
        }
        if (tx.destination_wallet_id && liquidWalletIds.has(tx.destination_wallet_id)) {
          liquidDeltaToday += tx.amount;
        }
      }
    }

    startLiquidCash = currentLiquidCash - liquidDeltaToday;

    for (const bi of billInstances) {
      if (bi.cycle_key !== bounds.cycleKey) continue;
      const wasUnpaidAtMidnight =
        bi.status === "UPCOMING" ||
        (bi.status === "PAID" &&
          bi.paid_at !== null &&
          Date.parse(bi.paid_at) >= midnightMs);
      if (wasUnpaidAtMidnight) {
        unpaidBillsReserve += bi.ceiling_amount;
      }
    }

    const activeEnvelopes = envelopes.filter((e) => e.is_active);
    const envStates = computeEnvelopeStates(
      activeEnvelopes,
      transactions,
      bounds.cycleStartIso,
      midnightIso
    );
    for (const st of envStates) {
      envelopesReserve += st.remainingAllocation;
    }

    for (const ss of savingsSweeps) {
      if (Date.parse(ss.created_at) >= midnightMs) continue;
      const wasRingfencedAtMidnight =
        ss.status === "RINGFENCED" ||
        (ss.status === "TRANSFERRED" &&
          ss.transferred_at !== null &&
          Date.parse(ss.transferred_at) >= midnightMs);
      if (wasRingfencedAtMidnight) {
        ringfencedSavings += ss.amount;
      }
    }
  }

  const startOfDayFreePool =
    startLiquidCash -
    unpaidBillsReserve -
    envelopesReserve -
    ringfencedSavings;

  const daysRemaining = computeDaysRemaining(todayWibDate, bounds.cycleEndDate);
  const dailyAllowance = computeDailyAllowanceInt(
    startOfDayFreePool,
    daysRemaining
  );

  return {
    snapshot_date: todayWibDate,
    cycle_key: bounds.cycleKey,
    cycle_end_date: bounds.cycleEndDate,
    start_liquid_cash: startLiquidCash,
    start_unpaid_bills_reserve: unpaidBillsReserve,
    start_envelopes_reserve: envelopesReserve,
    start_ringfenced_savings: ringfencedSavings,
    start_of_day_free_pool: startOfDayFreePool,
    days_remaining: daysRemaining,
    daily_allowance: dailyAllowance,
  };
}

/**
 * Layer 2 real-time Daily Safe-to-Spend meter:
 * remaining_today = daily_allowance - spent_today
 * Only counts active non-vault EXPENSE transactions occurring on snapshot_date (WIB)
 * where affects_daily_meter === true (excludes bill payments, envelopes, vaults, and
 * default Quick Sync reconciliations).
 */
export function computeSafeToSpendState(
  snapshot: DailySnapshotRow,
  transactions: Pick<
    TransactionRow,
    | "type"
    | "wallet_id"
    | "amount"
    | "fee_amount"
    | "affects_daily_meter"
    | "occurred_at"
  >[],
  wallets: Pick<WalletRow, "id" | "is_savings_vault" | "is_archived">[]
): SafeToSpendState {
  const liquidWalletIds = new Set(
    wallets
      .filter((w) => !w.is_archived && !w.is_savings_vault)
      .map((w) => w.id)
  );

  let spentToday = 0;
  for (const tx of transactions) {
    if (tx.type !== "EXPENSE" || !tx.affects_daily_meter) continue;
    if (!liquidWalletIds.has(tx.wallet_id)) continue;
    if (getWibDateString(tx.occurred_at) !== snapshot.snapshot_date) continue;

    spentToday +=
      assertPositiveIdr(tx.amount, "tx.amount") +
      assertNonNegativeIdr(tx.fee_amount, "tx.fee_amount");
  }

  const allowance = assertNonNegativeIdr(
    snapshot.daily_allowance,
    "snapshot.daily_allowance"
  );
  const remainingToday = allowance - spentToday;

  return {
    snapshot,
    spentToday,
    remainingToday,
    isPoolDeficit: snapshot.start_of_day_free_pool < 0,
    isOverToday: remainingToday < 0,
  };
}
