import test from "node:test";
import assert from "node:assert/strict";
import { guardedReminderDispatch, reminderActivation } from "../lib/reminder-dispatch-guard.ts";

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
    [sendAt, at, at + 10 * 60_000 + 1],
  ] as const) {
    assert.equal((await guardedReminderDispatch(stored, cutoff, now, send)).status, "failed");
  }
  assert.equal(sends, 0);
  assert.equal((await guardedReminderDispatch(sendAt, at, at + 10 * 60_000, send)).status, "accepted");
  assert.equal(sends, 1);
});
