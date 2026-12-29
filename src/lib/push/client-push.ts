"use client";

export interface BrowserPushKeysPayload {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export function isWebPushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

export function isIosBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return /iPhone|iPad|iPod/i.test(ua);
}

export function isStandalonePwa(): boolean {
  if (typeof window === "undefined") return false;
  const mediaStandalone =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(display-mode: standalone)").matches;
  const iosStandalone =
    "standalone" in navigator &&
    Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
  return mediaStandalone || iosStandalone;
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function serializePushSubscription(
  sub: PushSubscription
): BrowserPushKeysPayload | null {
  const json = sub.toJSON();
  const endpoint = json.endpoint ?? sub.endpoint;
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!endpoint || !p256dh || !auth) return null;
  return { endpoint, p256dh, auth };
}

export async function getActivePushSubscription(): Promise<PushSubscription | null> {
  if (!isWebPushSupported()) return null;
  try {
    const reg = await navigator.serviceWorker.getRegistration("/");
    if (!reg) return null;
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function subscribeDeviceToWebPush(
  vapidPublicKey: string
): Promise<BrowserPushKeysPayload> {
  if (!isWebPushSupported()) {
    throw new Error("Push notifications are not supported in this browser.");
  }

  let reg = await navigator.serviceWorker.getRegistration("/");
  if (!reg) {
    reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  }
  await navigator.serviceWorker.ready;

  const existing = await reg.pushManager.getSubscription();
  if (existing) {
    const serialized = serializePushSubscription(existing);
    if (serialized) return serialized;
  }

  const created = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
  });

  const serialized = serializePushSubscription(created);
  if (!serialized) {
    throw new Error("Browser returned an incomplete push subscription.");
  }
  return serialized;
}

/**
 * Best-effort unsubscribe on current device + server removal (used by Settings toggle & Zero-Leak Logout).
 */
export async function unsubscribeCurrentDevicePush(options?: {
  disableReminderSetting?: boolean;
}): Promise<void> {
  if (typeof window === "undefined") return;
  const existing = await getActivePushSubscription();
  const endpoint = existing?.endpoint ?? null;

  try {
    await fetch("/api/push/subscribe", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      body: JSON.stringify({
        endpoint,
        disable_reminder: options?.disableReminderSetting ?? false,
      }),
    });
  } catch {
    // Best-effort during offline logout
  }

  if (existing) {
    try {
      await existing.unsubscribe();
    } catch {
      // Ignore browser unsubscribe errors
    }
  }
}
