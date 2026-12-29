"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  History,
  Pencil,
  PiggyBank,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { useBootstrap } from "@/lib/hooks/useBootstrap";
import { formatIdr, parseIdrInput } from "@/lib/finance/idr";
import {
  addDaysToIsoDate,
  formatWibShortDate,
} from "@/lib/finance/timezone";
import { computeBillVariance } from "@/lib/finance/safe-to-spend";
import type { BillInstanceWithTemplate, EnvelopeWithSpend } from "@/types/domain";
import type { SavingsSweepRow } from "@/types/database";

export function PlanClient() {
  const { data, loading, error, reload } = useBootstrap();
  const [feedback, setFeedback] = useState<{
    type: "error" | "success";
    text: string;
  } | null>(null);

  // Add Bill Modal
  const [showAddBill, setShowAddBill] = useState(false);
  const [billName, setBillName] = useState("");
  const [billCeilingInput, setBillCeilingInput] = useState("");
  const [billingDay, setBillingDay] = useState("10");
  const [billScheduleMode, setBillScheduleMode] = useState<"current" | "future">(
    "current"
  );
  const [billStartDate, setBillStartDate] = useState("");
  const [billIsVariable, setBillIsVariable] = useState(true);
  const [billIsAutoDebit, setBillIsAutoDebit] = useState(false);
  const [savingBill, setSavingBill] = useState(false);

  // Pay Bill Modal
  const [payingBill, setPayingBill] = useState<BillInstanceWithTemplate | null>(
    null
  );
  const [payWalletId, setPayWalletId] = useState("");
  const [payActualInput, setPayActualInput] = useState("");
  const [payFeeInput, setPayFeeInput] = useState("0");
  const [payNote, setPayNote] = useState("");
  const [submittingPay, setSubmittingPay] = useState(false);

  // Move Ring-Fenced Sweep Modal
  const [sweepingItem, setSweepingItem] = useState<SavingsSweepRow | null>(
    null
  );
  const [sweepSourceId, setSweepSourceId] = useState("");
  const [sweepVaultId, setSweepVaultId] = useState("");
  const [sweepFeeInput, setSweepFeeInput] = useState("0");
  const [submittingSweep, setSubmittingSweep] = useState(false);

  // Dismiss Ring-Fenced Sweep Modal & Brief Confirmation Toast
  const [dismissingSweep, setDismissingSweep] =
    useState<SavingsSweepRow | null>(null);
  const [submittingDismiss, setSubmittingDismiss] = useState(false);
  const [dismissError, setDismissError] = useState<string | null>(null);
  const [toastText, setToastText] = useState<string | null>(null);
  const [showAllSweepHistory, setShowAllSweepHistory] = useState(false);

  useEffect(() => {
    if (!toastText) return;
    const timer = window.setTimeout(() => setToastText(null), 4500);
    return () => window.clearTimeout(timer);
  }, [toastText]);

  useEffect(() => {
    if (!dismissingSweep) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !submittingDismiss) {
        setDismissingSweep(null);
        setDismissError(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dismissingSweep, submittingDismiss]);

  // Add / Edit Envelope Modal (RESETTING_BUFFER & HARD_CAP)
  const [showEnvModal, setShowEnvModal] = useState(false);
  const [editingEnvId, setEditingEnvId] = useState<string | null>(null);
  const [editingEnvItem, setEditingEnvItem] =
    useState<EnvelopeWithSpend | null>(null);
  const [envName, setEnvName] = useState("");
  const [envType, setEnvType] = useState<"RESETTING_BUFFER" | "HARD_CAP">(
    "RESETTING_BUFFER"
  );
  const [envAllocInput, setEnvAllocInput] = useState("");
  const [savingEnv, setSavingEnv] = useState(false);

  // Delete Envelope Confirmation Modal
  const [deletingEnv, setDeletingEnv] = useState<EnvelopeWithSpend | null>(
    null
  );
  const [submittingDeleteEnv, setSubmittingDeleteEnv] = useState(false);
  const [deleteEnvError, setDeleteEnvError] = useState<string | null>(null);

  // Log Envelope Spend Modal
  const [spendingEnv, setSpendingEnv] = useState<EnvelopeWithSpend | null>(
    null
  );
  const [envSpendWalletId, setEnvSpendWalletId] = useState("");
  const [envSpendAmountInput, setEnvSpendAmountInput] = useState("");
  const [envSpendNote, setEnvSpendNote] = useState("");
  const [savingEnvSpend, setSavingEnvSpend] = useState(false);

  useEffect(() => {
    if (!deletingEnv) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !submittingDeleteEnv) {
        setDeletingEnv(null);
        setDeleteEnvError(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deletingEnv, submittingDeleteEnv]);

  function openAddBillModal() {
    if (!data) return;
    setBillName("");
    setBillCeilingInput("");
    setBillingDay("10");
    setBillScheduleMode("current");
    setBillStartDate(addDaysToIsoDate(data.cycleBounds.cycleEndDate, 1));
    setBillIsVariable(true);
    setBillIsAutoDebit(false);
    setShowAddBill(true);
  }

  function openPayBillModal(item: BillInstanceWithTemplate) {
    if (!data) return;
    const liquid = data.wallets.filter(
      (w) => !w.is_archived && !w.is_savings_vault
    );
    setPayingBill(item);
    setPayWalletId(item.template.default_wallet_id || liquid[0]?.id || "");
    setPayActualInput(String(item.instance.ceiling_amount));
    setPayFeeInput("0");
    setPayNote("");
  }

  function getSweepPaymentWallet(sweep: SavingsSweepRow): {
    walletId: string | null;
    walletName: string;
    hasResolvedName: boolean;
  } {
    if (!data) {
      return {
        walletId: null,
        walletName: "payment wallet",
        hasResolvedName: false,
      };
    }
    const fromBootstrap = data.sweepPaymentWallets?.[sweep.id];
    if (fromBootstrap) {
      return {
        walletId: fromBootstrap.walletId,
        walletName: fromBootstrap.walletName,
        hasResolvedName: true,
      };
    }
    if (sweep.bill_instance_id) {
      const bi = data.billInstances.find(
        (b) => b.instance.id === sweep.bill_instance_id
      );
      if (bi?.instance.paid_transaction_id) {
        const tx = data.recentTransactions.find(
          (t) => t.id === bi.instance.paid_transaction_id
        );
        if (tx) {
          const wallet = data.wallets.find((w) => w.id === tx.wallet_id);
          if (wallet) {
            return {
              walletId: wallet.id,
              walletName: wallet.name,
              hasResolvedName: true,
            };
          }
        }
      }
      if (bi?.template.default_wallet_id) {
        const wallet = data.wallets.find(
          (w) => w.id === bi.template.default_wallet_id
        );
        if (wallet) {
          return {
            walletId: wallet.id,
            walletName: wallet.name,
            hasResolvedName: true,
          };
        }
      }
    }
    return {
      walletId: null,
      walletName: "payment wallet",
      hasResolvedName: false,
    };
  }

  function openSweepModal(sweep: SavingsSweepRow) {
    if (!data) return;
    const liquid = data.wallets.filter(
      (w) => !w.is_archived && !w.is_savings_vault
    );
    const vaults = data.wallets.filter(
      (w) => !w.is_archived && w.is_savings_vault
    );
    const paymentWallet = getSweepPaymentWallet(sweep);
    setSweepingItem(sweep);
    setSweepSourceId(
      paymentWallet.walletId &&
        liquid.some((w) => w.id === paymentWallet.walletId)
        ? paymentWallet.walletId
        : (liquid[0]?.id ?? "")
    );
    setSweepVaultId(
      data.settings.default_savings_vault_id || vaults[0]?.id || ""
    );
    setSweepFeeInput("0");
  }

  function openDismissModal(sweep: SavingsSweepRow) {
    setDismissError(null);
    setDismissingSweep(sweep);
  }

  async function handleConfirmDismissSweep() {
    if (!dismissingSweep) return;
    setDismissError(null);
    setFeedback(null);

    const amountLabel = formatIdr(dismissingSweep.amount);
    const walletInfo = getSweepPaymentWallet(dismissingSweep);

    setSubmittingDismiss(true);
    try {
      const res = await fetch(`/api/sweeps/${dismissingSweep.id}/dismiss`, {
        method: "POST",
      });
      const json = await res.json();
      if (!res.ok) {
        setDismissError(json.error ?? "Unable to dismiss prompt.");
        return;
      }

      setDismissingSweep(null);
      setDismissError(null);
      await reload();
      setToastText(
        `Kept ${amountLabel} in your ${walletInfo.walletName}.`
      );
    } catch {
      setDismissError("Network error dismissing prompt. Please try again.");
    } finally {
      setSubmittingDismiss(false);
    }
  }

  function openCreateEnvelope() {
    setEditingEnvId(null);
    setEditingEnvItem(null);
    setEnvName("");
    setEnvType("RESETTING_BUFFER");
    setEnvAllocInput("");
    setShowEnvModal(true);
  }

  function openEditEnvelope(item: EnvelopeWithSpend) {
    setEditingEnvId(item.envelope.id);
    setEditingEnvItem(item);
    setEnvName(item.envelope.name);
    setEnvType(
      item.envelope.envelope_type === "HARD_CAP"
        ? "HARD_CAP"
        : "RESETTING_BUFFER"
    );
    setEnvAllocInput(String(item.envelope.monthly_allocation));
    setShowEnvModal(true);
  }

  function openDeleteEnvelopeModal(item: EnvelopeWithSpend) {
    setDeleteEnvError(null);
    setDeletingEnv(item);
  }

  async function handleConfirmDeleteEnvelope() {
    if (!deletingEnv) return;
    setDeleteEnvError(null);
    setFeedback(null);

    const targetName = deletingEnv.envelope.name;
    setSubmittingDeleteEnv(true);
    try {
      const res = await fetch(`/api/envelopes/${deletingEnv.envelope.id}`, {
        method: "DELETE",
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok) {
        setDeleteEnvError(json.error ?? "Unable to delete envelope.");
        return;
      }

      setDeletingEnv(null);
      setDeleteEnvError(null);
      await reload();
      setToastText(
        json.mode === "archived"
          ? `Removed "${targetName}" from your active plan.`
          : `Deleted "${targetName}" envelope.`
      );
    } catch {
      setDeleteEnvError("Network error deleting envelope. Please try again.");
    } finally {
      setSubmittingDeleteEnv(false);
    }
  }

  async function handleCreateBill(e: FormEvent) {
    e.preventDefault();
    if (!data) return;
    setFeedback(null);

    const parsedCeiling = parseIdrInput(billCeilingInput);
    if (!parsedCeiling || parsedCeiling <= 0) {
      setFeedback({
        type: "error",
        text: "Ceiling amount must be a positive whole-Rupiah integer.",
      });
      return;
    }

    const dayInt = Number.parseInt(billingDay, 10);
    if (!Number.isSafeInteger(dayInt) || dayInt < 1 || dayInt > 31) {
      setFeedback({ type: "error", text: "Billing day must be 1–31." });
      return;
    }

    const startDate =
      billScheduleMode === "current"
        ? data.cycleBounds.cycleStartDate
        : billStartDate;

    setSavingBill(true);
    try {
      const res = await fetch("/api/bills", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: billName.trim(),
          ceiling_amount: parsedCeiling,
          billing_day: dayInt,
          start_date: startDate,
          is_variable: billIsVariable,
          is_auto_debit: billIsAutoDebit,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setFeedback({ type: "error", text: json.error ?? "Failed to add bill" });
        return;
      }
      setShowAddBill(false);
      setFeedback({
        type: "success",
        text:
          billScheduleMode === "future"
            ? `Scheduled "${json.bill.name}" starting ${startDate} (excluded from current cycle).`
            : `Added "${json.bill.name}" (${formatIdr(parsedCeiling)} ceiling).`,
      });
      await reload();
    } catch {
      setFeedback({ type: "error", text: "Network error creating bill." });
    } finally {
      setSavingBill(false);
    }
  }

  async function handlePayBill(e: FormEvent) {
    e.preventDefault();
    if (!payingBill) return;
    setFeedback(null);

    const parsedActual = parseIdrInput(payActualInput);
    if (!parsedActual || parsedActual <= 0) {
      setFeedback({
        type: "error",
        text: "Actual paid must be a positive whole-Rupiah integer.",
      });
      return;
    }

    const parsedFee = payFeeInput.trim() ? parseIdrInput(payFeeInput) : 0;
    if (parsedFee === null || parsedFee < 0) {
      setFeedback({
        type: "error",
        text: "Fee must be a non-negative whole-Rupiah integer.",
      });
      return;
    }

    if (!payWalletId) {
      setFeedback({ type: "error", text: "Select a liquid wallet." });
      return;
    }

    setSubmittingPay(true);
    try {
      const res = await fetch(`/api/bills/${payingBill.instance.id}/pay`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          wallet_id: payWalletId,
          actual_paid: parsedActual,
          fee_amount: parsedFee,
          note: payNote.trim() || null,
          client_mutation_id: crypto.randomUUID(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setFeedback({ type: "error", text: json.error ?? "Payment failed" });
        return;
      }

      const swept = json.billInstance?.variance_amount ?? 0;
      const sweepStatus = json.sweep?.status;
      setPayingBill(null);
      setFeedback({
        type: "success",
        text:
          swept > 0
            ? `Paid ${payingBill.template.name} (${formatIdr(parsedActual + parsedFee)}). Saved ${formatIdr(swept)} to ${sweepStatus === "TRANSFERRED" ? "Savings Vault" : "Ring-Fenced Savings"}.`
            : `Paid ${payingBill.template.name} (${formatIdr(parsedActual + parsedFee)}).`,
      });
      await reload();
    } catch {
      setFeedback({ type: "error", text: "Network error paying bill." });
    } finally {
      setSubmittingPay(false);
    }
  }

  async function handleConfirmSweep(e: FormEvent) {
    e.preventDefault();
    if (!sweepingItem) return;
    setFeedback(null);

    if (!sweepSourceId || !sweepVaultId) {
      setFeedback({
        type: "error",
        text: "Select both a liquid wallet and an active Savings Vault.",
      });
      return;
    }

    const parsedFee = sweepFeeInput.trim() ? parseIdrInput(sweepFeeInput) : 0;
    if (parsedFee === null || parsedFee < 0) {
      setFeedback({
        type: "error",
        text: "Transfer fee must be a non-negative whole-Rupiah integer.",
      });
      return;
    }

    setSubmittingSweep(true);
    try {
      const res = await fetch(`/api/sweeps/${sweepingItem.id}/transfer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source_wallet_id: sweepSourceId,
          vault_wallet_id: sweepVaultId,
          transfer_fee: parsedFee,
          client_mutation_id: crypto.randomUUID(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setFeedback({
          type: "error",
          text: json.error ?? "Sweep transfer failed",
        });
        return;
      }
      setSweepingItem(null);
      setFeedback({
        type: "success",
        text: `Moved ${formatIdr(sweepingItem.amount)} to Savings Vault.`,
      });
      await reload();
    } catch {
      setFeedback({ type: "error", text: "Network error moving sweep." });
    } finally {
      setSubmittingSweep(false);
    }
  }

  async function handleSaveEnvelope(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);

    const parsedAlloc = parseIdrInput(envAllocInput);
    if (!parsedAlloc || parsedAlloc <= 0) {
      setFeedback({
        type: "error",
        text: "Monthly allocation must be a positive whole-Rupiah integer.",
      });
      return;
    }

    setSavingEnv(true);
    try {
      const res = await fetch("/api/envelopes", {
        method: editingEnvId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          editingEnvId
            ? {
                id: editingEnvId,
                name: envName.trim(),
                envelope_type: envType,
                monthly_allocation: parsedAlloc,
              }
            : {
                name: envName.trim(),
                envelope_type: envType,
                monthly_allocation: parsedAlloc,
              }
        ),
      });
      const json = await res.json();
      if (!res.ok) {
        setFeedback({
          type: "error",
          text: json.error ?? "Failed to save envelope",
        });
        return;
      }
      setShowEnvModal(false);
      setFeedback({
        type: "success",
        text: `${editingEnvId ? "Updated" : "Added"} envelope "${json.envelope.name}".`,
      });
      await reload();
    } catch {
      setFeedback({ type: "error", text: "Network error saving envelope." });
    } finally {
      setSavingEnv(false);
    }
  }

  async function handleLogEnvelopeSpend(e: FormEvent) {
    e.preventDefault();
    if (!spendingEnv || !data) return;
    setFeedback(null);

    const parsedAmount = parseIdrInput(envSpendAmountInput);
    if (!parsedAmount || parsedAmount <= 0) {
      setFeedback({
        type: "error",
        text: "Enter a valid positive whole-Rupiah amount.",
      });
      return;
    }

    const liquid = data.wallets.filter(
      (w) => !w.is_archived && !w.is_savings_vault
    );
    const chosenWallet = envSpendWalletId || liquid[0]?.id;
    if (!chosenWallet) {
      setFeedback({ type: "error", text: "Create a liquid wallet first." });
      return;
    }

    setSavingEnvSpend(true);
    try {
      const res = await fetch("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "EXPENSE",
          wallet_id: chosenWallet,
          amount: parsedAmount,
          fee_amount: 0,
          spend_layer:
            spendingEnv.envelope.envelope_type === "HARD_CAP"
              ? "CONVENIENCE_LEAK"
              : "BASE_NEED",
          envelope_id: spendingEnv.envelope.id,
          note: envSpendNote.trim() || spendingEnv.envelope.name,
          client_mutation_id: crypto.randomUUID(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setFeedback({
          type: "error",
          text: json.error ?? "Failed to log envelope spend",
        });
        return;
      }
      setSpendingEnv(null);
      setEnvSpendAmountInput("");
      setEnvSpendNote("");
      setFeedback({
        type: "success",
        text: `Logged ${formatIdr(parsedAmount)} to "${spendingEnv.envelope.name}" (isolated from daily meter).`,
      });
      await reload();
    } catch {
      setFeedback({ type: "error", text: "Network error logging spend." });
    } finally {
      setSavingEnvSpend(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-5 pt-2">
        <div className="h-24 animate-pulse rounded-3xl bg-zinc-200/60 dark:bg-zinc-900/70" />
        <div className="h-52 animate-pulse rounded-3xl bg-zinc-200/50 dark:bg-zinc-900/60" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-2xl bg-rose-50 p-5 text-xs text-rose-700 dark:bg-rose-950/30 dark:text-rose-300">
        {error ?? "Unable to load plan."}
      </div>
    );
  }

  const liquidWallets = data.wallets.filter(
    (w) => !w.is_archived && !w.is_savings_vault
  );
  const savingsVaults = data.wallets.filter(
    (w) => !w.is_archived && w.is_savings_vault
  );
  const phase3Envelopes = data.envelopes.filter(
    (e) =>
      e.envelope.envelope_type === "RESETTING_BUFFER" ||
      e.envelope.envelope_type === "HARD_CAP"
  );

  const unpaidBillsTotal = data.billInstances
    .filter((b) => b.instance.status === "UPCOMING")
    .reduce((acc, b) => acc + b.instance.ceiling_amount, 0);
  const remainingEnvelopesTotal = phase3Envelopes.reduce(
    (acc, e) => acc + e.remainingAllocation,
    0
  );
  const sweepHistory = data.sweepHistory ?? [];
  const visibleSweepHistory = showAllSweepHistory
    ? sweepHistory
    : sweepHistory.slice(0, 5);

  const payActualParsed = parseIdrInput(payActualInput);
  const payFeeParsed = payFeeInput.trim() ? parseIdrInput(payFeeInput) : 0;
  const liveVariancePreview =
    payingBill &&
    payActualParsed !== null &&
    payActualParsed > 0 &&
    payFeeParsed !== null &&
    payFeeParsed >= 0
      ? computeBillVariance(
          payingBill.instance.ceiling_amount,
          payActualParsed,
          payFeeParsed
        )
      : null;

  const envSpendParsed = parseIdrInput(envSpendAmountInput);
  const projectedEnvOverCap =
    spendingEnv && envSpendParsed && envSpendParsed > 0
      ? spendingEnv.spentInCycle +
        envSpendParsed -
        spendingEnv.envelope.monthly_allocation
      : 0;

  return (
    <div className="space-y-7 pt-2 md:pt-0">
      {/* ONE HERO: Total Reserved for This Cycle + Clean Actions */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500">
            Monthly Plan · {data.cycleBounds.cycleStartDate} →{" "}
            {data.cycleBounds.cycleEndDate}
          </p>
          <h1 className="mt-1 text-[34px] leading-none font-semibold tracking-[-0.03em] tabular-nums text-zinc-950 sm:text-[40px] dark:text-zinc-50">
            {formatIdr(unpaidBillsTotal + remainingEnvelopesTotal)}
          </h1>
          <p className="mt-1.5 text-xs tabular-nums text-zinc-400 dark:text-zinc-500">
            {formatIdr(unpaidBillsTotal)} unpaid bills ·{" "}
            {formatIdr(remainingEnvelopesTotal)} envelopes remaining
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={openCreateEnvelope}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-3.5 text-xs font-medium text-zinc-700 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-colors duration-150 hover:text-zinc-950 dark:bg-[#16161a] dark:text-zinc-300 dark:hover:text-white"
          >
            <Plus className="h-3.5 w-3.5" />
            Envelope
          </button>
          <button
            type="button"
            onClick={openAddBillModal}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-zinc-950 px-4 text-xs font-semibold text-white transition-colors duration-150 hover:bg-zinc-800 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
          >
            <Plus className="h-3.5 w-3.5" />
            Bill
          </button>
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.type === "error" ? "alert" : "status"}
          className={`rounded-2xl px-4 py-3 text-xs font-medium ${
            feedback.type === "error"
              ? "bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300"
              : "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Calm Ring-Fenced Savings Sweep Callout */}
      {data.ringfencedSweeps.length > 0 && (
        <section className="rounded-3xl bg-emerald-500/10 p-5 dark:bg-emerald-500/10">
          <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-300">
            <PiggyBank className="h-4 w-4 shrink-0" />
            <p className="text-xs font-semibold">
              Ring-Fenced Bill Savings:{" "}
              <span className="tabular-nums">
                {formatIdr(data.netWorth.ringfencedSavingsTotal)}
              </span>
            </p>
          </div>
          <p className="mt-1 text-[11px] text-emerald-800/75 dark:text-emerald-300/75">
            Locked out of Daily Safe-to-Spend until moved to your Savings Vault.
          </p>

          <div className="mt-3 space-y-2">
            {data.ringfencedSweeps.map((sweep) => {
              const paymentWallet = getSweepPaymentWallet(sweep);
              return (
                <div
                  key={sweep.id}
                  className="flex items-center justify-between gap-2.5 rounded-2xl bg-white/90 px-4 py-2.5 text-xs dark:bg-[#121215]"
                >
                  <div className="min-w-0">
                    <span className="block font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatIdr(sweep.amount)}
                    </span>
                    {paymentWallet.hasResolvedName && (
                      <span className="block truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                        In {paymentWallet.walletName}
                      </span>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openSweepModal(sweep)}
                      className="h-10 rounded-full bg-emerald-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 md:h-9"
                    >
                      Move to Vault
                    </button>
                    <button
                      type="button"
                      onClick={() => openDismissModal(sweep)}
                      aria-label="Dismiss vault transfer"
                      title="Dismiss vault transfer"
                      className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-zinc-200/80 bg-zinc-100/90 text-zinc-500 transition-colors hover:bg-zinc-200 hover:text-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 md:h-9 md:w-9 dark:border-zinc-700/80 dark:bg-zinc-800/90 dark:text-zinc-300 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Current-Cycle Ceiling Bills — Clean Hairline List */}
      <section className="space-y-2.5">
        <p className="px-1 text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500">
          Ceiling Bills ({data.billInstances.length})
        </p>

        <div className="rounded-3xl bg-white px-5 py-2 shadow-[0_1px_3px_rgba(0,0,0,0.03)] dark:bg-[#121215]">
          {data.billInstances.length === 0 ? (
            <p className="py-7 text-center text-xs text-zinc-400">
              No bills due this cycle yet.
            </p>
          ) : (
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
              {data.billInstances.map((item) => {
                const { instance, template } = item;
                const isPaid = instance.status === "PAID";
                return (
                  <li
                    key={instance.id}
                    className="flex items-center justify-between gap-4 py-4"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="truncate text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                          {template.name}
                        </p>
                        {isPaid && (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                        )}
                      </div>
                      <p className="mt-0.5 text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">
                        Due {instance.due_date} · Ceiling{" "}
                        {formatIdr(instance.ceiling_amount)}
                        {isPaid && instance.actual_paid !== null && (
                          <>
                            {" "}
                            · Paid {formatIdr(instance.actual_paid)}
                            {instance.variance_amount > 0 && (
                              <span className="font-medium text-emerald-600 dark:text-emerald-400">
                                {" "}
                                · Swept {formatIdr(instance.variance_amount)}
                              </span>
                            )}
                          </>
                        )}
                      </p>
                    </div>

                    <div className="shrink-0">
                      {isPaid ? (
                        <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                          Settled
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => openPayBillModal(item)}
                          className="h-8 rounded-full bg-zinc-950 px-3.5 text-xs font-semibold text-white transition-colors duration-150 hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
                        >
                          Pay Bill
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      {/* Monthly Envelopes (RESETTING_BUFFER & HARD_CAP) — Clean Hairline List */}
      <section className="space-y-2.5">
        <p className="px-1 text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500">
          Envelopes ({phase3Envelopes.length})
        </p>

        <div className="rounded-3xl bg-white px-5 py-2 shadow-[0_1px_3px_rgba(0,0,0,0.03)] dark:bg-[#121215]">
          {phase3Envelopes.length === 0 ? (
            <p className="py-7 text-center text-xs text-zinc-400">
              No envelopes yet. Add a Resetting Buffer or Hard Monthly Cap.
            </p>
          ) : (
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
              {phase3Envelopes.map((item) => {
                const {
                  envelope,
                  spentInCycle,
                  remainingAllocation,
                  isOverCap,
                } = item;
                const pct = Math.min(
                  100,
                  Math.round((spentInCycle / envelope.monthly_allocation) * 100)
                );
                const overage = Math.max(
                  0,
                  spentInCycle - envelope.monthly_allocation
                );

                return (
                  <li key={envelope.id} className="space-y-2.5 py-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                            {envelope.name}
                          </p>
                          <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
                            {envelope.envelope_type === "HARD_CAP"
                              ? "Hard Cap"
                              : "Buffer"}
                          </span>
                          {isOverCap && (
                            <span
                              role="alert"
                              className="rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold tabular-nums text-rose-600 dark:text-rose-400"
                            >
                              Over cap by {formatIdr(overage)}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs tabular-nums text-zinc-400 dark:text-zinc-500">
                          <strong className="font-semibold text-zinc-800 dark:text-zinc-200">
                            {formatIdr(remainingAllocation)}
                          </strong>{" "}
                          left of {formatIdr(envelope.monthly_allocation)} ·
                          Spent {formatIdr(spentInCycle)}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setSpendingEnv(item);
                            setEnvSpendWalletId(liquidWallets[0]?.id ?? "");
                            setEnvSpendAmountInput("");
                            setEnvSpendNote("");
                          }}
                          className="h-8 rounded-full bg-zinc-100 px-3 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-200 hover:text-zinc-950 dark:bg-zinc-800/80 dark:text-zinc-300 dark:hover:bg-zinc-700"
                        >
                          Spend
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditEnvelope(item)}
                          aria-label={`Edit ${envelope.name}`}
                          className="rounded-full p-1.5 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openDeleteEnvelopeModal(item)}
                          aria-label="Delete envelope"
                          title={`Delete ${envelope.name}`}
                          className="rounded-full p-1.5 text-zinc-400 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          isOverCap
                            ? "bg-rose-500"
                            : pct >= 85
                              ? "bg-amber-500"
                              : "bg-sky-500"
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      {/* Upcoming Future Schedule — Quiet Muted Section Below */}
      {data.scheduledFutureBills.length > 0 && (
        <section className="space-y-2 pt-1">
          <div className="flex items-center gap-1.5 px-1 text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500">
            <CalendarClock className="h-3.5 w-3.5" />
            <span>
              Upcoming Future Schedule · Excluded from current Free Pool
            </span>
          </div>

          <div className="divide-y divide-zinc-200/60 rounded-2xl bg-zinc-100/70 px-5 dark:divide-zinc-800/60 dark:bg-zinc-900/40">
            {data.scheduledFutureBills.map((bill) => (
              <div
                key={bill.id}
                className="flex items-center justify-between py-3 text-xs"
              >
                <div>
                  <p className="font-medium text-zinc-700 dark:text-zinc-300">
                    {bill.name}
                  </p>
                  <p className="text-[11px] text-zinc-400">
                    Starts {bill.start_date} · Day {bill.billing_day}
                  </p>
                </div>
                <span className="font-semibold tabular-nums text-zinc-600 dark:text-zinc-300">
                  {formatIdr(bill.ceiling_amount)}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Brief Saved Money History — Quiet Muted Section at Bottom (No Vault Balances) */}
      {sweepHistory.length > 0 && (
        <section aria-label="Saved Money History" className="space-y-2 pt-1">
          <div className="flex items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500">
              <History className="h-3.5 w-3.5" />
              <span>Saved Money History</span>
            </div>
            {sweepHistory.length > 5 && (
              <button
                type="button"
                onClick={() => setShowAllSweepHistory((prev) => !prev)}
                className="text-[11px] font-medium text-zinc-500 transition-colors hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200"
              >
                {showAllSweepHistory
                  ? "Show less"
                  : `Show all (${sweepHistory.length})`}
              </button>
            )}
          </div>

          <div className="divide-y divide-zinc-200/60 rounded-2xl bg-zinc-100/70 px-5 dark:divide-zinc-800/60 dark:bg-zinc-900/40">
            {visibleSweepHistory.map((item) => {
              const sourceSublabel =
                item.sourceKind === "ENVELOPE"
                  ? "Envelope surplus"
                  : "Saved from bill ceiling";
              const statusLabel =
                item.status === "TRANSFERRED"
                  ? "Moved to Vault"
                  : item.status === "DISMISSED"
                    ? item.paymentWalletName
                      ? `Kept in ${item.paymentWalletName}`
                      : "Kept in Wallet"
                    : "Pending";
              const statusClassName =
                item.status === "TRANSFERRED"
                  ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                  : item.status === "DISMISSED"
                    ? "bg-zinc-200/80 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
                    : "bg-amber-500/15 text-amber-700 dark:text-amber-300";

              return (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-3 py-3 text-xs"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium text-zinc-800 dark:text-zinc-200">
                      {item.sourceName}
                    </p>
                    <p className="mt-0.5 truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                      {formatWibShortDate(item.eventAt)} · {sourceSublabel}
                    </p>
                  </div>

                  <div className="flex shrink-0 flex-col items-end gap-1 text-right">
                    <span className="font-semibold tabular-nums text-zinc-800 dark:text-zinc-100">
                      {formatIdr(item.amount)}
                    </span>
                    <span
                      className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-medium ${statusClassName}`}
                    >
                      {statusLabel}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Add Recurring Bill Modal */}
      {showAddBill && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[1px] sm:items-center sm:p-4"
          onClick={() => setShowAddBill(false)}
        >
          <div
            className="w-full max-w-md rounded-t-3xl bg-white p-6 shadow-2xl sm:rounded-3xl dark:bg-[#141417]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">Add Recurring Bill</h3>
              <button
                type="button"
                onClick={() => setShowAddBill(false)}
                className="rounded-full p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateBill} className="mt-4 space-y-3.5">
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-500">
                  Bill Name
                </label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={billName}
                  onChange={(e) => setBillName(e.target.value)}
                  placeholder="e.g. PLN Electricity, Gym Membership"
                  className="w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 dark:border-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-zinc-500">
                    Ceiling (IDR)
                  </label>
                  <input
                    type="text"
                    required
                    value={billCeilingInput}
                    onChange={(e) => setBillCeilingInput(e.target.value)}
                    placeholder="e.g. 300k"
                    className="w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 py-2.5 text-sm tabular-nums text-zinc-900 placeholder:text-zinc-400 dark:border-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-zinc-500">
                    Billing Day (1–31)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    required
                    value={billingDay}
                    onChange={(e) => setBillingDay(e.target.value)}
                    className="w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 py-2.5 text-sm tabular-nums text-zinc-900 placeholder:text-zinc-400 dark:border-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500"
                  />
                </div>
              </div>

              <div className="space-y-2 rounded-2xl bg-zinc-50 p-3.5 text-xs dark:bg-zinc-900/70">
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="billScheduleMode"
                    checked={billScheduleMode === "current"}
                    onChange={() => setBillScheduleMode("current")}
                  />
                  <span>
                    Active this cycle ({data.cycleBounds.cycleStartDate})
                  </span>
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="billScheduleMode"
                    checked={billScheduleMode === "future"}
                    onChange={() => setBillScheduleMode("future")}
                  />
                  <span>Schedule for future date</span>
                </label>
                {billScheduleMode === "future" && (
                  <input
                    type="date"
                    required
                    value={billStartDate}
                    onChange={(e) => setBillStartDate(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-zinc-200 bg-white px-3 py-1.5 text-xs text-zinc-900 dark:border-zinc-800 dark:bg-[#141417] dark:text-zinc-100"
                  />
                )}
              </div>

              <div className="flex flex-col gap-2 text-xs text-zinc-600 dark:text-zinc-300">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={billIsVariable}
                    onChange={(e) => setBillIsVariable(e.target.checked)}
                  />
                  <span>Variable ceiling bill (sweep unused variance)</span>
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={billIsAutoDebit}
                    onChange={(e) => setBillIsAutoDebit(e.target.checked)}
                  />
                  <span>Auto-debit (e.g., bank admin fee)</span>
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddBill(false)}
                  className="h-10 rounded-full px-4 text-xs font-medium text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingBill}
                  className="h-10 rounded-full bg-zinc-950 px-5 text-xs font-semibold text-white disabled:opacity-50 dark:bg-zinc-50 dark:text-zinc-950"
                >
                  {savingBill ? "Saving..." : "Save Bill"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Pay Bill Modal */}
      {payingBill && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[1px] sm:items-center sm:p-4"
          onClick={() => setPayingBill(null)}
        >
          <div
            className="w-full max-w-md rounded-t-3xl bg-white p-6 shadow-2xl sm:rounded-3xl dark:bg-[#141417]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold">
                  Pay {payingBill.template.name}
                </h3>
                <p className="text-xs text-zinc-400">
                  Ceiling:{" "}
                  <strong className="tabular-nums text-zinc-700 dark:text-zinc-300">
                    {formatIdr(payingBill.instance.ceiling_amount)}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPayingBill(null)}
                className="rounded-full p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handlePayBill} className="mt-4 space-y-3.5">
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-500">
                  Pay From
                </label>
                <select
                  value={payWalletId}
                  onChange={(e) => setPayWalletId(e.target.value)}
                  className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-xs text-zinc-900 dark:border-zinc-800 dark:bg-[#141417] dark:text-zinc-100"
                >
                  {liquidWallets.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({formatIdr(w.current_balance)})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-zinc-500">
                    Actual Paid (IDR)
                  </label>
                  <input
                    type="text"
                    required
                    value={payActualInput}
                    onChange={(e) => setPayActualInput(e.target.value)}
                    className="w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 py-2.5 text-sm tabular-nums text-zinc-900 placeholder:text-zinc-400 dark:border-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-zinc-500">
                    Admin Fee (opt)
                  </label>
                  <input
                    type="text"
                    value={payFeeInput}
                    onChange={(e) => setPayFeeInput(e.target.value)}
                    placeholder="0"
                    className="w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 py-2.5 text-sm tabular-nums text-zinc-900 placeholder:text-zinc-400 dark:border-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500"
                  />
                </div>
              </div>

              {liveVariancePreview && (
                <div className="space-y-1 rounded-2xl bg-zinc-50 p-3.5 text-xs dark:bg-zinc-900/70">
                  <div className="flex justify-between text-zinc-500">
                    <span>Total Deduction</span>
                    <strong className="tabular-nums text-zinc-900 dark:text-zinc-100">
                      {formatIdr(liveVariancePreview.totalOutflow)}
                    </strong>
                  </div>
                  {liveVariancePreview.varianceAmount > 0 ? (
                    <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
                      <span>Savings Variance Sweep</span>
                      <strong className="tabular-nums">
                        +{formatIdr(liveVariancePreview.varianceAmount)}
                      </strong>
                    </div>
                  ) : liveVariancePreview.overageAmount > 0 ? (
                    <div className="flex justify-between text-amber-600 dark:text-amber-400">
                      <span>Over Ceiling</span>
                      <strong className="tabular-nums">
                        +{formatIdr(liveVariancePreview.overageAmount)}
                      </strong>
                    </div>
                  ) : null}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPayingBill(null)}
                  className="h-10 rounded-full px-4 text-xs font-medium text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingPay || liquidWallets.length === 0}
                  className="h-10 rounded-full bg-zinc-950 px-5 text-xs font-semibold text-white disabled:opacity-50 dark:bg-zinc-50 dark:text-zinc-950"
                >
                  {submittingPay ? "Paying..." : "Confirm Payment"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Dismiss Ring-Fenced Sweep Confirmation Modal */}
      {dismissingSweep &&
        (() => {
          const paymentWallet = getSweepPaymentWallet(dismissingSweep);
          const amountFormatted = formatIdr(dismissingSweep.amount);
          const confirmLabel = paymentWallet.hasResolvedName
            ? `Keep in ${paymentWallet.walletName}`
            : "Keep in Wallet";

          return (
            <div
              className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 backdrop-blur-[1px] sm:items-center sm:p-4"
              onClick={() => {
                if (!submittingDismiss) {
                  setDismissingSweep(null);
                  setDismissError(null);
                }
              }}
            >
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="dismiss-sweep-title"
                aria-describedby="dismiss-sweep-desc"
                className="w-full max-w-md rounded-t-3xl border border-zinc-200/70 bg-white p-6 shadow-2xl sm:rounded-3xl dark:border-zinc-800 dark:bg-[#141417]"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-start justify-between gap-3">
                  <h3
                    id="dismiss-sweep-title"
                    className="text-base font-semibold tracking-tight text-zinc-950 dark:text-zinc-50"
                  >
                    Keep{" "}
                    <span className="tabular-nums">{amountFormatted}</span> in
                    your {paymentWallet.walletName}?
                  </h3>
                  <button
                    type="button"
                    disabled={submittingDismiss}
                    onClick={() => {
                      setDismissingSweep(null);
                      setDismissError(null);
                    }}
                    aria-label="Close dialog"
                    className="rounded-full p-1 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-50 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <p
                  id="dismiss-sweep-desc"
                  className="mt-2.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-300"
                >
                  Dismissing removes this Move to Vault prompt. Your{" "}
                  <span className="font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                    {amountFormatted}
                  </span>{" "}
                  stays untouched in your {paymentWallet.walletName} balance.
                </p>

                {dismissError && (
                  <p
                    role="alert"
                    className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:bg-rose-950/40 dark:text-rose-300"
                  >
                    {dismissError}
                  </p>
                )}

                <div className="mt-6 flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    disabled={submittingDismiss}
                    onClick={() => {
                      setDismissingSweep(null);
                      setDismissError(null);
                    }}
                    className="h-10 rounded-full px-4 text-xs font-medium text-zinc-600 transition-colors hover:bg-zinc-100 disabled:opacity-50 dark:text-zinc-300 dark:hover:bg-zinc-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={submittingDismiss}
                    onClick={handleConfirmDismissSweep}
                    className="h-10 rounded-full bg-zinc-950 px-5 text-xs font-semibold text-white transition-colors hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
                  >
                    {submittingDismiss ? "Dismissing..." : confirmLabel}
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

      {/* Brief Confirmation Toast */}
      {toastText && (
        <div
          role="status"
          className="fixed bottom-[72px] left-1/2 z-40 flex w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 items-center justify-between gap-2.5 rounded-full bg-zinc-900/95 px-4 py-2.5 text-xs font-medium text-zinc-50 shadow-lg backdrop-blur-md transition-all duration-200 md:bottom-6 dark:bg-zinc-100/95 dark:text-zinc-950"
        >
          <span className="truncate">{toastText}</span>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => setToastText(null)}
            className="shrink-0 rounded-full p-1 opacity-70 transition-opacity hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Move Sweep to Vault Modal */}
      {sweepingItem && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[1px] sm:items-center sm:p-4"
          onClick={() => setSweepingItem(null)}
        >
          <div
            className="w-full max-w-md rounded-t-3xl bg-white p-6 shadow-2xl sm:rounded-3xl dark:bg-[#141417]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">
                Move {formatIdr(sweepingItem.amount)} to Vault
              </h3>
              <button
                type="button"
                onClick={() => setSweepingItem(null)}
                className="rounded-full p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {savingsVaults.length === 0 ? (
              <p className="mt-4 text-xs text-amber-600 dark:text-amber-300">
                Create an active Savings Vault on Wallets first.
              </p>
            ) : (
              <form onSubmit={handleConfirmSweep} className="mt-4 space-y-3.5">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-zinc-500">
                    From Liquid Wallet
                  </label>
                  <select
                    value={sweepSourceId}
                    onChange={(e) => setSweepSourceId(e.target.value)}
                    className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-xs text-zinc-900 dark:border-zinc-800 dark:bg-[#141417] dark:text-zinc-100"
                  >
                    {liquidWallets.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} ({formatIdr(w.current_balance)})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-zinc-500">
                    To Savings Vault
                  </label>
                  <select
                    value={sweepVaultId}
                    onChange={(e) => setSweepVaultId(e.target.value)}
                    className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-xs text-zinc-900 dark:border-zinc-800 dark:bg-[#141417] dark:text-zinc-100"
                  >
                    {savingsVaults.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name} ({formatIdr(v.current_balance)})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-zinc-500">
                    Transfer Fee (opt)
                  </label>
                  <input
                    type="text"
                    value={sweepFeeInput}
                    onChange={(e) => setSweepFeeInput(e.target.value)}
                    placeholder="0"
                    className="w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 py-2.5 text-sm tabular-nums text-zinc-900 placeholder:text-zinc-400 dark:border-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setSweepingItem(null)}
                    className="h-10 rounded-full px-4 text-xs font-medium text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submittingSweep}
                    className="h-10 rounded-full bg-emerald-600 px-5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    {submittingSweep ? "Moving..." : "Confirm Move"}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Add / Edit Envelope Modal */}
      {showEnvModal && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[1px] sm:items-center sm:p-4"
          onClick={() => setShowEnvModal(false)}
        >
          <div
            className="w-full max-w-md rounded-t-3xl bg-white p-6 shadow-2xl sm:rounded-3xl dark:bg-[#141417]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">
                {editingEnvId ? "Edit Envelope" : "Add Envelope"}
              </h3>
              <button
                type="button"
                onClick={() => setShowEnvModal(false)}
                className="rounded-full p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEnvelope} className="mt-4 space-y-3.5">
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-500">
                  Name
                </label>
                <input
                  type="text"
                  required
                  maxLength={60}
                  value={envName}
                  onChange={(e) => setEnvName(e.target.value)}
                  placeholder="e.g. Water & Toiletries, Hangouts"
                  className="w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 dark:border-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-500">Type</label>
                <select
                  value={envType}
                  onChange={(e) =>
                    setEnvType(
                      e.target.value as "RESETTING_BUFFER" | "HARD_CAP"
                    )
                  }
                  className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm text-zinc-900 dark:border-zinc-800 dark:bg-[#141417] dark:text-zinc-100"
                >
                  <option value="RESETTING_BUFFER">
                    Resetting Monthly Buffer
                  </option>
                  <option value="HARD_CAP">Standalone Hard Monthly Cap</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-500">
                  Monthly Allocation (IDR)
                </label>
                <input
                  type="text"
                  required
                  value={envAllocInput}
                  onChange={(e) => setEnvAllocInput(e.target.value)}
                  placeholder="e.g. 300k"
                  className="w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 py-2.5 text-sm tabular-nums text-zinc-900 placeholder:text-zinc-400 dark:border-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                {editingEnvItem ? (
                  <button
                    type="button"
                    onClick={() => {
                      const item = editingEnvItem;
                      setShowEnvModal(false);
                      openDeleteEnvelopeModal(item);
                    }}
                    className="inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-rose-600 transition-colors hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete Envelope
                  </button>
                ) : (
                  <span />
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowEnvModal(false)}
                    className="h-10 rounded-full px-4 text-xs font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingEnv}
                    className="h-10 rounded-full bg-zinc-950 px-5 text-xs font-semibold text-white disabled:opacity-50 dark:bg-zinc-50 dark:text-zinc-950"
                  >
                    {savingEnv ? "Saving..." : "Save"}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Envelope Confirmation Modal */}
      {deletingEnv &&
        (() => {
          const hasSpend = deletingEnv.spentInCycle > 0;
          const envTitle = deletingEnv.envelope.name;

          return (
            <div
              className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 backdrop-blur-[1px] sm:items-center sm:p-4"
              onClick={() => {
                if (!submittingDeleteEnv) {
                  setDeletingEnv(null);
                  setDeleteEnvError(null);
                }
              }}
            >
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="delete-envelope-title"
                aria-describedby="delete-envelope-desc"
                className="w-full max-w-md rounded-t-3xl border border-zinc-200/70 bg-white p-6 shadow-2xl sm:rounded-3xl dark:border-zinc-800 dark:bg-[#141417]"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-start justify-between gap-3">
                  <h3
                    id="delete-envelope-title"
                    className="text-base font-semibold tracking-tight text-zinc-950 dark:text-zinc-50"
                  >
                    {hasSpend
                      ? `Remove ${envTitle} from your active plan?`
                      : `Delete ${envTitle} envelope?`}
                  </h3>
                  <button
                    type="button"
                    disabled={submittingDeleteEnv}
                    onClick={() => {
                      setDeletingEnv(null);
                      setDeleteEnvError(null);
                    }}
                    aria-label="Close dialog"
                    className="rounded-full p-1 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-50 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <p
                  id="delete-envelope-desc"
                  className="mt-2.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-300"
                >
                  {hasSpend ? (
                    <>
                      Its{" "}
                      <span className="font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                        {formatIdr(deletingEnv.remainingAllocation)}
                      </span>{" "}
                      remaining reservation will be cleared, while your{" "}
                      <span className="font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                        {formatIdr(deletingEnv.spentInCycle)}
                      </span>{" "}
                      past spending stays safely in Activity and wallet balances
                      won&apos;t change.
                    </>
                  ) : (
                    <>Your wallet balances won&apos;t change.</>
                  )}
                </p>

                {deleteEnvError && (
                  <p
                    role="alert"
                    className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:bg-rose-950/40 dark:text-rose-300"
                  >
                    {deleteEnvError}
                  </p>
                )}

                <div className="mt-6 flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    disabled={submittingDeleteEnv}
                    onClick={() => {
                      setDeletingEnv(null);
                      setDeleteEnvError(null);
                    }}
                    className="h-10 rounded-full px-4 text-xs font-medium text-zinc-600 transition-colors hover:bg-zinc-100 disabled:opacity-50 dark:text-zinc-300 dark:hover:bg-zinc-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={submittingDeleteEnv}
                    onClick={handleConfirmDeleteEnvelope}
                    className="h-10 rounded-full bg-rose-600 px-5 text-xs font-semibold text-white transition-colors hover:bg-rose-700 disabled:opacity-50 dark:bg-rose-600 dark:hover:bg-rose-500"
                  >
                    {submittingDeleteEnv
                      ? "Removing..."
                      : hasSpend
                        ? "Remove Envelope"
                        : "Delete Envelope"}
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

      {/* Log Envelope Spend Modal */}
      {spendingEnv && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[1px] sm:items-center sm:p-4"
          onClick={() => setSpendingEnv(null)}
        >
          <div
            className="w-full max-w-md rounded-t-3xl bg-white p-6 shadow-2xl sm:rounded-3xl dark:bg-[#141417]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold">
                  Spend · {spendingEnv.envelope.name}
                </h3>
                <p className="text-xs text-zinc-400">
                  Left: {formatIdr(spendingEnv.remainingAllocation)} · Isolated
                  from daily meter
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSpendingEnv(null)}
                className="rounded-full p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleLogEnvelopeSpend} className="mt-4 space-y-3.5">
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-500">
                  Liquid Wallet
                </label>
                <select
                  value={envSpendWalletId}
                  onChange={(e) => setEnvSpendWalletId(e.target.value)}
                  className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-xs text-zinc-900 dark:border-zinc-800 dark:bg-[#141417] dark:text-zinc-100"
                >
                  {liquidWallets.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({formatIdr(w.current_balance)})
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-500">
                  Amount (IDR)
                </label>
                <input
                  type="text"
                  required
                  value={envSpendAmountInput}
                  onChange={(e) => setEnvSpendAmountInput(e.target.value)}
                  placeholder="e.g. 80k"
                  className="w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 py-2.5 text-sm tabular-nums text-zinc-900 placeholder:text-zinc-400 dark:border-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500"
                />
              </div>

              {projectedEnvOverCap > 0 && (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-2xl bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
                >
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>
                    Exceeds cap by{" "}
                    <strong className="tabular-nums">
                      {formatIdr(projectedEnvOverCap)}
                    </strong>{" "}
                    — excess reduces next-day Free Pool.
                  </span>
                </div>
              )}

              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-500">
                  Note (optional)
                </label>
                <input
                  type="text"
                  maxLength={240}
                  value={envSpendNote}
                  onChange={(e) => setEnvSpendNote(e.target.value)}
                  placeholder="e.g. Galon + soap"
                  className="w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 py-2 text-xs text-zinc-900 placeholder:text-zinc-400 dark:border-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSpendingEnv(null)}
                  className="h-10 rounded-full px-4 text-xs font-medium text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEnvSpend || liquidWallets.length === 0}
                  className="h-10 rounded-full bg-zinc-950 px-5 text-xs font-semibold text-white disabled:opacity-50 dark:bg-zinc-50 dark:text-zinc-950"
                >
                  {savingEnvSpend ? "Saving..." : "Log Spend"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
