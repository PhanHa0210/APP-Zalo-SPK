import test from "node:test";
import assert from "node:assert/strict";
import { LEGACY_REMINDER_HOUR, calculateReminder, formatReminderNoticeDate, morningReminderPlanningEnabled, reminderTemplateData, reminderSentDay, todayVietnam, vietnamTodayBounds } from "../lib/reminder-date.ts";

const now = new Date("2026-12-23T19:59:59+07:00");
test("lead-day policy is shared by the legacy 20:00 fallback", () => {
  for (const [day, lead, send] of [[24,1,23], [25,2,23], [26,2,24], [27,2,25], [28,3,25], [29,3,26], [30,4,26], [31,4,27]]) {
    const date = "2026-12-" + day;
    const result = calculateReminder(date, now, LEGACY_REMINDER_HOUR);
    assert.ok(result.ok, date);
    assert.equal(result.leadDays, lead);
    assert.equal(result.sendAt, "2026-12-" + send + "T13:00:00.000Z");
  }
});

test("reject past/invalid dates and same-day cutoff inclusively", () => {
  for (const value of ["2026-12-22","2026-12-23","2027-02-29","2026-13-01","2026-04-31","24/12/2026", "2029-12-01"]) {
    assert.equal(calculateReminder(value, now, LEGACY_REMINDER_HOUR).ok, false, value);
  }
  for (const value of ["2026-12-23T20:00:00+07:00", "2026-12-23T23:59:59+07:00"]) {
    for (const visit of ["2026-12-24", "2026-12-25"]) {
      assert.equal(calculateReminder(visit, new Date(value), LEGACY_REMINDER_HOUR).ok, false, visit);
    }
  }
  assert.equal(calculateReminder("2026-12-26", new Date("2026-12-23T20:45:00+07:00"), LEGACY_REMINDER_HOUR).ok, true);
  assert.equal(calculateReminder("2028-02-29", new Date("2028-02-26T10:00:00+07:00"), LEGACY_REMINDER_HOUR).ok, true);
});

test("Vietnam daily report bounds and year turnover", () => {
  const instant = new Date("2026-12-31T18:12:00Z");
  assert.equal(todayVietnam(instant), "2027-01-01");
  assert.deepEqual(vietnamTodayBounds(instant), { start: "2026-12-31T17:00:00.000Z", end: "2027-01-01T17:00:00.000Z" });
  const result = calculateReminder("2027-01-04", instant, LEGACY_REMINDER_HOUR);
  assert.ok(result.ok);
  assert.equal(result.sendAt, "2027-01-02T13:00:00.000Z");
});

test("approved template literal keys, fixed values and weekday", () => {
  assert.deepEqual(reminderTemplateData("Nguyễn An","KH00125","2026-12-28"), {
    customer_name:"Nguyễn An", customer_code:"KH00125", notice_date:"Thứ 2 (28/12/2026)",
    consultation_type_num1:"lịch tái khám", Doctor_Name:"trên Fanpage",
  });
  assert.equal(formatReminderNoticeDate("2026-12-27"), "Chủ nhật (27/12/2026)");
});

test("historical and default report dates use Vietnam midnight and don't admit future/invalid dates", () => {
  const now = new Date("2027-01-01T17:00:00Z");
  assert.deepEqual(reminderSentDay(undefined, now), {
    date:"2027-01-02", start:"2027-01-01T17:00:00.000Z", end:"2027-01-02T17:00:00.000Z", isToday:true,
  });
  assert.deepEqual(reminderSentDay("2026-12-31", now), {
    date:"2026-12-31", start:"2026-12-30T17:00:00.000Z", end:"2026-12-31T17:00:00.000Z", isToday:false,
  });
  assert.equal(reminderSentDay("2027-01-02", now)?.isToday,true);
  assert.equal(reminderSentDay("2024-02-29", now)?.isToday,false);
  for (const malformed of [null, false, 20261231, [], "2026-2-03", "2026-02-29", "2027-01-03", "2026-12-31 ", "2026-12-31T00:00:00Z"]) {
    assert.equal(reminderSentDay(malformed, now), null);
  }
});

test("681359 uses the exact channel string without a repeated prefix", () => {
  const field = reminderTemplateData("Hồ sơ giả", "TEST", "2026-12-23").Doctor_Name;
  assert.equal(field, "trên Fanpage");
  assert.ok(field.length <= 30);
});

test("09:00 needs no public environment variable; only explicit false is the legacy opt-out", () => {
  const flag = "NEXT_PUBLIC_REMINDER_MORNING_PLANNING_ENABLED";
  const previous = process.env[flag];
  const justBefore = new Date("2026-12-23T08:59:59+07:00");
  const justAfter = new Date("2026-12-23T09:00:00+07:00");
  try {
    for (const value of [undefined, "", "true"]) {
      if (value === undefined) delete process.env[flag];
      else process.env[flag] = value;
      assert.equal(morningReminderPlanningEnabled(), true);
      const result = calculateReminder("2026-12-24", justBefore);
      assert.equal(result.ok && result.sendAt, "2026-12-23T02:00:00.000Z");
      assert.equal(calculateReminder("2026-12-24", justAfter).ok, false);
    }
    for (const value of ["false", " FALSE "]) {
      process.env[flag] = value;
      assert.equal(morningReminderPlanningEnabled(), false);
      const result = calculateReminder("2026-12-24", justAfter);
      assert.equal(result.ok && result.sendAt, "2026-12-23T13:00:00.000Z");
    }
  } finally {
    if (previous === undefined) delete process.env[flag];
    else process.env[flag] = previous;
  }
});
