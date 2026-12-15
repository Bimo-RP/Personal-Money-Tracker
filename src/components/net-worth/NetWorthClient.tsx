"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  EyeOff,
  Laptop,
  PiggyBank,
  Smartphone,
  Wallet as WalletIcon,
} from "lucide-react";
import { useBootstrap } from "@/lib/hooks/useBootstrap";
import { formatIdr } from "@/lib/finance/idr";
import { getWibDateString } from "@/lib/finance/timezone";
import type { AnalyticsPayload } from "@/types/domain";

export function NetWorthClient() {
  const { data, loading: bootLoading, error: bootError } = useBootstrap();
  const [analytics, setAnalytics] = useState<AnalyticsPayload | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(true);

  const loadAnalytics = useCallback(async () => {
    const res = await fetch("/api/analytics?range=month", {
      cache: "no-store",
    });
    const json = await res.json();
    if (!res.ok) {
      throw new Error(json.error ?? "Unable to load savings sweeps ledger.");
    }
    return json as AnalyticsPayload;
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadAnalytics()
      .then((payload) => {
        if (!cancelled) setAnalytics(payload);
      })
      .catch(() => {
        // Non-fatal; bootstrap summary still displays cleanly
      })
      .finally(() => {
        if (!cancelled) setAnalyticsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadAnalytics]);

  if (bootLoading) {
    return (
      <div className="space-y-6">
        <div className="h-40 animate-pulse rounded-3xl bg-zinc-200/60 dark:bg-zinc-900/70" />
        <div className="h-56 animate-pulse rounded-3xl bg-zinc-200/50 dark:bg-zinc-900/60" />
      </div>
    );
  }

  if (bootError || !data) {
    return (
      <div className="rounded-2xl bg-rose-50 p-5 text-xs text-rose-700 dark:bg-rose-950/30 dark:text-rose-300">
        {bootError ?? "Unable to load net worth."}
      </div>
    );
  }

  const activeWallets = data.wallets.filter((w) => !w.is_archived);
  const liquidWallets = activeWallets.filter((w) => !w.is_savings_vault);
  const vaults = activeWallets.filter((w) => w.is_savings_vault);
  const defaultVaultId = data.settings.default_savings_vault_id;

  const { liquidCashTotal, savingsVaultTotal, ringfencedSavingsTotal, netWorthTotal } =
    data.netWorth;

  const positiveBase =
    Math.max(0, liquidCashTotal) + Math.max(0, savingsVaultTotal);
  const liquidPct =
    positiveBase > 0
      ? Math.round((Math.max(0, liquidCashTotal) * 100) / positiveBase)
      : 0;
  const vaultPct = positiveBase > 0 ? Math.max(0, 100 - liquidPct) : 0;

  const sweepsSummary = analytics?.savingsSweeps ?? null;
  const visibleSweeps = (sweepsSummary?.sweeps ?? []).filter(
    (item) =>
      item.sweep.status === "RINGFENCED" || item.sweep.status === "TRANSFERRED"
  );

  return (
    <>
      {/* Mobile Privacy Shield: Keep Savings Vault balances hidden on <768px */}
      <div className="py-12 md:hidden">
        <div className="rounded-3xl bg-white p-7 text-center shadow-[0_1px_3px_rgba(0,0,0,0.03)] dark:bg-[#121215]">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
            <Laptop className="h-5 w-5" />
          </div>
          <h1 className="mt-4 text-base font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
            Desktop-Only Net Worth View
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
            Hidden Savings Vaults and total Net Worth are kept off mobile view so
            daily Safe-to-Spend stays calm and focused.
          </p>
          <Link
            href="/"
            className="mt-5 inline-flex h-10 items-center justify-center rounded-full bg-zinc-950 px-5 text-xs font-semibold text-white transition-colors hover:bg-zinc-800 dark:bg-zinc-50 dark:text-zinc-950"
          >
            Back to Capture
          </Link>
        </div>
      </div>

      {/* Full Laptop / Desktop Net Worth View (>=768px) */}
      <div className="hidden space-y-8 md:block">
        {/* ONE HERO: Total Net Worth + Calm Allocation Bar */}
        <section className="rounded-3xl bg-white p-7 shadow-[0_1px_3px_rgba(0,0,0,0.03)] dark:bg-[#121215]">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500">
                Total Net Worth · Liquid Cash + Savings Vaults
              </p>
              <h1 className="mt-1.5 text-[42px] leading-none font-semibold tracking-[-0.03em] tabular-nums text-zinc-950 dark:text-zinc-50">
                {formatIdr(netWorthTotal)}
              </h1>
            </div>

            <Link
              href="/wallets"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500 transition-colors hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100"
            >
              <span>Manage Wallets &amp; Vaults</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="mt-6 flex h-2 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
            {positiveBase > 0 && (
              <>
                {liquidPct > 0 && (
                  <div
                    style={{ width: `${liquidPct}%` }}
                    className="h-full bg-zinc-900 transition-all duration-300 dark:bg-zinc-200"
                  />
                )}
                {vaultPct > 0 && (
                  <div
                    style={{ width: `${vaultPct}%` }}
                    className="h-full bg-indigo-500 transition-all duration-300"
                  />
                )}
              </>
            )}
          </div>

          <dl className="mt-5 grid grid-cols-3 gap-6 border-t border-zinc-100 pt-5 text-xs dark:border-zinc-800/70">
            <div>
              <dt className="flex items-center gap-2 text-zinc-400 dark:text-zinc-500">
                <span className="h-2 w-2 rounded-full bg-zinc-900 dark:bg-zinc-200" />
                <span>Active Liquid Cash ({liquidPct}%)</span>
              </dt>
              <dd className="mt-1 text-base font-semibold tabular-nums text-zinc-950 dark:text-zinc-50">
                {formatIdr(liquidCashTotal)}
              </dd>
            </div>
            <div>
              <dt className="flex items-center gap-2 text-zinc-400 dark:text-zinc-500">
                <span className="h-2 w-2 rounded-full bg-indigo-500" />
                <span>Hidden Savings Vaults ({vaultPct}%)</span>
              </dt>
              <dd className="mt-1 text-base font-semibold tabular-nums text-indigo-600 dark:text-indigo-400">
                {formatIdr(savingsVaultTotal)}
              </dd>
            </div>
            <div>
              <dt className="flex items-center gap-2 text-zinc-400 dark:text-zinc-500">
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                <span>Ring-Fenced (In Liquid)</span>
              </dt>
              <dd className="mt-1 text-base font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                {formatIdr(ringfencedSavingsTotal)}
              </dd>
            </div>
          </dl>
        </section>

        {/* 2-Column Breakdown: Liquid Wallets vs. Hidden Savings Vaults */}
        <div className="grid gap-5 md:grid-cols-2">
          <section className="rounded-3xl bg-white px-6 py-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)] dark:bg-[#121215]">
            <div className="flex items-center justify-between pb-3">
              <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                Liquid Cash Wallets
              </h2>
              <span className="text-xs font-semibold tabular-nums text-zinc-500 dark:text-zinc-400">
                {formatIdr(liquidCashTotal)}
              </span>
            </div>

            {liquidWallets.length === 0 ? (
              <p className="py-8 text-center text-xs text-zinc-400">
                No active liquid wallets yet.
              </p>
            ) : (
              <ul className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                {liquidWallets.map((w) => {
                  const Icon =
                    w.wallet_type === "BANK"
                      ? Building2
                      : w.wallet_type === "E_WALLET"
                        ? Smartphone
                        : WalletIcon;
                  return (
                    <li
                      key={w.id}
                      className="flex items-center justify-between gap-3 py-3.5 text-sm"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-zinc-500 dark:bg-zinc-800/80 dark:text-zinc-400">
                          <Icon className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <p className="truncate font-medium text-zinc-900 dark:text-zinc-100">
                            {w.name}
                          </p>
                          <p className="text-[11px] uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                            {w.wallet_type.replace("_", " ")}
                          </p>
                        </div>
                      </div>
                      <span className="shrink-0 font-semibold tabular-nums text-zinc-950 dark:text-zinc-50">
                        {formatIdr(w.current_balance)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="rounded-3xl bg-white px-6 py-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)] dark:bg-[#121215]">
            <div className="flex items-center justify-between pb-3">
              <div className="flex items-center gap-2">
                <EyeOff className="h-4 w-4 text-indigo-400" />
                <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                  Hidden Savings Vaults
                </h2>
              </div>
              <span className="text-xs font-semibold tabular-nums text-indigo-600 dark:text-indigo-400">
                {formatIdr(savingsVaultTotal)}
              </span>
            </div>

            {vaults.length === 0 ? (
              <p className="py-8 text-center text-xs text-zinc-400">
                No Savings Vaults yet. Add one on Wallets to separate long-term
                savings from Daily Safe-to-Spend.
              </p>
            ) : (
              <ul className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                {vaults.map((v) => (
                  <li
                    key={v.id}
                    className="flex items-center justify-between gap-3 py-3.5 text-sm"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="truncate font-medium text-zinc-900 dark:text-zinc-100">
                          {v.name}
                        </p>
                        {defaultVaultId === v.id && (
                          <span className="rounded-full bg-indigo-500/10 px-2 py-0.5 text-[10px] font-medium text-indigo-600 dark:text-indigo-300">
                            Default Sweep
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[11px] text-zinc-400 dark:text-zinc-500">
                        Hidden on mobile · Excluded from Safe-to-Spend
                      </p>
                    </div>
                    <span className="shrink-0 font-semibold tabular-nums text-zinc-950 dark:text-zinc-50">
                      {formatIdr(v.current_balance)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        {/* Historical Savings Sweeps Ledger (RINGFENCED + TRANSFERRED) */}
        <section className="rounded-3xl bg-white px-6 py-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)] dark:bg-[#121215]">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3">
            <div>
              <div className="flex items-center gap-2">
                <PiggyBank className="h-4 w-4 text-emerald-500" />
                <h2 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                  Savings Sweeps Ledger
                </h2>
              </div>
              <p className="mt-0.5 text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">
                {sweepsSummary
                  ? `Lifetime ${formatIdr(sweepsSummary.lifetimeSweptTotal)} · ${sweepsSummary.ringfencedCount} ring-fenced · ${sweepsSummary.transferredCount} transferred`
                  : "Unused ceiling bill variance routed to savings"}
              </p>
            </div>

            {sweepsSummary && sweepsSummary.ringfencedCount > 0 && (
              <Link
                href="/plan"
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-emerald-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-500"
              >
                <span>Move Pending to Vault</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            )}
          </div>

          {analyticsLoading && !sweepsSummary ? (
            <div className="h-24 animate-pulse rounded-2xl bg-zinc-100 dark:bg-zinc-900" />
          ) : !sweepsSummary || visibleSweeps.length === 0 ? (
            <p className="py-10 text-center text-xs text-zinc-400 dark:text-zinc-500">
              No bill variance savings sweeps yet. Pay a ceiling bill under
              budget to capture savings automatically.
            </p>
          ) : (
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
              {visibleSweeps.map((item) => {
                const isTransferred = item.sweep.status === "TRANSFERRED";
                const sweepDateWib = getWibDateString(
                  isTransferred && item.sweep.transferred_at
                    ? item.sweep.transferred_at
                    : item.sweep.created_at
                );

                return (
                  <li
                    key={item.sweep.id}
                    className="flex items-center justify-between gap-4 py-3.5 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-zinc-900 dark:text-zinc-100">
                        {item.billName
                          ? `${item.billName} Variance`
                          : "Bill Variance Savings Sweep"}
                      </p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">
                        <span>{sweepDateWib}</span>
                        {item.cycleKey && <span>· Cycle {item.cycleKey}</span>}
                        {item.destinationWalletName && (
                          <span>→ {item.destinationWalletName}</span>
                        )}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-3">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                          isTransferred
                            ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                            : "bg-amber-500/10 text-amber-700 dark:text-amber-300"
                        }`}
                      >
                        {isTransferred ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : (
                          <Clock className="h-3 w-3" />
                        )}
                        {isTransferred ? "Transferred" : "Ring-Fenced"}
                      </span>
                      <span className="text-sm font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                        {formatIdr(item.sweep.amount, { showPlus: true })}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
