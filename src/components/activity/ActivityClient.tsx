"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useBootstrap } from "@/lib/hooks/useBootstrap";
import { useIsMobile } from "@/lib/hooks/useIsMobile";
import { useOfflineSync } from "@/components/offline/OfflineProvider";
import { formatIdr } from "@/lib/finance/idr";
import {
  buildCalendarMonthGrid,
  formatCalendarCompactIdr,
  isVaultOnlyTransaction,
  WIB_WEEKDAY_LABELS,
} from "@/lib/finance/analytics";
import {
  formatWibTime,
  getWibDateString,
  getWibDateTimeParts,
  parseIsoDateParts,
  shiftMonthKey,
} from "@/lib/finance/timezone";
import type { TransactionRow } from "@/types/database";
import type { MonthlyCalendarPayload } from "@/types/domain";

type ActivityMode = "calendar" | "list";
type ActivityFilter =
  | "ALL"
  | "BASE_NEED"
  | "CONVENIENCE_LEAK"
  | "TRANSFER"
  | "RECONCILIATION";

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const SHORT_MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const SHORT_DAY_NAMES = [
  "Mon",
  "Tue",
  "Wed",
  "Thu",
  "Fri",
  "Sat",
  "Sun",
] as const;

function formatMonthTitle(monthKey: string): string {
  const [y, m] = monthKey.split("-").map(Number);
  return `${MONTH_NAMES[(m ?? 1) - 1] ?? ""} ${y}`;
}

function formatReadableWibDate(dateStr: string): string {
  const { year, month, day } = parseIsoDateParts(dateStr);
  const { dayOfWeek } = getWibDateTimeParts(`${dateStr}T12:00:00+07:00`);
  return `${SHORT_DAY_NAMES[dayOfWeek]}, ${day} ${SHORT_MONTH_NAMES[month - 1]} ${year}`;
}

export function ActivityClient() {
  const isMobile = useIsMobile();
  const offline = useOfflineSync();
  const flushVersion = offline?.state.flushVersion ?? 0;
  const { data: bootstrap, loading: bootLoading, error: bootError, reload: reloadBootstrap } =
    useBootstrap();

  const initialWib = useMemo(() => getWibDateTimeParts(), []);
  const [mode, setMode] = useState<ActivityMode>("calendar");
  const [monthKey, setMonthKey] = useState<string>(initialWib.monthKey);
  const [selectedDate, setSelectedDate] = useState<string>(initialWib.dateStr);

  // Calendar payload from GET /api/transactions/calendar
  const [calendar, setCalendar] = useState<MonthlyCalendarPayload | null>(null);
  const [calLoading, setCalLoading] = useState(true);
  const [calError, setCalError] = useState<string | null>(null);

  // Full recent ledger for List mode (up to 200 rows)
  const [listTransactions, setListTransactions] = useState<TransactionRow[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [filter, setFilter] = useState<ActivityFilter>("ALL");
  const [searchQuery, setSearchQuery] = useState("");

  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "error" | "success";
    text: string;
  } | null>(null);

  const loadCalendar = useCallback(
    async (targetMonth: string, excludeVaultOnly: boolean) => {
      const params = new URLSearchParams({ month: targetMonth });
      if (excludeVaultOnly) params.set("exclude_vault_only", "true");
      const res = await fetch(`/api/transactions/calendar?${params.toString()}`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error ?? "Unable to load calendar.");
      }
      return json as MonthlyCalendarPayload;
    },
    []
  );

  const loadList = useCallback(async () => {
    const res = await fetch("/api/transactions?limit=200", {
      cache: "no-store",
    });
    const json = await res.json();
    if (!res.ok) {
      throw new Error(json.error ?? "Unable to load transactions.");
    }
    return (json.transactions ?? []) as TransactionRow[];
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadCalendar(monthKey, isMobile)
      .then((payload) => {
        if (!cancelled) {
          setCalendar(payload);
          setCalError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setCalError(
            err instanceof Error ? err.message : "Unable to load calendar."
          );
        }
      })
      .finally(() => {
        if (!cancelled) setCalLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [monthKey, isMobile, flushVersion, loadCalendar]);

  useEffect(() => {
    let cancelled = false;
    loadList()
      .then((rows) => {
        if (!cancelled) setListTransactions(rows);
      })
      .catch(() => {
        // Fallback handled via bootstrap.recentTransactions if needed
      })
      .finally(() => {
        if (!cancelled) setListLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [flushVersion, loadList]);

  const vaultWalletIds = useMemo(
    () =>
      new Set(
        (bootstrap?.wallets ?? [])
          .filter((w) => w.is_savings_vault)
          .map((w) => w.id)
      ),
    [bootstrap?.wallets]
  );

  const walletNameMap = useMemo(
    () => new Map((bootstrap?.wallets ?? []).map((w) => [w.id, w.name])),
    [bootstrap?.wallets]
  );

  const envelopeNameMap = useMemo(
    () =>
      new Map(
        (bootstrap?.envelopes ?? []).map((e) => [e.envelope.id, e.envelope.name])
      ),
    [bootstrap?.envelopes]
  );

  const gridCells = useMemo(
    () => buildCalendarMonthGrid(monthKey),
    [monthKey]
  );

  const activeSelectedDate = useMemo(() => {
    if (selectedDate.startsWith(`${monthKey}-`)) return selectedDate;
    if (calendar && calendar.todayWib.startsWith(`${monthKey}-`)) {
      return calendar.todayWib;
    }
    return `${monthKey}-01`;
  }, [selectedDate, monthKey, calendar]);

  const selectedDayData = calendar?.days[activeSelectedDate] ?? null;

  // Filtered + searched + WIB-date-grouped rows for List view
  const groupedListDays = useMemo(() => {
    const source =
      listTransactions.length > 0
        ? listTransactions
        : bootstrap?.recentTransactions ?? [];

    const q = searchQuery.trim().toLowerCase();

    const filtered = source.filter((tx) => {
      if (isMobile && isVaultOnlyTransaction(tx, vaultWalletIds)) {
        return false;
      }

      if (filter === "BASE_NEED") {
        if (
          tx.type !== "EXPENSE" ||
          tx.is_reconciliation ||
          tx.spend_layer !== "BASE_NEED"
        ) {
          return false;
        }
      } else if (filter === "CONVENIENCE_LEAK") {
        const isLeak =
          (tx.type === "EXPENSE" &&
            !tx.is_reconciliation &&
            (tx.spend_layer === "CONVENIENCE_LEAK" || tx.fee_amount > 0)) ||
          (tx.type === "TRANSFER" && tx.transfer_fee > 0);
        if (!isLeak) return false;
      } else if (filter === "TRANSFER") {
        if (tx.type !== "TRANSFER") return false;
      } else if (filter === "RECONCILIATION") {
        if (!tx.is_reconciliation) return false;
      }

      if (q) {
        const srcName = (walletNameMap.get(tx.wallet_id) ?? "").toLowerCase();
        const dstName = tx.destination_wallet_id
          ? (walletNameMap.get(tx.destination_wallet_id) ?? "").toLowerCase()
          : "";
        const envName = tx.envelope_id
          ? (envelopeNameMap.get(tx.envelope_id) ?? "").toLowerCase()
          : "";
        const noteStr = (tx.note ?? "").toLowerCase();
        if (
          !noteStr.includes(q) &&
          !srcName.includes(q) &&
          !dstName.includes(q) &&
          !envName.includes(q) &&
          !tx.type.toLowerCase().includes(q)
        ) {
          return false;
        }
      }

      return true;
    });

    const groups: Array<{
      date: string;
      income: number;
      expense: number;
      items: TransactionRow[];
    }> = [];
    const indexMap = new Map<string, number>();

    for (const tx of filtered) {
      const dateStr = getWibDateString(tx.occurred_at);
      let idx = indexMap.get(dateStr);
      if (idx === undefined) {
        idx = groups.length;
        indexMap.set(dateStr, idx);
        groups.push({ date: dateStr, income: 0, expense: 0, items: [] });
      }
      const group = groups[idx];
      if (tx.type === "INCOME") {
        group.income += tx.amount;
      } else if (tx.type === "EXPENSE") {
        group.expense += tx.amount + tx.fee_amount;
      } else if (tx.type === "TRANSFER" && tx.transfer_fee > 0) {
        group.expense += tx.transfer_fee;
      }
      group.items.push(tx);
    }

    return groups;
  }, [
    listTransactions,
    bootstrap?.recentTransactions,
    isMobile,
    vaultWalletIds,
    filter,
    searchQuery,
    walletNameMap,
    envelopeNameMap,
  ]);

  async function handleDelete(id: string) {
    setFeedback(null);
    setDeletingId(id);
    try {
      const res = await fetch(`/api/transactions/${id}`, { method: "DELETE" });
      const json = await res.json();
      if (!res.ok) {
        setFeedback({
          type: "error",
          text: json.error ?? "Unable to void transaction.",
        });
        return;
      }
      setFeedback({
        type: "success",
        text: "Transaction voided and balance restored.",
      });
      const [nextCal, nextList] = await Promise.all([
        loadCalendar(monthKey, isMobile),
        loadList(),
        reloadBootstrap(),
      ]);
      setCalendar(nextCal);
      setListTransactions(nextList);
    } catch {
      setFeedback({
        type: "error",
        text: "Network error voiding transaction.",
      });
    } finally {
      setDeletingId(null);
    }
  }

  function handleChangeMonth(delta: number) {
    const nextMonth = shiftMonthKey(monthKey, delta);
    setCalLoading(true);
    setMonthKey(nextMonth);
    const todayWib = calendar?.todayWib ?? initialWib.dateStr;
    if (todayWib.startsWith(`${nextMonth}-`)) {
      setSelectedDate(todayWib);
    } else {
      setSelectedDate(`${nextMonth}-01`);
    }
  }

  function handleJumpToday() {
    const todayWib = calendar?.todayWib ?? initialWib.dateStr;
    const todayMonth = todayWib.slice(0, 7);
    if (todayMonth !== monthKey) {
      setCalLoading(true);
      setMonthKey(todayMonth);
    }
    setSelectedDate(todayWib);
  }

  function renderTransactionRow(tx: TransactionRow) {
    const src = walletNameMap.get(tx.wallet_id) ?? "Wallet";
    const dst = tx.destination_wallet_id
      ? walletNameMap.get(tx.destination_wallet_id) ?? "Wallet"
      : null;
    const env = tx.envelope_id ? envelopeNameMap.get(tx.envelope_id) : null;
    const wibTime = formatWibTime(tx.occurred_at);

    return (
      <li
        key={tx.id}
        className="group flex items-start justify-between gap-3 py-3.5 text-xs"
      >
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium text-zinc-900 dark:text-zinc-100">
            {tx.note || (dst ? `${src} → ${dst}` : tx.type)}
          </p>

          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400 dark:text-zinc-500">
            <span className="tabular-nums">{wibTime}</span>
            <span>·</span>
            <span>{src}</span>
            {dst && <span>→ {dst}</span>}
            {env && <span>· {env}</span>}
          </div>

          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            {tx.type === "EXPENSE" && !tx.is_reconciliation && tx.spend_layer && (
              <span
                className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ${
                  tx.spend_layer === "CONVENIENCE_LEAK"
                    ? "bg-amber-500/10 text-amber-700 dark:text-amber-300"
                    : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                }`}
              >
                {tx.spend_layer === "CONVENIENCE_LEAK"
                  ? "Convenience"
                  : "Base Need"}
              </span>
            )}
            {tx.type === "TRANSFER" && (
              <span className="inline-flex items-center rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                Transfer
              </span>
            )}
            {tx.is_reconciliation && (
              <span className="inline-flex items-center rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                Quick Sync
              </span>
            )}
            {tx.fee_amount > 0 && (
              <span className="inline-flex items-center rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium tabular-nums text-amber-700 dark:text-amber-300">
                +{formatIdr(tx.fee_amount)} fee
              </span>
            )}
            {tx.transfer_fee > 0 && (
              <span className="inline-flex items-center rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium tabular-nums text-amber-700 dark:text-amber-300">
                +{formatIdr(tx.transfer_fee)} fee
              </span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span
            className={`text-sm font-semibold tabular-nums ${
              tx.type === "INCOME"
                ? "text-emerald-600 dark:text-emerald-400"
                : tx.type === "TRANSFER"
                  ? "text-zinc-500 dark:text-zinc-400"
                  : "text-zinc-950 dark:text-zinc-100"
            }`}
          >
            {tx.type === "INCOME"
              ? formatIdr(tx.amount, { showPlus: true })
              : tx.type === "EXPENSE"
                ? formatIdr(-(tx.amount + tx.fee_amount))
                : formatIdr(tx.amount)}
          </span>
          <button
            type="button"
            disabled={deletingId === tx.id}
            onClick={() => handleDelete(tx.id)}
            aria-label={`Void transaction ${tx.note || tx.type}`}
            title="Void & restore balance"
            className="rounded-lg p-1.5 text-zinc-300 transition-colors hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40 dark:text-zinc-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </li>
    );
  }

  if (bootLoading && calLoading) {
    return (
      <div className="space-y-4 pt-2 md:pt-0">
        <div className="h-10 w-48 animate-pulse rounded-full bg-zinc-200/70 dark:bg-zinc-800/70" />
        <div className="h-24 animate-pulse rounded-3xl bg-zinc-200/60 dark:bg-zinc-900/70" />
        <div className="h-80 animate-pulse rounded-3xl bg-zinc-200/50 dark:bg-zinc-900/60" />
      </div>
    );
  }

  if (bootError || calError) {
    return (
      <div className="rounded-2xl bg-rose-50 p-5 text-xs text-rose-700 dark:bg-rose-950/30 dark:text-rose-300">
        {bootError ?? calError}
      </div>
    );
  }

  const todayWib = calendar?.todayWib ?? initialWib.dateStr;
  const isViewingToday =
    monthKey === todayWib.slice(0, 7) && activeSelectedDate === todayWib;

  return (
    <div className="space-y-5 pt-2 md:space-y-6 md:pt-0">
      {/* Header + Segmented Switch (List | Calendar) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500">
            Cash Flow · WIB
          </p>
          <h1 className="mt-0.5 text-2xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
            Activity
          </h1>
        </div>

        <div
          role="tablist"
          aria-label="Activity view mode"
          className="inline-grid grid-cols-2 rounded-full bg-zinc-200/75 p-0.5 text-xs font-medium dark:bg-zinc-800/80"
        >
          {(
            [
              ["calendar", "Calendar"],
              ["list", "List"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={mode === key}
              onClick={() => setMode(key)}
              className={`rounded-full px-4 py-1.5 transition-all duration-150 ${
                mode === key
                  ? "bg-white text-zinc-950 shadow-xs dark:bg-zinc-950 dark:text-zinc-50"
                  : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.type === "error" ? "alert" : "status"}
          className={`flex items-center justify-between gap-2 rounded-2xl px-4 py-3 text-xs font-medium ${
            feedback.type === "error"
              ? "bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300"
              : "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Dismiss notice"
            className="opacity-60 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {mode === "calendar" ? (
        <div className="space-y-4">
          {/* Calm Month Switcher + Quiet 3-Stat Monthly Header */}
          <section className="rounded-3xl bg-white px-4 py-4 shadow-[0_1px_3px_rgba(0,0,0,0.03)] sm:px-5 dark:bg-[#121215]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleChangeMonth(-1)}
                  aria-label="Previous month"
                  className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-50"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <h2 className="min-w-[136px] text-center text-sm font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
                  {formatMonthTitle(monthKey)}
                </h2>
                <button
                  type="button"
                  onClick={() => handleChangeMonth(1)}
                  aria-label="Next month"
                  className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-50"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>

              {!isViewingToday && (
                <button
                  type="button"
                  onClick={handleJumpToday}
                  className="rounded-full bg-zinc-100 px-3 py-1 text-[11px] font-medium text-zinc-600 transition-colors hover:bg-zinc-200 hover:text-zinc-950 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:text-white"
                >
                  Today
                </button>
              )}
            </div>

            <dl className="mt-4 grid grid-cols-3 gap-2 border-t border-zinc-100 pt-3.5 text-xs sm:gap-3 dark:border-zinc-800/70">
              <div className="min-w-0">
                <dt className="text-[11px] text-zinc-400 dark:text-zinc-500">
                  Income
                </dt>
                <dd className="mt-0.5 truncate whitespace-nowrap text-[13px] font-semibold tabular-nums text-emerald-600 sm:text-sm dark:text-emerald-400">
                  {formatIdr(calendar?.monthIncome ?? 0)}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[11px] text-zinc-400 dark:text-zinc-500">
                  Expenses
                </dt>
                <dd className="mt-0.5 truncate whitespace-nowrap text-[13px] font-semibold tabular-nums text-zinc-950 sm:text-sm dark:text-zinc-100">
                  {formatIdr(calendar?.monthExpense ?? 0)}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[11px] text-zinc-400 dark:text-zinc-500">
                  Net
                </dt>
                <dd
                  className={`mt-0.5 truncate whitespace-nowrap text-[13px] font-semibold tabular-nums sm:text-sm ${
                    (calendar?.monthNet ?? 0) > 0
                      ? "text-emerald-600 dark:text-emerald-400"
                      : (calendar?.monthNet ?? 0) < 0
                        ? "text-rose-600 dark:text-rose-400"
                        : "text-zinc-500"
                  }`}
                >
                  {formatIdr(calendar?.monthNet ?? 0, { showPlus: true })}
                </dd>
              </div>
            </dl>
          </section>

          {/* Responsive Split: Calendar Grid (Left/Top) + Selected Date History Panel (Right/Bottom) */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-12 md:items-start">
            {/* 7-Column Mon–Sun Calendar Grid */}
            <section className="rounded-3xl bg-white p-3 shadow-[0_1px_3px_rgba(0,0,0,0.03)] sm:p-5 md:col-span-7 dark:bg-[#121215]">
              <div className="grid grid-cols-7 gap-1 pb-2 text-center">
                {WIB_WEEKDAY_LABELS.map((dayLabel) => (
                  <div
                    key={dayLabel}
                    className="text-[10px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500"
                  >
                    {dayLabel}
                  </div>
                ))}
              </div>

              <div
                className={`grid grid-cols-7 gap-1 transition-opacity duration-150 ${
                  calLoading ? "opacity-55" : "opacity-100"
                }`}
              >
                {gridCells.map((cell) => {
                  const agg = cell.inCurrentMonth
                    ? calendar?.days[cell.date]
                    : undefined;
                  const isToday = cell.date === todayWib;
                  const isSelected = cell.date === activeSelectedDate;
                  const hasOnlyNeutralTransfer =
                    agg !== undefined &&
                    agg.transactionCount > 0 &&
                    agg.totalIncome === 0 &&
                    agg.totalExpense === 0;

                  if (!cell.inCurrentMonth) {
                    return (
                      <div
                        key={cell.date}
                        aria-hidden="true"
                        className="flex min-h-[54px] flex-col items-center justify-start rounded-2xl p-1 text-zinc-300 opacity-25 sm:min-h-[66px] dark:text-zinc-700"
                      >
                        <span className="text-[11px] tabular-nums">
                          {cell.dayNumber}
                        </span>
                      </div>
                    );
                  }

                  return (
                    <button
                      key={cell.date}
                      type="button"
                      onClick={() => setSelectedDate(cell.date)}
                      aria-label={`${formatReadableWibDate(cell.date)}${
                        agg ? `, ${agg.transactionCount} transactions` : ""
                      }`}
                      aria-pressed={isSelected}
                      className={`flex min-h-[54px] min-w-0 flex-col items-center justify-start rounded-2xl px-0.5 py-1.5 transition-all duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-400/70 sm:min-h-[66px] sm:px-1 ${
                        isSelected
                          ? "bg-zinc-900/[0.06] ring-1 ring-zinc-900 dark:bg-white/[0.08] dark:ring-zinc-200"
                          : agg
                            ? "bg-zinc-50/80 hover:bg-zinc-100/90 dark:bg-zinc-900/45 dark:hover:bg-zinc-800/70"
                            : "hover:bg-zinc-50 dark:hover:bg-zinc-900/40"
                      }`}
                    >
                      <span
                        className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-medium tabular-nums ${
                          isToday
                            ? "bg-zinc-950 font-semibold text-white dark:bg-zinc-100 dark:text-zinc-950"
                            : "text-zinc-700 dark:text-zinc-300"
                        }`}
                      >
                        {cell.dayNumber}
                      </span>

                      <div className="mt-1 flex w-full flex-col items-center gap-0.5 overflow-hidden">
                        {agg && agg.totalIncome > 0 && (
                          <span className="max-w-full truncate text-[9.5px] leading-tight font-medium tabular-nums text-emerald-600 sm:text-[10px] dark:text-emerald-400">
                            {formatCalendarCompactIdr(
                              agg.totalIncome,
                              "income"
                            )}
                          </span>
                        )}
                        {agg && agg.totalExpense > 0 && (
                          <span className="max-w-full truncate text-[9.5px] leading-tight font-medium tabular-nums text-rose-500 sm:text-[10px] dark:text-rose-400">
                            {formatCalendarCompactIdr(
                              agg.totalExpense,
                              "expense"
                            )}
                          </span>
                        )}
                        {hasOnlyNeutralTransfer && (
                          <span
                            title="Neutral wallet transfer"
                            className="mt-1 h-1.5 w-1.5 rounded-full bg-zinc-400 dark:bg-zinc-500"
                          />
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Selected Date History Panel */}
            <section
              aria-label="Selected date transactions"
              className="rounded-3xl bg-white p-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)] md:col-span-5 dark:bg-[#121215]"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CalendarDays className="h-4 w-4 text-zinc-400" />
                  <h3 className="text-sm font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
                    {formatReadableWibDate(activeSelectedDate)}
                  </h3>
                </div>
                {activeSelectedDate === todayWib && (
                  <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                    Today
                  </span>
                )}
              </div>

              {selectedDayData ? (
                <>
                  <dl className="mt-3.5 grid grid-cols-3 gap-2 rounded-2xl bg-zinc-50 px-3.5 py-2.5 text-[11px] dark:bg-zinc-900/60">
                    <div>
                      <dt className="text-zinc-400 dark:text-zinc-500">In</dt>
                      <dd className="mt-0.5 font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                        {formatIdr(selectedDayData.totalIncome)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-zinc-400 dark:text-zinc-500">Out</dt>
                      <dd className="mt-0.5 font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                        {formatIdr(selectedDayData.totalExpense)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-zinc-400 dark:text-zinc-500">Net</dt>
                      <dd
                        className={`mt-0.5 font-semibold tabular-nums ${
                          selectedDayData.netDelta > 0
                            ? "text-emerald-600 dark:text-emerald-400"
                            : selectedDayData.netDelta < 0
                              ? "text-rose-600 dark:text-rose-400"
                              : "text-zinc-500"
                        }`}
                      >
                        {formatIdr(selectedDayData.netDelta, {
                          showPlus: true,
                        })}
                      </dd>
                    </div>
                  </dl>

                  <ul className="mt-2 divide-y divide-zinc-100 dark:divide-zinc-800/70">
                    {selectedDayData.transactions.map((tx) =>
                      renderTransactionRow(tx)
                    )}
                  </ul>
                </>
              ) : (
                <p className="py-10 text-center text-xs text-zinc-400 dark:text-zinc-500">
                  No activity recorded on this date.
                </p>
              )}
            </section>
          </div>
        </div>
      ) : (
        /* LIST VIEW: Search + Quiet Filter Pills + WIB Date-Grouped Ledger */
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search notes, wallets, envelopes..."
                aria-label="Search transactions"
                className="h-9 w-full rounded-full bg-white pr-8 pl-9 text-xs text-zinc-950 shadow-[0_1px_2px_rgba(0,0,0,0.03)] outline-none placeholder:text-zinc-400 focus:ring-2 focus:ring-zinc-900/10 dark:bg-[#121215] dark:text-zinc-50 dark:placeholder:text-zinc-600 dark:focus:ring-zinc-100/15"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear search"
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-full p-0.5 text-zinc-400 hover:text-zinc-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
              {(
                [
                  ["ALL", "All"],
                  ["BASE_NEED", "Base Need"],
                  ["CONVENIENCE_LEAK", "Convenience"],
                  ["TRANSFER", "Transfers"],
                  ["RECONCILIATION", "Quick Sync"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`h-8 shrink-0 rounded-full px-3.5 text-xs font-medium transition-colors duration-150 ${
                    filter === key
                      ? "bg-zinc-950 text-white dark:bg-zinc-100 dark:text-zinc-950"
                      : "bg-white text-zinc-500 shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:text-zinc-900 dark:bg-[#121215] dark:text-zinc-400 dark:hover:text-zinc-100"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {listLoading && groupedListDays.length === 0 ? (
            <div className="h-56 animate-pulse rounded-3xl bg-zinc-200/60 dark:bg-zinc-900/70" />
          ) : groupedListDays.length === 0 ? (
            <div className="rounded-3xl bg-white px-5 py-12 text-center text-xs text-zinc-400 shadow-[0_1px_3px_rgba(0,0,0,0.03)] dark:bg-[#121215]">
              No transactions match this filter.
            </div>
          ) : (
            <div className="space-y-4">
              {groupedListDays.map((group) => (
                <section
                  key={group.date}
                  className="rounded-3xl bg-white px-5 py-3 shadow-[0_1px_3px_rgba(0,0,0,0.03)] dark:bg-[#121215]"
                >
                  <div className="flex items-center justify-between border-b border-zinc-100 pb-2.5 text-[11px] dark:border-zinc-800/70">
                    <span className="font-medium text-zinc-500 dark:text-zinc-400">
                      {formatReadableWibDate(group.date)}
                      {group.date === todayWib ? " · Today" : ""}
                    </span>
                    <div className="flex items-center gap-2.5 tabular-nums">
                      {group.income > 0 && (
                        <span className="font-medium text-emerald-600 dark:text-emerald-400">
                          {formatIdr(group.income, { showPlus: true })}
                        </span>
                      )}
                      {group.expense > 0 && (
                        <span className="font-medium text-zinc-500 dark:text-zinc-400">
                          {formatIdr(-group.expense)}
                        </span>
                      )}
                    </div>
                  </div>
                  <ul className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                    {group.items.map((tx) => renderTransactionRow(tx))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
