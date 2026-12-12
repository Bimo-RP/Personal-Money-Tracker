import type { IdrAmount } from "@/types/domain";

/**
 * Guardrail: ALL monetary amounts in this application are whole-Rupiah integers (IDR).
 * Never use floating-point arithmetic for balances, reserves, or allowances.
 */
export function assertSafeIdrInteger(
  value: unknown,
  label = "amount"
): IdrAmount {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new RangeError(
      `${label} must be a safe whole-Rupiah integer (received ${String(value)})`
    );
  }
  return value;
}

export function assertPositiveIdr(
  value: unknown,
  label = "amount"
): IdrAmount {
  const intVal = assertSafeIdrInteger(value, label);
  if (intVal <= 0) {
    throw new RangeError(`${label} must be greater than Rp 0`);
  }
  return intVal;
}

export function assertNonNegativeIdr(
  value: unknown,
  label = "amount"
): IdrAmount {
  const intVal = assertSafeIdrInteger(value, label);
  if (intVal < 0) {
    throw new RangeError(`${label} cannot be negative`);
  }
  return intVal;
}

function groupThousandsDot(absInt: number): string {
  return String(absInt).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

export interface FormatIdrOptions {
  showPlus?: boolean;
  compact?: boolean;
}

/**
 * Deterministically formats whole-Rupiah integers without relying on locale-dependent
 * Intl NBSP characters or floating-point rounding.
 * Examples:
 *  - 25000  -> "Rp 25.000"
 *  - -25000 -> "-Rp 25.000"
 *  - 0      -> "Rp 0"
 */
export function formatIdr(
  amount: IdrAmount,
  options: FormatIdrOptions = {}
): string {
  const safe = assertSafeIdrInteger(amount, "amount");
  const isNegative = safe < 0;
  const absVal = Math.abs(safe);

  const prefix = isNegative
    ? "-Rp "
    : options.showPlus && safe > 0
      ? "+Rp "
      : "Rp ";

  if (options.compact) {
    if (absVal >= 1_000_000_000 && absVal % 1_000_000_000 === 0) {
      return `${prefix}${absVal / 1_000_000_000}M`;
    }
    if (absVal >= 1_000_000 && absVal % 100_000 === 0) {
      const wholeJt = Math.trunc(absVal / 1_000_000);
      const tenths = Math.trunc((absVal % 1_000_000) / 100_000);
      return tenths === 0
        ? `${prefix}${wholeJt}jt`
        : `${prefix}${wholeJt},${tenths}jt`;
    }
    if (absVal >= 1_000 && absVal % 1_000 === 0 && absVal < 1_000_000) {
      return `${prefix}${absVal / 1_000}k`;
    }
  }

  return `${prefix}${groupThousandsDot(absVal)}`;
}

/**
 * Pure integer scaling for decimal shorthand like "1.5jt" or "2.5k" without JS floats.
 * Example: scaleDecimalShorthand("1", "5", 1_000_000) -> 1_500_000.
 * Returns null if fractional digits would produce sub-Rupiah decimals.
 */
function scaleDecimalShorthand(
  wholeStr: string,
  fracStr: string,
  multiplier: number
): IdrAmount | null {
  const whole = Number.parseInt(wholeStr, 10);
  if (!Number.isSafeInteger(whole)) return null;

  let total = whole * multiplier;
  if (!Number.isSafeInteger(total)) return null;

  if (fracStr.length > 0) {
    const scalePower = 10 ** fracStr.length;
    if (multiplier % scalePower !== 0) {
      return null;
    }
    const fracInt = Number.parseInt(fracStr, 10);
    if (!Number.isSafeInteger(fracInt)) return null;
    total += fracInt * (multiplier / scalePower);
  }

  return Number.isSafeInteger(total) ? total : null;
}

/**
 * Parses Indonesian Rupiah user inputs into an exact non-negative whole-Rupiah integer.
 * Supports:
 *  - Plain & formatted integers: "25000", "25.000", "Rp 25.000", "25,000", "3.000.000"
 *  - Shorthand suffixes: "25k", "25rb", "25ribu", "2.5k" (2500), "1.5jt", "1,5juta"
 * Rejects:
 *  - Negative values (unless allowSigned = true), empty strings, non-numeric junk,
 *    or sub-Rupiah decimals like "10.5" or "2500.50".
 */
export function parseIdrInput(
  raw: string,
  options: { allowNegative?: boolean } = {}
): IdrAmount | null {
  if (typeof raw !== "string") return null;
  let cleaned = raw.trim().toLowerCase();
  if (!cleaned) return null;

  let sign = 1;
  if (cleaned.startsWith("-")) {
    if (!options.allowNegative) return null;
    sign = -1;
    cleaned = cleaned.slice(1).trim();
  } else if (cleaned.startsWith("+")) {
    cleaned = cleaned.slice(1).trim();
  }

  // Strip leading "rp" or "idr" currency label
  cleaned = cleaned.replace(/^(rp\.?|idr)\s*/i, "").replace(/\s+/g, "");
  if (!cleaned) return null;

  // Shorthand multiplier check (k / rb / ribu / jt / juta)
  const shorthandMatch = cleaned.match(
    /^(\d+)(?:[.,](\d+))?(k|rb|ribu|jt|juta)$/
  );
  if (shorthandMatch) {
    const [, wholePart, fracPart = "", unit] = shorthandMatch;
    const multiplier = unit === "jt" || unit === "juta" ? 1_000_000 : 1_000;
    const scaled = scaleDecimalShorthand(wholePart, fracPart, multiplier);
    if (scaled === null) return null;
    const signed = scaled * sign;
    return Number.isSafeInteger(signed) ? signed : null;
  }

  // Plain integer digits: "25000"
  if (/^\d+$/.test(cleaned)) {
    const parsed = Number.parseInt(cleaned, 10) * sign;
    return Number.isSafeInteger(parsed) ? parsed : null;
  }

  // Thousands-grouped integer: "25.000", "3.000.000", "25,000", "3,000,000"
  // Strictly requires exact 3-digit groups so "10.5" or "2500.50" is rejected!
  if (/^\d{1,3}(?:\.\d{3})+$/.test(cleaned) || /^\d{1,3}(?:,\d{3})+$/.test(cleaned)) {
    const digitsOnly = cleaned.replace(/[.,]/g, "");
    const parsed = Number.parseInt(digitsOnly, 10) * sign;
    return Number.isSafeInteger(parsed) ? parsed : null;
  }

  return null;
}

/**
 * Pure integer floor division matching PostgreSQL BIGINT allowance logic.
 * Returns 0 when numerator <= 0 (deficit is tracked separately in start_of_day_free_pool).
 */
export function computeDailyAllowanceInt(
  startOfDayFreePool: IdrAmount,
  daysRemaining: number
): IdrAmount {
  const safePool = assertSafeIdrInteger(
    startOfDayFreePool,
    "startOfDayFreePool"
  );
  const safeDays = Math.max(1, assertSafeIdrInteger(daysRemaining, "daysRemaining"));

  if (safePool <= 0) {
    return 0;
  }

  // Exact integer quotient for non-negative safe integers (identical to PostgreSQL BIGINT /)
  return Math.trunc((safePool - (safePool % safeDays)) / safeDays);
}
