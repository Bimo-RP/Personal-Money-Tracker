import { requireAuthenticatedUser } from "@/lib/supabase/auth";
import { jsonErrorNoStore, jsonNoStore } from "@/lib/http/response";
import {
  addDaysToIsoDate,
  getBudgetCycleBounds,
  getWibDateString,
} from "@/lib/finance/timezone";
import { computeEnvelopeStates } from "@/lib/finance/safe-to-spend";
import {
  handleRouteError,
  isEnvelopeType,
  isPositiveIdrInt,
  isUuid,
  mapPostgrestError,
  parseRequiredTrimmedText,
  readJsonBody,
} from "@/lib/validation/finance";

export async function GET() {
  try {
    const { supabase } = await requireAuthenticatedUser();

    const { data: settings, error: settingsErr } = await supabase.rpc(
      "ensure_user_bootstrap"
    );
    if (settingsErr || !settings) {
      return settingsErr
        ? mapPostgrestError(settingsErr)
        : jsonErrorNoStore("Failed to load user settings", 500);
    }

    const todayWib = getWibDateString();
    const bounds = getBudgetCycleBounds(todayWib, settings.cycle_start_day);
    const nextDayIso = `${addDaysToIsoDate(todayWib, 1)}T00:00:00+07:00`;

    const [envRes, txRes] = await Promise.all([
      supabase
        .from("envelopes")
        .select("*")
        .order("is_active", { ascending: false })
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true }),
      supabase
        .from("transactions")
        .select("type, envelope_id, amount, fee_amount, occurred_at")
        .eq("type", "EXPENSE")
        .not("envelope_id", "is", null)
        .gte("occurred_at", bounds.cycleStartIso)
        .lt("occurred_at", nextDayIso),
    ]);

    if (envRes.error) return mapPostgrestError(envRes.error);
    if (txRes.error) return mapPostgrestError(txRes.error);

    const envelopes = computeEnvelopeStates(
      envRes.data ?? [],
      txRes.data ?? [],
      bounds.cycleStartIso,
      nextDayIso
    );

    return jsonNoStore({ envelopes, cycleBounds: bounds });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    const { user, supabase } = await requireAuthenticatedUser();
    const body = await readJsonBody(request);
    if (!body) return jsonErrorNoStore("Invalid JSON body", 400);

    const nameRes = parseRequiredTrimmedText(body.name, "Envelope name", 60);
    if (!nameRes.ok) return jsonErrorNoStore(nameRes.error, 400);

    if (!isEnvelopeType(body.envelope_type)) {
      return jsonErrorNoStore(
        "envelope_type must be RESETTING_BUFFER, HARD_CAP, or SINKING_FUND",
        400
      );
    }

    if (!isPositiveIdrInt(body.monthly_allocation)) {
      return jsonErrorNoStore(
        "monthly_allocation must be a positive whole-Rupiah integer",
        400
      );
    }

    const { data: envelope, error } = await supabase
      .from("envelopes")
      .insert({
        user_id: user.id,
        name: nameRes.value,
        envelope_type: body.envelope_type,
        monthly_allocation: body.monthly_allocation,
        rollover_unused_to_savings: Boolean(body.rollover_unused_to_savings),
        is_active: true,
      })
      .select("*")
      .single();

    if (error || !envelope) {
      return error
        ? mapPostgrestError(error)
        : jsonErrorNoStore("Failed to create envelope", 500);
    }

    return jsonNoStore({ envelope }, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PATCH(request: Request) {
  try {
    const { user, supabase } = await requireAuthenticatedUser();
    const body = await readJsonBody(request);
    if (!body) return jsonErrorNoStore("Invalid JSON body", 400);

    if (!isUuid(body.id)) {
      return jsonErrorNoStore("id must be a valid UUID", 400);
    }

    const updates: {
      name?: string;
      envelope_type?: string;
      monthly_allocation?: number;
      rollover_unused_to_savings?: boolean;
      is_active?: boolean;
    } = {};

    if (body.name !== undefined) {
      const nameRes = parseRequiredTrimmedText(body.name, "Envelope name", 60);
      if (!nameRes.ok) return jsonErrorNoStore(nameRes.error, 400);
      updates.name = nameRes.value;
    }
    if (body.envelope_type !== undefined) {
      if (!isEnvelopeType(body.envelope_type)) {
        return jsonErrorNoStore(
          "envelope_type must be RESETTING_BUFFER, HARD_CAP, or SINKING_FUND",
          400
        );
      }
      updates.envelope_type = body.envelope_type;
    }
    if (body.monthly_allocation !== undefined) {
      if (!isPositiveIdrInt(body.monthly_allocation)) {
        return jsonErrorNoStore(
          "monthly_allocation must be a positive whole-Rupiah integer",
          400
        );
      }
      updates.monthly_allocation = body.monthly_allocation;
    }
    if (body.rollover_unused_to_savings !== undefined) {
      if (typeof body.rollover_unused_to_savings !== "boolean") {
        return jsonErrorNoStore(
          "rollover_unused_to_savings must be boolean",
          400
        );
      }
      updates.rollover_unused_to_savings = body.rollover_unused_to_savings;
    }
    if (body.is_active !== undefined) {
      if (typeof body.is_active !== "boolean") {
        return jsonErrorNoStore("is_active must be boolean", 400);
      }
      updates.is_active = body.is_active;
    }

    if (Object.keys(updates).length === 0) {
      return jsonErrorNoStore("No valid fields provided to update", 400);
    }

    const { data: envelope, error } = await supabase
      .from("envelopes")
      .update(updates)
      .eq("id", body.id)
      .eq("user_id", user.id)
      .select("*")
      .maybeSingle();

    if (error) return mapPostgrestError(error);
    if (!envelope) return jsonErrorNoStore("Envelope not found", 404);

    return jsonNoStore({ envelope });
  } catch (err) {
    return handleRouteError(err);
  }
}
