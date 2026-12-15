import { requireAuthenticatedUser } from "@/lib/supabase/auth";
import { jsonErrorNoStore, jsonNoStore } from "@/lib/http/response";
import {
  addDaysToIsoDate,
  getBudgetCycleBounds,
  getWibDateString,
  isBillScheduledFuture,
} from "@/lib/finance/timezone";
import {
  computeEnvelopeStates,
  computeNetWorthSummary,
  computeSafeToSpendState,
} from "@/lib/finance/safe-to-spend";
import { handleRouteError, mapPostgrestError } from "@/lib/validation/finance";
import type {
  BootstrapPayload,
  SweepHistoryItem,
  SweepPaymentWalletInfo,
  SweepSourceKind,
} from "@/types/domain";
import type { RecurringBillRow, SweepStatus } from "@/types/database";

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
      sweepHistoryRes,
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
        .from("savings_sweeps")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(50),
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
      sweepHistoryRes,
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
    const allHistorySweepsRaw = sweepHistoryRes.data ?? [];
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

    // Merge RINGFENCED + recent history sweeps cleanly by ID for shared metadata lookup
    const combinedSweepMap = new Map(
      allHistorySweepsRaw.map((s) => [s.id, s])
    );
    for (const s of ringfencedSweeps) {
      if (!combinedSweepMap.has(s.id)) {
        combinedSweepMap.set(s.id, s);
      }
    }
    const combinedSweeps = Array.from(combinedSweepMap.values());

    // Resolve source names (bill/envelope) and liquid payment wallets without exposing vault balances
    const sweepPaymentWallets: Record<string, SweepPaymentWalletInfo> = {};
    let sweepHistory: SweepHistoryItem[] = [];

    if (combinedSweeps.length > 0) {
      const walletById = new Map(wallets.map((w) => [w.id, w]));
      const envelopeNameById = new Map(envelopes.map((e) => [e.id, e.name]));

      const billInstanceMetaMap = new Map<
        string,
        { recurringBillId: string; paidTransactionId: string | null }
      >(
        billInstancesRaw.map((bi) => [
          bi.id,
          {
            recurringBillId: bi.recurring_bill_id,
            paidTransactionId: bi.paid_transaction_id,
          },
        ])
      );

      const missingBillInstanceIds = Array.from(
        new Set(
          combinedSweeps
            .map((s) => s.bill_instance_id)
            .filter(
              (id): id is string =>
                typeof id === "string" && !billInstanceMetaMap.has(id)
            )
        )
      );

      const missingEnvelopeIds = Array.from(
        new Set(
          combinedSweeps
            .map((s) => s.envelope_id)
            .filter(
              (id): id is string =>
                typeof id === "string" && !envelopeNameById.has(id)
            )
        )
      );

      const [extraBiRes, extraEnvRes] = await Promise.all([
        missingBillInstanceIds.length > 0
          ? supabase
              .from("bill_instances")
              .select("id, recurring_bill_id, paid_transaction_id")
              .in("id", missingBillInstanceIds)
          : Promise.resolve({ data: [], error: null }),
        missingEnvelopeIds.length > 0
          ? supabase
              .from("envelopes")
              .select("id, name")
              .in("id", missingEnvelopeIds)
          : Promise.resolve({ data: [], error: null }),
      ]);

      if (extraBiRes.error) return mapPostgrestError(extraBiRes.error);
      if (extraEnvRes.error) return mapPostgrestError(extraEnvRes.error);

      for (const row of extraBiRes.data ?? []) {
        billInstanceMetaMap.set(row.id, {
          recurringBillId: row.recurring_bill_id,
          paidTransactionId: row.paid_transaction_id,
        });
      }
      for (const row of extraEnvRes.data ?? []) {
        envelopeNameById.set(row.id, row.name);
      }

      const txWalletMap = new Map<string, string>();
      for (const tx of cycleTransactions) {
        txWalletMap.set(tx.id, tx.wallet_id);
      }
      for (const tx of recentTransactions) {
        txWalletMap.set(tx.id, tx.wallet_id);
      }

      const neededTxIds = new Set<string>();
      for (const sweep of combinedSweeps) {
        if (sweep.bill_instance_id) {
          const paidTxId =
            billInstanceMetaMap.get(sweep.bill_instance_id)?.paidTransactionId ??
            null;
          if (paidTxId && !txWalletMap.has(paidTxId)) {
            neededTxIds.add(paidTxId);
          }
        }
        if (
          sweep.transfer_transaction_id &&
          !txWalletMap.has(sweep.transfer_transaction_id)
        ) {
          neededTxIds.add(sweep.transfer_transaction_id);
        }
      }

      if (neededTxIds.size > 0) {
        const { data: extraTxs, error: extraTxError } = await supabase
          .from("transactions")
          .select("id, wallet_id")
          .in("id", Array.from(neededTxIds));
        if (extraTxError) return mapPostgrestError(extraTxError);
        for (const row of extraTxs ?? []) {
          txWalletMap.set(row.id, row.wallet_id);
        }
      }

      const resolveLiquidPaymentWallet = (
        sweep: (typeof combinedSweeps)[number]
      ): SweepPaymentWalletInfo | null => {
        const biMeta = sweep.bill_instance_id
          ? billInstanceMetaMap.get(sweep.bill_instance_id)
          : undefined;
        const paidTxId = biMeta?.paidTransactionId ?? null;
        const candidateIds: Array<string | null> = [
          paidTxId ? (txWalletMap.get(paidTxId) ?? null) : null,
          sweep.transfer_transaction_id
            ? (txWalletMap.get(sweep.transfer_transaction_id) ?? null)
            : null,
          biMeta
            ? (templateById.get(biMeta.recurringBillId)?.default_wallet_id ??
              null)
            : null,
        ];
        for (const candidateId of candidateIds) {
          if (!candidateId) continue;
          const wallet = walletById.get(candidateId);
          if (wallet && !wallet.is_savings_vault) {
            return { walletId: wallet.id, walletName: wallet.name };
          }
        }
        return null;
      };

      for (const sweep of ringfencedSweeps) {
        const paymentWallet = resolveLiquidPaymentWallet(sweep);
        if (paymentWallet) {
          sweepPaymentWallets[sweep.id] = paymentWallet;
        }
      }

      sweepHistory = combinedSweeps
        .map((sweep): SweepHistoryItem => {
          const status: SweepStatus =
            sweep.status === "TRANSFERRED" || sweep.status === "DISMISSED"
              ? sweep.status
              : "RINGFENCED";

          let sourceKind: SweepSourceKind = "OTHER";
          let sourceName = "Bill Ceiling Savings";

          if (sweep.bill_instance_id) {
            sourceKind = "BILL";
            const biMeta = billInstanceMetaMap.get(sweep.bill_instance_id);
            const template = biMeta
              ? templateById.get(biMeta.recurringBillId)
              : undefined;
            sourceName = template?.name ?? "Recurring Bill";
          } else if (sweep.envelope_id) {
            sourceKind = "ENVELOPE";
            sourceName =
              envelopeNameById.get(sweep.envelope_id) ?? "Monthly Envelope";
          }

          const paymentWallet = resolveLiquidPaymentWallet(sweep);
          const eventAt =
            status === "TRANSFERRED"
              ? (sweep.transferred_at ?? sweep.created_at)
              : status === "DISMISSED"
                ? (sweep.dismissed_at ?? sweep.created_at)
                : sweep.created_at;

          return {
            id: sweep.id,
            amount: sweep.amount,
            status,
            sourceKind,
            sourceName,
            paymentWalletName: paymentWallet?.walletName ?? null,
            eventAt,
            dateWib: getWibDateString(eventAt),
          };
        })
        .sort((a, b) => Date.parse(b.eventAt) - Date.parse(a.eventAt));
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
      sweepHistory,
      quickPresets,
      recentTransactions,
    };

    return jsonNoStore(payload);
  } catch (err) {
    return handleRouteError(err);
  }
}
