import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildPrivacySafeReminderPayload,
  getWibTimeHHMM,
  isPushEndpointGoneError,
  isUserDueForDailyReminder,
  isValidReminderTimeWib,
} from "./reminder-eligibility";
import { buildWibOccurredAtIso, formatWibMonthDay } from "@/lib/finance/timezone";

describe("reminder-eligibility.ts — WIB push eligibility & deduplication", () => {
  it("validates 24-hour HH:MM WIB reminder times strictly", () => {
    assert.equal(isValidReminderTimeWib("00:00"), true);
    assert.equal(isValidReminderTimeWib("09:30"), true);
    assert.equal(isValidReminderTimeWib("21:00"), true);
    assert.equal(isValidReminderTimeWib("23:59"), true);

    assert.equal(isValidReminderTimeWib("24:00"), false);
    assert.equal(isValidReminderTimeWib("9:00"), false);
    assert.equal(isValidReminderTimeWib("21:60"), false);
    assert.equal(isValidReminderTimeWib("evening"), false);
  });

  it("evaluates WIB threshold and enforces at-most-once-per-WIB-day deduplication", () => {
    // 2026-12-29T13:59:00Z === 2026-12-29 20:59 WIB (1 minute before 21:00)
    const before21Wib = "2026-12-29T13:59:00Z";
    // 2026-12-29T14:00:00Z === 2026-12-29 21:00 WIB (exact trigger)
    const at21Wib = "2026-12-29T14:00:00Z";
    // 2026-12-29T15:30:00Z === 2026-12-29 22:30 WIB (after trigger, same WIB day)
    const after21Wib = "2026-12-29T15:30:00Z";
    // 2026-12-29T17:05:00Z === 2026-12-30 00:05 WIB (next WIB day, early morning)
    const nextDayEarlyWib = "2026-12-29T17:05:00Z";
    // 2026-12-30T14:00:00Z === 2026-12-30 21:00 WIB (next WIB day trigger)
    const nextDay21Wib = "2026-12-30T14:00:00Z";

    assert.equal(getWibTimeHHMM(before21Wib), "20:59");
    assert.equal(getWibTimeHHMM(at21Wib), "21:00");

    const baseUser = {
      daily_reminder_enabled: true,
      daily_reminder_time_wib: "21:00",
      last_reminded_wib_date: null as string | null,
    };

    assert.equal(isUserDueForDailyReminder(baseUser, before21Wib), false);
    assert.equal(isUserDueForDailyReminder(baseUser, at21Wib), true);
    assert.equal(isUserDueForDailyReminder(baseUser, after21Wib), true);

    // Once reminded on 2026-12-29 WIB, MUST NOT fire again on 2026-12-29
    const remindedToday = {
      ...baseUser,
      last_reminded_wib_date: "2026-12-29",
    };
    assert.equal(isUserDueForDailyReminder(remindedToday, at21Wib), false);
    assert.equal(isUserDueForDailyReminder(remindedToday, after21Wib), false);

    // Next WIB day at 00:05 is still before 21:00; becomes due again at 21:00 WIB
    assert.equal(isUserDueForDailyReminder(remindedToday, nextDayEarlyWib), false);
    assert.equal(isUserDueForDailyReminder(remindedToday, nextDay21Wib), true);

    // Disabled user is never due
    assert.equal(
      isUserDueForDailyReminder(
        { ...baseUser, daily_reminder_enabled: false },
        at21Wib
      ),
      false
    );
  });

  it("keeps push payloads strictly privacy-safe (zero balances or currency tokens) and detects 404/410 gone endpoints", () => {
    for (const kind of ["daily", "test"] as const) {
      const payload = buildPrivacySafeReminderPayload(kind);
      const serialized = JSON.stringify(payload);
      assert.ok(!/Rp\s?\d/i.test(serialized), "Payload must never contain Rupiah amounts");
      assert.ok(!/\d{3,}/.test(serialized), "Payload must never contain numeric balances");
      assert.equal(payload.url, "/capture");
    }

    assert.equal(isPushEndpointGoneError({ statusCode: 410 }), true);
    assert.equal(isPushEndpointGoneError({ statusCode: 404 }), true);
    assert.equal(isPushEndpointGoneError({ statusCode: 429 }), false);
    assert.equal(isPushEndpointGoneError({ statusCode: 500 }), false);
    assert.equal(isPushEndpointGoneError(null), false);
  });

  it("anchors backdated Capture dates cleanly to +07:00 WIB noon and clamps future dates", () => {
    const fixedNow = new Date("2026-12-29T08:15:00Z"); // 2026-12-29 15:15 WIB
    assert.equal(
      buildWibOccurredAtIso("2026-12-28", fixedNow),
      "2026-12-28T12:00:00+07:00"
    );
    assert.equal(
      buildWibOccurredAtIso("2026-12-29", fixedNow),
      fixedNow.toISOString()
    );
    assert.equal(
      buildWibOccurredAtIso("2027-01-05", fixedNow),
      fixedNow.toISOString()
    );
    assert.equal(formatWibMonthDay("2026-12-28"), "28 Dec");
  });
});
