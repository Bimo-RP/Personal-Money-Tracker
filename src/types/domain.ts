import type {
  BillInstanceRow,
  CategoryRow,
  DailySnapshotRow,
  EnvelopeRow,
  PushSubscriptionRow,
  QuickPresetRow,
  RecurringBillRow,
  SavingsSweepRow,
  SpendLayer,
  SweepStatus,
  TransactionRow,
  UserSettingsRow,
  WalletRow,
} from "./database";

/**
 * Whole Indonesian Rupiah (IDR) safe integer.
 * Guardrail: NEVER store or compute balances with floating-point decimals.
 */
export type IdrAmount = number;

export interface SafeToSpendState {
  snapshot: DailySnapshotRow;
  /** Sum of today's (WIB) affects_daily_meter EXPENSE (amount + fee_amount) */
  spentToday: IdrAmount;
  /** Real-time Layer 2 meter: daily_allowance - spentToday (signed integer) */
  remainingToday: IdrAmount;
  /** True when start_of_day_free_pool < 0 (monthly pool deficit) */
  isPoolDeficit: boolean;
  /** True when remainingToday < 0 */
  isOverToday: boolean;
}

export interface EnvelopeWithSpend {
  envelope: EnvelopeRow;
  spentInCycle: IdrAmount;
  remainingAllocation: IdrAmount;
  isOverCap: boolean;
}

export interface BillInstanceWithTemplate {
  instance: BillInstanceRow;
  template: RecurringBillRow;
}

export interface NetWorthSummary {
  /** Sum of active non-vault wallets */
  liquidCashTotal: IdrAmount;
  /** Sum of active is_savings_vault = true wallets (excluded from Safe-to-Spend) */
  savingsVaultTotal: IdrAmount;
  /** Sum of RINGFENCED savings_sweeps still held inside liquid wallets */
  ringfencedSavingsTotal: IdrAmount;
  /** liquidCashTotal + savingsVaultTotal */
  netWorthTotal: IdrAmount;
}

export interface ParsedQuickEntry {
  amount: IdrAmount;
  feeAmount: IdrAmount;
  spendLayer: SpendLayer;
  walletHint: string | null;
  note: string;
  rawInput: string;
}

export type WibTimeBlock =
  | "00-04"
  | "05-09"
  | "10-13"
  | "14-17"
  | "18-20"
  | "21-23";

export interface LeakHeatmapBucket {
  /** 0 = Mon .. 6 = Sun (Asia/Jakarta WIB) */
  dayOfWeek: number;
  timeBlock: WibTimeBlock;
  totalLeakage: IdrAmount;
  transactionCount: number;
}

export interface WeeklyLeakageBreakdown {
  periodStartWib: string;
  periodEndWib: string;
  /** SUM(amount) for non-reconciliation BASE_NEED expenses */
  baseNeedTotal: IdrAmount;
  /** SUM(amount + fee_amount) for CONVENIENCE_LEAK + BASE_NEED fee_amount + transfer_fee */
  convenienceTaxTotal: IdrAmount;
  /** Delivery/admin fee_amount portion across all expenses */
  deliveryAndAdminFeesTotal: IdrAmount;
  /** SUM(transfer_fee) across all transfers */
  transferFeesTotal: IdrAmount;
  /** SUM(amount) for negative is_reconciliation adjustments */
  uncountedMicroLeakTotal: IdrAmount;
  /** baseNeedTotal + convenienceTaxTotal + uncountedMicroLeakTotal */
  totalTrackedOutflow: IdrAmount;
  /** Display-only integer percentages summing cleanly for breakdown bars */
  baseNeedPct: number;
  convenienceTaxPct: number;
  uncountedMicroLeakPct: number;
  maxBucketLeakage: IdrAmount;
  peakBucket: LeakHeatmapBucket | null;
  heatmapBuckets: LeakHeatmapBucket[];
}

export interface CalendarDayAggregate {
  /** YYYY-MM-DD in Asia/Jakarta (WIB) */
  date: string;
  totalIncome: IdrAmount;
  totalExpense: IdrAmount;
  netDelta: IdrAmount;
  transactionCount: number;
  transactions: TransactionRow[];
}

export interface MonthlyCalendarPayload {
  monthKey: string;
  monthStartDate: string;
  monthEndDate: string;
  daysInMonth: number;
  todayWib: string;
  monthIncome: IdrAmount;
  monthExpense: IdrAmount;
  monthNet: IdrAmount;
  transactionCount: number;
  days: Record<string, CalendarDayAggregate>;
  transactions: TransactionRow[];
}

export interface SavingsSweepLedgerItem {
  sweep: SavingsSweepRow;
  billName: string | null;
  cycleKey: string | null;
  destinationWalletName: string | null;
}

export interface SavingsSweepsSummary {
  ringfencedTotal: IdrAmount;
  transferredTotal: IdrAmount;
  lifetimeSweptTotal: IdrAmount;
  ringfencedCount: number;
  transferredCount: number;
  sweeps: SavingsSweepLedgerItem[];
}

export type AnalyticsRange = "week" | "month";

export interface AnalyticsPayload {
  range: AnalyticsRange;
  todayWib: string;
  periodStartWib: string;
  periodEndWib: string;
  breakdown: WeeklyLeakageBreakdown;
  savingsSweeps: SavingsSweepsSummary;
  envelopes: EnvelopeWithSpend[];
  envelopeTotals: {
    totalAllocated: IdrAmount;
    totalSpent: IdrAmount;
    overCapCount: number;
  };
}

export type SyncMutationStatus = "PENDING" | "SYNCING" | "FAILED";

export interface SyncMutation {
  clientMutationId: string;
  endpoint: string;
  method: "POST" | "PATCH" | "DELETE";
  payload: Record<string, unknown>;
  createdAt: string;
  retries: number;
  status: SyncMutationStatus;
  lastError?: string;
}

export type { PushSubscriptionRow, SweepStatus };

export interface SweepPaymentWalletInfo {
  walletId: string;
  walletName: string;
}

export type SweepSourceKind = "BILL" | "ENVELOPE" | "OTHER";

export interface SweepHistoryItem {
  id: string;
  amount: IdrAmount;
  status: SweepStatus;
  sourceKind: SweepSourceKind;
  sourceName: string;
  /** Source liquid payment wallet name only (never exposes Savings Vault balances) */
  paymentWalletName: string | null;
  /** Authoritative event timestamp: transferred_at / dismissed_at / created_at */
  eventAt: string;
  /** YYYY-MM-DD in Asia/Jakarta (WIB) */
  dateWib: string;
}

export interface BootstrapPayload {
  userId: string;
  email: string | null;
  cycleBounds: {
    cycleKey: string;
    cycleStartDate: string;
    cycleEndDate: string;
  };
  settings: UserSettingsRow;
  safeToSpend: SafeToSpendState;
  netWorth: NetWorthSummary;
  wallets: WalletRow[];
  categories: CategoryRow[];
  envelopes: EnvelopeWithSpend[];
  billInstances: BillInstanceWithTemplate[];
  scheduledFutureBills: RecurringBillRow[];
  ringfencedSweeps: SavingsSweepRow[];
  /** Payment wallet lookup for each pending ring-fenced sweep (keyed by sweep.id) */
  sweepPaymentWallets?: Record<string, SweepPaymentWalletInfo>;
  /** Lightweight reverse-chronological savings sweep history for /plan (vault balances excluded) */
  sweepHistory?: SweepHistoryItem[];
  quickPresets: QuickPresetRow[];
  recentTransactions: TransactionRow[];
}
