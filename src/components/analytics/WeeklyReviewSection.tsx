"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight, Flame, PiggyBank } from "lucide-react";
import { formatIdr } from "@/lib/finance/idr";
import {
  WIB_TIME_BLOCKS,
  WIB_WEEKDAY_LABELS,
} from "@/lib/finance/analytics";
import type {
  AnalyticsPayload,
  AnalyticsRange,
  LeakHeatmapBucket,
} from "@/types/domain";

interface WeeklyReviewSectionProps {
  /** Increment to force a refresh when a transaction is deleted/recalculated on Overview */
  refreshNonce?: number;
}

function getHeatmapCellClass(leakage: number, maxLeakage: number): string {
  if (leakage <= 0 || maxLeakage <= 0) {
    return "bg-zinc-100/90 hover:bg-zinc-200/70 dark:bg-zinc-900/70 dark:hover:bg-zinc-800/80";
  }
  const ratio = leakage / maxLeakage;
  if (ratio <= 0.25) {
    return "bg-amber-500/20 hover:bg-amber-500/30 dark:bg-amber-500/20 dark:hover:bg-amber-500/30";
  }
  if (ratio <= 0.5) {
    return "bg-amber-500/40 hover:bg-amber-500/50 dark:bg-amber-500/40 dark:hover:bg-amber-500/50";
  }
  if (ratio <= 0.75) {
    return "bg-amber-500/65 hover:bg-amber-500/75 dark:bg-amber-500/65 dark:hover:bg-amber-500/75";
  }
  return "bg-amber-500/90 hover:bg-amber-500 dark:bg-amber-500/90 dark:hover:bg-amber-400";
}

export function WeeklyReviewSection({
  refreshNonce = 0,
}: WeeklyReviewSectionProps) {
  const [range, setRange] = useState<AnalyticsRange>("week");
  const [analytics, setAnalytics] = useState<AnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeBucket, setActiveBucket] = useState<LeakHeatmapBucket | null>(
    null
  );

  const fetchAnalytics = useCallback(async (targetRange: AnalyticsRange) => {
    const res = await fetch(`/api/analytics?range=${targetRange}`, {
      cache: "no-store",
    });
    const json = await res.json();
    if (!res.ok) {
      throw new Error(json.error ?? "Unable to load spending analytics.");
    }
    return json as AnalyticsPayload;
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchAnalytics(range)
      .then((payload) => {
        if (!cancelled) {
          setAnalytics(payload);
          setError(null);
          setActiveBucket(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Unable to load analytics."
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [range, refreshNonce, fetchAnalytics]);

  if (loading && !analytics) {
    return (
      <div className="space-y-4">
        <div className="h-44 animate-pulse rounded-3xl bg-zinc-200/60 dark:bg-zinc-900/70" />
        <div className="h-64 animate-pulse rounded-3xl bg-zinc-200/50 dark:bg-zinc-900/60" />
      </div>
    );
  }

  if (error && !analytics) {
    return (
      <div className="rounded-2xl bg-rose-50 p-5 text-xs text-rose-700 dark:bg-rose-950/30 dark:text-rose-300">
        {error}
      </div>
    );
  }

  if (!analytics) return null;

  const { breakdown, savingsSweeps, envelopes, envelopeTotals } = analytics;
  const bucketLookup = new Map(
    breakdown.heatmapBuckets.map((b) => [`${b.dayOfWeek}:${b.timeBlock}`, b])
  );
  const inspectedBucket = activeBucket ?? breakdown.peakBucket;

  const hiddenFeeParts: string[] = [];
  if (breakdown.deliveryAndAdminFeesTotal > 0) {
    hiddenFeeParts.push(
      `${formatIdr(breakdown.deliveryAndAdminFeesTotal)} delivery/admin`
    );
  }
  if (breakdown.transferFeesTotal > 0) {
    hiddenFeeParts.push(
      `${formatIdr(breakdown.transferFeesTotal)} transfer fees`
    );
  }

  return (
    <div className="space-y-6">
      {/* Section Header + Weekly | Monthly Segmented Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
            Spending Review &amp; Leakage
          </h2>
          <p className="mt-0.5 text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">
            {analytics.periodStartWib} → {analytics.periodEndWib} · Asia/Jakarta
            (WIB)
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Analytics range"
          className="inline-grid grid-cols-2 rounded-full bg-zinc-200/75 p-0.5 text-xs font-medium dark:bg-zinc-800/80"
        >
          {(
            [
              ["week", "Weekly"],
              ["month", "Monthly"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={range === key}
              onClick={() => {
                if (range !== key) {
                  setLoading(true);
                  setRange(key);
                }
              }}
              className={`rounded-full px-4 py-1.5 transition-all duration-150 ${
                range === key
                  ? "bg-white text-zinc-950 shadow-xs dark:bg-zinc-950 dark:text-zinc-50"
                  : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Card 1: Base Need vs. Convenience Tax vs. Uncounted Micro-Leak */}
      <section
        className={`rounded-3xl bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.03)] transition-opacity duration-150 dark:bg-[#121215] ${
          loading ? "opacity-65" : "opacity-100"
        }`}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
            Outflow Attribution
          </p>
          <p className="text-xs tabular-nums text-zinc-400 dark:text-zinc-500">
            Total tracked{" "}
            <span className="font-semibold text-zinc-800 dark:text-zinc-200">
              {formatIdr(breakdown.totalTrackedOutflow)}
            </span>
          </p>
        </div>

        {/* Clean 3-Layer Proportional Bar */}
        <div className="mt-3.5 flex h-2.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800/80">
          {breakdown.totalTrackedOutflow > 0 && (
            <>
              {breakdown.baseNeedTotal > 0 && (
                <div
                  style={{ width: `${breakdown.baseNeedPct}%` }}
                  className="h-full bg-emerald-500 transition-all duration-300"
                  title={`Base Need: ${formatIdr(breakdown.baseNeedTotal)} (${breakdown.baseNeedPct}%)`}
                />
              )}
              {breakdown.convenienceTaxTotal > 0 && (
                <div
                  style={{ width: `${breakdown.convenienceTaxPct}%` }}
                  className="h-full bg-amber-500 transition-all duration-300"
                  title={`Convenience Tax: ${formatIdr(breakdown.convenienceTaxTotal)} (${breakdown.convenienceTaxPct}%)`}
                />
              )}
              {breakdown.uncountedMicroLeakTotal > 0 && (
                <div
                  style={{ width: `${breakdown.uncountedMicroLeakPct}%` }}
                  className="h-full bg-zinc-400 transition-all duration-300 dark:bg-zinc-500"
                  title={`Uncounted Micro-Leak: ${formatIdr(breakdown.uncountedMicroLeakTotal)} (${breakdown.uncountedMicroLeakPct}%)`}
                />
              )}
            </>
          )}
        </div>

        {/* 3 Clean Breakdown Columns */}
        <dl className="mt-5 grid grid-cols-1 gap-5 sm:grid-cols-3">
          <div>
            <dt className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              <span>Base Need</span>
              <span className="ml-auto text-[11px] tabular-nums text-zinc-400">
                {breakdown.baseNeedPct}%
              </span>
            </dt>
            <dd className="mt-1 text-xl font-semibold tabular-nums text-zinc-950 dark:text-zinc-50">
              {formatIdr(breakdown.baseNeedTotal)}
            </dd>
            <p className="mt-0.5 text-[11px] text-zinc-400 dark:text-zinc-500">
              Meals, bills &amp; essentials
            </p>
          </div>

          <div>
            <dt className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
              <span className="h-2 w-2 rounded-full bg-amber-500" />
              <span>Convenience Tax</span>
              <span className="ml-auto text-[11px] tabular-nums text-amber-600 dark:text-amber-400">
                {breakdown.convenienceTaxPct}%
              </span>
            </dt>
            <dd className="mt-1 text-xl font-semibold tabular-nums text-amber-600 dark:text-amber-400">
              {formatIdr(breakdown.convenienceTaxTotal)}
            </dd>
            <p className="mt-0.5 text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">
              {hiddenFeeParts.length > 0
                ? `Includes ${hiddenFeeParts.join(" · ")}`
                : "Coffee, snacks, delivery & transfer fees"}
            </p>
          </div>

          <div>
            <dt className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
              <span className="h-2 w-2 rounded-full bg-zinc-400 dark:bg-zinc-500" />
              <span>Uncounted Micro-Leak</span>
              <span className="ml-auto text-[11px] tabular-nums text-zinc-400">
                {breakdown.uncountedMicroLeakPct}%
              </span>
            </dt>
            <dd className="mt-1 text-xl font-semibold tabular-nums text-zinc-950 dark:text-zinc-50">
              {formatIdr(breakdown.uncountedMicroLeakTotal)}
            </dd>
            <p className="mt-0.5 text-[11px] text-zinc-400 dark:text-zinc-500">
              Quick Sync balance adjustments
            </p>
          </div>
        </dl>
      </section>

      {/* Card 2: WIB Time-of-Day Leak Heatmap (Mon–Sun × 6 WIB Blocks) */}
      <section className="rounded-3xl bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.03)] dark:bg-[#121215]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Flame className="h-4 w-4 text-amber-500" />
            <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
              Time-of-Day Leak Heatmap
            </h3>
          </div>

          {breakdown.peakBucket ? (
            <span className="rounded-full bg-amber-500/10 px-3 py-1 text-[11px] font-medium tabular-nums text-amber-700 dark:text-amber-300">
              Peak: {WIB_WEEKDAY_LABELS[breakdown.peakBucket.dayOfWeek]}{" "}
              {breakdown.peakBucket.timeBlock} WIB ·{" "}
              {formatIdr(breakdown.peakBucket.totalLeakage)}
            </span>
          ) : (
            <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
              Zero convenience leakage in this window
            </span>
          )}
        </div>

        <div className="mt-5 overflow-x-auto">
          <div className="min-w-[420px]">
            {/* Time block column headers */}
            <div className="grid grid-cols-[44px_repeat(6,minmax(0,1fr))] gap-1.5 pb-2 text-center text-[10px] font-medium tabular-nums text-zinc-400 dark:text-zinc-500">
              <div />
              {WIB_TIME_BLOCKS.map((block) => (
                <div key={block}>{block}</div>
              ))}
            </div>

            {/* 7 Day rows (Mon..Sun) */}
            <div className="space-y-1.5">
              {WIB_WEEKDAY_LABELS.map((dayLabel, dayIdx) => (
                <div
                  key={dayLabel}
                  className="grid grid-cols-[44px_repeat(6,minmax(0,1fr))] items-center gap-1.5"
                >
                  <span className="text-[11px] font-medium text-zinc-400 dark:text-zinc-500">
                    {dayLabel}
                  </span>
                  {WIB_TIME_BLOCKS.map((block) => {
                    const bucket = bucketLookup.get(`${dayIdx}:${block}`);
                    const leakage = bucket?.totalLeakage ?? 0;
                    const count = bucket?.transactionCount ?? 0;
                    const isInspected =
                      inspectedBucket?.dayOfWeek === dayIdx &&
                      inspectedBucket?.timeBlock === block;
                    const labelText = `${dayLabel} ${block} WIB: ${formatIdr(leakage)} (${count} ${count === 1 ? "entry" : "entries"})`;

                    return (
                      <button
                        key={block}
                        type="button"
                        title={labelText}
                        aria-label={labelText}
                        onMouseEnter={() => bucket && setActiveBucket(bucket)}
                        onFocus={() => bucket && setActiveBucket(bucket)}
                        onClick={() => bucket && setActiveBucket(bucket)}
                        className={`h-8 rounded-lg transition-all duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber-500 ${getHeatmapCellClass(
                          leakage,
                          breakdown.maxBucketLeakage
                        )} ${
                          isInspected && leakage > 0
                            ? "ring-1 ring-amber-600/80 dark:ring-amber-300/80"
                            : ""
                        }`}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Quiet Hover Readout + Legend */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-zinc-100 pt-3.5 text-[11px] dark:border-zinc-800/70">
          <p className="tabular-nums text-zinc-500 dark:text-zinc-400">
            {inspectedBucket && inspectedBucket.totalLeakage > 0 ? (
              <>
                <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                  {WIB_WEEKDAY_LABELS[inspectedBucket.dayOfWeek]}{" "}
                  {inspectedBucket.timeBlock} WIB
                </span>{" "}
                — {formatIdr(inspectedBucket.totalLeakage)} across{" "}
                {inspectedBucket.transactionCount}{" "}
                {inspectedBucket.transactionCount === 1 ? "entry" : "entries"}
              </>
            ) : (
              "Hover or select any time slot to inspect exact WIB leakage."
            )}
          </p>

          <div className="flex items-center gap-1.5 text-[10px] text-zinc-400 dark:text-zinc-500">
            <span>Less</span>
            <span className="h-3 w-3 rounded bg-zinc-100 dark:bg-zinc-900" />
            <span className="h-3 w-3 rounded bg-amber-500/20" />
            <span className="h-3 w-3 rounded bg-amber-500/40" />
            <span className="h-3 w-3 rounded bg-amber-500/65" />
            <span className="h-3 w-3 rounded bg-amber-500/90" />
            <span>More</span>
          </div>
        </div>
      </section>

      {/* Row 3: Compact Bill Variance Savings & Envelope Utilization Cards */}
      <div className="grid gap-4 md:grid-cols-2">
        {/* Bill Variance Savings Status */}
        <section className="flex flex-col justify-between rounded-3xl bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.03)] dark:bg-[#121215]">
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <PiggyBank className="h-4 w-4 text-emerald-500" />
                <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                  Bill Variance Savings
                </h3>
              </div>
              <Link
                href="/net-worth"
                className="inline-flex items-center gap-1 text-xs font-medium text-zinc-400 transition-colors hover:text-zinc-900 dark:text-zinc-500 dark:hover:text-zinc-100"
              >
                <span>Ledger</span>
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>

            <p className="mt-3 text-2xl font-semibold tracking-tight tabular-nums text-emerald-600 dark:text-emerald-400">
              {formatIdr(savingsSweeps.lifetimeSweptTotal)}
            </p>
            <p className="mt-0.5 text-[11px] text-zinc-400 dark:text-zinc-500">
              Lifetime unused ceiling bill variance routed to savings
            </p>
          </div>

          <dl className="mt-5 grid grid-cols-2 gap-4 border-t border-zinc-100 pt-4 text-xs dark:border-zinc-800/70">
            <div>
              <dt className="text-[11px] text-zinc-400 dark:text-zinc-500">
                Ring-Fenced ({savingsSweeps.ringfencedCount})
              </dt>
              <dd className="mt-0.5 font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                {formatIdr(savingsSweeps.ringfencedTotal)}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-zinc-400 dark:text-zinc-500">
                In Vault ({savingsSweeps.transferredCount})
              </dt>
              <dd className="mt-0.5 font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                {formatIdr(savingsSweeps.transferredTotal)}
              </dd>
            </div>
          </dl>
        </section>

        {/* Envelope Utilization Status */}
        <section className="flex flex-col justify-between rounded-3xl bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.03)] dark:bg-[#121215]">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                Envelope Utilization
              </h3>
              <Link
                href="/plan"
                className="inline-flex items-center gap-1 text-xs font-medium text-zinc-400 transition-colors hover:text-zinc-900 dark:text-zinc-500 dark:hover:text-zinc-100"
              >
                <span>Plan</span>
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>

            {envelopes.length === 0 ? (
              <p className="py-6 text-xs text-zinc-400">
                No active buffer or hard-cap envelopes yet.
              </p>
            ) : (
              <ul className="mt-4 space-y-3.5">
                {envelopes.slice(0, 4).map((item) => {
                  const pct =
                    item.envelope.monthly_allocation > 0
                      ? Math.min(
                          100,
                          Math.round(
                            (item.spentInCycle /
                              item.envelope.monthly_allocation) *
                              100
                          )
                        )
                      : 0;
                  return (
                    <li key={item.envelope.id} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate font-medium text-zinc-800 dark:text-zinc-200">
                            {item.envelope.name}
                          </span>
                          {item.isOverCap && (
                            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-medium text-rose-600 dark:text-rose-400">
                              <AlertTriangle className="h-2.5 w-2.5" />
                              Over
                            </span>
                          )}
                        </div>
                        <span className="shrink-0 text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">
                          {formatIdr(item.spentInCycle)} /{" "}
                          {formatIdr(item.envelope.monthly_allocation)}
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                        <div
                          style={{ width: `${pct}%` }}
                          className={`h-full rounded-full transition-all duration-300 ${
                            item.isOverCap
                              ? "bg-rose-500"
                              : item.envelope.envelope_type ===
                                  "RESETTING_BUFFER"
                                ? "bg-sky-500"
                                : "bg-zinc-700 dark:bg-zinc-300"
                          }`}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {envelopes.length > 0 && (
            <p className="mt-4 border-t border-zinc-100 pt-3 text-[11px] tabular-nums text-zinc-400 dark:border-zinc-800/70 dark:text-zinc-500">
              Cycle spend {formatIdr(envelopeTotals.totalSpent)} of{" "}
              {formatIdr(envelopeTotals.totalAllocated)}
              {envelopeTotals.overCapCount > 0
                ? ` · ${envelopeTotals.overCapCount} over cap`
                : ""}
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
