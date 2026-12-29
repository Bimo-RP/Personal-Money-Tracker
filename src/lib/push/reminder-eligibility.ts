import { getWibDateTimeParts } from "@/lib/finance/timezone";

export const REMINDER_TIME_WIB_REGEX = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

export interface ReminderCandidate {
  daily_reminder_enabled: boolean;
  daily_reminder_time_wib: string;
  last_reminded_wib_date: string | null;
}

export interface PrivacySafePushPayload {
  title: string;
  body: string;
  url: "/capture" | "/capture?wallet=cash" | "/wallets?quickSync=cash";
  tag: string;
}

export function isValidReminderTimeWib(value: unknown): value is string {
  return typeof value === "string" && REMINDER_TIME_WIB_REGEX.test(value);
}

/**
 * Formats an instant as "HH:MM" in Asia/Jakarta (WIB, UTC+7).
 */
export function getWibTimeHHMM(now: Date | string = new Date()): string {
  const { hour, minute } = getWibDateTimeParts(now);
  const hh = hour < 10 ? `0${hour}` : String(hour);
  const mm = minute < 10 ? `0${minute}` : String(minute);
  return `${hh}:${mm}`;
}

/**
 * Pure WIB daily reminder eligibility & same-day deduplication check:
 * - Requires daily_reminder_enabled === true
 * - Requires valid HH:MM daily_reminder_time_wib
 * - Requires current WIB HH:MM >= daily_reminder_time_wib
 * - Requires last_reminded_wib_date !== todayWibDate (at most 1 reminder per WIB day)
 */
export function isUserDueForDailyReminder(
  candidate: ReminderCandidate,
  now: Date | string = new Date()
): boolean {
  if (!candidate.daily_reminder_enabled) return false;
  if (!isValidReminderTimeWib(candidate.daily_reminder_time_wib)) return false;

  const parts = getWibDateTimeParts(now);
  const todayWib = parts.dateStr;

  if (candidate.last_reminded_wib_date === todayWib) {
    return false;
  }

  const nowHHMM = getWibTimeHHMM(now);
  return nowHHMM >= candidate.daily_reminder_time_wib;
}

/**
 * Privacy-safe generic push payload: NEVER includes balances, wallet names, or IDR figures.
 */
export function buildPrivacySafeReminderPayload(
  kind: "daily" | "test"
): PrivacySafePushPayload {
  if (kind === "test") {
    return {
      title: "Evening check-in (Test)",
      body: "Push reminders are active on this device. No balances are ever sent in notifications.",
      url: "/capture",
      tag: "pmt-test-reminder",
    };
  }
  return {
    title: "Evening check-in",
    body: "Any cash or e-wallet spending left to log before midnight WIB?",
    url: "/capture",
    tag: "pmt-daily-reminder",
  };
}

/**
 * Identifies dead/expired Web Push subscriptions (HTTP 404 or 410) for automatic pruning.
 */
export function isPushEndpointGoneError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const statusCode = (err as { statusCode?: unknown }).statusCode;
  return statusCode === 404 || statusCode === 410;
}
