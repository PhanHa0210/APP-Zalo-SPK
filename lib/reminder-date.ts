const DAY_MS = 86_400_000;
const VN_MS = 7 * 3_600_000;
const DAYS = ["Chủ nhật", "Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7"];
export const REMINDER_TEMPLATE_ID = "681359";
export const REMINDER_DOCTOR_CHANNEL = "trên Fanpage";
export const LEGACY_REMINDER_HOUR = 20;
export const MORNING_REMINDER_HOUR = 9;
export const MORNING_REMINDER_MINUTES = 30;

// 09:00 is the default plan. An explicit opt-out is only for a deliberate 20:00 rollback.
export function morningReminderPlanningEnabled() {
  return process.env.NEXT_PUBLIC_REMINDER_MORNING_PLANNING_ENABLED?.trim().toLowerCase() !== "false";
}

export function reminderHourLabel(hour: number) {
  return String(hour).padStart(2, "0") + ":00";
}

export function todayVietnam(now = new Date()) {
  return new Date(now.getTime() + VN_MS).toISOString().slice(0, 10);
}

function parseDay(value: string) {
  if (!/^20\d\d-\d\d-\d\d$/.test(value)) return null;
  const millis = Date.parse(value + "T00:00:00Z");
  if (!Number.isFinite(millis) || new Date(millis).toISOString().slice(0, 10) !== value) return null;
  return millis;
}

export function reminderSendAtForDay(date: string, hour: number) {
  const ms = parseDay(date);
  if (ms === null || !Number.isInteger(hour) || hour < 0 || hour > 23) return null;
  return ms + hour * 3_600_000 - VN_MS;
}

export function isReminderAtHour(value: string, hour: number) {
  if (!/(?:Z|[+-]\d\d:\d\d)$/.test(value)) return false;
  const stamp = Date.parse(value);
  return Number.isFinite(stamp) && reminderSendAtForDay(todayVietnam(new Date(stamp)), hour) === stamp;
}

export function formatReminderNoticeDate(visitDate: string) {
  const ms = parseDay(visitDate);
  if (ms === null) throw new RangeError("Ngày tái khám không hợp lệ");
  const [year, month, day] = visitDate.split("-");
  return `${DAYS[new Date(ms).getUTCDay()]} (${day}/${month}/${year})`;
}

export function calculateReminder(
  visitDate: string, now = new Date(), hour = morningReminderPlanningEnabled() ? MORNING_REMINDER_HOUR : LEGACY_REMINDER_HOUR,
) {
  const target = parseDay(visitDate);
  if (target === null) return { ok: false as const, message: "Chọn ngày tái khám hợp lệ." };
  const current = Number.isFinite(now.getTime()) ? parseDay(todayVietnam(now)) : null;
  if (current === null) return { ok: false as const, message: "Ngày hiện tại không hợp lệ." };
  const daysUntilVisit = (target - current) / DAY_MS;
  if (daysUntilVisit < 1 || daysUntilVisit > 365) {
    return { ok: false as const, message: "Chọn ngày tái khám từ ngày mai đến 365 ngày tới." };
  }
  // For a next-day visit, two days' notice is already in the past.
  const leadDays = daysUntilVisit === 1 ? 1 : daysUntilVisit <= 4 ? 2 : daysUntilVisit <= 6 ? 3 : 4;
  const sendDay = new Date(target - leadDays * DAY_MS).toISOString().slice(0, 10);
  const scheduled = reminderSendAtForDay(sendDay, hour);
  if (scheduled === null) return { ok: false as const, message: "Không tính được ngày gửi nhắc." };
  if (scheduled <= now.getTime()) {
    return { ok: false as const, message: "Đã tới hoặc qua giờ gửi dự kiến (" + reminderHourLabel(hour) + ", giờ Việt Nam). Kiểm tra lại ngày tái khám; không tự đổi lịch." };
  }
  return { ok: true as const, visitDate, sendAt: new Date(scheduled).toISOString(), daysUntilVisit, leadDays };
}

export function reminderTemplateData(customerName: string, customerCode: string, visitDate: string) {
  return {
    customer_name: customerName,
    customer_code: customerCode,
    notice_date: formatReminderNoticeDate(visitDate),
    consultation_type_num1: "lịch tái khám",
    Doctor_Name: REMINDER_DOCTOR_CHANNEL,
  };
}

export function vietnamTodayBounds(now = new Date()) {
  const start = Date.parse(todayVietnam(now) + "T00:00:00+07:00");
  return { start: new Date(start).toISOString(), end: new Date(start + DAY_MS).toISOString() };
}

/** Filter planned send_at by a Vietnam calendar day. Future dates are valid. */
export function reminderPendingSendDay(value: unknown) {
  if (typeof value !== "string") return null;
  const ms = parseDay(value);
  if (ms === null) return null;
  return { date: value, start: new Date(ms - VN_MS).toISOString(), end: new Date(ms - VN_MS + DAY_MS).toISOString() };
}

/** Select an actual-send reporting day. Undefined defaults to the current Vietnam calendar day. */
export function reminderSentDay(value: unknown, now = new Date()) {
  const today = todayVietnam(now);
  const date = value === undefined ? today : value;
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith("0000") || date > today) {
    return null;
  }
  const clock = Date.parse(date + "T00:00:00Z");
  if (!Number.isFinite(clock) || new Date(clock).toISOString().slice(0, 10) !== date) return null;
  const next = new Date(clock + DAY_MS).toISOString().slice(0, 10);
  const start = date === "0001-01-01" ? date + "T00:00:00+07:00" : new Date(clock - VN_MS).toISOString();
  return { date, start, end: new Date(Date.parse(next + "T00:00:00+07:00")).toISOString(), isToday: date === today };
}

export function reminderMorningWindow(now: number) {
  if (!Number.isFinite(now)) return null;
  const date = todayVietnam(new Date(now));
  const opens = reminderSendAtForDay(date, MORNING_REMINDER_HOUR);
  if (opens === null) return null;
  const closes = opens + MORNING_REMINDER_MINUTES * 60_000;
  return { date, opens, closes, inside: now >= opens && now < closes };
}
