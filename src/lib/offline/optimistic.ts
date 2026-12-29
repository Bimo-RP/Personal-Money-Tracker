import { assertNonNegativeIdr } from "@/lib/finance/idr";
import { computeNetWorthSummary } from "@/lib/finance/safe-to-spend";
import { getWibDateString } from "@/lib/finance/timezone";
import type { TransactionRow } from "@/types/database";
import type { BootstrapPayload, SyncMutation } from "@/types/domain";

function readSafeNonNegInt(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    return 0;
  }
  return assertNonNegativeIdr(value);
}

/**
 * Pure integer optimistic patcher: overlays unsynced offline `POST /api/transactions`
 * mutations on top of the latest authoritative `BootstrapPayload` in <1ms so
 * `Remaining Today`, liquid wallet balances, envelopes, and recent activity update
 * immediately while offline—without ever drifting or double-applying synced rows.
 */
export function applyOptimisticMutations(
  base: BootstrapPayload,
  pendingMutations: readonly SyncMutation[]
): BootstrapPayload {
  const relevant = pendingMutations.filter(
    (m) => m.endpoint === "/api/transactions" && m.method === "POST"
  );

  if (relevant.length === 0) {
    return base;
  }

  const existingMutationIds = new Set(
    base.recentTransactions
      .map((t) => t.client_mutation_id)
      .filter((id): id is string => Boolean(id))
  );

  const wallets = base.wallets.map((w) => ({ ...w }));
  const walletById = new Map(wallets.map((w) => [w.id, w]));

  const envelopes = base.envelopes.map((item) => ({
    ...item,
    envelope: { ...item.envelope },
  }));
  const envelopeById = new Map(envelopes.map((e) => [e.envelope.id, e]));

  let spentToday = base.safeToSpend.spentToday;
  const snapshotDateWib = base.safeToSpend.snapshot.snapshot_date;
  const optimisticRows: TransactionRow[] = [];

  for (const mutation of relevant) {
    if (existingMutationIds.has(mutation.clientMutationId)) {
      continue;
    }

    const p = mutation.payload;
    const type =
      p.type === "INCOME" || p.type === "EXPENSE" || p.type === "TRANSFER"
        ? p.type
        : null;
    const walletId = typeof p.wallet_id === "string" ? p.wallet_id : null;
    if (!type || !walletId) continue;

    const amount = readSafeNonNegInt(p.amount);
    if (amount <= 0) continue;

    const feeAmount =
      type === "EXPENSE" ? readSafeNonNegInt(p.fee_amount) : 0;
    const transferFee =
      type === "TRANSFER" ? readSafeNonNegInt(p.transfer_fee) : 0;
    const destinationWalletId =
      type === "TRANSFER" && typeof p.destination_wallet_id === "string"
        ? p.destination_wallet_id
        : null;
    const envelopeId =
      type === "EXPENSE" && typeof p.envelope_id === "string"
        ? p.envelope_id
        : null;
    const categoryId =
      typeof p.category_id === "string" ? p.category_id : null;
    const spendLayer =
      type === "EXPENSE" &&
      (p.spend_layer === "BASE_NEED" || p.spend_layer === "CONVENIENCE_LEAK")
        ? p.spend_layer
        : type === "EXPENSE"
          ? "BASE_NEED"
          : null;
    const note = typeof p.note === "string" ? p.note : null;
    const occurredAt =
      typeof p.occurred_at === "string" ? p.occurred_at : mutation.createdAt;
    const affectsDailyMeter =
      type === "EXPENSE" &&
      envelopeId === null &&
      p.affects_daily_meter !== false;

    const srcWallet = walletById.get(walletId);
    if (srcWallet) {
      if (type === "INCOME") {
        srcWallet.current_balance += amount;
      } else if (type === "EXPENSE") {
        srcWallet.current_balance -= amount + feeAmount;
      } else if (type === "TRANSFER") {
        srcWallet.current_balance -= amount + transferFee;
      }
    }

    if (type === "TRANSFER" && destinationWalletId) {
      const dstWallet = walletById.get(destinationWalletId);
      if (dstWallet) {
        dstWallet.current_balance += amount;
      }
    }

    const txWibDate = getWibDateString(occurredAt);

    // Update envelope cycle spend & over-cap indicator only when tx falls in the active cycle
    if (
      type === "EXPENSE" &&
      envelopeId &&
      txWibDate >= base.cycleBounds.cycleStartDate &&
      txWibDate <= base.cycleBounds.cycleEndDate
    ) {
      const envState = envelopeById.get(envelopeId);
      if (envState) {
        envState.spentInCycle += amount + feeAmount;
        envState.remainingAllocation =
          envState.envelope.monthly_allocation - envState.spentInCycle;
        envState.isOverCap =
          envState.spentInCycle > envState.envelope.monthly_allocation;
      }
    }

    // Update Layer 2 Daily Safe-to-Spend meter strictly for today's WIB non-vault expenses.
    // Backdated (Yesterday / past date) expenses deduct from liquid wallet balance but NEVER
    // reduce today's locked Remaining Today meter.
    if (
      type === "EXPENSE" &&
      affectsDailyMeter &&
      srcWallet &&
      !srcWallet.is_savings_vault &&
      txWibDate === snapshotDateWib
    ) {
      spentToday += amount + feeAmount;
    }

    optimisticRows.push({
      id: `optimistic_${mutation.clientMutationId}`,
      user_id: base.userId,
      wallet_id: walletId,
      destination_wallet_id: destinationWalletId,
      category_id: categoryId,
      envelope_id: envelopeId,
      bill_instance_id: null,
      type,
      amount,
      fee_amount: feeAmount,
      transfer_fee: transferFee,
      spend_layer: spendLayer,
      is_reconciliation: false,
      affects_daily_meter: affectsDailyMeter,
      note,
      occurred_at: occurredAt,
      client_mutation_id: mutation.clientMutationId,
      created_at: mutation.createdAt,
      updated_at: mutation.createdAt,
    });
  }

  if (optimisticRows.length === 0) {
    return base;
  }

  const remainingToday =
    base.safeToSpend.snapshot.daily_allowance - spentToday;
  const netWorth = computeNetWorthSummary(wallets, base.ringfencedSweeps);
  const recentTransactions = [
    ...optimisticRows.reverse(),
    ...base.recentTransactions,
  ]
    .sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at))
    .slice(0, 50);

  return {
    ...base,
    wallets,
    envelopes,
    netWorth,
    safeToSpend: {
      ...base.safeToSpend,
      spentToday,
      remainingToday,
      isOverToday: remainingToday < 0,
    },
    recentTransactions,
  };
}
