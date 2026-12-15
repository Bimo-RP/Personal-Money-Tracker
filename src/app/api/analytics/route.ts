import { requireAuthenticatedUser } from "@/lib/supabase/auth";
import { jsonErrorNoStore, jsonNoStore } from "@/lib/http/response";
import { computeLeakageAnalytics } from "@/lib/finance/analytics";
import { computeEnvelopeStates } from "@/lib/finance/safe-to-spend";
import {
  addDaysToIsoDate,
  getBudgetCycleBounds,
  getWibDateString,
  wibDateToMidnightIso,
} from "@/lib/finance/timezone";
import { handleRouteError, mapPostgrestError } from "@/lib/validation/finance";
import type {
  AnalyticsPayload,
  AnalyticsRange,
  SavingsSweepLedgerItem,
} from "@/types/domain";

export async function GET(request: Request) {
  try {
    const { supabase } = await requireAuthenticatedUser();
    const { searchParams } = new URL(request.url);

    const rawRange = searchParams.get("range") ?? "week";
    if (rawRange !== "week" && rawRange !== "month") {
      return jsonErrorNoStore("range must be 'week' or 'month'", 400);
    }
    const range: AnalyticsRange = rawRange;

    const todayWib = getWibDateString();

    const { data: settings, error: settingsError } = await supabase
      .from("user_settings")
      .select("cycle_start_day")
      .maybeSingle();
    if (settingsError) return mapPostgrestError(settingsError);

    const cycleStartDay = settings?.cycle_start_day ?? 1;
    const cycleBounds = getBudgetCycleBounds(todayWib, cycleStartDay);

    const periodStartWib =
      range === "week"
        ? addDaysToIsoDate(todayWib, -6)
        : cycleBounds.cycleStartDate;
    const periodEndWib =
      range === "week" ? todayWib : cycleBounds.cycleEndDate;

    const minStartDate =
      periodStartWib < cycleBounds.cycleStartDate
        ? periodStartWib
        : cycleBounds.cycleStartDate;
    const maxEndDate =
      periodEndWib > cycleBounds.cycleEndDate
        ? periodEndWib
        : cycleBounds.cycleEndDate;

    const minStartIso = wibDateToMidnightIso(minStartDate);
    const maxEndExclusiveIso = wibDateToMidnightIso(
      addDaysToIsoDate(maxEndDate, 1)
    );
    const nextDayIso = wibDateToMidnightIso(addDaysToIsoDate(todayWib, 1));

    const [
      txRes,
      envelopesRes,
      sweepsRes,
      billInstancesRes,
      recurringBillsRes,
      walletsRes,
    ] = await Promise.all([
      supabase
        .from("transactions")
        .select("*")
        .gte("occurred_at", minStartIso)
        .lt("occurred_at", maxEndExclusiveIso)
        .order("occurred_at", { ascending: false }),
      supabase
        .from("envelopes")
        .select("*")
        .eq("is_active", true)
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true }),
      supabase
        .from("savings_sweeps")
        .select("*")
        .in("status", ["RINGFENCED", "TRANSFERRED"])
        .order("created_at", { ascending: false })
        .limit(100),
      supabase
        .from("bill_instances")
        .select("id, recurring_bill_id, cycle_key"),
      supabase.from("recurring_bills").select("id, name"),
      supabase.from("wallets").select("id, name, is_savings_vault"),
    ]);

    for (const res of [
      txRes,
      envelopesRes,
      sweepsRes,
      billInstancesRes,
      recurringBillsRes,
      walletsRes,
    ]) {
      if (res.error) return mapPostgrestError(res.error);
    }

    const transactions = txRes.data ?? [];
    const envelopes = (envelopesRes.data ?? []).filter(
      (e) =>
        e.envelope_type === "RESETTING_BUFFER" || e.envelope_type === "HARD_CAP"
    );
    const sweepsRaw = (sweepsRes.data ?? []).filter(
      (s) => s.status === "RINGFENCED" || s.status === "TRANSFERRED"
    );
    const billInstances = billInstancesRes.data ?? [];
    const recurringBills = recurringBillsRes.data ?? [];
    const wallets = walletsRes.data ?? [];

    // Resolve destination vault names for transferred sweeps cleanly
    const sweepTransferIds = sweepsRaw
      .map((s) => s.transfer_transaction_id)
      .filter((id): id is string => Boolean(id));

    const transferDestMap = new Map<string, string | null>();
    for (const tx of transactions) {
      if (tx.destination_wallet_id) {
        transferDestMap.set(tx.id, tx.destination_wallet_id);
      }
    }

    const missingTransferIds = sweepTransferIds.filter(
      (id) => !transferDestMap.has(id)
    );
    if (missingTransferIds.length > 0) {
      const { data: extraTransfers, error: extraErr } = await supabase
        .from("transactions")
        .select("id, destination_wallet_id")
        .in("id", missingTransferIds);
      if (extraErr) return mapPostgrestError(extraErr);
      for (const row of extraTransfers ?? []) {
        transferDestMap.set(row.id, row.destination_wallet_id);
      }
    }

    const walletNameById = new Map(wallets.map((w) => [w.id, w.name]));
    const billNameById = new Map(recurringBills.map((rb) => [rb.id, rb.name]));
    const billInstanceById = new Map(
      billInstances.map((bi) => [bi.id, bi])
    );

    let ringfencedTotal = 0;
    let transferredTotal = 0;
    let ringfencedCount = 0;
    let transferredCount = 0;

    const sweepItems: SavingsSweepLedgerItem[] = sweepsRaw.map((sweep) => {
      if (sweep.status === "RINGFENCED") {
        ringfencedTotal += sweep.amount;
        ringfencedCount += 1;
      } else if (sweep.status === "TRANSFERRED") {
        transferredTotal += sweep.amount;
        transferredCount += 1;
      }

      const instance = sweep.bill_instance_id
        ? billInstanceById.get(sweep.bill_instance_id)
        : undefined;
      const billName = instance
        ? billNameById.get(instance.recurring_bill_id) ?? null
        : null;
      const destWalletId = sweep.transfer_transaction_id
        ? transferDestMap.get(sweep.transfer_transaction_id) ?? null
        : null;

      return {
        sweep,
        billName,
        cycleKey: instance?.cycle_key ?? null,
        destinationWalletName: destWalletId
          ? walletNameById.get(destWalletId) ?? null
          : null,
      };
    });

    const breakdown = computeLeakageAnalytics(
      transactions,
      periodStartWib,
      periodEndWib
    );

    const envelopeStates = computeEnvelopeStates(
      envelopes,
      transactions,
      cycleBounds.cycleStartIso,
      nextDayIso
    );

    const totalAllocated = envelopeStates.reduce(
      (sum, item) => sum + item.envelope.monthly_allocation,
      0
    );
    const totalSpent = envelopeStates.reduce(
      (sum, item) => sum + item.spentInCycle,
      0
    );
    const overCapCount = envelopeStates.filter((item) => item.isOverCap).length;

    const payload: AnalyticsPayload = {
      range,
      todayWib,
      periodStartWib,
      periodEndWib,
      breakdown,
      savingsSweeps: {
        ringfencedTotal,
        transferredTotal,
        lifetimeSweptTotal: ringfencedTotal + transferredTotal,
        ringfencedCount,
        transferredCount,
        sweeps: sweepItems,
      },
      envelopes: envelopeStates,
      envelopeTotals: {
        totalAllocated,
        totalSpent,
        overCapCount,
      },
    };

    return jsonNoStore(payload);
  } catch (err) {
    return handleRouteError(err);
  }
}
