import test from "node:test";
import assert from "node:assert/strict";
import { guardedReminderDispatch, reminderActivation, reminderDailyWindow, reminderReleaseOptedIn } from "../lib/reminder-dispatch-guard.ts";

const at = Date.parse("2026-12-20T13:00:00Z");
const sendAt = "2026-12-20T13:00:00+00:00";
test("require explicit cutoff and fail closed when absent, invalid, or future", () => {
  for (const invalid of [undefined, "", "2026-12-20", "2026-12-20T12:00:00", "2026-02-29T12:00:00Z", "2026-12-20T13:00:01Z"]) {
    assert.equal(reminderActivation(invalid, at), null, invalid);
  }
  assert.equal(reminderActivation("2026-12-20T20:00:00+07:00", at), at);
});
test("invalid, pre-cutoff, future and stale jobs never call provider", async () => {
  let sends = 0;
  const send = async () => { sends++; return { status: "accepted" }; };
  for (const [stored, cutoff, now] of [
    [null, at, at],
    ["2026-12-20T12:59:00+00:00", at - 120_000, at],
    [sendAt, at + 1, at + 20],
    [sendAt, at - 1, at - 1],
    [sendAt, at, at + 10 * 60_000],
  ] as const) {
    assert.equal((await guardedReminderDispatch(stored, cutoff, now, send)).status, "failed");
  }
  assert.equal(sends, 0);
  assert.equal((await guardedReminderDispatch(sendAt, at, at + 10 * 60_000 - 1, send)).status, "accepted");
  assert.equal(sends, 1);
});

test("old settings never enable the release and preview does not send", () => {
  assert.equal(reminderReleaseOptedIn(undefined, "true", "production"), false);
  assert.equal(reminderReleaseOptedIn("true", undefined, "production"), false);
  assert.equal(reminderReleaseOptedIn("true", "true", "preview"), false);
  assert.equal(reminderReleaseOptedIn("true", "true", "development"), false);
  assert.equal(reminderReleaseOptedIn("TRUE", "true", "production"), false);
  assert.equal(reminderReleaseOptedIn("true", "true", "production"), true);
});
test("daily UTC window corresponds to 20:00 up to, not including, 20:10 Vietnam", () => {
  assert.equal(reminderDailyWindow(at - 1), null);
  assert.deepEqual(reminderDailyWindow(at), { opens: at, closes: at + 600_000 });
  assert.deepEqual(reminderDailyWindow(at + 599_999), { opens: at, closes: at + 600_000 });
  assert.equal(reminderDailyWindow(at + 600_000), null);
  assert.equal(reminderDailyWindow(Date.parse("2026-12-20T13:00:00+07:00")), null);
  assert.equal(reminderDailyWindow(Date.parse("2026-12-20T20:05:00+07:00"))?.opens, at);
  assert.equal(reminderDailyWindow(NaN), null);
});
