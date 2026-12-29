export const WIB_TIMEZONE = "Asia/Jakarta" as const;
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface BudgetCycleBounds {
  /** YYYY-MM identifier matching SQL get_budget_cycle_bounds */
  cycleKey: string;
  /** Inclusive YYYY-MM-DD in Asia/Jakarta (WIB) */
  cycleStartDate: string;
  /** Inclusive YYYY-MM-DD in Asia/Jakarta (WIB) */
  cycleEndDate: string;
  /** Exact TIMESTAMPTZ string at 00:00:00+07 on cycleStartDate */
  cycleStartIso: string;
  /** Exact TIMESTAMPTZ string at 00:00:00+07 on the day AFTER cycleEndDate */
  cycleEndExclusiveIso: string;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function isIsoDateString(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function parseIsoDateParts(dateStr: string): {
  year: number;
  month: number;
  day: number;
} {
  if (!isIsoDateString(dateStr)) {
    throw new RangeError(`Invalid YYYY-MM-DD date string: ${dateStr}`);
  }
  const [year, month, day] = dateStr.split("-").map(Number);
  return { year, month, day };
}

export function formatIsoDateParts(
  year: number,
  month: number,
  day: number
): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

export function getLastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Returns the calendar date ("YYYY-MM-DD") in Asia/Jakarta (WIB, UTC+7).
 * Asia/Jakarta has no daylight saving time, so UTC+7 is exact year-round.
 */
export function getWibDateString(input: Date | string = new Date()): string {
  const date = typeof input === "string" ? new Date(input) : input;
  if (Number.isNaN(date.getTime())) {
    throw new RangeError(`Invalid date input: ${String(input)}`);
  }
  const shifted = new Date(date.getTime() + WIB_OFFSET_MS);
  return formatIsoDateParts(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate()
  );
}

export interface WibDateTimeParts {
  dateStr: string;
  monthKey: string;
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  /** 0 = Mon .. 6 = Sun in Asia/Jakarta (WIB) */
  dayOfWeek: number;
}

/**
 * Extracts exact Asia/Jakarta (WIB, UTC+7) calendar & clock components from a timestamp.
 */
export function getWibDateTimeParts(
  input: Date | string = new Date()
): WibDateTimeParts {
  const date = typeof input === "string" ? new Date(input) : input;
  if (Number.isNaN(date.getTime())) {
    throw new RangeError(`Invalid date input: ${String(input)}`);
  }
  const shifted = new Date(date.getTime() + WIB_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  const hour = shifted.getUTCHours();
  const minute = shifted.getUTCMinutes();
  // Convert JS Sun=0..Sat=6 to Mon=0..Sun=6
  const dayOfWeek = (shifted.getUTCDay() + 6) % 7;

  return {
    dateStr: formatIsoDateParts(year, month, day),
    monthKey: `${year}-${pad2(month)}`,
    year,
    month,
    day,
    hour,
    minute,
    dayOfWeek,
  };
}

const WIB_SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export function formatWibTime(input: Date | string): string {
  const { hour, minute } = getWibDateTimeParts(input);
  return `${pad2(hour)}:${pad2(minute)}`;
}

/**
 * Deterministic Asia/Jakarta (WIB) short date display, e.g. "15 Dec 2026".
 * Avoids Intl locale drift between Node SSR and mobile/desktop browsers.
 */
export function formatWibShortDate(input: Date | string): string {
  const { day, month, year } = getWibDateTimeParts(input);
  return `${day} ${WIB_SHORT_MONTHS[month - 1]} ${year}`;
}

/**
 * Deterministic Asia/Jakarta (WIB) day + short month from YYYY-MM-DD, e.g. "28 Dec".
 */
export function formatWibMonthDay(wibDateStr: string): string {
  const { day, month } = parseIsoDateParts(wibDateStr);
  return `${day} ${WIB_SHORT_MONTHS[month - 1]}`;
}

/**
 * Builds an ISO-8601 occurred_at timestamp anchored to Asia/Jakarta (WIB, +07:00):
 * - Today (or clamped future input): returns exact current instant (`now.toISOString()`).
 * - Past WIB date: returns midday `YYYY-MM-DDT12:00:00+07:00` so calendar grouping and
 *   WIB day-boundary math unambiguously attribute the expense to that exact date.
 */
export function buildWibOccurredAtIso(
  selectedWibDate: string,
  now: Date = new Date()
): string {
  const todayWib = getWibDateString(now);
  if (!isIsoDateString(selectedWibDate) || selectedWibDate >= todayWib) {
    return now.toISOString();
  }
  return `${selectedWibDate}T12:00:00+07:00`;
}

export function isMonthKey(value: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

export interface WibMonthBounds {
  monthKey: string;
  year: number;
  month: number;
  daysInMonth: number;
  monthStartDate: string;
  monthEndDate: string;
  monthStartIso: string;
  monthEndExclusiveIso: string;
}

export function getWibMonthBounds(monthKey: string): WibMonthBounds {
  if (!isMonthKey(monthKey)) {
    throw new RangeError(`Invalid YYYY-MM month key: ${monthKey}`);
  }
  const [year, month] = monthKey.split("-").map(Number);
  const daysInMonth = getLastDayOfMonth(year, month);
  const monthStartDate = formatIsoDateParts(year, month, 1);
  const monthEndDate = formatIsoDateParts(year, month, daysInMonth);

  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextMonthStartDate = formatIsoDateParts(nextYear, nextMonth, 1);

  return {
    monthKey,
    year,
    month,
    daysInMonth,
    monthStartDate,
    monthEndDate,
    monthStartIso: wibDateToMidnightIso(monthStartDate),
    monthEndExclusiveIso: wibDateToMidnightIso(nextMonthStartDate),
  };
}

export function shiftMonthKey(monthKey: string, deltaMonths: number): string {
  if (!isMonthKey(monthKey)) {
    throw new RangeError(`Invalid YYYY-MM month key: ${monthKey}`);
  }
  const [year, month] = monthKey.split("-").map(Number);
  const totalMonths = year * 12 + (month - 1) + Math.trunc(deltaMonths);
  const nextYear = Math.floor(totalMonths / 12);
  const nextMonth = (totalMonths % 12) + 1;
  return `${nextYear}-${pad2(nextMonth)}`;
}

/**
 * Returns exact ISO-8601 timestamp with +07:00 offset for 00:00:00 WIB on dateStr.
 */
export function wibDateToMidnightIso(dateStr: string): string {
  parseIsoDateParts(dateStr);
  return `${dateStr}T00:00:00+07:00`;
}

export function wibDateToMidnightMs(dateStr: string): number {
  return Date.parse(wibDateToMidnightIso(dateStr));
}

export function addDaysToIsoDate(dateStr: string, deltaDays: number): string {
  const { year, month, day } = parseIsoDateParts(dateStr);
  const utcMs = Date.UTC(year, month - 1, day) + deltaDays * DAY_MS;
  const dt = new Date(utcMs);
  return formatIsoDateParts(
    dt.getUTCFullYear(),
    dt.getUTCMonth() + 1,
    dt.getUTCDate()
  );
}

/**
 * Exact integer day difference (endDateStr - startDateStr).
 */
export function diffIsoDays(endDateStr: string, startDateStr: string): number {
  const end = parseIsoDateParts(endDateStr);
  const start = parseIsoDateParts(startDateStr);
  const endMs = Date.UTC(end.year, end.month - 1, end.day);
  const startMs = Date.UTC(start.year, start.month - 1, start.day);
  return Math.trunc((endMs - startMs) / DAY_MS);
}

/**
 * Exact TypeScript mirror of SQL `public.get_budget_cycle_bounds(p_date, p_cycle_start_day)`.
 */
export function getBudgetCycleBounds(
  dateStr: string,
  cycleStartDay = 1
): BudgetCycleBounds {
  const { year, month, day } = parseIsoDateParts(dateStr);
  const clampedStartDay = Math.min(28, Math.max(1, Math.trunc(cycleStartDay)));

  let startYear = year;
  let startMonth = month;

  if (day < clampedStartDay) {
    startMonth -= 1;
    if (startMonth === 0) {
      startMonth = 12;
      startYear -= 1;
    }
  }

  const cycleStartDate = formatIsoDateParts(
    startYear,
    startMonth,
    clampedStartDay
  );

  let nextCycleYear = startYear;
  let nextCycleMonth = startMonth + 1;
  if (nextCycleMonth === 13) {
    nextCycleMonth = 1;
    nextCycleYear += 1;
  }

  const nextCycleStartDate = formatIsoDateParts(
    nextCycleYear,
    nextCycleMonth,
    clampedStartDay
  );
  const cycleEndDate = addDaysToIsoDate(nextCycleStartDate, -1);

  return {
    cycleKey: `${startYear}-${pad2(startMonth)}`,
    cycleStartDate,
    cycleEndDate,
    cycleStartIso: wibDateToMidnightIso(cycleStartDate),
    cycleEndExclusiveIso: wibDateToMidnightIso(nextCycleStartDate),
  };
}

/**
 * Exact TypeScript mirror of SQL `public.resolve_bill_due_date(p_billing_day, p_cycle_start, p_cycle_end)`.
 */
export function resolveBillDueDate(
  billingDay: number,
  cycleStartDate: string,
  cycleEndDate: string
): string {
  const start = parseIsoDateParts(cycleStartDate);
  const end = parseIsoDateParts(cycleEndDate);
  const clampedBillDay = Math.min(31, Math.max(1, Math.trunc(billingDay)));

  const m1Last = getLastDayOfMonth(start.year, start.month);
  const cand1 = formatIsoDateParts(
    start.year,
    start.month,
    Math.min(clampedBillDay, m1Last)
  );

  if (cand1 >= cycleStartDate && cand1 <= cycleEndDate) {
    return cand1;
  }

  const m2Last = getLastDayOfMonth(end.year, end.month);
  return formatIsoDateParts(
    end.year,
    end.month,
    Math.min(clampedBillDay, m2Last)
  );
}

/**
 * Returns true if a recurring bill should materialize in [cycleStartDate, cycleEndDate].
 * Matches SQL condition: is_active AND due_date >= start_date AND (end_date IS NULL OR due_date <= end_date).
 */
export function isBillActiveInCycle(
  bill: {
    billing_day: number;
    start_date: string;
    end_date: string | null;
    is_active: boolean;
  },
  cycleStartDate: string,
  cycleEndDate: string
): boolean {
  if (!bill.is_active) return false;
  const dueDate = resolveBillDueDate(
    bill.billing_day,
    cycleStartDate,
    cycleEndDate
  );
  if (dueDate < bill.start_date) return false;
  if (bill.end_date !== null && dueDate > bill.end_date) return false;
  return true;
}

/**
 * Returns true if an active recurring bill is scheduled for a FUTURE cycle
 * (e.g., gym membership starting next month) and must NOT deduct from the current cycle's Free Pool.
 */
export function isBillScheduledFuture(
  bill: {
    billing_day: number;
    start_date: string;
    end_date: string | null;
    is_active: boolean;
  },
  cycleStartDate: string,
  cycleEndDate: string
): boolean {
  if (!bill.is_active) return false;
  const dueDate = resolveBillDueDate(
    bill.billing_day,
    cycleStartDate,
    cycleEndDate
  );
  return dueDate < bill.start_date;
}

/**
 * Inclusive remaining days in the active cycle (always >= 1).
 */
export function computeDaysRemaining(
  todayWibDate: string,
  cycleEndDate: string
): number {
  return Math.max(1, diffIsoDays(cycleEndDate, todayWibDate) + 1);
}
