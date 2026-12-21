import { logReminderDeliveryPreflight, refreshReminderDeliveries } from "@/lib/reminder-delivery-server";
import { findCustomer, toCustomer } from "@/lib/customers";
import { AppError, readJson } from "@/lib/http";
import { requirePhone } from "@/lib/input";
import { calculateReminder, morningReminderPlanningEnabled, reminderMorningWindow, reminderPendingSendDay, reminderSentDay, vietnamTodayBounds } from "@/lib/reminder-date";
import { getSupabase } from "@/lib/supabase";
import { publicCustomerName } from "@/lib/templates";
import { assertPin } from "@/lib/validators";

export type ReminderStatus = "pending" | "processing" | "accepted" | "delivered" | "failed" | "unknown" | "canceled";
type ReminderRow = {
  id: string; version: number; customer_name: string; customer_code: string; phone: string;
  visit_date: string; send_at: string; sent_at: string | null; status: ReminderStatus; error_message: string | null; deliveryCheck?: "pending" | "unknown";
};

export class ReminderConflict extends Error {
  constructor(message: string, readonly reason: "STALE" | "DUPLICATE" | "UNCHANGED") {
    super(message);
  }
}

class ReminderScheduleChanged extends Error {
  constructor() {
    super("Giờ gửi dự kiến đã đổi. Vui lòng kiểm tra bản xem trước rồi lưu lại.");
  }
}

export function reminderReply(data: Record<string, unknown>, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store, private" } });
}

export function reminderApiError(error: unknown) {
  if (error instanceof ReminderScheduleChanged) {
    return reminderReply({ ok: false, error: error.message, message: error.message, code: "VALIDATION", reason: "SCHEDULE_CHANGED" }, 400);
  }
  if (error instanceof ReminderConflict) {
    return reminderReply({ ok: false, error: error.message, message: error.message, code: "VALIDATION", reason: error.reason }, 409);
  }
  if (error instanceof AppError) {
    return reminderReply({ ok: false, error: error.message, message: error.message, code: error.code }, error.status);
  }
  return reminderReply({ ok: false, error: "Không xử lý được lịch nhắc.", message: "Không xử lý được lịch nhắc.", code: "UNKNOWN" }, 500);
}

export async function reminderInput(request: Request) {
  const body = await readJson(request);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new AppError("Dữ liệu gửi lên chưa đúng", "VALIDATION", 400);
  }
  assertPin(body.pin);
  return body;
}

function toItem(row: ReminderRow) {
  return {
    id: row.id, version: row.version, customerName: publicCustomerName(row.customer_name), customerCode: row.customer_code,
    phone: row.phone, visitDate: row.visit_date, sendAt: row.send_at, sentAt: row.sent_at,
    status: row.status, errorMessage: row.error_message,
    ...(row.deliveryCheck ? { deliveryCheck: row.deliveryCheck } : {}),
  };
}

export async function listReminders(body: Record<string, unknown>) {
  if (body.view !== "pending" && body.view !== "today") {
    throw new AppError("Danh sách lịch nhắc không hợp lệ", "VALIDATION", 400);
  }
  if (body.query !== undefined && (typeof body.query !== "string" || body.query.length > 80)) {
    throw new AppError("Nội dung tìm kiếm tối đa 80 ký tự", "VALIDATION", 400);
  }
  const now = new Date();
  const current = vietnamTodayBounds(now);
  const day = body.view === "today" ? reminderSentDay(body.date, now) : null;
  if (body.view === "today" && !day) {
    throw new AppError("Chọn ngày gửi hợp lệ và không muộn hơn hôm nay (giờ Việt Nam).", "VALIDATION", 400);
  }
  const pendingDay = body.view === "pending" && body.date !== undefined ? reminderPendingSendDay(body.date) : null;
  if (body.view === "pending" && body.date !== undefined && !pendingDay) {
    throw new AppError("Chọn ngày dự kiến gửi hợp lệ (giờ Việt Nam).", "VALIDATION", 400);
  }
  const supabase = getSupabase();
  const read = (view: "pending" | "today" | "exceptions", query = "") => {
    if (view === "pending" && pendingDay) return supabase.rpc("list_pending_appointment_reminders_on_date", {
      p_start: pendingDay.start, p_end: pendingDay.end, p_query: query,
    }).abortSignal(AbortSignal.timeout(5_000));
    const { start, end } = view === "today" && day ? day : current;
    return supabase.rpc("list_appointment_reminders", { p_view: view, p_start: start, p_end: end, p_query: query })
      .abortSignal(AbortSignal.timeout(5_000));
  };
  const morning = body.view === "pending" && morningReminderPlanningEnabled() ? reminderMorningWindow(now.getTime()) : null;
  const [selected, exceptionRows, morningCounts] = await Promise.all([
    read(body.view, body.view === "pending" && typeof body.query === "string" ? body.query.trim() : ""),
    day?.isToday ? read("exceptions") : null,
    morning ? supabase.rpc("morning_reminder_counts", { p_send_at: new Date(morning.opens).toISOString() })
      .abortSignal(AbortSignal.timeout(3_000)) : null,
  ]);
  if (pendingDay && (selected.error?.code === "PGRST202" || selected.error?.code === "42883")) {
    throw new AppError("Máy chủ chưa cập nhật bộ lọc ngày gửi. Chọn Tất cả ngày để xem danh sách.", "CONFIG", 503);
  }
  if (selected.error || exceptionRows?.error) {
    throw new AppError("Không đọc được danh sách lịch nhắc", "UNKNOWN", 502);
  }
  const rows = (selected.data ?? []) as ReminderRow[];
  const manualDeliveryCheck = day && body.refreshDelivery === true;
  const needsDeliveryCheck = manualDeliveryCheck || (day?.isToday && body.checkDelivery === true);
  const host = process.env.VERCEL_ENV;
  if (manualDeliveryCheck && host !== "production") {
    logReminderDeliveryPreflight("environment_blocked", {
      environment: !host ? "missing" : host === "preview" || host === "development" ? host : "other",
    });
  }
  if (day && needsDeliveryCheck && host === "production") {
    const ids = rows.slice(0, 200).filter(row => row.status === "accepted").map(row => row.id);
    if (manualDeliveryCheck) logReminderDeliveryPreflight("requested", { candidates: ids.length, rowId: ids[0] });
    const observations = await refreshReminderDeliveries(supabase, ids, !!manualDeliveryCheck);
    for (const row of rows) {
      const check = observations.get(row.id);
      if (check?.state === "delivered") {
        row.status = "delivered";
        row.version = check.version;
      } else if (check) {
        row.deliveryCheck = check.state;
      }
    }
  }

  const exceptions = (exceptionRows?.data ?? []) as ReminderRow[];
  const count = !morningCounts?.error && Array.isArray(morningCounts?.data) ? morningCounts.data[0] : null;
  const morningQueue = morning ? {
    dueRemaining: typeof count?.due_remaining === "number" ? count.due_remaining : null,
    legacyPending: typeof count?.legacy_pending === "number" ? count.legacy_pending : null,
    pastPending: typeof count?.old_pending === "number" ? count.old_pending : null,
    reason: typeof count?.pause_reason === "string" ? count.pause_reason : null,
    afterWindow: now.getTime() >= morning.closes,
  } : null;
  return { ...(day || pendingDay ? { date: (day ?? pendingDay)!.date } : {}), ...(morningQueue ? { morningQueue } : {}),
    items: rows.slice(0, 200).map(toItem), exceptions: exceptions.slice(0, 200).map(toItem), hasMore: rows.length > 200 };

}

export async function lookupReminderCustomer(value: unknown) {
  const customer = await findCustomer(getSupabase(), requirePhone(value));
  return customer ? { found: true, customer: toCustomer(customer) } : { found: false };
}

function requireSchedule(value: unknown, expectedSendAt: unknown, now = new Date()) {
  const result = calculateReminder(typeof value === "string" ? value : "", now);
  if (!result.ok) throw new AppError(result.message, "VALIDATION", 400);
  if (expectedSendAt !== undefined && (typeof expectedSendAt !== "string" || expectedSendAt !== result.sendAt)) {
    throw new ReminderScheduleChanged();
  }
  return result;
}

function mutationError(error: { code?: string }) {
  if (error.code === "23505") {
    throw new ReminderConflict("Khách đã có lịch nhắc cho ngày này. Kiểm tra danh sách trước khi tạo thêm.", "DUPLICATE");
  }
  if (error.code === "22007") {
    throw new AppError("Đã qua giờ gửi dự kiến. Chọn ngày tái khám khác.", "VALIDATION", 400);
  }
  throw new AppError("Không lưu được lịch nhắc", "UNKNOWN", 502);
}

export async function createReminder(body: Record<string, unknown>) {
  const schedule = requireSchedule(body.visitDate, body.expectedSendAt);
  const supabase = getSupabase();
  const customer = await findCustomer(supabase, requirePhone(body.phone));
  if (!customer) throw new AppError("Không tìm thấy hồ sơ khách. Chưa lưu lịch nhắc.", "NOT_FOUND", 404);
  const { data, error } = await supabase.from("appointment_reminders")
    .insert({ customer_id: customer.id, visit_date: schedule.visitDate, send_at: schedule.sendAt })
    .select("id,version").single();
  if (error) mutationError(error);
  if (!data) throw new AppError("Không xác nhận được lịch đã lưu. Kiểm tra danh sách trước khi thử lại.", "UNKNOWN", 502);
  return data;
}

export async function mutateReminder(id: string, body: Record<string, unknown>, action: "edit" | "cancel") {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) ||
      typeof body.version !== "number" || !Number.isSafeInteger(body.version) || body.version < 1 || body.version >= 2_147_483_647) {
    throw new AppError("Thông tin lịch nhắc không hợp lệ", "VALIDATION", 400);
  }
  const now = new Date();
  const schedule = action === "edit" ? requireSchedule(body.visitDate, body.expectedSendAt, now) : null;
  const supabase = getSupabase();
  const values = schedule ? { visit_date: schedule.visitDate, send_at: schedule.sendAt } :
    { status: "canceled", canceled_at: now.toISOString() };
  const pending = () => supabase.from("appointment_reminders")
    .update({ ...values, version: body.version as number + 1, updated_at: now.toISOString() })
    .eq("id", id).eq("version", body.version).eq("status", "pending");
  // Edit must be a new visit date and cannot mutate a job already due. Cancel can stop any
  // still-pending job; the competing scheduler claim and cancellation update the same row.
  const mutation = schedule ? pending().gt("send_at", now.toISOString()).neq("visit_date", schedule.visitDate) : pending();
  const { data, error } = await mutation.select("id,version").maybeSingle();
  if (error) mutationError(error);
  if (!data) {
    throw new ReminderConflict(schedule
      ? "Ngày không đổi, lịch đã đến giờ gửi hoặc có người vừa thay đổi. Tải lại danh sách."
      : "Lịch không còn chờ gửi hoặc đã thay đổi. Tải lại danh sách.", "STALE");
  }
  return data;
}
