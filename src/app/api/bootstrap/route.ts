import { requireAuthenticatedUser } from "@/lib/supabase/auth";
import { jsonErrorNoStore, jsonNoStore } from "@/lib/http/response";
import {
  addDaysToIsoDate,
  getBudgetCycleBounds,
  isBillScheduledFuture,
} from "@/lib/finance/timezone";
import {
  computeEnvelopeStates,
  computeNetWorthSummary,
  computeSafeToSpendState,
} from "@/lib/finance/safe-to-spend";
import { handleRouteError, mapPostgrestError } from "@/lib/validation/finance";
import type { BootstrapPayload, SweepPaymentWalletInfo } from "@/types/domain";
import type { RecurringBillRow } from "@/types/database";

export async function GET() {
  try {
    const { user, supabase } = await requireAuthenticatedUser();

    // 1. Lock/load today's WIB snapshot & materialize active cycle bill_instances atomically
    const { data: snapshot, error: snapError } = await supabase.rpc(
      "ensure_daily_snapshot",
      { p_force_recalculate: false }
    );
    if (snapError || !snapshot) {
      return snapError
        ? mapPostgrestError(snapError)
        : jsonErrorNoStore("Unable to initialize daily snapshot", 500);
    }

    const { data: settings, error: settingsError } = await supabase
      .from("user_settings")
      .select("*")
      .single();
    if (settingsError || !settings) {
      return settingsError
        ? mapPostgrestError(settingsError)
        : jsonErrorNoStore("Unable to load user settings", 500);
    }

    const cycleBounds = getBudgetCycleBounds(
      snapshot.snapshot_date,
      settings.cycle_start_day
    );
    const nextDayIso = `${addDaysToIsoDate(snapshot.snapshot_date, 1)}T00:00:00+07:00`;

    // 2. Fetch all user-scoped collections in parallel (RLS enforces user_id = auth.uid())
    const [
      walletsRes,
      categoriesRes,
      envelopesRes,
      recurringBillsRes,
      billInstancesRes,
      sweepsRes,
      presetsRes,
      cycleTxRes,
      recentTxRes,
    ] = await Promise.all([
      supabase
        .from("wallets")
        .select("*")
        .order("is_archived", { ascending: true })
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true }),
      supabase
        .from("categories")
        .select("*")
        .order("is_system", { ascending: false })
        .order("name", { ascending: true }),
      supabase
        .from("envelopes")
        .select("*")
        .eq("is_active", true)
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true }),
      supabase
        .from("recurring_bills")
        .select("*")
        .order("is_active", { ascending: false })
        .order("billing_day", { ascending: true }),
      supabase
        .from("bill_instances")
        .select("*")
        .eq("cycle_key", cycleBounds.cycleKey)
        .order("due_date", { ascending: true }),
      supabase
        .from("savings_sweeps")
        .select("*")
        .eq("status", "RINGFENCED")
        .order("created_at", { ascending: true }),
      supabase
        .from("quick_presets")
        .select("*")
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true }),
      supabase
        .from("transactions")
        .select("*")
        .gte("occurred_at", cycleBounds.cycleStartIso)
        .lt("occurred_at", nextDayIso)
        .order("occurred_at", { ascending: false }),
      supabase
        .from("transactions")
        .select("*")
        .order("occurred_at", { ascending: false })
        .limit(50),
    ]);

    for (const res of [
      walletsRes,
      categoriesRes,
      envelopesRes,
      recurringBillsRes,
      billInstancesRes,
      sweepsRes,
      presetsRes,
      cycleTxRes,
      recentTxRes,
    ]) {
      if (res.error) {
        return mapPostgrestError(res.error);
      }
    }

    const wallets = walletsRes.data ?? [];
    const categories = categoriesRes.data ?? [];
    const envelopes = envelopesRes.data ?? [];
    const recurringBills = recurringBillsRes.data ?? [];
    const billInstancesRaw = billInstancesRes.data ?? [];
    const ringfencedSweeps = sweepsRes.data ?? [];
    const quickPresets = presetsRes.data ?? [];
    const cycleTransactions = cycleTxRes.data ?? [];
    const recentTransactions = recentTxRes.data ?? [];

    const templateById = new Map<string, RecurringBillRow>(
      recurringBills.map((rb) => [rb.id, rb])
    );

    const billInstances = billInstancesRaw
      .map((instance) => {
        const template = templateById.get(instance.recurring_bill_id);
        return template ? { instance, template } : null;
      })
      .filter((x): x is { instance: typeof billInstancesRaw[number]; template: RecurringBillRow } => x !== null);

    const scheduledFutureBills = recurringBills.filter((rb) =>
      isBillScheduledFuture(
        rb,
        cycleBounds.cycleStartDate,
        cycleBounds.cycleEndDate
      )
    );

    const envelopeStates = computeEnvelopeStates(
      envelopes,
      cycleTransactions,
      cycleBounds.cycleStartIso,
      nextDayIso
    );

    const safeToSpend = computeSafeToSpendState(
      snapshot,
      cycleTransactions,
      wallets
    );

    const netWorth = computeNetWorthSummary(wallets, ringfencedSweeps);

    // Resolve the payment wallet used for each pending RINGFENCED bill sweep
    const sweepPaymentWallets: Record<string, SweepPaymentWalletInfo> = {};
    if (ringfencedSweeps.length > 0) {
      const walletNameById = new Map(wallets.map((w) => [w.id, w.name]));
      const billInstancePaidTxMap = new Map<string, string | null>(
        billInstancesRaw.map((bi) => [bi.id, bi.paid_transaction_id])
      );
      const missingBillInstanceIds = ringfencedSweeps
        .map((s) => s.bill_instance_id)
        .filter(
          (id): id is string =>
            typeof id === "string" && !billInstancePaidTxMap.has(id)
        );

      if (missingBillInstanceIds.length > 0) {
        const { data: extraInstances, error: extraBiError } = await supabase
          .from("bill_instances")
          .select("id, paid_transaction_id")
          .in("id", missingBillInstanceIds);
        if (extraBiError) return mapPostgrestError(extraBiError);
        for (const row of extraInstances ?? []) {
          billInstancePaidTxMap.set(row.id, row.paid_transaction_id);
        }
      }

      const txWalletMap = new Map<string, string>();
      for (const tx of cycleTransactions) {
        txWalletMap.set(tx.id, tx.wallet_id);
      }
      for (const tx of recentTransactions) {
        txWalletMap.set(tx.id, tx.wallet_id);
      }

      const missingTxIds = ringfencedSweeps
        .map((s) =>
          s.bill_instance_id
            ? billInstancePaidTxMap.get(s.bill_instance_id) ?? null
            : null
        )
        .filter(
          (txId): txId is string =>
            typeof txId === "string" && !txWalletMap.has(txId)
        );

      if (missingTxIds.length > 0) {
        const { data: extraTxs, error: extraTxError } = await supabase
          .from("transactions")
          .select("id, wallet_id")
          .in("id", missingTxIds);
        if (extraTxError) return mapPostgrestError(extraTxError);
        for (const row of extraTxs ?? []) {
          txWalletMap.set(row.id, row.wallet_id);
        }
      }

      for (const sweep of ringfencedSweeps) {
        const paidTxId = sweep.bill_instance_id
          ? billInstancePaidTxMap.get(sweep.bill_instance_id) ?? null
          : null;
        const walletId = paidTxId ? txWalletMap.get(paidTxId) ?? null : null;
        if (walletId) {
          const walletName = walletNameById.get(walletId);
          if (walletName) {
            sweepPaymentWallets[sweep.id] = { walletId, walletName };
          }
        }
      }
    }

    const payload: BootstrapPayload = {
      userId: user.id,
      email: user.email ?? null,
      cycleBounds: {
        cycleKey: cycleBounds.cycleKey,
        cycleStartDate: cycleBounds.cycleStartDate,
        cycleEndDate: cycleBounds.cycleEndDate,
      },
      settings,
      safeToSpend,
      netWorth,
      wallets,
      categories,
      envelopes: envelopeStates,
      billInstances,
      scheduledFutureBills,
      ringfencedSweeps,
      sweepPaymentWallets,
      quickPresets,
      recentTransactions,
    };

    return jsonNoStore(payload);
  } catch (err) {
    return handleRouteError(err);
  }
}
