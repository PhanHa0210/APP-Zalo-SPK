const DAY_MS = 86_400_000;
const VN_MS = 7 * 3_600_000;
const DAYS = ["Chủ nhật", "Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7"];
export const REMINDER_TEMPLATE_ID = "681359";
export const REMINDER_DOCTOR_CHANNEL = "trên Fanpage";

export function todayVietnam(now = new Date()) {
  return new Date(now.getTime() + VN_MS).toISOString().slice(0, 10);
}

function parseDay(value: string) {
  if (!/^20\d\d-\d\d-\d\d$/.test(value)) return null;
  const millis = Date.parse(value + "T00:00:00Z");
  if (!Number.isFinite(millis) || new Date(millis).toISOString().slice(0, 10) !== value) return null;
  return millis;
}

export function formatReminderNoticeDate(visitDate: string) {
  const ms = parseDay(visitDate);
  if (ms === null) throw new RangeError("Ngày tái khám không hợp lệ");
  const [year, month, day] = visitDate.split("-");
  return `${DAYS[new Date(ms).getUTCDay()]} (${day}/${month}/${year})`;
}

export function calculateReminder(visitDate: string, now = new Date()) {
  const target = parseDay(visitDate);
  if (target === null) return { ok: false as const, message: "Chọn ngày tái khám hợp lệ." };
  const current = parseDay(todayVietnam(now));
  if (current === null) return { ok: false as const, message: "Ngày hiện tại không hợp lệ." };
  const daysUntilVisit = (target - current) / DAY_MS;
  if (daysUntilVisit < 1 || daysUntilVisit > 365) {
    return { ok: false as const, message: "Chọn ngày tái khám từ ngày mai đến 365 ngày tới." };
  }
  const leadDays = daysUntilVisit <= 2 ? 1 : daysUntilVisit <= 5 ? 2 : 3;
  const scheduled = target - leadDays * DAY_MS + 20 * 3_600_000 - VN_MS;
  if (scheduled <= now.getTime()) {
    return { ok: false as const, message: "Đã qua giờ gửi dự kiến (20:00, giờ Việt Nam). Chọn ngày tái khám khác." };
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
