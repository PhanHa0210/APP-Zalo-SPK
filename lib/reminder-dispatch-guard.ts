export const REMINDER_GRACE_MS = 10 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
const REMINDER_HOUR_UTC_MS = 13 * 60 * 60_000;

export function reminderReleaseOptedIn(released: string | undefined, enabled: string | undefined, hostEnvironment: string | undefined) {
  return released === "true" && enabled === "true" &&
    hostEnvironment !== "preview" && hostEnvironment !== "development";
}

// Vietnam uses UTC+07 year-round. Restrict each day's dispatch to [20:00, 20:10).
export function reminderDailyWindow(now: number): { opens: number; closes: number } | null {
  if (!Number.isFinite(now)) return null;
  const opens = Math.floor(now / DAY_MS) * DAY_MS + REMINDER_HOUR_UTC_MS;
  const closes = opens + REMINDER_GRACE_MS;
  return now >= opens && now < closes ? { opens, closes } : null;
}

// The cutover must be a real timestamp with an explicit offset, never a local date.
export function reminderActivation(value: string | undefined, now: number): number | null {
  if (!value) return null;
  const parts = /^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.exec(value);
  if (!parts) return null;
  const calendarMs = Date.parse(parts[1] + "T00:00:00Z");
  const activation = Date.parse(value);
  if (!Number.isFinite(calendarMs) || new Date(calendarMs).toISOString().slice(0, 10) !== parts[1] ||
      !Number.isFinite(activation) || !Number.isFinite(now) || activation > now) return null;
  return activation;
}

export function reminderDispatchBlocked(sendAt: unknown, activation: number, now: number) {
  const sendMs = typeof sendAt === "string" && /(?:Z|[+-]\d\d:\d\d)$/.test(sendAt) ? Date.parse(sendAt) : NaN;
  if (!Number.isFinite(sendMs) || !Number.isFinite(activation) || !Number.isFinite(now) ||
      new Date(sendMs).toISOString().slice(11) !== "13:00:00.000Z" || sendMs > now) {
    return "Giờ gửi đã lưu không hợp lệ. Tin chưa gửi.";
  }
  if (sendMs < activation) return "Lịch thuộc trước thời điểm bật gửi. Tin chưa gửi.";
  if (now - sendMs >= REMINDER_GRACE_MS) return "Đã quá 10 phút kể từ giờ nhắc dự kiến. Tin chưa gửi.";
  return null;
}

export async function guardedReminderDispatch<T>(
  sendAt: unknown, activation: number, now: number, send: () => Promise<T>,
): Promise<T | { status: "failed"; message: string }> {
  const message = reminderDispatchBlocked(sendAt, activation, now);
  return message ? { status: "failed", message } : send();
}
