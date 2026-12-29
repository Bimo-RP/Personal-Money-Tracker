import { requireAuthenticatedUser } from "@/lib/supabase/auth";
import { jsonErrorNoStore, jsonNoStore } from "@/lib/http/response";
import { isValidReminderTimeWib } from "@/lib/push/reminder-eligibility";
import {
  handleRouteError,
  isSafeInteger,
  isSweepMode,
  isUuid,
  mapPostgrestError,
  readJsonBody,
} from "@/lib/validation/finance";

export async function GET() {
  try {
    const { supabase } = await requireAuthenticatedUser();
    const { data: settings, error } = await supabase.rpc(
      "ensure_user_bootstrap"
    );

    if (error || !settings) {
      return error
        ? mapPostgrestError(error)
        : jsonErrorNoStore("Failed to load user settings", 500);
    }

    return jsonNoStore({ settings });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PATCH(request: Request) {
  try {
    const { user, supabase } = await requireAuthenticatedUser();
    const body = await readJsonBody(request);
    if (!body) return jsonErrorNoStore("Invalid JSON body", 400);

    const updates: {
      cycle_start_day?: number;
      bill_variance_sweep_mode?: string;
      default_savings_vault_id?: string | null;
      daily_reminder_enabled?: boolean;
      daily_reminder_time_wib?: string;
    } = {};

    if (body.daily_reminder_enabled !== undefined) {
      if (typeof body.daily_reminder_enabled !== "boolean") {
        return jsonErrorNoStore(
          "daily_reminder_enabled must be a boolean",
          400
        );
      }
      updates.daily_reminder_enabled = body.daily_reminder_enabled;
    }

    if (body.daily_reminder_time_wib !== undefined) {
      if (!isValidReminderTimeWib(body.daily_reminder_time_wib)) {
        return jsonErrorNoStore(
          "daily_reminder_time_wib must be in HH:MM 24-hour format (00:00–23:59)",
          400
        );
      }
      updates.daily_reminder_time_wib = body.daily_reminder_time_wib;
    }

    if (body.cycle_start_day !== undefined) {
      if (
        !isSafeInteger(body.cycle_start_day) ||
        body.cycle_start_day < 1 ||
        body.cycle_start_day > 28
      ) {
        return jsonErrorNoStore(
          "cycle_start_day must be an integer between 1 and 28",
          400
        );
      }
      updates.cycle_start_day = body.cycle_start_day;
    }

    if (body.bill_variance_sweep_mode !== undefined) {
      if (!isSweepMode(body.bill_variance_sweep_mode)) {
        return jsonErrorNoStore(
          "bill_variance_sweep_mode must be RINGFENCE or INSTANT_VAULT",
          400
        );
      }
      updates.bill_variance_sweep_mode = body.bill_variance_sweep_mode;
    }

    if (body.default_savings_vault_id !== undefined) {
      if (body.default_savings_vault_id === null) {
        updates.default_savings_vault_id = null;
      } else {
        if (!isUuid(body.default_savings_vault_id)) {
          return jsonErrorNoStore(
            "default_savings_vault_id must be a valid UUID or null",
            400
          );
        }
        const { data: vault } = await supabase
          .from("wallets")
          .select("id, is_savings_vault, is_archived")
          .eq("id", body.default_savings_vault_id)
          .eq("user_id", user.id)
          .maybeSingle();

        if (!vault || !vault.is_savings_vault || vault.is_archived) {
          return jsonErrorNoStore(
            "default_savings_vault_id must reference an active Savings Vault wallet",
            400
          );
        }
        updates.default_savings_vault_id = vault.id;
      }
    }

    if (Object.keys(updates).length === 0) {
      return jsonErrorNoStore("No valid settings provided to update", 400);
    }

    const { error: bootErr } = await supabase.rpc("ensure_user_bootstrap");
    if (bootErr) return mapPostgrestError(bootErr);

    const { data: settings, error } = await supabase
      .from("user_settings")
      .update(updates)
      .eq("user_id", user.id)
      .select("*")
      .single();

    if (error || !settings) {
      return error
        ? mapPostgrestError(error)
        : jsonErrorNoStore("Failed to update settings", 500);
    }

    return jsonNoStore({ settings });
  } catch (err) {
    return handleRouteError(err);
  }
}
