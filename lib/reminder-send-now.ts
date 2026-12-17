import { createHmac, timingSafeEqual } from "node:crypto";
import { AppError } from "@/lib/http";
import { canAffordMessage, MESSAGE_PRICE_VND } from "@/lib/money";
import { readMorningZaloQuota, sendMorningTemplate, type MorningOutcome, type MorningPause } from "@/lib/morning-zalo";
import { normalizePhone } from "@/lib/phone";
import { REMINDER_TEMPLATE_ID, reminderTemplateData, todayVietnam } from "@/lib/reminder-date";
import { ReminderConflict } from "@/lib/reminders-server";
import { getSupabase } from "@/lib/supabase";
import { publicCustomerName } from "@/lib/templates";

const PROOF_LIFETIME_MS = 4 * 60_000;
const DB_TIMEOUT_MS = 3_000;
type DB = ReturnType<typeof getSupabase>;
type Snapshot = {
  id: string; version: number; customerId: string; phone: string; sendAt: string; visitDate: string;
  trackingId: string; templateData: ReturnType<typeof reminderTemplateData>;
};
type Row = { id: string; version: number; customer_id: string; send_at: string; visit_date: string; tracking_id: string; status: string };

export function sendNowSigningSecret() {
  const host = process.env.VERCEL_ENV;
  const secret = process.env.REMINDER_SEND_NOW_CONFIRMATION_SECRET ?? "";
  return process.env.REMINDER_ZALO_SEND_NOW_ENABLED === "true" && secret.trim().length >= 32 &&
    host !== "preview" && host !== "development" ? secret : null;
}

function timeout() {
  return AbortSignal.timeout(DB_TIMEOUT_MS);
}

function validVersion(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value < 2_147_483_647;
}

function stale(message = "Lịch nhắc đã thay đổi hoặc không còn chờ gửi. Tải lại để kiểm tra.") {
  return new ReminderConflict(message, "STALE");
}

async function readCustomer(db: DB, customerId: string, visitDate: string) {
  const customer = await db.from("customers").select("phone,name,customer_code").eq("id", customerId).abortSignal(timeout()).maybeSingle();
  if (customer.error) throw new AppError("Không xác minh được hồ sơ khách. Tin chưa gửi.", "UNKNOWN", 502);
  if (!customer.data || typeof customer.data.phone !== "string") {
    throw new AppError("Không còn hồ sơ phù hợp. Tin chưa gửi.", "NOT_FOUND", 404);
  }
  const phone = normalizePhone(customer.data.phone);
  const templateData = reminderTemplateData(publicCustomerName(customer.data.name), customer.data.customer_code, visitDate);
  if (!phone || Object.values(templateData).some(v => typeof v !== "string" || !v.trim() || v.length > 30)) {
    throw new AppError("Số điện thoại hoặc nội dung không hợp lệ với mẫu Zalo. Tin chưa gửi.", "VALIDATION", 400);
  }
  return { phone, templateData };
}

async function readSnapshot(db: DB, id: string, version: number): Promise<Snapshot> {
  const { data, error } = await db.from("appointment_reminders")
    .select("id,version,customer_id,send_at,visit_date,tracking_id,status")
    .eq("id", id).abortSignal(timeout()).maybeSingle<Row>();
  if (error) throw new AppError("Không đọc được lịch nhắc. Tin chưa gửi.", "UNKNOWN", 502);
  if (!data || data.id !== id || data.version !== version || data.status !== "pending") throw stale();
  if (!/^20\d\d-\d\d-\d\d$/.test(data.visit_date) || data.visit_date <= todayVietnam()) {
    throw stale("Đã tới hoặc qua ngày tái khám. Không gửi tin nhắc này.");
  }
  if (!Number.isFinite(Date.parse(data.send_at)) || !/^[A-Za-z0-9]{1,48}$/.test(data.tracking_id)) {
    throw new AppError("Lịch nhắc có dữ liệu không hợp lệ. Tin chưa gửi.", "VALIDATION", 400);
  }
  const customer = await readCustomer(db, data.customer_id, data.visit_date);
  return { id, version, customerId: data.customer_id, sendAt: data.send_at, visitDate: data.visit_date, trackingId: data.tracking_id, ...customer };
}

function signature(secret: string, snapshot: Snapshot, expires: number) {
  return createHmac("sha256", secret)
    .update(JSON.stringify(["appointment-reminder-send-now-1", expires, snapshot, MESSAGE_PRICE_VND]))
    .digest("hex");
}

function proof(secret: string, snapshot: Snapshot) {
  const expires = Date.now() + PROOF_LIFETIME_MS;
  return expires + "." + signature(secret, snapshot, expires);
}

function matchesProof(secret: string, snapshot: Snapshot, requested: unknown) {
  if (typeof requested !== "string") return false;
  const m = /^(\d{13})\.([a-f0-9]{64})$/.exec(requested);
  if (!m) return false;
  const expires = Number(m[1]);
  const timeLeft = expires - Date.now();
  return timeLeft > 0 && timeLeft <= PROOF_LIFETIME_MS &&
    timingSafeEqual(Buffer.from(m[2], "hex"), Buffer.from(signature(secret, snapshot, expires), "hex"));
}

async function availableAccessToken(db: DB) {
  const token = await db.from("zalo_tokens").select("access_token,access_expires_at").eq("id", 1).abortSignal(timeout()).maybeSingle();
  if (token.error || typeof token.data?.access_token !== "string" || !token.data.access_token.trim() ||
      !(Date.parse(token.data.access_expires_at) - Date.now() > 5 * 60_000)) {
    throw new AppError("Chưa xác minh được token Zalo còn hạn. Tin chưa gửi.", "ZALO", 503);
  }
  return token.data.access_token;
}

async function checkBalanceAndQuota(db: DB, accessToken: string) {
  const wallet = await db.from("clinic_balance").select("balance_vnd").eq("id", 1).abortSignal(timeout()).maybeSingle();
  if (wallet.error || wallet.data?.balance_vnd == null || !Number.isFinite(Number(wallet.data.balance_vnd))) {
    throw new AppError("Chưa xác minh được số dư phòng khám. Tin chưa gửi.", "ZALO", 503);
  }
  if (!canAffordMessage(Number(wallet.data.balance_vnd))) {
    throw new AppError("Số dư phòng khám không đủ. Tin chưa gửi.", "ZALO", 409);
  }
  const quota = await readMorningZaloQuota(accessToken);
  if (quota === null) throw new AppError("Chưa xác minh được hạn mức Zalo. Tin chưa gửi.", "ZALO", 503);
  if (quota <= 0) throw new AppError("Zalo hết hạn mức gửi. Tin chưa gửi.", "ZALO", 409);
}

async function sendClaim(db: DB, job: Row, snap: Snapshot, accessToken: string): Promise<MorningOutcome> {
  try {
    // Recheck the consent-bound snapshot after SQL granted the shared claim.
    if (job.id !== snap.id || job.version !== snap.version + 1 || job.status !== "processing" ||
        job.customer_id !== snap.customerId || Date.parse(job.send_at) !== Date.parse(snap.sendAt) || job.visit_date !== snap.visitDate ||
        job.tracking_id !== snap.trackingId || job.visit_date <= todayVietnam()) {
      return { status: "failed", message: "Lịch nhắc đã thay đổi hoặc không còn hợp lệ. Tin chưa gửi." };
    }
    const current = await readCustomer(db, job.customer_id, job.visit_date);
    if (current.phone !== snap.phone || JSON.stringify(current.templateData) !== JSON.stringify(snap.templateData)) {
      return { status: "failed", message: "Hồ sơ không còn khớp bản xem trước. Tin chưa gửi." };
    }
    await checkBalanceAndQuota(db, accessToken);
    if (job.visit_date <= todayVietnam()) return { status: "failed", message: "Đã đến ngày tái khám. Tin chưa gửi." };
  } catch (error) {
    return { status: "failed", message: error instanceof AppError ? error.message : "Chưa xác minh được điều kiện gửi. Tin chưa gửi." };
  }
  return sendMorningTemplate({ accessToken, phone: snap.phone, templateId: REMINDER_TEMPLATE_ID, templateData: snap.templateData, trackingId: snap.trackingId });
}

export async function reminderSendNow(id: string, body: Record<string, unknown>, secret: string) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) || !validVersion(body.version) ||
      (body.action !== "preview" && body.action !== "send")) {
    throw new AppError("Thao tác gửi ngay không hợp lệ.", "VALIDATION", 400);
  }
  const db = getSupabase();
  const snapshot = await readSnapshot(db, id, body.version);
  if (body.action === "preview") {
    return {
      ok: true, enabled: true,
      preview: {
        phone: snapshot.phone, customerName: snapshot.templateData.customer_name, customerCode: snapshot.templateData.customer_code,
        noticeDate: snapshot.templateData.notice_date, consultationType: snapshot.templateData.consultation_type_num1,
        doctorName: snapshot.templateData.Doctor_Name, feeVnd: MESSAGE_PRICE_VND,
        confirmation: proof(secret, snapshot),
      },
    };
  }

  if (!matchesProof(secret, snapshot, body.confirmation)) {
    throw stale("Bản xem trước đã hết hạn hoặc nội dung đã thay đổi. Vui lòng xem lại trước khi xác nhận.");
  }
  const accessToken = await availableAccessToken(db);
  await checkBalanceAndQuota(db, accessToken);
  if (!matchesProof(secret, snapshot, body.confirmation)) throw stale("Bản xem trước đã hết hạn. Vui lòng mở lại.");
  const claimed = await db.rpc("claim_appointment_reminder_now", { p_id: snapshot.id, p_version: snapshot.version }).abortSignal(timeout());
  if (claimed.error) {
    if (claimed.error.code === "PGRST202" || claimed.error.code === "42883") {
      throw new AppError("Máy chủ chưa cập nhật phần Gửi ngay. Chưa yêu cầu Zalo gửi tin.", "CONFIG", 503);
    }
    // A failed HTTP response may still have committed the lease. Never repeat here.
    return { ok: true, state: "unknown", message: "Chưa xác minh được trạng thái thao tác. Tải lại danh sách trước khi xử lý, không gửi lần nữa." };
  }
  const job = (claimed.data as Row[] | null)?.[0];
  if (!job) throw stale("Lịch không còn chờ hoặc đang có tin khác xử lý. Tải lại danh sách trước khi thử.");

  const outcome = await sendClaim(db, job, snapshot, accessToken);
  const paused: MorningPause | null = outcome.status === "accepted"
    ? (outcome.remaining === 0 ? "provider_quota" : null)
    : outcome.pauseReason ?? null;
  const settled = await db.rpc("finish_appointment_reminder_now", {
    p_id: job.id, p_version: job.version, p_status: outcome.status,
    p_msg_id: outcome.status === "accepted" ? outcome.msgId : null,
    p_error: outcome.status === "accepted" ? null : outcome.message,
    p_fee: outcome.status === "accepted" ? MESSAGE_PRICE_VND : 0,
    p_pause_reason: paused,
  }).abortSignal(timeout());
  if (settled.error || settled.data !== true) {
    return { ok: true, state: "unknown", message: "Chưa lưu được kết quả xác nhận. Kiểm tra Zalo và danh sách, không gửi lại." };
  }
  return {
    ok: true, state: outcome.status,
    message: outcome.status === "accepted"
      ? "Zalo đã tiếp nhận tin. Lịch này sẽ không tự gửi lại lúc 09:00."
      : outcome.message,
  };
}
