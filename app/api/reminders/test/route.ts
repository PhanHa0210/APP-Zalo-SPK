import { AppError } from "@/lib/http";
import { reminderApiError, reminderInput, reminderReply } from "@/lib/reminders-server";
import { createReminderTestConfirmation, getReminderTestConfig, getReminderTestDetails, matchesReminderTestPhone, reminderTestPreview, verifyReminderTestConfirmation } from "@/lib/reminder-test";
import { getSupabase } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Job = { id: string; version: number; status: string; scheduled_at: string; sent_at: string | null; error_message: string | null };

function toStatus(row?: Job | null) {
  if (!row) return null;
  return { id: row.id, version: row.version, status: row.status, scheduledAt: row.scheduled_at, sentAt: row.sent_at,
    errorMessage: row.error_message };
}

export async function POST(request: Request) {
  try {
    const body = await reminderInput(request);
    const action = body.action;
    if (action !== "status" && action !== "preview" && action !== "schedule" && action !== "cancel") {
      throw new AppError("Thao tác gửi thử không hợp lệ.", "VALIDATION", 400);
    }
    const config = getReminderTestConfig();
    if (!config || !matchesReminderTestPhone(body.phone, config.phone)) {
      if (action === "status" || action === "preview") return reminderReply({ ok: true, enabled: false, item: null });
      throw new AppError("Không xác nhận được số gửi thử. Kiểm tra lại số và quyền gửi thử.", "VALIDATION", 400);
    }
    const db = getSupabase();
    if (action === "status" || action === "preview") {
      const [{ data, error }, priorAttempt] = await Promise.all([
        db.from("reminder_test_jobs").select("id,version,status,scheduled_at,sent_at,error_message")
          .order("created_at", { ascending: false }).limit(1).maybeSingle(),
        db.from("reminder_test_jobs").select("id").not("attempted_at", "is", null).limit(1).maybeSingle(),
      ]);
      if (error || priorAttempt.error) throw new AppError("Không đọc được trạng thái gửi thử.", "UNKNOWN", 502);
      const item = toStatus(data as Job | null);
      const locked = Boolean(priorAttempt.data);
      const mayPreview = action === "preview" && !locked && !["pending", "processing", "unknown"].includes(item?.status ?? "");
      if (mayPreview) {
        const details = await getReminderTestDetails(db, config, body.visitDate);
        const confirmation = createReminderTestConfirmation(details.recipientGuard);
        return reminderReply({ ok: true, enabled: true, item, locked, confirmation,
          preview: { ...reminderTestPreview(details, new Date(Date.now() + 15 * 60_000).toISOString()), confirmation },
        });
      }
      return reminderReply({ ok: true, enabled: true, item, locked });
    }
    if (action === "schedule") {
      // The typed phone was only compared; confirmation is bound to the configured recipient. SQL fixes the delay.
      const details = await getReminderTestDetails(db, config, body.visitDate);
      const nonce = verifyReminderTestConfirmation(body.confirmation, details.recipientGuard);
      if (!nonce) throw new AppError("Xác nhận gửi thử đã hết hạn hoặc cấu hình đã đổi. Mở lại bản xem trước.", "VALIDATION", 400);
      const { data, error } = await db.rpc("schedule_reminder_test", { p_recipient_guard: details.recipientGuard, p_confirmation_nonce: nonce, p_visit_date: details.visitDate });
      if (error?.code === "23505") throw new AppError("Xác nhận đã dùng hoặc đã có tin thử đang chờ.", "VALIDATION", 409);
      const job = (data as Job[] | null)?.[0];
      if (error) throw new AppError("Không xác nhận được tin thử đã lên lịch. Kiểm tra trạng thái.", "UNKNOWN", 502);
      if (!job) throw new AppError("Quyền gửi thử đã được dùng hoặc còn tin thử đang chờ. Kiểm tra trạng thái trước.", "VALIDATION", 409);
      return reminderReply({ ok: true, enabled: true, item: toStatus(job) });
    }
    if (typeof body.id !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(body.id) ||
        typeof body.version !== "number" || !Number.isInteger(body.version) || body.version < 1 || body.version > 2_147_483_647) {
      throw new AppError("Thông tin tin thử không hợp lệ.", "VALIDATION", 400);
    }
    const { data, error } = await db.rpc("cancel_reminder_test", { p_id: body.id, p_version: body.version });
    if (error) throw new AppError("Không xác nhận được thao tác hủy tin thử.", "UNKNOWN", 502);
    const job = (data as Job[] | null)?.[0];
    if (!job) throw new AppError("Tin thử đã đến giờ gửi hoặc đã đổi trạng thái. Tải lại để kiểm tra.", "VALIDATION", 409);
    return reminderReply({ ok: true, enabled: true, item: toStatus(job) });
  } catch (error) {
    return reminderApiError(error);
  }
}
