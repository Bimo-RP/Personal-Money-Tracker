import type { PostgrestError } from "@supabase/supabase-js";
import type {
  EnvelopeType,
  SpendLayer,
  SweepMode,
  TransactionType,
  WalletType,
} from "@/types/database";
import { isIsoDateString } from "@/lib/finance/timezone";
import { jsonErrorNoStore } from "@/lib/http/response";
import { UnauthorizedError } from "@/lib/supabase/auth";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_REGEX.test(value);
}

export function isValidIsoDate(value: unknown): value is string {
  return typeof value === "string" && isIsoDateString(value);
}

export function isValidIsoTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || value.trim().length === 0) return false;
  return !Number.isNaN(Date.parse(value));
}

export function isSafeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

export function isPositiveIdrInt(value: unknown): value is number {
  return isSafeInteger(value) && value > 0;
}

export function isNonNegativeIdrInt(value: unknown): value is number {
  return isSafeInteger(value) && value >= 0;
}

export function isWalletType(value: unknown): value is WalletType {
  return value === "BANK" || value === "E_WALLET" || value === "CASH";
}

export function isTransactionType(value: unknown): value is TransactionType {
  return value === "INCOME" || value === "EXPENSE" || value === "TRANSFER";
}

export function isSpendLayer(value: unknown): value is SpendLayer {
  return value === "BASE_NEED" || value === "CONVENIENCE_LEAK";
}

export function isEnvelopeType(value: unknown): value is EnvelopeType {
  return (
    value === "RESETTING_BUFFER" ||
    value === "HARD_CAP" ||
    value === "SINKING_FUND"
  );
}

export function isSweepMode(value: unknown): value is SweepMode {
  return value === "RINGFENCE" || value === "INSTANT_VAULT";
}

export function parseOptionalTrimmedText(
  value: unknown,
  maxLength: number
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (value === undefined || value === null) {
    return { ok: true, value: null };
  }
  if (typeof value !== "string") {
    return { ok: false, error: "Expected a text value" };
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return { ok: true, value: null };
  }
  if (trimmed.length > maxLength) {
    return { ok: false, error: `Text exceeds maximum length of ${maxLength}` };
  }
  return { ok: true, value: trimmed };
}

export function parseRequiredTrimmedText(
  value: unknown,
  label: string,
  maxLength: number
): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof value !== "string") {
    return { ok: false, error: `${label} is required` };
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength) {
    return {
      ok: false,
      error: `${label} must be between 1 and ${maxLength} characters`,
    };
  }
  return { ok: true, value: trimmed };
}

export async function readJsonBody(
  request: Request
): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = await request.json();
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Translates PostgreSQL / Supabase RPC errors into safe, user-facing HTTP responses
 * without leaking internal stack traces.
 */
export function mapPostgrestError(error: PostgrestError) {
  const msg = error.message ?? "Database operation failed";

  if (
    msg.includes(
      "Delete the linked savings sweep vault transfer before reversing this bill payment"
    )
  ) {
    return jsonErrorNoStore(
      "This bill payment has a completed savings sweep transfer to a vault. Delete that vault transfer transaction first before reversing the bill payment.",
      409
    );
  }

  if (error.code === "42501") {
    return jsonErrorNoStore(msg, 403);
  }
  if (error.code === "22023" || error.code === "23514") {
    return jsonErrorNoStore(msg, 400);
  }
  if (error.code === "23505") {
    return jsonErrorNoStore("A duplicate record already exists.", 409);
  }
  if (error.code === "23503") {
    return jsonErrorNoStore(
      "Operation blocked because linked financial records exist.",
      409
    );
  }

  return jsonErrorNoStore(msg, 500);
}

export function handleRouteError(err: unknown) {
  if (err instanceof UnauthorizedError) {
    return jsonErrorNoStore("Authentication required", 401);
  }
  return jsonErrorNoStore("Unexpected server error", 500);
}
