import { requireAuthenticatedUser } from "@/lib/supabase/auth";
import { jsonErrorNoStore, jsonNoStore } from "@/lib/http/response";
import {
  getBudgetCycleBounds,
  getWibDateString,
  isBillScheduledFuture,
} from "@/lib/finance/timezone";
import {
  handleRouteError,
  isPositiveIdrInt,
  isSafeInteger,
  isUuid,
  isValidIsoDate,
  mapPostgrestError,
  parseRequiredTrimmedText,
  readJsonBody,
} from "@/lib/validation/finance";
import type { RecurringBillRow } from "@/types/database";

export async function GET() {
  try {
    const { supabase } = await requireAuthenticatedUser();

    const { data: snapshot, error: snapErr } = await supabase.rpc(
      "ensure_daily_snapshot",
      { p_force_recalculate: false }
    );
    if (snapErr || !snapshot) {
      return snapErr
        ? mapPostgrestError(snapErr)
        : jsonErrorNoStore("Failed to load daily snapshot", 500);
    }

    const { data: settings, error: settingsErr } = await supabase
      .from("user_settings")
      .select("*")
      .single();
    if (settingsErr || !settings) {
      return settingsErr
        ? mapPostgrestError(settingsErr)
        : jsonErrorNoStore("Failed to load user settings", 500);
    }

    const cycleBounds = getBudgetCycleBounds(
      snapshot.snapshot_date,
      settings.cycle_start_day
    );

    const [billsRes, instancesRes] = await Promise.all([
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
    ]);

    if (billsRes.error) return mapPostgrestError(billsRes.error);
    if (instancesRes.error) return mapPostgrestError(instancesRes.error);

    const recurringBills = billsRes.data ?? [];
    const templateMap = new Map<string, RecurringBillRow>(
      recurringBills.map((b) => [b.id, b])
    );

    const billInstances = (instancesRes.data ?? [])
      .map((instance) => {
        const template = templateMap.get(instance.recurring_bill_id);
        return template ? { instance, template } : null;
      })
      .filter((x): x is { instance: NonNullable<typeof instancesRes.data>[number]; template: RecurringBillRow } => x !== null);

    const scheduledFutureBills = recurringBills.filter((rb) =>
      isBillScheduledFuture(
        rb,
        cycleBounds.cycleStartDate,
        cycleBounds.cycleEndDate
      )
    );

    return jsonNoStore({
      cycleBounds,
      recurringBills,
      billInstances,
      scheduledFutureBills,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    const { user, supabase } = await requireAuthenticatedUser();
    const body = await readJsonBody(request);
    if (!body) return jsonErrorNoStore("Invalid JSON body", 400);

    const nameRes = parseRequiredTrimmedText(body.name, "Bill name", 80);
    if (!nameRes.ok) return jsonErrorNoStore(nameRes.error, 400);

    if (!isPositiveIdrInt(body.ceiling_amount)) {
      return jsonErrorNoStore(
        "ceiling_amount must be a positive whole-Rupiah integer",
        400
      );
    }

    if (
      !isSafeInteger(body.billing_day) ||
      body.billing_day < 1 ||
      body.billing_day > 31
    ) {
      return jsonErrorNoStore(
        "billing_day must be an integer between 1 and 31",
        400
      );
    }

    const startDate =
      body.start_date === undefined || body.start_date === null
        ? getWibDateString()
        : body.start_date;
    if (!isValidIsoDate(startDate)) {
      return jsonErrorNoStore("start_date must be YYYY-MM-DD", 400);
    }

    const endDate = body.end_date ?? null;
    if (endDate !== null) {
      if (!isValidIsoDate(endDate)) {
        return jsonErrorNoStore("end_date must be YYYY-MM-DD", 400);
      }
      if (endDate < startDate) {
        return jsonErrorNoStore("end_date cannot be earlier than start_date", 400);
      }
    }

    const defaultWalletId = body.default_wallet_id ?? null;
    if (defaultWalletId !== null) {
      if (!isUuid(defaultWalletId)) {
        return jsonErrorNoStore("default_wallet_id must be a valid UUID", 400);
      }
      const { data: wallet } = await supabase
        .from("wallets")
        .select("id")
        .eq("id", defaultWalletId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (!wallet) {
        return jsonErrorNoStore("Default wallet not found", 403);
      }
    }

    const categoryId = body.category_id ?? null;
    if (categoryId !== null) {
      if (!isUuid(categoryId)) {
        return jsonErrorNoStore("category_id must be a valid UUID", 400);
      }
      const { data: cat } = await supabase
        .from("categories")
        .select("id")
        .eq("id", categoryId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (!cat) {
        return jsonErrorNoStore("Category not found", 403);
      }
    }

    const { data: bill, error } = await supabase
      .from("recurring_bills")
      .insert({
        user_id: user.id,
        name: nameRes.value,
        ceiling_amount: body.ceiling_amount,
        billing_day: body.billing_day,
        start_date: startDate,
        end_date: endDate,
        default_wallet_id: defaultWalletId,
        category_id: categoryId,
        is_variable: Boolean(body.is_variable),
        is_auto_debit: Boolean(body.is_auto_debit),
        is_active: true,
      })
      .select("*")
      .single();

    if (error || !bill) {
      return error
        ? mapPostgrestError(error)
        : jsonErrorNoStore("Failed to create recurring bill", 500);
    }

    // Materialize bill_instance if due in current cycle (respects start_date & end_date)
    const { error: snapErr } = await supabase.rpc("ensure_daily_snapshot", {
      p_force_recalculate: false,
    });
    if (snapErr) return mapPostgrestError(snapErr);

    return jsonNoStore({ bill }, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}
