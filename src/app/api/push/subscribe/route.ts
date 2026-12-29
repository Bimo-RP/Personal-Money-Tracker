import { requireAuthenticatedUser } from "@/lib/supabase/auth";
import { jsonErrorNoStore, jsonNoStore } from "@/lib/http/response";
import { isValidReminderTimeWib } from "@/lib/push/reminder-eligibility";
import {
  handleRouteError,
  mapPostgrestError,
  readJsonBody,
} from "@/lib/validation/finance";

function isValidPushEndpoint(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (trimmed.length < 10 || trimmed.length > 2048) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function isValidPushKey(
  value: unknown,
  minLen: number,
  maxLen: number
): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  return trimmed.length >= minLen && trimmed.length <= maxLen;
}

export async function POST(request: Request) {
  try {
    const { user, supabase } = await requireAuthenticatedUser();
    const body = await readJsonBody(request);
    if (!body) return jsonErrorNoStore("Invalid JSON body", 400);

    const endpoint = body.endpoint;
    const p256dh = body.p256dh;
    const auth = body.auth;

    if (!isValidPushEndpoint(endpoint)) {
      return jsonErrorNoStore("endpoint must be a valid HTTPS push URL", 400);
    }
    if (!isValidPushKey(p256dh, 10, 512)) {
      return jsonErrorNoStore("p256dh key is required", 400);
    }
    if (!isValidPushKey(auth, 8, 256)) {
      return jsonErrorNoStore("auth key is required", 400);
    }

    const reminderTime = body.daily_reminder_time_wib;
    if (reminderTime !== undefined && !isValidReminderTimeWib(reminderTime)) {
      return jsonErrorNoStore(
        "daily_reminder_time_wib must be in HH:MM 24-hour format (00:00–23:59)",
        400
      );
    }

    const enableReminder =
      body.daily_reminder_enabled === undefined
        ? true
        : Boolean(body.daily_reminder_enabled);

    const userAgentHeader = request.headers.get("user-agent");
    const userAgent = userAgentHeader ? userAgentHeader.slice(0, 512) : null;

    const { error: bootErr } = await supabase.rpc("ensure_user_bootstrap");
    if (bootErr) return mapPostgrestError(bootErr);

    const { data: subscription, error: subErr } = await supabase
      .from("push_subscriptions")
      .upsert(
        {
          user_id: user.id,
          endpoint: endpoint.trim(),
          p256dh: p256dh.trim(),
          auth: auth.trim(),
          user_agent: userAgent,
        },
        { onConflict: "user_id,endpoint" }
      )
      .select("id, endpoint, created_at, updated_at")
      .single();

    if (subErr || !subscription) {
      return subErr
        ? mapPostgrestError(subErr)
        : jsonErrorNoStore("Failed to store push subscription", 500);
    }

    const settingsUpdate: {
      daily_reminder_enabled: boolean;
      daily_reminder_time_wib?: string;
    } = {
      daily_reminder_enabled: enableReminder,
    };
    if (reminderTime !== undefined) {
      settingsUpdate.daily_reminder_time_wib = reminderTime;
    }

    const { data: settings, error: settingsErr } = await supabase
      .from("user_settings")
      .update(settingsUpdate)
      .eq("user_id", user.id)
      .select("*")
      .single();

    if (settingsErr || !settings) {
      return settingsErr
        ? mapPostgrestError(settingsErr)
        : jsonErrorNoStore("Failed to update reminder settings", 500);
    }

    return jsonNoStore({ subscribed: true, subscription, settings });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const { user, supabase } = await requireAuthenticatedUser();
    const body = (await readJsonBody(request)) ?? {};

    const endpoint = typeof body.endpoint === "string" ? body.endpoint.trim() : "";
    const disableReminder = Boolean(body.disable_reminder);

    if (endpoint) {
      const { error: delErr } = await supabase
        .from("push_subscriptions")
        .delete()
        .eq("user_id", user.id)
        .eq("endpoint", endpoint);
      if (delErr) return mapPostgrestError(delErr);
    } else if (disableReminder) {
      const { error: delAllErr } = await supabase
        .from("push_subscriptions")
        .delete()
        .eq("user_id", user.id);
      if (delAllErr) return mapPostgrestError(delAllErr);
    }

    let settings = null;
    if (disableReminder) {
      const { error: bootErr } = await supabase.rpc("ensure_user_bootstrap");
      if (bootErr) return mapPostgrestError(bootErr);

      const { data: updatedSettings, error: settingsErr } = await supabase
        .from("user_settings")
        .update({ daily_reminder_enabled: false })
        .eq("user_id", user.id)
        .select("*")
        .single();
      if (settingsErr) return mapPostgrestError(settingsErr);
      settings = updatedSettings;
    }

    return jsonNoStore({ unsubscribed: true, settings });
  } catch (err) {
    return handleRouteError(err);
  }
}
