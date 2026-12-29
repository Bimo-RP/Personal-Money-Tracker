import * as webpush from "web-push";
import {
  isPushEndpointGoneError,
  type PrivacySafePushPayload,
} from "./reminder-eligibility";

export interface PushSubscriptionTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface WebPushSendResult {
  ok: boolean;
  gone: boolean;
  statusCode?: number;
  error?: string;
}

export function isVapidConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() &&
      process.env.VAPID_PRIVATE_KEY?.trim()
  );
}

function configureVapid(): { ok: true } | { ok: false; error: string } {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject =
    process.env.VAPID_SUBJECT?.trim() || "mailto:reminders@money-tracker.local";

  if (!publicKey || !privateKey) {
    return {
      ok: false,
      error:
        "Web Push VAPID keys are not configured on the server (NEXT_PUBLIC_VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY).",
    };
  }

  webpush.setVapidDetails(subject, publicKey, privateKey);
  return { ok: true };
}

export async function sendPrivacySafePush(
  target: PushSubscriptionTarget,
  payload: PrivacySafePushPayload
): Promise<WebPushSendResult> {
  const config = configureVapid();
  if (!config.ok) {
    return { ok: false, gone: false, error: config.error };
  }

  try {
    await webpush.sendNotification(
      {
        endpoint: target.endpoint,
        keys: {
          p256dh: target.p256dh,
          auth: target.auth,
        },
      },
      JSON.stringify(payload),
      {
        TTL: 60 * 60 * 6, // 6 hours
        urgency: "normal",
      }
    );
    return { ok: true, gone: false };
  } catch (err) {
    const statusCode =
      err && typeof err === "object" && "statusCode" in err
        ? Number((err as { statusCode?: unknown }).statusCode)
        : undefined;
    const message =
      err instanceof Error ? err.message : "Failed to deliver push notification";
    return {
      ok: false,
      gone: isPushEndpointGoneError(err),
      statusCode: Number.isFinite(statusCode) ? statusCode : undefined,
      error: message,
    };
  }
}
