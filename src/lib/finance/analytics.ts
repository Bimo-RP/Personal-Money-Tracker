import { assertNonNegativeIdr, assertSafeIdrInteger } from "./idr";
import {
  addDaysToIsoDate,
  getWibDateString,
  getWibDateTimeParts,
  getWibMonthBounds,
  parseIsoDateParts,
} from "./timezone";
import type { TransactionRow } from "@/types/database";
import type {
  CalendarDayAggregate,
  IdrAmount,
  LeakHeatmapBucket,
  MonthlyCalendarPayload,
  WeeklyLeakageBreakdown,
  WibTimeBlock,
} from "@/types/domain";

export const WIB_TIME_BLOCKS: readonly WibTimeBlock[] = [
  "00-04",
  "05-09",
  "10-13",
  "14-17",
  "18-20",
  "21-23",
] as const;

export const WIB_WEEKDAY_LABELS: readonly string[] = [
  "Mon",
  "Tue",
  "Wed",
  "Thu",
  "Fri",
  "Sat",
  "Sun",
] as const;

export function getWibTimeBlock(hour: number): WibTimeBlock {
  const h = Math.trunc(hour);
  if (h < 0 || h > 23) {
    throw new RangeError(`WIB hour must be 0..23 (received ${hour})`);
  }
  if (h <= 4) return "00-04";
  if (h <= 9) return "05-09";
  if (h <= 13) return "10-13";
  if (h <= 17) return "14-17";
  if (h <= 20) return "18-20";
  return "21-23";
}

/**
 * Returns true if a transaction only involves hidden Savings Vault wallet(s)
 * and never touches active liquid cash.
 */
export function isVaultOnlyTransaction(
  tx: Pick<TransactionRow, "type" | "wallet_id" | "destination_wallet_id">,
  vaultWalletIds: ReadonlySet<string>
): boolean {
  if (vaultWalletIds.size === 0) return false;
  if (tx.type === "TRANSFER") {
    const srcIsVault = vaultWalletIds.has(tx.wallet_id);
    const dstIsVault =
      tx.destination_wallet_id !== null &&
      vaultWalletIds.has(tx.destination_wallet_id);
    return srcIsVault && dstIsVault;
  }
  return vaultWalletIds.has(tx.wallet_id);
}

/**
 * Ultra-compact whole-Rupiah label for tight 7-column mobile calendar cells
 * (e.g., "+3jt", "+1,5jt", "-45k", "-2,5k", "-500") using strict integer math.
 */
export function formatCalendarCompactIdr(
  amount: IdrAmount,
  sign: "income" | "expense"
): string {
  const abs = Math.abs(assertSafeIdrInteger(amount, "calendar amount"));
  if (abs === 0) return "0";
  const prefix = sign === "income" ? "+" : "-";

  if (abs >= 1_000_000_000) {
    const wholeM = Math.trunc(abs / 1_000_000_000);
    const tenths = Math.trunc((abs % 1_000_000_000) / 100_000_000);
    return wholeM >= 10 || tenths === 0
      ? `${prefix}${wholeM}M`
      : `${prefix}${wholeM},${tenths}M`;
  }

  if (abs >= 1_000_000) {
    const wholeJt = Math.trunc(abs / 1_000_000);
    const tenths = Math.trunc((abs % 1_000_000) / 100_000);
    return wholeJt >= 10 || tenths === 0
      ? `${prefix}${wholeJt}jt`
      : `${prefix}${wholeJt},${tenths}jt`;
  }

  if (abs >= 1_000) {
    const wholeK = Math.trunc(abs / 1_000);
    const hundreds = Math.trunc((abs % 1_000) / 100);
    return wholeK >= 10 || hundreds === 0
      ? `${prefix}${wholeK}k`
      : `${prefix}${wholeK},${hundreds}k`;
  }

  return `${prefix}${abs}`;
}

export interface CalendarAggregationOptions {
  todayWib?: string;
  excludeVaultOnly?: boolean;
  vaultWalletIds?: ReadonlySet<string>;
}

/**
 * Pure integer WIB monthly cash-flow calendar aggregation.
 * - Groups strictly by Asia/Jakarta calendar date (YYYY-MM-DD).
 * - INCOME adds `amount` to totalIncome.
 * - EXPENSE adds `amount + fee_amount` to totalExpense.
 * - TRANSFER principal is NEUTRAL (0 to income & expense); only `transfer_fee` adds to totalExpense.
 */
export function aggregateMonthlyCalendar(
  monthKey: string,
  transactions: readonly TransactionRow[],
  options: CalendarAggregationOptions = {}
): MonthlyCalendarPayload {
  const bounds = getWibMonthBounds(monthKey);
  const todayWib = options.todayWib ?? getWibDateString();
  const excludeVaultOnly = options.excludeVaultOnly ?? false;
  const vaultIds = options.vaultWalletIds ?? new Set<string>();

  const inMonth: TransactionRow[] = [];

  for (const tx of transactions) {
    if (excludeVaultOnly && isVaultOnlyTransaction(tx, vaultIds)) {
      continue;
    }
    const wibDate = getWibDateString(tx.occurred_at);
    if (wibDate < bounds.monthStartDate || wibDate > bounds.monthEndDate) {
      continue;
    }
    inMonth.push(tx);
  }

  // Sort newest first deterministically
  inMonth.sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at));

  const days: Record<string, CalendarDayAggregate> = {};
  let monthIncome = 0;
  let monthExpense = 0;

  for (const tx of inMonth) {
    const wibDate = getWibDateString(tx.occurred_at);
    const amount = assertNonNegativeIdr(tx.amount, "tx.amount");
    const feeAmount = assertNonNegativeIdr(tx.fee_amount, "tx.fee_amount");
    const transferFee = assertNonNegativeIdr(tx.transfer_fee, "tx.transfer_fee");

    let day = days[wibDate];
    if (!day) {
      day = {
        date: wibDate,
        totalIncome: 0,
        totalExpense: 0,
        netDelta: 0,
        transactionCount: 0,
        transactions: [],
      };
      days[wibDate] = day;
    }

    if (tx.type === "INCOME") {
      day.totalIncome += amount;
      monthIncome += amount;
    } else if (tx.type === "EXPENSE") {
      const spend = amount + feeAmount;
      day.totalExpense += spend;
      monthExpense += spend;
    } else if (tx.type === "TRANSFER") {
      // Neutral principal: only transfer_fee counts as cash-flow expense
      if (transferFee > 0) {
        day.totalExpense += transferFee;
        monthExpense += transferFee;
      }
    }

    day.netDelta = day.totalIncome - day.totalExpense;
    day.transactionCount += 1;
    day.transactions.push(tx);
  }

  return {
    monthKey: bounds.monthKey,
    monthStartDate: bounds.monthStartDate,
    monthEndDate: bounds.monthEndDate,
    daysInMonth: bounds.daysInMonth,
    todayWib,
    monthIncome,
    monthExpense,
    monthNet: monthIncome - monthExpense,
    transactionCount: inMonth.length,
    days,
    transactions: inMonth,
  };
}

/**
 * Pure integer leakage attribution and WIB Time-of-Day Leak Heatmap matrix.
 *
 * Attribution Rules:
 * - Base Need: SUM(amount) for non-reconciliation BASE_NEED expenses.
 * - Convenience Tax: SUM(amount + fee_amount) for non-reconciliation CONVENIENCE_LEAK
 *   expenses + SUM(fee_amount) on BASE_NEED expenses + SUM(transfer_fee) across all transfers.
 * - Uncounted Micro-Leak: SUM(amount + fee_amount) for is_reconciliation = true expenses.
 * - Heatmap: Buckets all Convenience Tax contributions into WIB Mon..Sun × 6 time blocks.
 */
export function computeLeakageAnalytics(
  transactions: readonly TransactionRow[],
  periodStartWib: string,
  periodEndWib: string
): WeeklyLeakageBreakdown {
  let baseNeedTotal = 0;
  let convenienceTaxTotal = 0;
  let deliveryAndAdminFeesTotal = 0;
  let transferFeesTotal = 0;
  let uncountedMicroLeakTotal = 0;

  // Initialize deterministic 7 × 6 = 42 bucket matrix (Mon=0..Sun=6)
  const bucketMap = new Map<string, LeakHeatmapBucket>();
  const heatmapBuckets: LeakHeatmapBucket[] = [];

  for (let dayOfWeek = 0; dayOfWeek < 7; dayOfWeek += 1) {
    for (const timeBlock of WIB_TIME_BLOCKS) {
      const bucket: LeakHeatmapBucket = {
        dayOfWeek,
        timeBlock,
        totalLeakage: 0,
        transactionCount: 0,
      };
      bucketMap.set(`${dayOfWeek}:${timeBlock}`, bucket);
      heatmapBuckets.push(bucket);
    }
  }

  for (const tx of transactions) {
    const parts = getWibDateTimeParts(tx.occurred_at);
    if (parts.dateStr < periodStartWib || parts.dateStr > periodEndWib) {
      continue;
    }

    const amount = assertNonNegativeIdr(tx.amount, "tx.amount");
    const feeAmount = assertNonNegativeIdr(tx.fee_amount, "tx.fee_amount");
    const transferFee = assertNonNegativeIdr(tx.transfer_fee, "tx.transfer_fee");

    let convenienceContribution = 0;

    if (tx.type === "EXPENSE") {
      if (tx.is_reconciliation) {
        uncountedMicroLeakTotal += amount + feeAmount;
      } else if (tx.spend_layer === "CONVENIENCE_LEAK") {
        convenienceContribution = amount + feeAmount;
        convenienceTaxTotal += convenienceContribution;
        deliveryAndAdminFeesTotal += feeAmount;
      } else {
        // BASE_NEED (principal is base need; delivery/admin fee routes to Convenience Tax)
        baseNeedTotal += amount;
        if (feeAmount > 0) {
          convenienceContribution = feeAmount;
          convenienceTaxTotal += feeAmount;
          deliveryAndAdminFeesTotal += feeAmount;
        }
      }
    } else if (tx.type === "TRANSFER") {
      // Neutral principal; only transfer_fee leaks into Convenience Tax
      if (transferFee > 0) {
        convenienceContribution = transferFee;
        convenienceTaxTotal += transferFee;
        transferFeesTotal += transferFee;
      }
    }

    if (convenienceContribution > 0) {
      const timeBlock = getWibTimeBlock(parts.hour);
      const bucket = bucketMap.get(`${parts.dayOfWeek}:${timeBlock}`);
      if (bucket) {
        bucket.totalLeakage += convenienceContribution;
        bucket.transactionCount += 1;
      }
    }
  }

  const totalTrackedOutflow =
    baseNeedTotal + convenienceTaxTotal + uncountedMicroLeakTotal;

  const baseNeedPct =
    totalTrackedOutflow > 0
      ? Math.round((baseNeedTotal * 100) / totalTrackedOutflow)
      : 0;
  const convenienceTaxPct =
    totalTrackedOutflow > 0
      ? Math.round((convenienceTaxTotal * 100) / totalTrackedOutflow)
      : 0;
  const uncountedMicroLeakPct =
    totalTrackedOutflow > 0
      ? Math.max(0, 100 - baseNeedPct - convenienceTaxPct)
      : 0;

  let maxBucketLeakage = 0;
  let peakBucket: LeakHeatmapBucket | null = null;
  for (const bucket of heatmapBuckets) {
    if (bucket.totalLeakage > maxBucketLeakage) {
      maxBucketLeakage = bucket.totalLeakage;
      peakBucket = bucket;
    }
  }

  return {
    periodStartWib,
    periodEndWib,
    baseNeedTotal,
    convenienceTaxTotal,
    deliveryAndAdminFeesTotal,
    transferFeesTotal,
    uncountedMicroLeakTotal,
    totalTrackedOutflow,
    baseNeedPct,
    convenienceTaxPct,
    uncountedMicroLeakPct,
    maxBucketLeakage,
    peakBucket,
    heatmapBuckets,
  };
}

export interface CalendarGridCell {
  date: string;
  dayNumber: number;
  inCurrentMonth: boolean;
}

/**
 * Generates a Mon–Sun 7-column padded grid (35 or 42 cells) for a YYYY-MM month.
 */
export function buildCalendarMonthGrid(monthKey: string): CalendarGridCell[] {
  const bounds = getWibMonthBounds(monthKey);
  const firstParts = getWibDateTimeParts(`${bounds.monthStartDate}T12:00:00+07:00`);
  const leadingEmpty = firstParts.dayOfWeek; // 0 for Mon .. 6 for Sun
  const totalSlots =
    Math.ceil((leadingEmpty + bounds.daysInMonth) / 7) * 7;

  const firstGridDate = addDaysToIsoDate(bounds.monthStartDate, -leadingEmpty);
  const cells: CalendarGridCell[] = [];

  for (let i = 0; i < totalSlots; i += 1) {
    const date = addDaysToIsoDate(firstGridDate, i);
    const { day } = parseIsoDateParts(date);
    cells.push({
      date,
      dayNumber: day,
      inCurrentMonth:
        date >= bounds.monthStartDate && date <= bounds.monthEndDate,
    });
  }

  return cells;
}
