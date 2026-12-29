"use client";

import { useMemo, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Archive,
  ArrowLeftRight,
  Banknote,
  Building2,
  EyeOff,
  Plus,
  RotateCcw,
  Scale,
  Smartphone,
  Star,
  X,
} from "lucide-react";
import { useBootstrap } from "@/lib/hooks/useBootstrap";
import { formatIdr, parseIdrInput } from "@/lib/finance/idr";
import { QuickSyncModal } from "./QuickSyncModal";
import type { WalletRow, WalletType } from "@/types/database";

function WalletTypeIcon({ type }: { type: string }) {
  if (type === "BANK") return <Building2 className="h-4 w-4 text-zinc-400" />;
  if (type === "E_WALLET")
    return <Smartphone className="h-4 w-4 text-zinc-400" />;
  return <Banknote className="h-4 w-4 text-zinc-400" />;
}

export function WalletsClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data, loading, error, reload } = useBootstrap();
  const quickSyncParam =
    searchParams.get("quickSync")?.trim().toLowerCase() ?? null;
  const [quickSyncDismissed, setQuickSyncDismissed] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "error" | "success";
    text: string;
  } | null>(null);

  // Add Wallet Modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [name, setName] = useState("");
  const [walletType, setWalletType] = useState<WalletType>("BANK");
  const [initialBalanceInput, setInitialBalanceInput] = useState("0");
  const [isSavingsVault, setIsSavingsVault] = useState(false);
  const [setAsDefaultVault, setSetAsDefaultVault] = useState(false);
  const [savingWallet, setSavingWallet] = useState(false);

  // Transfer Modal
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [sourceWalletId, setSourceWalletId] = useState("");
  const [destWalletId, setDestWalletId] = useState("");
  const [transferAmountInput, setTransferAmountInput] = useState("");
  const [transferFeeInput, setTransferFeeInput] = useState("0");
  const [transferNote, setTransferNote] = useState("");
  const [savingTransfer, setSavingTransfer] = useState(false);

  // Quick Sync Modal
  const [quickSyncWallet, setQuickSyncWallet] = useState<WalletRow | null>(
    null
  );

  const liquidWalletsMemo = useMemo(
    () =>
      (data?.wallets ?? []).filter(
        (w) => !w.is_archived && !w.is_savings_vault
      ),
    [data?.wallets]
  );

  const deepLinkedQuickSyncWallet = useMemo(() => {
    if (!quickSyncParam || quickSyncDismissed) return null;
    if (quickSyncParam === "cash") {
      return (
        liquidWalletsMemo.find((w) => w.wallet_type === "CASH") ??
        liquidWalletsMemo.find((w) =>
          w.name.toLowerCase().includes("cash")
        ) ??
        null
      );
    }
    return (
      liquidWalletsMemo.find(
        (w) =>
          w.id === quickSyncParam ||
          w.wallet_type.toLowerCase() === quickSyncParam ||
          w.name.toLowerCase() === quickSyncParam
      ) ?? null
    );
  }, [liquidWalletsMemo, quickSyncParam, quickSyncDismissed]);

  const activeQuickSyncWallet = quickSyncWallet ?? deepLinkedQuickSyncWallet;

  function handleCloseQuickSync() {
    setQuickSyncWallet(null);
    if (quickSyncParam) {
      setQuickSyncDismissed(true);
      const nextParams = new URLSearchParams(searchParams.toString());
      nextParams.delete("quickSync");
      const qs = nextParams.toString();
      router.replace(qs ? `/wallets?${qs}` : "/wallets", { scroll: false });
    }
  }

  async function handleCreateWallet(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);

    const parsedBal = parseIdrInput(initialBalanceInput || "0", {
      allowNegative: true,
    });
    if (parsedBal === null) {
      setFeedback({
        type: "error",
        text: "Initial balance must be a valid whole-Rupiah integer.",
      });
      return;
    }

    setSavingWallet(true);
    try {
      const res = await fetch("/api/wallets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          wallet_type: walletType,
          initial_balance: parsedBal,
          is_savings_vault: isSavingsVault,
          set_as_default_vault: isSavingsVault && setAsDefaultVault,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setFeedback({
          type: "error",
          text: json.error ?? "Failed to create wallet",
        });
        return;
      }
      setShowAddModal(false);
      setName("");
      setInitialBalanceInput("0");
      setIsSavingsVault(false);
      setSetAsDefaultVault(false);
      setFeedback({
        type: "success",
        text: `Added "${json.wallet.name}".`,
      });
      await reload();
    } catch {
      setFeedback({ type: "error", text: "Network error creating wallet." });
    } finally {
      setSavingWallet(false);
    }
  }

  async function handleTransfer(e: FormEvent) {
    e.preventDefault();
    if (!data) return;
    setFeedback(null);

    const activeWallets = data.wallets.filter((w) => !w.is_archived);
    const srcId = sourceWalletId || activeWallets[0]?.id;
    const dstId =
      destWalletId || activeWallets.find((w) => w.id !== srcId)?.id;

    if (!srcId || !dstId || srcId === dstId) {
      setFeedback({
        type: "error",
        text: "Select two distinct active wallets for a transfer.",
      });
      return;
    }

    const parsedAmount = parseIdrInput(transferAmountInput);
    if (!parsedAmount || parsedAmount <= 0) {
      setFeedback({
        type: "error",
        text: "Transfer amount must be a positive whole-Rupiah integer.",
      });
      return;
    }

    const parsedFee = transferFeeInput.trim()
      ? parseIdrInput(transferFeeInput)
      : 0;
    if (parsedFee === null || parsedFee < 0) {
      setFeedback({
        type: "error",
        text: "Transfer fee must be a non-negative whole-Rupiah integer.",
      });
      return;
    }

    setSavingTransfer(true);
    try {
      const res = await fetch("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "TRANSFER",
          wallet_id: srcId,
          destination_wallet_id: dstId,
          amount: parsedAmount,
          transfer_fee: parsedFee,
          note: transferNote.trim() || null,
          client_mutation_id: crypto.randomUUID(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setFeedback({ type: "error", text: json.error ?? "Transfer failed" });
        return;
      }
      setShowTransferModal(false);
      setTransferAmountInput("");
      setTransferFeeInput("0");
      setTransferNote("");
      setFeedback({
        type: "success",
        text:
          parsedFee > 0
            ? `Transferred ${formatIdr(parsedAmount)} (+ ${formatIdr(parsedFee)} leakage fee).`
            : `Transferred ${formatIdr(parsedAmount)} neutrally.`,
      });
      await reload();
    } catch {
      setFeedback({ type: "error", text: "Network error during transfer." });
    } finally {
      setSavingTransfer(false);
    }
  }

  async function handleWalletAction(
    walletId: string,
    payload: Record<string, unknown>,
    successMsg: string
  ) {
    setFeedback(null);
    try {
      const res = await fetch(`/api/wallets/${walletId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        setFeedback({ type: "error", text: json.error ?? "Update failed" });
        return;
      }
      setFeedback({ type: "success", text: successMsg });
      await reload();
    } catch {
      setFeedback({ type: "error", text: "Network error updating wallet." });
    }
  }

  if (loading) {
    return (
      <div className="space-y-5 pt-2">
        <div className="h-24 animate-pulse rounded-3xl bg-zinc-200/60 dark:bg-zinc-900/70" />
        <div className="h-48 animate-pulse rounded-3xl bg-zinc-200/50 dark:bg-zinc-900/60" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-2xl bg-rose-50 p-5 text-xs text-rose-700 dark:bg-rose-950/30 dark:text-rose-300">
        {error ?? "Unable to load wallets."}
      </div>
    );
  }

  const activeWallets = data.wallets.filter((w) => !w.is_archived);
  const liquidWallets = activeWallets.filter((w) => !w.is_savings_vault);
  const savingsVaults = activeWallets.filter((w) => w.is_savings_vault);
  const archivedWallets = data.wallets.filter((w) => w.is_archived);
  const defaultVaultId = data.settings.default_savings_vault_id;

  return (
    <div className="space-y-7 pt-2 md:pt-0">
      {/* ONE HERO: Unified Liquid Cash + Clean Header Actions */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500">
            Liquid Cash
          </p>
          <h1 className="mt-1 text-[34px] leading-none font-semibold tracking-[-0.03em] tabular-nums text-zinc-950 sm:text-[40px] dark:text-zinc-50">
            {formatIdr(data.netWorth.liquidCashTotal)}
          </h1>
          <p className="mt-1.5 text-xs text-zinc-400 dark:text-zinc-500">
            {liquidWallets.length} active wallet
            {liquidWallets.length === 1 ? "" : "s"} · Banks, E-Wallets &amp;
            Cash
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={activeWallets.length < 2}
            onClick={() => {
              setSourceWalletId(liquidWallets[0]?.id ?? activeWallets[0]?.id ?? "");
              setDestWalletId(
                liquidWallets[1]?.id ??
                  activeWallets.find((w) => w.id !== liquidWallets[0]?.id)?.id ??
                  ""
              );
              setShowTransferModal(true);
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white px-3.5 text-xs font-medium text-zinc-700 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-colors duration-150 hover:text-zinc-950 disabled:opacity-40 dark:bg-[#16161a] dark:text-zinc-300 dark:hover:text-white"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
            Transfer
          </button>
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-zinc-950 px-4 text-xs font-semibold text-white transition-colors duration-150 hover:bg-zinc-800 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Wallet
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

      {/* Minimal Hairline Liquid Wallet List */}
      <section className="rounded-3xl bg-white px-5 py-2 shadow-[0_1px_3px_rgba(0,0,0,0.03)] dark:bg-[#121215]">
        {liquidWallets.length === 0 ? (
          <p className="py-8 text-center text-xs text-zinc-400">
            No liquid wallets yet. Tap Add Wallet to start tracking.
          </p>
        ) : (
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
            {liquidWallets.map((w) => (
              <li
                key={w.id}
                className="flex items-center justify-between gap-3 py-4"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-zinc-100 dark:bg-zinc-800/80">
                    <WalletTypeIcon type={w.wallet_type} />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                      {w.name}
                    </p>
                    <p className="text-[11px] text-zinc-400 dark:text-zinc-500">
                      {w.wallet_type.replace("_", " ")}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2 sm:gap-3">
                  <p className="text-sm font-semibold tabular-nums text-zinc-950 sm:text-base dark:text-zinc-50">
                    {formatIdr(w.current_balance)}
                  </p>
                  <button
                    type="button"
                    onClick={() => setQuickSyncWallet(w)}
                    className="inline-flex h-8 items-center gap-1 rounded-full bg-zinc-100 px-3 text-xs font-medium text-zinc-700 transition-colors duration-150 hover:bg-zinc-200 hover:text-zinc-950 dark:bg-zinc-800/80 dark:text-zinc-300 dark:hover:bg-zinc-700 dark:hover:text-white"
                  >
                    <Scale className="h-3 w-3" />
                    <span>Quick Sync</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleWalletAction(
                        w.id,
                        { is_archived: true },
                        `Archived "${w.name}".`
                      )
                    }
                    title="Archive wallet"
                    className="hidden rounded-full p-1.5 text-zinc-300 transition-colors hover:bg-zinc-100 hover:text-zinc-600 sm:inline-flex dark:text-zinc-600 dark:hover:bg-zinc-800 dark:hover:text-zinc-300"
                  >
                    <Archive className="h-3.5 w-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Hidden Savings Vaults — Strictly Desktop (>=768px) ONLY! */}
      <section className="hidden space-y-3 md:block">
        <div className="flex items-baseline justify-between px-1">
          <div className="flex items-center gap-2">
            <EyeOff className="h-3.5 w-3.5 text-indigo-400" />
            <h2 className="text-xs font-semibold uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500">
              Hidden Savings Vaults
            </h2>
          </div>
          <p className="text-xs tabular-nums text-zinc-400 dark:text-zinc-500">
            Vaults{" "}
            <strong className="font-semibold text-zinc-700 dark:text-zinc-300">
              {formatIdr(data.netWorth.savingsVaultTotal)}
            </strong>{" "}
            · Net Worth{" "}
            <strong className="font-semibold text-zinc-900 dark:text-zinc-100">
              {formatIdr(data.netWorth.netWorthTotal)}
            </strong>
          </p>
        </div>

        <div className="rounded-3xl bg-white px-5 py-2 shadow-[0_1px_3px_rgba(0,0,0,0.03)] dark:bg-[#121215]">
          {savingsVaults.length === 0 ? (
            <p className="py-6 text-center text-xs text-zinc-400">
              No Savings Vaults yet. Vaults stay hidden on mobile and excluded
              from Safe-to-Spend.
            </p>
          ) : (
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
              {savingsVaults.map((v) => {
                const isDefault = v.id === defaultVaultId;
                return (
                  <li
                    key={v.id}
                    className="flex items-center justify-between gap-4 py-4"
                  >
                    <div className="flex items-center gap-3">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-indigo-500/10">
                        <EyeOff className="h-4 w-4 text-indigo-500 dark:text-indigo-400" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                            {v.name}
                          </p>
                          {isDefault && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                              <Star className="h-2.5 w-2.5 fill-current" />
                              Default Sweep Vault
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-zinc-400 dark:text-zinc-500">
                          Excluded from Liquid Cash &amp; Safe-to-Spend
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      <p className="text-base font-semibold tabular-nums text-zinc-950 dark:text-zinc-50">
                        {formatIdr(v.current_balance)}
                      </p>
                      {!isDefault && (
                        <button
                          type="button"
                          onClick={() =>
                            handleWalletAction(
                              v.id,
                              { set_as_default_vault: true },
                              `Set "${v.name}" as default sweep vault.`
                            )
                          }
                          className="rounded-full bg-zinc-100 px-3 py-1 text-[11px] font-medium text-zinc-600 transition-colors hover:bg-zinc-200 hover:text-zinc-950 dark:bg-zinc-800 dark:text-zinc-300"
                        >
                          Set default
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          handleWalletAction(
                            v.id,
                            { is_archived: true },
                            `Archived "${v.name}".`
                          )
                        }
                        title="Archive vault"
                        className="rounded-full p-1.5 text-zinc-300 transition-colors hover:bg-zinc-100 hover:text-zinc-600 dark:text-zinc-600 dark:hover:bg-zinc-800 dark:hover:text-zinc-300"
                      >
                        <Archive className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      {/* Archived Wallets (Quiet Muted Footer) */}
      {archivedWallets.length > 0 && (
        <section className="space-y-2 pt-2">
          <p className="px-1 text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500">
            Archived ({archivedWallets.length})
          </p>
          <div className="divide-y divide-zinc-200/50 rounded-2xl bg-zinc-100/70 px-4 dark:divide-zinc-800/60 dark:bg-zinc-900/40">
            {archivedWallets.map((w) => (
              <div
                key={w.id}
                className="flex items-center justify-between py-2.5 text-xs text-zinc-500"
              >
                <span>
                  {w.name} ·{" "}
                  <span className="tabular-nums">
                    {formatIdr(w.current_balance)}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() =>
                    handleWalletAction(
                      w.id,
                      { is_archived: false },
                      `Restored "${w.name}".`
                    )
                  }
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-700 hover:underline dark:text-zinc-300"
                >
                  <RotateCcw className="h-3 w-3" />
                  Restore
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Add Wallet / Vault Modal */}
      {showAddModal && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[1px] sm:items-center sm:p-4"
          onClick={() => setShowAddModal(false)}
        >
          <div
            className="w-full max-w-md rounded-t-3xl bg-white p-6 shadow-2xl sm:rounded-3xl dark:bg-[#141417]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">Add Wallet</h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="rounded-full p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateWallet} className="mt-4 space-y-4">
              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-500">Name</label>
                <input
                  type="text"
                  required
                  maxLength={60}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. BCA, GoPay, Cash"
                  className="w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 dark:border-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-zinc-500">
                    Type
                  </label>
                  <select
                    value={walletType}
                    onChange={(e) =>
                      setWalletType(e.target.value as WalletType)
                    }
                    className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm text-zinc-900 dark:border-zinc-800 dark:bg-[#141417] dark:text-zinc-100"
                  >
                    <option value="BANK">Bank</option>
                    <option value="E_WALLET">E-Wallet</option>
                    <option value="CASH">Cash</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-zinc-500">
                    Current Balance
                  </label>
                  <input
                    type="text"
                    required
                    value={initialBalanceInput}
                    onChange={(e) => setInitialBalanceInput(e.target.value)}
                    placeholder="e.g. 3jt"
                    className="w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 py-2.5 text-sm tabular-nums text-zinc-900 placeholder:text-zinc-400 dark:border-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500"
                  />
                </div>
              </div>

              <label className="flex items-start gap-2.5 rounded-2xl bg-indigo-500/5 p-3.5 text-xs">
                <input
                  type="checkbox"
                  checked={isSavingsVault}
                  onChange={(e) => setIsSavingsVault(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  <strong className="block text-zinc-900 dark:text-zinc-100">
                    Hidden Savings Vault
                  </strong>
                  <span className="text-zinc-500">
                    Excluded from mobile home, Liquid Cash, and Safe-to-Spend.
                    Visible in laptop Net Worth.
                  </span>
                </span>
              </label>

              {isSavingsVault && (
                <label className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-300">
                  <input
                    type="checkbox"
                    checked={setAsDefaultVault}
                    onChange={(e) => setSetAsDefaultVault(e.target.checked)}
                  />
                  <span>Set as default sweep vault</span>
                </label>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="h-10 rounded-full px-4 text-xs font-medium text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingWallet}
                  className="h-10 rounded-full bg-zinc-950 px-5 text-xs font-semibold text-white disabled:opacity-50 dark:bg-zinc-50 dark:text-zinc-950"
                >
                  {savingWallet ? "Saving..." : "Create"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Neutral Transfer Modal */}
      {showTransferModal && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[1px] sm:items-center sm:p-4"
          onClick={() => setShowTransferModal(false)}
        >
          <div
            className="w-full max-w-md rounded-t-3xl bg-white p-6 shadow-2xl sm:rounded-3xl dark:bg-[#141417]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">Transfer Funds</h3>
              <button
                type="button"
                onClick={() => setShowTransferModal(false)}
                className="rounded-full p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleTransfer} className="mt-4 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-zinc-500">
                    From
                  </label>
                  <select
                    value={sourceWalletId}
                    onChange={(e) => setSourceWalletId(e.target.value)}
                    className="w-full rounded-xl border border-zinc-200 bg-white px-2.5 py-2.5 text-xs text-zinc-900 dark:border-zinc-800 dark:bg-[#141417] dark:text-zinc-100"
                  >
                    {activeWallets.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} {w.is_savings_vault ? "(Vault)" : ""} ·{" "}
                        {formatIdr(w.current_balance, { compact: true })}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-zinc-500">To</label>
                  <select
                    value={destWalletId}
                    onChange={(e) => setDestWalletId(e.target.value)}
                    className="w-full rounded-xl border border-zinc-200 bg-white px-2.5 py-2.5 text-xs text-zinc-900 dark:border-zinc-800 dark:bg-[#141417] dark:text-zinc-100"
                  >
                    {activeWallets.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} {w.is_savings_vault ? "(Vault)" : ""} ·{" "}
                        {formatIdr(w.current_balance, { compact: true })}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-zinc-500">
                    Principal (IDR)
                  </label>
                  <input
                    type="text"
                    required
                    value={transferAmountInput}
                    onChange={(e) => setTransferAmountInput(e.target.value)}
                    placeholder="e.g. 500k"
                    className="w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 py-2.5 text-sm tabular-nums text-zinc-900 placeholder:text-zinc-400 dark:border-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-zinc-500">
                    Transfer Fee (Leakage)
                  </label>
                  <input
                    type="text"
                    value={transferFeeInput}
                    onChange={(e) => setTransferFeeInput(e.target.value)}
                    placeholder="0"
                    className="w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 py-2.5 text-sm tabular-nums text-zinc-900 placeholder:text-zinc-400 dark:border-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500"
                  />
                </div>
              </div>

              <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300">
                Principal moves neutrally between wallets. Any transfer fee is
                logged separately into the Leakage Report.
              </p>

              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-500">
                  Note (optional)
                </label>
                <input
                  type="text"
                  maxLength={240}
                  value={transferNote}
                  onChange={(e) => setTransferNote(e.target.value)}
                  placeholder="e.g. Top up GoPay"
                  className="w-full rounded-xl border border-zinc-200 bg-transparent px-3.5 py-2 text-xs text-zinc-900 placeholder:text-zinc-400 dark:border-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowTransferModal(false)}
                  className="h-10 rounded-full px-4 text-xs font-medium text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingTransfer}
                  className="h-10 rounded-full bg-zinc-950 px-5 text-xs font-semibold text-white disabled:opacity-50 dark:bg-zinc-50 dark:text-zinc-950"
                >
                  {savingTransfer ? "Transferring..." : "Confirm Transfer"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 1-Tap Quick Sync Balance Reconciliation Sheet */}
      {activeQuickSyncWallet && (
        <QuickSyncModal
          wallet={activeQuickSyncWallet}
          envelopes={data.envelopes}
          onClose={handleCloseQuickSync}
          onSuccess={async (msg) => {
            handleCloseQuickSync();
            setFeedback({ type: "success", text: msg });
            await reload();
          }}
        />
      )}
    </div>
  );
}
