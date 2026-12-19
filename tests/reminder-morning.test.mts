import assert from "node:assert/strict";
import test from "node:test";
import { MORNING_REMINDER_HOUR, calculateReminder, isReminderAtHour, reminderMorningWindow } from "../lib/reminder-date.ts";
import { interpretMorningZaloResponse, parseRemainingQuota, sendMorningTemplate } from "../lib/morning-zalo.ts";

test("morning follows the new lead-day boundaries at 09:00 VN", () => {
  const now = new Date("2026-12-20T01:59:59Z");
  const data = [
    ["2026-12-21", 1, "2026-12-20T02:00:00.000Z"], ["2026-12-22", 2, "2026-12-20T02:00:00.000Z"],
    ["2026-12-23", 2, "2026-12-21T02:00:00.000Z"], ["2026-12-24", 2, "2026-12-22T02:00:00.000Z"],
    ["2026-12-25", 3, "2026-12-22T02:00:00.000Z"], ["2026-12-26", 3, "2026-12-23T02:00:00.000Z"],
    ["2026-12-27", 4, "2026-12-23T02:00:00.000Z"], ["2026-12-28", 4, "2026-12-24T02:00:00.000Z"],
    ["2027-12-20", 4, "2027-12-16T02:00:00.000Z"],
  ] as const;
  for (const [visit, lead, expected] of data) {
    const result = calculateReminder(visit, now, MORNING_REMINDER_HOUR);
    assert.equal(result.ok && result.sendAt, expected);
    assert.equal(result.ok && result.leadDays, lead);
  }
  for (const visit of ["2026-12-21", "2026-12-22"]) {
    for (const cutoff of ["2026-12-20T02:00:00Z", "2026-12-20T02:00:01Z"]) {
      const expired = calculateReminder(visit, new Date(cutoff), MORNING_REMINDER_HOUR);
      assert.equal(expired.ok, false);
      if (!expired.ok) assert.match(expired.message, /09:00.*không tự đổi lịch/);
    }
  }
  assert.equal(calculateReminder("2026-12-23", new Date("2026-12-20T02:01:00Z"), MORNING_REMINDER_HOUR).ok, true);
});

test("same visit crosses Vietnam midnight and picks the correct calendar-day rule", () => {
  const before = calculateReminder("2027-01-05", new Date("2026-12-31T16:59:59Z"), MORNING_REMINDER_HOUR);
  const after = calculateReminder("2027-01-05", new Date("2026-12-31T17:00:00Z"), MORNING_REMINDER_HOUR);
  assert.equal(before.ok && before.daysUntilVisit, 5);
  assert.equal(before.ok && before.leadDays, 3);
  assert.equal(before.ok && before.sendAt, "2027-01-02T02:00:00.000Z");
  assert.equal(after.ok && after.daysUntilVisit, 4);
  assert.equal(after.ok && after.leadDays, 2);
  assert.equal(after.ok && after.sendAt, "2027-01-03T02:00:00.000Z");
});

test("same-day morning drain is open at 09:00, closed at 09:30 precisely", () => {
  const open = Date.parse("2026-12-20T02:00:00Z");
  assert.deepEqual(reminderMorningWindow(open), { date: "2026-12-20", opens: open, closes: open + 1_800_000, inside: true });
  assert.equal(reminderMorningWindow(open - 1)?.inside, false);
  assert.equal(reminderMorningWindow(open + 1_799_999)?.inside, true);
  assert.equal(reminderMorningWindow(open + 1_800_000)?.inside, false);
  assert.equal(isReminderAtHour("2026-12-20T09:00:00+07:00", MORNING_REMINDER_HOUR), true);
  assert.equal(isReminderAtHour("2026-12-20T20:00:00+07:00", MORNING_REMINDER_HOUR), false);
  assert.equal(isReminderAtHour("2026-12-20T09:00:00", MORNING_REMINDER_HOUR), false);
});

test("no inferred daily quota and provider limit/wallet are distinct from unknown", () => {
  for (const invalid of ["", " ", "-", -1, null, "Infinity", 1.5, true]) assert.equal(parseRemainingQuota(invalid), null);
  assert.equal(parseRemainingQuota("0"), 0);
  assert.equal(parseRemainingQuota(4), 4);
  assert.deepEqual(interpretMorningZaloResponse(200, {error: 0, data:{msg_id:"test-msg", quota:{remainingQuota:"0"}}}),
    {status:"accepted",msgId:"test-msg",remaining:0});
  assert.equal(interpretMorningZaloResponse(200,{error:-144}).status,"failed");
  assert.equal(interpretMorningZaloResponse(200,{error:-115}).status,"failed");
  assert.equal(interpretMorningZaloResponse(200,{error:-100}).status,"unknown");
  assert.equal(interpretMorningZaloResponse(200,{error:0}).status,"unknown");
  assert.equal(interpretMorningZaloResponse(500,{error:-144}).status,"unknown");
  assert.equal(interpretMorningZaloResponse(429,null).status,"unknown");
  const limited = interpretMorningZaloResponse(429,null);
  if (limited.status !== "accepted") assert.equal(limited.pauseReason,"provider_rate_limit");
});

test("ambiguous provider connection makes exactly one request and returns unknown", async () => {
  const previous = globalThis.fetch;
  let calls=0;
  globalThis.fetch = async () => { calls++; throw new Error("mock timeout"); };
  try {
    const output = await sendMorningTemplate({
      accessToken:"fixture-token", phone:"0000000000", templateId:"681359", templateData:{}, trackingId:"fictional-tracking",
    });
    assert.equal(output.status,"unknown");
    assert.equal(calls,1);
  } finally {
    globalThis.fetch=previous;
  }
});
