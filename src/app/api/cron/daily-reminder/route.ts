import { timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { getWibDateString } from "@/lib/finance/timezone";
import { jsonErrorNoStore, jsonNoStore } from "@/lib/http/response";
import {
  buildPrivacySafeReminderPayload,
  isUserDueForDailyReminder,
} from "@/lib/push/reminder-eligibility";
import {
  isVapidConfigured,
  sendPrivacySafePush,
} from "@/lib/push/web-push-server";

function isAuthorizedCronRequest(request: Request): boolean {
  const expectedSecret = process.env.CRON_SECRET?.trim();
  if (!expectedSecret) {
    return false;
  }

  const authHeader = request.headers.get("authorization") ?? "";
  const prefix = "Bearer ";
  if (!authHeader.startsWith(prefix)) {
    return false;
  }

  const provided = authHeader.slice(prefix.length).trim();
  const expectedBuf = Buffer.from(expectedSecret, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");

  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }

  return timingSafeEqual(expectedBuf, providedBuf);
}

/**
 * Strictly isolated server-only Supabase admin client for the cron route ONLY.
 * Never exported, never imported in client bundles or user-facing API routes.
 */
function createCronAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceRoleKey) {
    return null;
  }
  return createClient<Database>(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

async function handleDailyReminderCron(request: Request) {
  if (!isAuthorizedCronRequest(request)) {
    return jsonErrorNoStore("Unauthorized cron invocation", 401);
  }

  if (!isVapidConfigured()) {
    return jsonErrorNoStore(
      "Web Push VAPID keys are not configured on the server",
      503
    );
  }

  const adminSupabase = createCronAdminClient();
  if (!adminSupabase) {
    return jsonErrorNoStore(
      "SUPABASE_SERVICE_ROLE_KEY is not configured for cron reminders",
      503
    );
  }

  const now = new Date();
  const todayWib = getWibDateString(now);

  // Fetch enabled reminder users (privacy-safe: only user_id + schedule columns, zero balances)
  const { data: candidates, error: settingsError } = await adminSupabase
    .from("user_settings")
    .select(
      "user_id, daily_reminder_enabled, daily_reminder_time_wib, last_reminded_wib_date"
    )
    .eq("daily_reminder_enabled", true);

  if (settingsError) {
    return jsonErrorNoStore("Failed to query reminder schedules", 500);
  }

  const dueUserIds = (candidates ?? [])
    .filter((row) => isUserDueForDailyReminder(row, now))
    .map((row) => row.user_id);

  if (dueUserIds.length === 0) {
    return jsonNoStore({
      ok: true,
      todayWib,
      dueUsers: 0,
      notifiedUsers: 0,
      sentDeliveries: 0,
      prunedSubscriptions: 0,
    });
  }

  const { data: subscriptions, error: subsError } = await adminSupabase
    .from("push_subscriptions")
    .select("id, user_id, endpoint, p256dh, auth")
    .in("user_id", dueUserIds);

  if (subsError) {
    return jsonErrorNoStore("Failed to query push subscriptions", 500);
  }

  const payload = buildPrivacySafeReminderPayload("daily");
  const notifiedUserIds = new Set<string>();
  const staleSubIds: string[] = [];
  let sentDeliveries = 0;

  for (const sub of subscriptions ?? []) {
    const result = await sendPrivacySafePush(
      {
        endpoint: sub.endpoint,
        p256dh: sub.p256dh,
        auth: sub.auth,
      },
      payload
    );

    if (result.ok) {
      sentDeliveries += 1;
      notifiedUserIds.add(sub.user_id);
    } else if (result.gone) {
      staleSubIds.push(sub.id);
    }
  }

  if (staleSubIds.length > 0) {
    await adminSupabase
      .from("push_subscriptions")
      .delete()
      .in("id", staleSubIds);
  }

  const notifiedList = Array.from(notifiedUserIds);
  if (notifiedList.length > 0) {
    await adminSupabase
      .from("user_settings")
      .update({ last_reminded_wib_date: todayWib })
      .in("user_id", notifiedList);
  }

  return jsonNoStore({
    ok: true,
    todayWib,
    dueUsers: dueUserIds.length,
    notifiedUsers: notifiedList.length,
    sentDeliveries,
    prunedSubscriptions: staleSubIds.length,
  });
}

export async function GET(request: Request) {
  return handleDailyReminderCron(request);
}

export async function POST(request: Request) {
  return handleDailyReminderCron(request);
}
