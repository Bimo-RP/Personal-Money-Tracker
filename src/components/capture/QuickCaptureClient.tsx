"use client";

import { useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  CalendarDays,
  Check,
  ChevronDown,
  Delete,
  MoreHorizontal,
  Plus,
  RotateCcw,
  Sparkles,
  X,
  Zap,
} from "lucide-react";
import { useBootstrap } from "@/lib/hooks/useBootstrap";
import { useOfflineSync } from "@/components/offline/OfflineProvider";
import { formatIdr } from "@/lib/finance/idr";
import {
  addDaysToIsoDate,
  buildWibOccurredAtIso,
  formatWibMonthDay,
  getWibDateString,
  isIsoDateString,
} from "@/lib/finance/timezone";
import { parseQuickEntry } from "@/lib/parser/quick-parse";
import type { BootstrapPayload } from "@/types/domain";
import type { QuickPresetRow, SpendLayer } from "@/types/database";

interface QuickCaptureClientProps {
  bootstrap?: {
    data: BootstrapPayload | null;
    loading: boolean;
    error: string | null;
    reload: () => Promise<void>;
  };
}

type CaptureMode = "keypad" | "quick-type";

const MAX_DIGITS = 11;

function appendKeypadDigit(current: string, key: string): string {
  if (key === "C") return "";
  if (key === "BACKSPACE") return current.slice(0, -1);
  if (key === "000" || key === "k") {
    if (!current || current === "0") return "";
    const next = `${current}000`;
    return next.length <= MAX_DIGITS ? next : current;
  }
  if (key === "00") {
    if (!current || current === "0") return "";
    const next = `${current}00`;
    return next.length <= MAX_DIGITS ? next : current;
  }
  const base = current === "0" ? "" : current;
  const next = `${base}${key}`;
  return next.length <= MAX_DIGITS ? next : current;
}

export function QuickCaptureClient({
  bootstrap: injectedBootstrap,
}: QuickCaptureClientProps) {
  const searchParams = useSearchParams();
  const offline = useOfflineSync();
  const internalBootstrap = useBootstrap(!injectedBootstrap);
  const { data, loading, error, reload } =
    injectedBootstrap ?? internalBootstrap;

  const walletQueryParam =
    searchParams.get("wallet")?.trim().toLowerCase() ?? null;

  // Segmented mode: NEVER stack Keypad and Quick-Parse simultaneously
  const [mode, setMode] = useState<CaptureMode>("keypad");

  // Quick Type state
  const [quickLine, setQuickLine] = useState("");
  const [quickLayerOverride, setQuickLayerOverride] =
    useState<SpendLayer | null>(null);
  const [quickWalletOverrideId, setQuickWalletOverrideId] = useState<
    string | null
  >(null);

  // Keypad capture state
  const [activeField, setActiveField] = useState<"amount" | "fee">("amount");
  const [amountDigits, setAmountDigits] = useState("");
  const [feeDigits, setFeeDigits] = useState("");
  const [showFeeChip, setShowFeeChip] = useState(false);
  const [spendLayer, setSpendLayer] = useState<SpendLayer>("BASE_NEED");
  const [selectedWalletId, setSelectedWalletId] = useState<string>("");
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>("");
  const [selectedEnvelopeId, setSelectedEnvelopeId] = useState<string>("");
  const [note, setNote] = useState("");

  // Forgotten-expense date recovery state (WIB calendar dates only; future dates blocked)
  const [dateMode, setDateMode] = useState<"today" | "yesterday" | "custom">(
    "today"
  );
  const [customDateWib, setCustomDateWib] = useState<string>("");

  // Bottom sheets (slide-up drawers keep primary view clutter-free)
  const [showMoreSheet, setShowMoreSheet] = useState(false);
  const [showWalletSheet, setShowWalletSheet] = useState(false);

  // Submission & unobtrusive floating toast
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{
    type: "error" | "success";
    text: string;
    undoTxId?: string;
    undoOfflineMutationId?: string;
  } | null>(null);

  // Strictly active LIQUID wallets only — NEVER expose Savings Vaults on mobile capture
  const liquidWallets = useMemo(
    () =>
      (data?.wallets ?? []).filter(
        (w) => !w.is_archived && !w.is_savings_vault
      ),
    [data?.wallets]
  );

  // Deep-link pre-selection (e.g., /capture?wallet=cash) with graceful fallback
  const deepLinkedWallet = useMemo(() => {
    if (!walletQueryParam) return null;
    if (walletQueryParam === "cash") {
      return (
        liquidWallets.find((w) => w.wallet_type === "CASH") ??
        liquidWallets.find((w) => w.name.toLowerCase().includes("cash")) ??
        null
      );
    }
    return (
      liquidWallets.find(
        (w) =>
          w.id === walletQueryParam ||
          w.wallet_type.toLowerCase() === walletQueryParam ||
          w.name.toLowerCase() === walletQueryParam
      ) ?? null
    );
  }, [liquidWallets, walletQueryParam]);

  const quickParsed = useMemo(() => {
    if (!quickLine.trim()) return null;
    return parseQuickEntry(quickLine, liquidWallets);
  }, [quickLine, liquidWallets]);

  const selectedWallet =
    liquidWallets.find((w) => w.id === selectedWalletId) ??
    deepLinkedWallet ??
    liquidWallets[0] ??
    null;

  const todayWib =
    data?.safeToSpend.snapshot.snapshot_date ?? getWibDateString();
  const yesterdayWib = addDaysToIsoDate(todayWib, -1);
  const effectiveDateWib =
    dateMode === "yesterday"
      ? yesterdayWib
      : dateMode === "custom" &&
          isIsoDateString(customDateWib) &&
          customDateWib <= todayWib
        ? customDateWib
        : todayWib;
  const isPastDate = effectiveDateWib < todayWib;
  const pastDateLabel =
    effectiveDateWib === yesterdayWib
      ? `Yesterday · ${formatWibMonthDay(effectiveDateWib)}`
      : formatWibMonthDay(effectiveDateWib);

  const parsedKeypadAmount = amountDigits
    ? Number.parseInt(amountDigits, 10)
    : 0;
  const parsedKeypadFee = feeDigits ? Number.parseInt(feeDigits, 10) : 0;
  const totalKeypadSpend = parsedKeypadAmount + parsedKeypadFee;
  const hasMoreDetails = Boolean(
    note.trim() || selectedCategoryId || selectedEnvelopeId || isPastDate
  );

  async function recordEntry(params: {
    type: "EXPENSE" | "INCOME";
    walletId: string;
    amount: number;
    feeAmount: number;
    spendLayer: SpendLayer | null;
    categoryId?: string | null;
    envelopeId?: string | null;
    note?: string | null;
    successLabel: string;
  }) {
    setToast(null);
    setSaving(true);

    const clientMutationId = crypto.randomUUID();
    const now = new Date();
    const occurredAt = buildWibOccurredAtIso(effectiveDateWib, now);
    const createdAtIso = now.toISOString();
    const txPayload = {
      type: params.type,
      wallet_id: params.walletId,
      amount: params.amount,
      fee_amount: params.type === "EXPENSE" ? params.feeAmount : 0,
      spend_layer: params.type === "EXPENSE" ? params.spendLayer : null,
      category_id: params.categoryId ?? null,
      envelope_id:
        params.type === "EXPENSE" ? params.envelopeId ?? null : null,
      note: params.note ?? null,
      occurred_at: occurredAt,
      client_mutation_id: clientMutationId,
    };

    const isCurrentlyOffline =
      (typeof navigator !== "undefined" && navigator.onLine === false) ||
      offline?.state.isOnline === false;

    const queueOfflineEntry = async () => {
      if (!offline) {
        setToast({ type: "error", text: "Offline queue unavailable." });
        return false;
      }
      await offline.enqueueMutation({
        clientMutationId,
        endpoint: "/api/transactions",
        method: "POST",
        payload: txPayload,
        createdAt: createdAtIso,
      });
      setToast({
        type: "success",
        text: `${params.successLabel} · queued offline`,
        undoOfflineMutationId: clientMutationId,
      });
      return true;
    };

    try {
      if (isCurrentlyOffline) {
        return await queueOfflineEntry();
      }

      const res = await fetch("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify(txPayload),
      });
      const json = await res.json();
      if (!res.ok) {
        setToast({
          type: "error",
          text: json.error ?? "Failed to save entry",
        });
        return false;
      }
      setToast({
        type: "success",
        text: params.successLabel,
        undoTxId: json.transaction?.id,
      });
      await reload();
      return true;
    } catch {
      // Network dropped mid-flight: queue with the exact same client_mutation_id for idempotent retry
      return await queueOfflineEntry();
    } finally {
      setSaving(false);
    }
  }

  async function handleUndo(txId: string) {
    setToast(null);
    try {
      const res = await fetch(`/api/transactions/${txId}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (!res.ok) {
        setToast({
          type: "error",
          text: json.error ?? "Unable to undo entry",
        });
        return;
      }
      setToast({ type: "success", text: "Undone and balance restored." });
      await reload();
    } catch {
      setToast({ type: "error", text: "Network error undoing entry." });
    }
  }

  async function handleUndoOffline(clientMutationId: string) {
    setToast(null);
    if (!offline?.engine) return;
    await offline.engine.discardMutation(clientMutationId);
    setToast({ type: "success", text: "Removed from offline queue." });
  }

  async function handleQuickParseSubmit(e?: FormEvent) {
    if (e) e.preventDefault();
    if (!quickParsed || !quickParsed.ok) return;

    const targetWalletId =
      quickWalletOverrideId ||
      quickParsed.walletId ||
      deepLinkedWallet?.id ||
      liquidWallets[0]?.id;
    if (!targetWalletId) {
      setToast({
        type: "error",
        text: "Create a liquid wallet first on Wallets.",
      });
      return;
    }

    const layer =
      quickParsed.type === "INCOME"
        ? null
        : quickLayerOverride ?? quickParsed.spendLayer ?? "BASE_NEED";

    const ok = await recordEntry({
      type: quickParsed.type,
      walletId: targetWalletId,
      amount: quickParsed.amount,
      feeAmount: quickParsed.feeAmount,
      spendLayer: layer,
      note: quickParsed.note,
      successLabel:
        quickParsed.type === "INCOME"
          ? `Saved +${formatIdr(quickParsed.amount)} (${quickParsed.note})`
          : quickParsed.feeAmount > 0
            ? `Saved ${formatIdr(quickParsed.amount)} + ${formatIdr(quickParsed.feeAmount)} fee`
            : `Saved ${formatIdr(quickParsed.amount)} (${quickParsed.note})`,
    });

    if (ok) {
      setQuickLine("");
      setQuickLayerOverride(null);
      setQuickWalletOverrideId(null);
      setDateMode("today");
      setCustomDateWib("");
    }
  }

  function handleCopyParsedToKeypad() {
    if (!quickParsed || !quickParsed.ok || quickParsed.type !== "EXPENSE") {
      return;
    }
    setAmountDigits(String(quickParsed.amount));
    if (quickParsed.feeAmount > 0) {
      setFeeDigits(String(quickParsed.feeAmount));
      setShowFeeChip(true);
    } else {
      setFeeDigits("");
      setShowFeeChip(false);
    }
    setSpendLayer(
      quickLayerOverride ?? quickParsed.spendLayer ?? "BASE_NEED"
    );
    if (quickWalletOverrideId || quickParsed.walletId) {
      setSelectedWalletId(quickWalletOverrideId || quickParsed.walletId || "");
    }
    setNote(quickParsed.note);
    setQuickLine("");
    setQuickLayerOverride(null);
    setQuickWalletOverrideId(null);
    setMode("keypad");
  }

  async function handlePresetTap(preset: QuickPresetRow) {
    const targetWalletId = preset.wallet_id || liquidWallets[0]?.id;
    if (!targetWalletId) {
      setToast({
        type: "error",
        text: "Create a liquid wallet first on Wallets.",
      });
      return;
    }

    const ok = await recordEntry({
      type: "EXPENSE",
      walletId: targetWalletId,
      amount: preset.amount,
      feeAmount: preset.fee_amount,
      spendLayer: preset.spend_layer as SpendLayer,
      categoryId: preset.category_id,
      envelopeId: preset.envelope_id,
      note: preset.label,
      successLabel: `Logged ${preset.label} · ${formatIdr(preset.amount + preset.fee_amount)}`,
    });

    if (ok) {
      setDateMode("today");
      setCustomDateWib("");
    }
  }

  async function handleKeypadSave() {
    if (!selectedWallet) {
      setToast({
        type: "error",
        text: "Create a liquid wallet first on Wallets.",
      });
      return;
    }
    if (parsedKeypadAmount <= 0) return;

    const ok = await recordEntry({
      type: "EXPENSE",
      walletId: selectedWallet.id,
      amount: parsedKeypadAmount,
      feeAmount: parsedKeypadFee,
      spendLayer,
      categoryId: selectedCategoryId || null,
      envelopeId: selectedEnvelopeId || null,
      note: note.trim() || null,
      successLabel:
        parsedKeypadFee > 0
          ? `Logged ${formatIdr(parsedKeypadAmount)} + ${formatIdr(parsedKeypadFee)} fee`
          : `Logged ${formatIdr(parsedKeypadAmount)}`,
    });

    if (ok) {
      setAmountDigits("");
      setFeeDigits("");
      setShowFeeChip(false);
      setActiveField("amount");
      setSelectedEnvelopeId("");
      setSelectedCategoryId("");
      setNote("");
      setDateMode("today");
      setCustomDateWib("");
    }
  }

  if (loading) {
    return (
      <div className="mx-auto flex w-full max-w-md flex-col gap-4 py-4">
        <div className="mx-auto h-8 w-44 animate-pulse rounded-full bg-zinc-200/70 dark:bg-zinc-800/70" />
        <div className="h-24 animate-pulse rounded-2xl bg-zinc-200/60 dark:bg-zinc-900/70" />
        <div className="h-64 animate-pulse rounded-2xl bg-zinc-200/50 dark:bg-zinc-900/60" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="mx-auto w-full max-w-md rounded-2xl bg-red-50 p-5 text-xs text-red-700 dark:bg-red-950/30 dark:text-red-300">
        {error ?? "Unable to load capture view."}
      </div>
    );
  }

  const { snapshot, spentToday, remainingToday, isPoolDeficit, isOverToday } =
    data.safeToSpend;

  const meterPct =
    snapshot.daily_allowance > 0
      ? Math.min(100, Math.round((spentToday / snapshot.daily_allowance) * 100))
      : spentToday > 0
        ? 100
        : 0;

  const activeEnvelopes = data.envelopes.filter(
    (e) =>
      e.envelope.envelope_type === "RESETTING_BUFFER" ||
      e.envelope.envelope_type === "HARD_CAP"
  );

  const parsedWalletId =
    quickWalletOverrideId || (quickParsed?.ok ? quickParsed.walletId : null);
  const parsedWallet =
    liquidWallets.find((w) => w.id === parsedWalletId) ??
    deepLinkedWallet ??
    liquidWallets[0] ??
    null;

  function cycleQuickWallet() {
    if (liquidWallets.length < 2) return;
    const idx = liquidWallets.findIndex((w) => w.id === parsedWallet?.id);
    const next = liquidWallets[(idx + 1) % liquidWallets.length];
    setQuickWalletOverrideId(next.id);
  }

  return (
    <div className="mx-auto flex min-h-[calc(100dvh-116px)] w-full max-w-md flex-col justify-between gap-2 md:min-h-0 md:gap-6">
      {/* TOP ZONE: Segmented Mode Switch + Calm Remaining Today Hero + Micro Presets */}
      <div className="space-y-3">
        {/* Clean Segmented Switch: Keypad | Quick Type */}
        <div className="flex justify-center">
          <div
            role="tablist"
            aria-label="Capture mode"
            className="inline-grid grid-cols-2 rounded-full bg-zinc-200/75 p-0.5 text-xs font-medium dark:bg-zinc-800/80"
          >
            {(
              [
                ["keypad", "Keypad"],
                ["quick-type", "Quick Type"],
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

        {/* Calm Compact Remaining Today Hero (Zero Vaults / Net Worth Exposure) */}
        <section className="rounded-2xl bg-white px-4 py-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:bg-[#121215]">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500">
              Remaining Today
            </span>
            <span className="text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">
              {snapshot.days_remaining}d left
            </span>
          </div>

          <p
            className={`mt-0.5 text-[30px] leading-tight font-semibold tracking-[-0.03em] tabular-nums ${
              isOverToday
                ? "text-rose-600 dark:text-rose-400"
                : "text-zinc-950 dark:text-zinc-50"
            }`}
          >
            {formatIdr(remainingToday)}
          </p>

          <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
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

          <p className="mt-1.5 text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">
            Allowance {formatIdr(snapshot.daily_allowance)} · Spent{" "}
            {formatIdr(spentToday)}
          </p>

          {isPoolDeficit && (
            <p className="mt-2 flex items-center gap-1.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>
                Pool deficit ({formatIdr(snapshot.start_of_day_free_pool)})
              </span>
            </p>
          )}
        </section>

        {/* Ultra-Minimal 1-Tap Presets Strip (1 sleek horizontal row) */}
        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
          {data.quickPresets.map((preset) => (
            <button
              key={preset.id}
              type="button"
              disabled={saving || liquidWallets.length === 0}
              onClick={() => handlePresetTap(preset)}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-white px-3 text-xs font-medium text-zinc-700 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-transform duration-150 active:scale-95 hover:text-zinc-950 disabled:opacity-40 dark:bg-[#121215] dark:text-zinc-200 dark:hover:text-white"
            >
              <Zap
                className={`h-3 w-3 shrink-0 ${
                  preset.spend_layer === "CONVENIENCE_LEAK"
                    ? "text-amber-500"
                    : "text-emerald-500"
                }`}
              />
              <span>{preset.label}</span>
              <span className="tabular-nums text-zinc-400 dark:text-zinc-500">
                {formatIdr(preset.amount + preset.fee_amount, {
                  compact: true,
                })}
              </span>
            </button>
          ))}

          <Link
            href="/settings#presets"
            aria-label="Manage 1-tap presets"
            title="Manage presets in Settings"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-200/60 text-zinc-500 transition-colors duration-150 hover:bg-zinc-200 hover:text-zinc-900 dark:bg-zinc-800/70 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <Plus className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>

      {/* BODY ZONE: Either Calm Keypad OR Calm Quick Type (NEVER stacked!) */}
      {liquidWallets.length === 0 ? (
        <div className="my-auto rounded-2xl bg-white p-6 text-center text-xs text-zinc-500 dark:bg-[#121215]">
          Add a liquid wallet on{" "}
          <Link
            href="/wallets"
            className="font-semibold text-zinc-950 underline dark:text-zinc-100"
          >
            Wallets
          </Link>{" "}
          to start logging expenses.
        </div>
      ) : mode === "keypad" ? (
        <div className="flex flex-1 flex-col justify-between gap-2">
          {/* Center Focal Area: Borderless Amount Display + Single Metadata Pill Row */}
          <div className="flex flex-1 flex-col items-center justify-center py-2">
            <button
              type="button"
              onClick={() => setActiveField("amount")}
              className="group focus:outline-none"
            >
              <p
                className={`text-[40px] leading-none font-semibold tracking-[-0.03em] tabular-nums transition-colors duration-150 ${
                  parsedKeypadAmount === 0
                    ? "text-zinc-300 dark:text-zinc-700"
                    : activeField === "amount"
                      ? "text-zinc-950 dark:text-zinc-50"
                      : "text-zinc-500 dark:text-zinc-400"
                }`}
              >
                {formatIdr(parsedKeypadAmount)}
              </p>
            </button>

            {/* Subtle inline +Fee chip ONLY when active or nonzero */}
            {(showFeeChip || parsedKeypadFee > 0) && (
              <div className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2.5 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                <button
                  type="button"
                  onClick={() => setActiveField("fee")}
                  className={`tabular-nums ${
                    activeField === "fee" ? "underline underline-offset-2" : ""
                  }`}
                >
                  + {formatIdr(parsedKeypadFee)} fee
                </button>
                <button
                  type="button"
                  aria-label="Remove fee"
                  onClick={() => {
                    setFeeDigits("");
                    setShowFeeChip(false);
                    setActiveField("amount");
                  }}
                  className="ml-0.5 rounded-full p-0.5 hover:bg-amber-500/20"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}

            {/* ONE Single Compact Metadata Pill Row */}
            <div className="no-scrollbar mt-3 flex w-full items-center justify-center gap-1.5 overflow-x-auto">
              <button
                type="button"
                onClick={() => setShowWalletSheet(true)}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-white px-3 text-xs font-medium text-zinc-800 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-colors duration-150 hover:bg-zinc-100 dark:bg-[#18181c] dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <span>{selectedWallet?.name ?? "Wallet"}</span>
                <ChevronDown className="h-3 w-3 opacity-60" />
              </button>

              <button
                type="button"
                onClick={() =>
                  setSpendLayer((prev) =>
                    prev === "BASE_NEED" ? "CONVENIENCE_LEAK" : "BASE_NEED"
                  )
                }
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-white px-3 text-xs font-medium text-zinc-800 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-colors duration-150 hover:bg-zinc-100 dark:bg-[#18181c] dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    spendLayer === "BASE_NEED"
                      ? "bg-emerald-500"
                      : "bg-amber-500"
                  }`}
                />
                <span>
                  {spendLayer === "BASE_NEED" ? "Base Need" : "Convenience"}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (!showFeeChip) {
                    setShowFeeChip(true);
                    setActiveField("fee");
                  } else {
                    setActiveField((f) => (f === "fee" ? "amount" : "fee"));
                  }
                }}
                className={`inline-flex h-8 shrink-0 items-center rounded-full px-3 text-xs font-medium transition-colors duration-150 ${
                  activeField === "fee" || parsedKeypadFee > 0
                    ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                    : "bg-white text-zinc-600 shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:text-zinc-900 dark:bg-[#18181c] dark:text-zinc-400 dark:hover:text-zinc-100"
                }`}
              >
                + Fee
              </button>

              <button
                type="button"
                onClick={() => setShowMoreSheet(true)}
                aria-label="More options: date, note, category, envelope"
                className="relative inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-white px-3 text-xs font-medium text-zinc-600 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-colors duration-150 hover:text-zinc-900 dark:bg-[#18181c] dark:text-zinc-400 dark:hover:text-zinc-100"
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
                <span>More</span>
                {hasMoreDetails && (
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      isPastDate ? "bg-amber-500" : "bg-emerald-500"
                    }`}
                  />
                )}
              </button>
            </div>
          </div>

          {/* Subtle Past-Date Recovery Pill (Rendered ONLY when Yesterday / Pick Date is active) */}
          {isPastDate && (
            <div
              role="status"
              className="flex items-center justify-between gap-2 rounded-2xl bg-amber-500/12 px-3 py-1.5 text-[11px] font-medium text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <CalendarDays className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  {pastDateLabel} · won&apos;t affect Remaining Today
                </span>
              </div>
              <button
                type="button"
                aria-label="Reset date to Today"
                onClick={() => {
                  setDateMode("today");
                  setCustomDateWib("");
                }}
                className="shrink-0 rounded-full p-0.5 transition-colors hover:bg-amber-500/20"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Bottom: Borderless Airy Numeric Keypad + One Full-Width High-Contrast Save */}
          <div className="space-y-2.5 pb-1">
            <div className="grid grid-cols-4 gap-1.5 select-none">
              {[
                "7",
                "8",
                "9",
                "BACKSPACE",
                "4",
                "5",
                "6",
                "k",
                "1",
                "2",
                "3",
                "000",
                "C",
                "0",
                "00",
              ].map((key) => {
                const isUtility =
                  key === "BACKSPACE" ||
                  key === "k" ||
                  key === "000" ||
                  key === "00" ||
                  key === "C";
                const spanTwo = key === "0";
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      if (activeField === "amount") {
                        setAmountDigits((prev) => appendKeypadDigit(prev, key));
                      } else {
                        setFeeDigits((prev) => appendKeypadDigit(prev, key));
                      }
                    }}
                    aria-label={
                      key === "BACKSPACE"
                        ? "Backspace"
                        : key === "C"
                          ? "Clear"
                          : key === "k"
                            ? "Multiply by 1000"
                            : `Key ${key}`
                    }
                    className={`flex h-12 touch-manipulation items-center justify-center rounded-2xl transition-all duration-150 active:scale-95 ${
                      spanTwo ? "col-span-2" : ""
                    } ${
                      isUtility
                        ? "text-sm font-medium text-zinc-500 hover:bg-zinc-200/60 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-100"
                        : "text-xl font-medium text-zinc-950 hover:bg-zinc-200/50 dark:text-zinc-50 dark:hover:bg-zinc-800/60"
                    }`}
                  >
                    {key === "BACKSPACE" ? (
                      <Delete className="h-5 w-5" />
                    ) : (
                      key
                    )}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              disabled={saving || parsedKeypadAmount <= 0}
              onClick={handleKeypadSave}
              className="flex h-12 w-full touch-manipulation items-center justify-center gap-2 rounded-2xl bg-zinc-950 text-sm font-semibold text-white transition-all duration-150 active:scale-[0.98] hover:bg-zinc-800 disabled:opacity-35 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
            >
              <Check className="h-4 w-4" />
              <span>
                {saving
                  ? "Saving..."
                  : totalKeypadSpend > 0
                    ? `Save ${formatIdr(totalKeypadSpend)}`
                    : "Save"}
              </span>
            </button>
          </div>
        </div>
      ) : (
        /* QUICK TYPE MODE: Keypad completely hidden for calm breathing room */
        <div className="flex flex-1 flex-col justify-start gap-3 pt-3">
          {isPastDate && (
            <div
              role="status"
              className="flex items-center justify-between gap-2 rounded-2xl bg-amber-500/12 px-3.5 py-2 text-[11px] font-medium text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <CalendarDays className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  {pastDateLabel} · won&apos;t affect Remaining Today
                </span>
              </div>
              <button
                type="button"
                aria-label="Reset date to Today"
                onClick={() => {
                  setDateMode("today");
                  setCustomDateWib("");
                }}
                className="shrink-0 rounded-full p-0.5 hover:bg-amber-500/20"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          <div className="rounded-2xl bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:bg-[#121215]">
            <form
              onSubmit={handleQuickParseSubmit}
              className="flex items-center gap-2.5"
            >
              <Sparkles className="h-4 w-4 shrink-0 text-amber-500" />
              <input
                type="text"
                autoFocus
                value={quickLine}
                onChange={(e) => {
                  setQuickLine(e.target.value);
                  setQuickLayerOverride(null);
                  setQuickWalletOverrideId(null);
                }}
                placeholder="25k meal + 12k delivery ewallet"
                aria-label="Quick parse expense input"
                className="min-w-0 flex-1 bg-transparent py-1 text-base text-zinc-950 outline-none placeholder:text-zinc-400 dark:text-zinc-50 dark:placeholder:text-zinc-600"
              />
              {quickLine && (
                <button
                  type="button"
                  onClick={() => {
                    setQuickLine("");
                    setQuickLayerOverride(null);
                    setQuickWalletOverrideId(null);
                  }}
                  aria-label="Clear quick type"
                  className="rounded-full p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </form>

            {!quickLine.trim() && (
              <div className="mt-4 space-y-2 border-t border-zinc-100 pt-3 dark:border-zinc-800/70">
                <p className="text-[11px] text-zinc-400 dark:text-zinc-500">
                  Try natural Indonesian or English shorthand:
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    "25k meal + 12k delivery ewallet",
                    "18k kopi cash",
                    "35.000 bensin bca",
                  ].map((example) => (
                    <button
                      key={example}
                      type="button"
                      onClick={() => setQuickLine(example)}
                      className="rounded-full bg-zinc-100 px-2.5 py-1 text-[11px] text-zinc-600 transition-colors hover:bg-zinc-200 hover:text-zinc-950 dark:bg-zinc-800/80 dark:text-zinc-400 dark:hover:text-zinc-100"
                    >
                      {example}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {quickParsed && !quickParsed.ok && (
              <p className="mt-3 text-xs text-amber-600 dark:text-amber-400">
                {quickParsed.reason}
              </p>
            )}

            {quickParsed && quickParsed.ok && (
              <div className="mt-4 space-y-4 border-t border-zinc-100 pt-4 dark:border-zinc-800/70">
                <div className="flex items-baseline justify-between">
                  <div>
                    <p className="text-2xl font-semibold tabular-nums text-zinc-950 dark:text-zinc-50">
                      {formatIdr(quickParsed.amount)}
                    </p>
                    {quickParsed.feeAmount > 0 && (
                      <p className="mt-0.5 text-xs font-medium tabular-nums text-amber-600 dark:text-amber-400">
                        + {formatIdr(quickParsed.feeAmount)} delivery/admin fee
                      </p>
                    )}
                  </div>
                  <span className="text-xs text-zinc-400">
                    &ldquo;{quickParsed.note}&rdquo;
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {quickParsed.type === "INCOME" ? (
                    <span className="rounded-full bg-emerald-500/15 px-3 py-1 font-medium text-emerald-700 dark:text-emerald-300">
                      Income
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        const current =
                          quickLayerOverride ??
                          quickParsed.spendLayer ??
                          "BASE_NEED";
                        setQuickLayerOverride(
                          current === "BASE_NEED"
                            ? "CONVENIENCE_LEAK"
                            : "BASE_NEED"
                        );
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full bg-zinc-100 px-3 py-1 font-medium text-zinc-800 transition-colors hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-200"
                    >
                      <span
                        className={`h-2 w-2 rounded-full ${
                          (quickLayerOverride ?? quickParsed.spendLayer) ===
                          "CONVENIENCE_LEAK"
                            ? "bg-amber-500"
                            : "bg-emerald-500"
                        }`}
                      />
                      {(quickLayerOverride ?? quickParsed.spendLayer) ===
                      "CONVENIENCE_LEAK"
                        ? "Convenience"
                        : "Base Need"}
                    </button>
                  )}

                  {parsedWallet && (
                    <button
                      type="button"
                      onClick={cycleQuickWallet}
                      className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-3 py-1 font-medium text-zinc-800 transition-colors hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-200"
                    >
                      <span>{parsedWallet.name}</span>
                      <ChevronDown className="h-3 w-3 opacity-60" />
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={saving || !parsedWallet}
                    onClick={() => handleQuickParseSubmit()}
                    className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-2xl bg-zinc-950 text-sm font-semibold text-white transition-all duration-150 active:scale-[0.98] hover:bg-zinc-800 disabled:opacity-40 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
                  >
                    <Check className="h-4 w-4" />
                    Save {formatIdr(quickParsed.amount + quickParsed.feeAmount)}
                  </button>
                  {quickParsed.type === "EXPENSE" && (
                    <button
                      type="button"
                      onClick={handleCopyParsedToKeypad}
                      className="h-11 rounded-2xl bg-zinc-100 px-4 text-xs font-medium text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300"
                    >
                      Keypad
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Unobtrusive Floating Bottom Toast (Zero Layout Shift!) */}
      {toast && (
        <div
          role={toast.type === "error" ? "alert" : "status"}
          className={`fixed bottom-[68px] left-1/2 z-40 flex w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 items-center justify-between gap-2.5 rounded-full px-4 py-2.5 text-xs font-medium shadow-lg backdrop-blur-md transition-all duration-200 md:bottom-6 ${
            toast.type === "error"
              ? "bg-rose-950/95 text-rose-100"
              : "bg-zinc-900/95 text-zinc-50 dark:bg-zinc-100/95 dark:text-zinc-950"
          }`}
        >
          <span className="truncate">{toast.text}</span>
          <div className="flex shrink-0 items-center gap-1.5">
            {toast.undoTxId && (
              <button
                type="button"
                onClick={() => handleUndo(toast.undoTxId!)}
                className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-semibold transition-colors hover:bg-white/25 dark:bg-zinc-900/15 dark:hover:bg-zinc-900/25"
              >
                <RotateCcw className="h-3 w-3" />
                Undo
              </button>
            )}
            {toast.undoOfflineMutationId && (
              <button
                type="button"
                onClick={() => handleUndoOffline(toast.undoOfflineMutationId!)}
                className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-semibold transition-colors hover:bg-white/25 dark:bg-zinc-900/15 dark:hover:bg-zinc-900/25"
              >
                <RotateCcw className="h-3 w-3" />
                Undo
              </button>
            )}
            <button
              type="button"
              aria-label="Dismiss message"
              onClick={() => setToast(null)}
              className="rounded-full p-1 opacity-70 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Slide-Up Liquid Wallet Picker Bottom Sheet */}
      {showWalletSheet && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[1px] sm:items-center sm:p-4"
          onClick={() => setShowWalletSheet(false)}
        >
          <div
            className="w-full max-w-md rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl dark:bg-[#141417]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold">Select Liquid Wallet</h3>
              <button
                type="button"
                onClick={() => setShowWalletSheet(false)}
                className="rounded-full p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
              {liquidWallets.map((w) => {
                const active = w.id === selectedWallet?.id;
                return (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => {
                      setSelectedWalletId(w.id);
                      setShowWalletSheet(false);
                    }}
                    className="flex w-full items-center justify-between py-3 text-left text-sm transition-colors hover:opacity-80"
                  >
                    <div>
                      <p className="font-medium text-zinc-950 dark:text-zinc-50">
                        {w.name}
                      </p>
                      <p className="text-[11px] text-zinc-400">
                        {w.wallet_type.replace("_", " ")}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold tabular-nums text-zinc-700 dark:text-zinc-300">
                        {formatIdr(w.current_balance)}
                      </span>
                      {active && (
                        <Check className="h-4 w-4 text-emerald-500" />
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Slide-Up More Sheet (Note, Category, Envelope) */}
      {showMoreSheet && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[1px] sm:items-center sm:p-4"
          onClick={() => setShowMoreSheet(false)}
        >
          <div
            className="w-full max-w-md space-y-4 rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl dark:bg-[#141417]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Optional Details</h3>
              <button
                type="button"
                onClick={() => setShowMoreSheet(false)}
                className="rounded-full p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3">
              {/* Forgotten-Expense Recovery Date Selector (WIB; disallows future dates) */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  Date (WIB)
                </label>
                <div
                  role="radiogroup"
                  aria-label="Transaction date"
                  className="grid grid-cols-3 gap-1 rounded-xl bg-zinc-100 p-1 text-xs font-medium dark:bg-zinc-900"
                >
                  {(
                    [
                      ["today", "Today"],
                      ["yesterday", "Yesterday"],
                      ["custom", "Pick Date"],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      role="radio"
                      aria-checked={dateMode === key}
                      onClick={() => {
                        setDateMode(key);
                        if (key === "custom" && !customDateWib) {
                          setCustomDateWib(yesterdayWib);
                        }
                      }}
                      className={`rounded-lg py-2 transition-colors duration-100 ${
                        dateMode === key
                          ? "bg-white text-zinc-950 shadow-xs dark:bg-zinc-700 dark:text-zinc-50"
                          : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {dateMode === "custom" && (
                  <input
                    type="date"
                    aria-label="Pick past WIB date"
                    max={todayWib}
                    value={customDateWib || yesterdayWib}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (!val) return;
                      setCustomDateWib(val > todayWib ? todayWib : val);
                    }}
                    className="w-full rounded-xl border border-zinc-200 bg-zinc-100 px-3.5 py-2 text-sm tabular-nums text-zinc-900 outline-none focus:border-zinc-500 focus:bg-white dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:bg-zinc-800"
                  />
                )}

                {isPastDate && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300">
                    Logs on {pastDateLabel} WIB in your calendar without
                    reducing today&apos;s Remaining Today.
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-zinc-500">
                  Note
                </label>
                <input
                  type="text"
                  maxLength={240}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="e.g. Nasi padang, iced latte"
                  className="w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 outline-none focus:border-zinc-500 dark:border-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-zinc-500">
                  Category
                </label>
                <select
                  aria-label="Category"
                  value={selectedCategoryId}
                  onChange={(e) => setSelectedCategoryId(e.target.value)}
                  className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm text-zinc-900 dark:border-zinc-800 dark:bg-[#141417] dark:text-zinc-100"
                >
                  <option value="">Auto / None</option>
                  {data.categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-zinc-500">
                  Charge to Envelope
                </label>
                <select
                  aria-label="Envelope"
                  value={selectedEnvelopeId}
                  onChange={(e) => setSelectedEnvelopeId(e.target.value)}
                  className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm text-zinc-900 dark:border-zinc-800 dark:bg-[#141417] dark:text-zinc-100"
                >
                  <option value="">Daily Safe-to-Spend Pool (default)</option>
                  {activeEnvelopes.map((item) => (
                    <option key={item.envelope.id} value={item.envelope.id}>
                      {item.envelope.name} (left:{" "}
                      {formatIdr(item.remainingAllocation)})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowMoreSheet(false)}
              className="h-11 w-full rounded-2xl bg-zinc-950 text-sm font-semibold text-white dark:bg-zinc-100 dark:text-zinc-950"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
