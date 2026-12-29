import { requireAuthenticatedUser } from "@/lib/supabase/auth";
import { jsonErrorNoStore, jsonNoStore } from "@/lib/http/response";
import { buildPrivacySafeReminderPayload } from "@/lib/push/reminder-eligibility";
import {
  isVapidConfigured,
  sendPrivacySafePush,
} from "@/lib/push/web-push-server";
import { handleRouteError, mapPostgrestError } from "@/lib/validation/finance";

export async function POST() {
  try {
    const { user, supabase } = await requireAuthenticatedUser();

    if (!isVapidConfigured()) {
      return jsonErrorNoStore(
        "Web Push VAPID keys are not configured on this server yet.",
        503
      );
    }

    const { data: subscriptions, error } = await supabase
      .from("push_subscriptions")
      .select("id, endpoint, p256dh, auth")
      .eq("user_id", user.id);

    if (error) return mapPostgrestError(error);

    if (!subscriptions || subscriptions.length === 0) {
      return jsonErrorNoStore(
        "No registered push devices found. Enable Daily Reminder on this device first.",
        400
      );
    }

    const payload = buildPrivacySafeReminderPayload("test");
    let sent = 0;
    let pruned = 0;
    let failed = 0;
    const staleIds: string[] = [];

    for (const sub of subscriptions) {
      const result = await sendPrivacySafePush(
        {
          endpoint: sub.endpoint,
          p256dh: sub.p256dh,
          auth: sub.auth,
        },
        payload
      );
      if (result.ok) {
        sent += 1;
      } else if (result.gone) {
        staleIds.push(sub.id);
        pruned += 1;
      } else {
        failed += 1;
      }
    }

    if (staleIds.length > 0) {
      await supabase
        .from("push_subscriptions")
        .delete()
        .eq("user_id", user.id)
        .in("id", staleIds);
    }

    if (sent === 0) {
      return jsonErrorNoStore(
        pruned > 0
          ? "Stored push subscription expired and was removed. Re-enable Daily Reminder to subscribe again."
          : "Push delivery failed. Please verify your notification permissions and try again.",
        502
      );
    }

    return jsonNoStore({ ok: true, sent, pruned, failed });
  } catch (err) {
    return handleRouteError(err);
  }
}
