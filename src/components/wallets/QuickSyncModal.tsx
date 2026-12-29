"use client";

import { useState, type FormEvent } from "react";
import { CheckCircle2, Scale, X } from "lucide-react";
import { formatIdr, parseIdrInput } from "@/lib/finance/idr";
import type { WalletRow } from "@/types/database";
import type { EnvelopeWithSpend } from "@/types/domain";

interface QuickSyncModalProps {
  wallet: WalletRow;
  envelopes: EnvelopeWithSpend[];
  onClose: () => void;
  onSuccess: (message: string) => Promise<void>;
}

export function QuickSyncModal({
  wallet,
  envelopes,
  onClose,
  onSuccess,
}: QuickSyncModalProps) {
  const [actualInput, setActualInput] = useState(
    String(wallet.current_balance)
  );
  const [envelopeId, setEnvelopeId] = useState("");
  const [affectsDailyMeter, setAffectsDailyMeter] = useState(false);
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsedActual = parseIdrInput(actualInput, { allowNegative: true });
  const delta =
    parsedActual !== null ? parsedActual - wallet.current_balance : null;
  const isNegative = delta !== null && delta < 0;
  const isPositive = delta !== null && delta > 0;

  // Sort RESETTING_BUFFER envelopes (e.g. Water, Toiletries & Restocks) first
  const sortedEnvelopes = [...envelopes]
    .filter(
      (e) =>
        e.envelope.envelope_type === "RESETTING_BUFFER" ||
        e.envelope.envelope_type === "HARD_CAP"
    )
    .sort((a, b) => {
      if (
        a.envelope.envelope_type === "RESETTING_BUFFER" &&
        b.envelope.envelope_type !== "RESETTING_BUFFER"
      ) {
        return -1;
      }
      if (
        b.envelope.envelope_type === "RESETTING_BUFFER" &&
        a.envelope.envelope_type !== "RESETTING_BUFFER"
      ) {
        return 1;
      }
      return 0;
    });

  // Automatically lock affectsDailyMeter OFF when assigned to an envelope
  const effectiveAffectsDailyMeter =
    isNegative && !envelopeId ? affectsDailyMeter : false;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (parsedActual === null) {
      setError("Enter a valid whole-Rupiah actual balance (no decimals).");
      return;
    }

    if (delta === 0) {
      onClose();
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/wallets/${wallet.id}/quick-sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          actual_balance: parsedActual,
          envelope_id: isNegative && envelopeId ? envelopeId : null,
          affects_daily_meter: effectiveAffectsDailyMeter,
          note: note.trim() || null,
          client_mutation_id: crypto.randomUUID(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? "Quick Sync failed");
        return;
      }

      if (!json.adjusted) {
        await onSuccess(`"${wallet.name}" is already in sync.`);
      } else if (delta !== null && delta < 0) {
        const chosenEnv = sortedEnvelopes.find(
          (item) => item.envelope.id === envelopeId
        );
        await onSuccess(
          chosenEnv
            ? `Synced "${wallet.name}" (${formatIdr(delta)}) to envelope "${chosenEnv.envelope.name}" without double-penalizing Free Pool.`
            : `Synced "${wallet.name}" (${formatIdr(delta)}) tagged Uncounted Restock / Micro-Leak.`
        );
      } else {
        await onSuccess(
          `Synced "${wallet.name}" (${formatIdr(delta ?? 0, { showPlus: true })}) as Positive Balance Adjustment.`
        );
      }
      onClose();
    } catch {
      setError("Network error during Quick Sync.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Quick Sync ${wallet.name}`}
        className="w-full max-w-md rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl sm:p-6 dark:bg-[#121215]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-3 h-1 w-9 rounded-full bg-zinc-200 sm:hidden dark:bg-zinc-800" />
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
              <Scale className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-base font-semibold tracking-tight">
                Quick Sync · {wallet.name}
              </h3>
              <p className="text-xs text-zinc-500">
                Tracked{" "}
                <strong className="tabular-nums text-zinc-900 dark:text-zinc-100">
                  {formatIdr(wallet.current_balance)}
                </strong>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Quick Sync"
            className="rounded-full p-1.5 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="quick-sync-actual"
              className="text-xs font-medium text-zinc-500"
            >
              Actual Balance in Bank / E-Wallet App (IDR)
            </label>
            <input
              id="quick-sync-actual"
              type="text"
              required
              autoFocus
              value={actualInput}
              onChange={(e) => setActualInput(e.target.value)}
              placeholder="e.g. 2.208.000"
              className="w-full rounded-xl border border-zinc-200 bg-zinc-100 px-3.5 py-2.5 text-lg font-semibold text-zinc-900 tabular-nums outline-none transition-colors placeholder:text-zinc-400 focus:border-zinc-400 focus:bg-white focus:ring-2 focus:ring-zinc-900/10 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-zinc-600 dark:focus:bg-zinc-800 dark:focus:ring-zinc-100/15"
            />
          </div>

          {/* Live Discrepancy Preview */}
          {delta !== null && (
            <div
              className={`rounded-xl px-3.5 py-2.5 text-xs ${
                delta === 0
                  ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : delta < 0
                    ? "bg-amber-500/10 text-amber-800 dark:text-amber-300"
                    : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              }`}
            >
              {delta === 0 ? (
                <div className="flex items-center gap-1.5 font-medium">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>Already in sync — Rp 0 discrepancy.</span>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <span>
                    {delta < 0
                      ? "Uncounted Restock / Micro-Leak"
                      : "Positive Balance Adjustment"}
                  </span>
                  <strong className="text-sm tabular-nums">
                    {formatIdr(delta, { showPlus: true })}
                  </strong>
                </div>
              )}
            </div>
          )}

          {/* Negative Discrepancy Options: Envelope Assignment & Daily Meter Toggle */}
          {isNegative && (
            <div className="space-y-3 rounded-2xl bg-zinc-50 p-3.5 dark:bg-zinc-900/60">
              <div className="space-y-1.5">
                <label
                  htmlFor="quick-sync-envelope"
                  className="text-xs font-medium text-zinc-600 dark:text-zinc-300"
                >
                  Assign to Envelope (optional)
                </label>
                <select
                  id="quick-sync-envelope"
                  value={envelopeId}
                  onChange={(e) => {
                    setEnvelopeId(e.target.value);
                    if (e.target.value) {
                      setAffectsDailyMeter(false);
                    }
                  }}
                  className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-900 outline-none shadow-[0_1px_2px_rgba(0,0,0,0.04)] focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:focus:border-zinc-600"
                >
                  <option value="">
                    None — log as Uncounted Restock / Micro-Leak
                  </option>
                  {sortedEnvelopes.map((item) => (
                    <option key={item.envelope.id} value={item.envelope.id}>
                      {item.envelope.envelope_type === "RESETTING_BUFFER"
                        ? "[Buffer] "
                        : "[Hard Cap] "}
                      {item.envelope.name} (left:{" "}
                      {formatIdr(item.remainingAllocation)})
                    </option>
                  ))}
                </select>
                <p className="text-[11px] leading-relaxed text-zinc-500">
                  Assign unlogged restocks (e.g., Water &amp; Toiletries) to a
                  buffer envelope so tomorrow&apos;s Free Pool isn&apos;t
                  double-penalized.
                </p>
              </div>

              <label
                className={`flex items-start gap-2.5 text-xs ${
                  envelopeId ? "opacity-55" : ""
                }`}
              >
                <input
                  type="checkbox"
                  checked={effectiveAffectsDailyMeter}
                  disabled={Boolean(envelopeId)}
                  onChange={(e) => setAffectsDailyMeter(e.target.checked)}
                  className="mt-0.5 accent-zinc-900 dark:accent-zinc-100"
                />
                <span>
                  <strong className="block font-medium text-zinc-800 dark:text-zinc-200">
                    Include in Today&apos;s Safe-to-Spend Meter
                  </strong>
                  <span className="text-[11px] leading-relaxed text-zinc-500">
                    {envelopeId
                      ? "Automatically locked OFF when assigned to an envelope so it never double-penalizes today's meter or tomorrow's Free Pool."
                      : "Default OFF — adjusts Liquid Cash and tomorrow's allowance smoothly without shocking today's meter."}
                  </span>
                </span>
              </label>
            </div>
          )}

          {isPositive && (
            <p className="text-[11px] leading-relaxed text-zinc-500">
              Positive discrepancies log as a neutral{" "}
              <strong className="text-zinc-700 dark:text-zinc-300">
                INCOME
              </strong>{" "}
              adjustment (envelope assignment applies only to negative
              discrepancies).
            </p>
          )}

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-500">
              Note (optional)
            </label>
            <input
              type="text"
              maxLength={240}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={
                isNegative
                  ? "e.g. Unlogged galon + parking micro-leaks"
                  : "e.g. Bank interest / cashback"
              }
              className="w-full rounded-xl border border-zinc-200 bg-zinc-100 px-3 py-2 text-xs text-zinc-900 outline-none transition-colors placeholder:text-zinc-400 focus:border-zinc-400 focus:bg-white focus:ring-2 focus:ring-zinc-900/10 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-zinc-600 dark:focus:bg-zinc-800 dark:focus:ring-zinc-100/15"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300"
            >
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="h-10 rounded-full bg-zinc-100 px-4 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || parsedActual === null}
              className="h-10 rounded-full bg-zinc-950 px-5 text-xs font-semibold text-white transition-all active:scale-95 hover:bg-zinc-800 disabled:opacity-35 dark:bg-zinc-50 dark:text-zinc-950"
            >
              {submitting
                ? "Syncing..."
                : delta === 0
                  ? "Done"
                  : "Confirm Sync"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
