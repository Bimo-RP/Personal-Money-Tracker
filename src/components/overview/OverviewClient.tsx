"use client";

import { useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  PiggyBank,
  RefreshCw,
  Trash2,
  Zap,
} from "lucide-react";
import { useBootstrap } from "@/lib/hooks/useBootstrap";
import { useOfflineSync } from "@/components/offline/OfflineProvider";
import { formatIdr } from "@/lib/finance/idr";
import { WeeklyReviewSection } from "@/components/analytics/WeeklyReviewSection";
import type { BootstrapPayload } from "@/types/domain";

interface OverviewClientProps {
  bootstrap?: {
    data: BootstrapPayload | null;
    loading: boolean;
    error: string | null;
    reload: () => Promise<void>;
  };
}

export function OverviewClient({
  bootstrap: injectedBootstrap,
}: OverviewClientProps = {}) {
  const offline = useOfflineSync();
  const internalBootstrap = useBootstrap(!injectedBootstrap);
  const { data, loading, error, reload } =
    injectedBootstrap ?? internalBootstrap;

  const [recalculating, setRecalculating] = useState(false);
  const [analyticsRefreshNonce, setAnalyticsRefreshNonce] = useState(0);
  const combinedRefreshNonce =
    analyticsRefreshNonce + (offline?.state.flushVersion ?? 0);
  const [notice, setNotice] = useState<{
    type: "error" | "success";
    text: string;
  } | null>(null);

  async function handleRecalculate() {
    setNotice(null);
    setRecalculating(true);
    try {
      const res = await fetch("/api/snapshot/recalculate", { method: "POST" });
      const json = await res.json();
      if (!res.ok) {
        setNotice({
          type: "error",
          text: json.error ?? "Unable to recalculate allowance",
        });
        return;
      }
      setNotice({
        type: "success",
        text: "Today's allowance recalculated with current liquidity & reserves.",
      });
      setAnalyticsRefreshNonce((n) => n + 1);
      await reload();
    } catch {
      setNotice({ type: "error", text: "Network error recalculating snapshot." });
    } finally {
      setRecalculating(false);
    }
  }

  async function handleDeleteTx(id: string) {
    setNotice(null);
    try {
      const res = await fetch(`/api/transactions/${id}`, { method: "DELETE" });
      const json = await res.json();
      if (!res.ok) {
        setNotice({
          type: "error",
          text: json.error ?? "Unable to delete transaction",
        });
        return;
      }
      setNotice({
        type: "success",
        text: "Transaction reversed and wallet balance restored.",
      });
      setAnalyticsRefreshNonce((n) => n + 1);
      await reload();
    } catch {
      setNotice({ type: "error", text: "Network error reversing transaction." });
    }
  }

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="h-44 animate-pulse rounded-3xl bg-zinc-200/60 dark:bg-zinc-900/70" />
        <div className="h-64 animate-pulse rounded-3xl bg-zinc-200/50 dark:bg-zinc-900/60" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-2xl bg-red-50 p-6 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300">
        {error ?? "Unable to load workspace."}
      </div>
    );
  }

  const { safeToSpend, netWorth, cycleBounds } = data;
  const { snapshot, spentToday, remainingToday, isPoolDeficit, isOverToday } =
    safeToSpend;

  const walletNameMap = new Map(data.wallets.map((w) => [w.id, w.name]));
  const envelopeNameMap = new Map(
    data.envelopes.map((e) => [e.envelope.id, e.envelope.name])
  );
  const meterPct =
    snapshot.daily_allowance > 0
      ? Math.min(100, Math.round((spentToday / snapshot.daily_allowance) * 100))
      : spentToday > 0
        ? 100
        : 0;

  return (
    <div className="space-y-8">
      {/* Calm Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500">
            {snapshot.snapshot_date} · Cycle {cycleBounds.cycleStartDate} →{" "}
            {cycleBounds.cycleEndDate}
          </p>
          <h1 className="mt-0.5 text-2xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
            Overview
          </h1>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleRecalculate}
            disabled={recalculating}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-3.5 text-xs font-medium text-zinc-600 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-colors duration-150 hover:text-zinc-950 disabled:opacity-50 dark:bg-[#16161a] dark:text-zinc-300 dark:hover:text-white"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${recalculating ? "animate-spin" : ""}`}
            />
            {recalculating ? "Refreshing..." : "Recalculate"}
          </button>
          <Link
            href="/capture"
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-zinc-950 px-4 text-xs font-semibold text-white transition-colors duration-150 hover:bg-zinc-800 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
          >
            <Zap className="h-3.5 w-3.5" />
            Quick Capture
          </Link>
        </div>
      </div>

      {notice && (
        <div
          role={notice.type === "error" ? "alert" : "status"}
          className={`rounded-2xl px-4 py-3 text-xs font-medium ${
            notice.type === "error"
              ? "bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300"
              : "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* ONE HERO: Remaining Today + Free Pool Health */}
      <section className="rounded-3xl bg-white p-7 shadow-[0_1px_3px_rgba(0,0,0,0.03)] dark:bg-[#121215]">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500">
              Remaining Today · {snapshot.days_remaining} days left in cycle
            </p>
            <p
              className={`mt-1.5 text-[42px] leading-none font-semibold tracking-[-0.03em] tabular-nums ${
                isOverToday
                  ? "text-rose-600 dark:text-rose-400"
                  : "text-zinc-950 dark:text-zinc-50"
              }`}
            >
              {formatIdr(remainingToday)}
            </p>
          </div>
          <p className="text-xs tabular-nums text-zinc-400 dark:text-zinc-500">
            Allowance{" "}
            <span className="font-medium text-zinc-700 dark:text-zinc-300">
              {formatIdr(snapshot.daily_allowance)}
            </span>{" "}
            · Spent{" "}
            <span className="font-medium text-zinc-700 dark:text-zinc-300">
              {formatIdr(spentToday)}
            </span>
          </p>
        </div>

        <div className="mt-5 h-2 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              isOverToday
                ? "bg-rose-500"
                : meterPct >= 80
                  ? "bg-amber-500"
                  : "bg-emerald-500"
            }`}
            style={{ width: `${meterPct}%` }}
          />
        </div>

        {isPoolDeficit && (
          <div className="mt-4 flex items-center gap-2 rounded-2xl bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              Monthly Free Pool Deficit:{" "}
              <strong className="tabular-nums">
                {formatIdr(snapshot.start_of_day_free_pool)}
              </strong>{" "}
              — daily allowance is locked to Rp 0 until obligations clear or
              income arrives.
            </span>
          </div>
        )}

        {/* Quiet Free Pool Equation */}
        <dl className="mt-7 grid grid-cols-2 gap-6 border-t border-zinc-100 pt-5 text-xs sm:grid-cols-5 dark:border-zinc-800/70">
          <div>
            <dt className="text-zinc-400 dark:text-zinc-500">Start Liquid</dt>
            <dd className="mt-1 font-semibold tabular-nums text-zinc-800 dark:text-zinc-200">
              {formatIdr(snapshot.start_liquid_cash)}
            </dd>
          </div>
          <div>
            <dt className="text-zinc-400 dark:text-zinc-500">Unpaid Bills</dt>
            <dd className="mt-1 font-semibold tabular-nums text-zinc-800 dark:text-zinc-200">
              − {formatIdr(snapshot.start_unpaid_bills_reserve)}
            </dd>
          </div>
          <div>
            <dt className="text-zinc-400 dark:text-zinc-500">Envelopes</dt>
            <dd className="mt-1 font-semibold tabular-nums text-zinc-800 dark:text-zinc-200">
              − {formatIdr(snapshot.start_envelopes_reserve)}
            </dd>
          </div>
          <div>
            <dt className="text-zinc-400 dark:text-zinc-500">Ring-Fenced</dt>
            <dd className="mt-1 font-semibold tabular-nums text-zinc-800 dark:text-zinc-200">
              − {formatIdr(snapshot.start_ringfenced_savings)}
            </dd>
          </div>
          <div>
            <dt className="text-zinc-400 dark:text-zinc-500">Free Pool</dt>
            <dd
              className={`mt-1 font-semibold tabular-nums ${
                isPoolDeficit
                  ? "text-rose-600 dark:text-rose-400"
                  : "text-zinc-950 dark:text-zinc-50"
              }`}
            >
              {formatIdr(snapshot.start_of_day_free_pool)}
            </dd>
          </div>
        </dl>
      </section>

      {/* Secondary Quiet Summary Strip (Borderless Surface) */}
      <div className="grid gap-4 sm:grid-cols-3">
        <Link
          href="/wallets"
          className="group rounded-2xl bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors duration-150 hover:bg-zinc-50 dark:bg-[#121215] dark:hover:bg-[#16161a]"
        >
          <div className="flex items-center justify-between text-xs text-zinc-400 dark:text-zinc-500">
            <span>Unified Liquid Cash</span>
            <ArrowRight className="h-3.5 w-3.5 transition-transform duration-150 group-hover:translate-x-0.5" />
          </div>
          <p className="mt-1.5 text-xl font-semibold tabular-nums">
            {formatIdr(netWorth.liquidCashTotal)}
          </p>
        </Link>

        <Link
          href="/plan"
          className="group rounded-2xl bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors duration-150 hover:bg-zinc-50 dark:bg-[#121215] dark:hover:bg-[#16161a]"
        >
          <div className="flex items-center justify-between text-xs text-zinc-400 dark:text-zinc-500">
            <span>Ring-Fenced Savings</span>
            <PiggyBank className="h-3.5 w-3.5 text-emerald-500" />
          </div>
          <p className="mt-1.5 text-xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
            {formatIdr(netWorth.ringfencedSavingsTotal)}
          </p>
        </Link>

        <Link
          href="/net-worth"
          className="group rounded-2xl bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors duration-150 hover:bg-zinc-50 dark:bg-[#121215] dark:hover:bg-[#16161a]"
        >
          <div className="flex items-center justify-between text-xs text-zinc-400 dark:text-zinc-500">
            <span>Total Net Worth</span>
            <ArrowRight className="h-3.5 w-3.5 transition-transform duration-150 group-hover:translate-x-0.5" />
          </div>
          <p className="mt-1.5 text-xl font-semibold tabular-nums">
            {formatIdr(netWorth.netWorthTotal)}
          </p>
        </Link>
      </div>

      {/* Phase 5 Laptop Weekly Review & WIB Time-of-Day Leak Heatmap */}
      <WeeklyReviewSection refreshNonce={combinedRefreshNonce} />

      {/* Recent Activity — Clean Hairline Rows */}
      <section className="rounded-3xl bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.03)] dark:bg-[#121215]">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
            Recent Activity
          </h2>
          <Link
            href="/activity"
            className="text-xs font-medium text-zinc-400 transition-colors hover:text-zinc-900 dark:text-zinc-500 dark:hover:text-zinc-100"
          >
            View all →
          </Link>
        </div>

        {data.recentTransactions.length === 0 ? (
          <p className="py-10 text-center text-xs text-zinc-400">
            No transactions yet. Use Quick Capture to log your first entry.
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-zinc-100 dark:divide-zinc-800/70">
            {data.recentTransactions.slice(0, 8).map((tx) => {
              const walletName = walletNameMap.get(tx.wallet_id) ?? "Wallet";
              const destName = tx.destination_wallet_id
                ? walletNameMap.get(tx.destination_wallet_id) ?? "Wallet"
                : null;
              const envName = tx.envelope_id
                ? envelopeNameMap.get(tx.envelope_id)
                : null;

              return (
                <li
                  key={tx.id}
                  className="group flex items-center justify-between gap-4 py-3.5 text-xs"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium text-zinc-900 dark:text-zinc-100">
                      {tx.note ||
                        (destName ? `${walletName} → ${destName}` : tx.type)}
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400 dark:text-zinc-500">
                      <span>{walletName}</span>
                      {destName && <span>→ {destName}</span>}
                      {tx.spend_layer && (
                        <span>
                          ·{" "}
                          {tx.spend_layer === "BASE_NEED"
                            ? "Base Need"
                            : "Convenience"}
                        </span>
                      )}
                      {envName && <span>· {envName}</span>}
                      {tx.is_reconciliation && <span>· Quick Sync</span>}
                      {tx.fee_amount > 0 && (
                        <span className="text-amber-600 dark:text-amber-400">
                          · +{formatIdr(tx.fee_amount)} fee
                        </span>
                      )}
                      {tx.transfer_fee > 0 && (
                        <span className="text-amber-600 dark:text-amber-400">
                          · +{formatIdr(tx.transfer_fee)} leak fee
                        </span>
                      )}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-3">
                    <span
                      className={`text-sm font-semibold tabular-nums ${
                        tx.type === "INCOME"
                          ? "text-emerald-600 dark:text-emerald-400"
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
                      onClick={() => handleDeleteTx(tx.id)}
                      title="Reverse & delete transaction"
                      className="rounded-lg p-1.5 text-zinc-300 opacity-70 transition-all hover:bg-rose-50 hover:text-rose-600 hover:opacity-100 group-hover:opacity-100 dark:text-zinc-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
