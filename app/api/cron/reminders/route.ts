import { timingSafeEqual } from "node:crypto";
import { readBalance } from "@/lib/balance";
import { AppError } from "@/lib/http";
import { canAffordMessage, MESSAGE_PRICE_VND } from "@/lib/money";
import { guardedReminderDispatch, reminderActivation, reminderDailyWindow, reminderDispatchBlocked, reminderReleaseOptedIn } from "@/lib/reminder-dispatch-guard";
import { REMINDER_TEMPLATE_ID, reminderTemplateData } from "@/lib/reminder-date";
import { reminderReply } from "@/lib/reminders-server";
import { getSupabase } from "@/lib/supabase";
import { publicCustomerName } from "@/lib/templates";
import { getMessageStatus, isTokenError, readFreshZaloAccessToken, sendTemplate } from "@/lib/zalo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_CLAIMS_PER_TICK = 2;

type Job = { id: string; version: number; customer_id: string; tracking_id: string; visit_date: string; send_at: string };
type Outcome = { status: "accepted" | "failed" | "unknown"; msgId?: string; message?: string };
type DB = ReturnType<typeof getSupabase>;

function authorized(request: Request) {
  const secret = process.env.REMINDER_CRON_SECRET ?? "";
  if (secret.length < 32) return false;
  const expected = Buffer.from("Bearer " + secret);
  const supplied = Buffer.from(request.headers.get("authorization") ?? "");
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

async function dispatch(db: DB, job: Job, activation: number): Promise<Outcome> {
  let phone: string, data: ReturnType<typeof reminderTemplateData>, accessToken: string;
  try {
    const { data: customer, error } = await db.from("customers").select("phone,name,customer_code").eq("id", job.customer_id).single();
    if (error || !customer) return { status: "failed", message: "Không đọc được hồ sơ khách. Tin chưa gửi." };
    phone = customer.phone;
    data = reminderTemplateData(publicCustomerName(customer.name), customer.customer_code, job.visit_date);
    if (Object.values(data).some(value => !value || value.length > 30)) {
      return { status: "failed", message: "Thông tin vượt giới hạn của mẫu Zalo. Tin chưa gửi." };
    }
    const wallet = await readBalance();
    if (!canAffordMessage(wallet.balanceVnd)) return { status: "failed", message: "Số dư không đủ. Tin chưa gửi." };
    const fresh = await readFreshZaloAccessToken(db);
    if (!fresh) return { status: "failed", message: "Chưa có mã truy cập Zalo còn hạn. Tin chưa gửi." };
    accessToken = fresh;
  } catch {
    return { status: "failed", message: "Chưa chuẩn bị được kết nối Zalo. Tin chưa gửi." };
  }

  const blocked = reminderDispatchBlocked(job.send_at, activation, Date.now());
  if (blocked) return { status: "failed", message: blocked };

  try {
    // Exactly one send attempt for a claim. Do not retry the provider call even on errors.
    const result = await sendTemplate({ accessToken, phone, templateId: REMINDER_TEMPLATE_ID, templateData: data, trackingId: job.tracking_id });
    return { status: "accepted", msgId: result.msgId };
  } catch (error) {
    if (error instanceof AppError && error.code === "NO_ZALO") {
      return { status: "failed", message: "Số điện thoại không có Zalo." };
    }
    if (isTokenError(error)) return { status: "failed", message: "Zalo đã từ chối vì mã truy cập. Tin chưa gửi." };
    // The existing provider helper intentionally doesn't expose a reliable rejection
    // signal for every error. Conservatively classify unconfirmed outcomes as unknown.
    return { status: "unknown", message: "Chưa rõ Zalo đã nhận tin. Đối chiếu trước khi gửi lại." };
  }
}

async function reconcile(db: DB, activation: number) {
  const now = new Date();
  const cutoff = new Date(Math.max(activation, now.getTime() - 3 * 86_400_000)).toISOString();
  const { data, error } = await db.from("appointment_reminders")
    .select("id,version,msg_id,customers(phone)")
    .eq("status", "accepted").gte("sent_at", cutoff).lte("next_delivery_check_at", now.toISOString())
    .order("next_delivery_check_at").limit(4);
  if (error) throw new Error("delivery read");
  const rows = data ?? [];
  if (!rows.length) return 0;
  const accessToken = await readFreshZaloAccessToken(db);
  if (!accessToken) return 0;
  const checks = await Promise.all(rows.map(row => {
    const related = Array.isArray(row.customers) ? row.customers[0] : row.customers;
    return related?.phone && row.msg_id ? getMessageStatus(accessToken, row.msg_id, related.phone) : null;
  }));

  let delivered = 0;
  for (const [i, row] of rows.entries()) {
    const confirmed = checks[i]?.state === "delivered";
    const values = confirmed
      ? { status: "delivered", delivered_at: new Date().toISOString(), next_delivery_check_at: null }
      : { next_delivery_check_at: new Date(now.getTime() + 30 * 60_000).toISOString() };
    const changed = await db.from("appointment_reminders")
      .update({ ...values, version: row.version + 1, updated_at: new Date().toISOString() })
      .eq("id", row.id).eq("version", row.version).eq("status", "accepted").select("id").maybeSingle();
    if (changed.error) throw new Error("delivery update");
    if (confirmed && changed.data) delivered++;
  }
  return delivered;
}

export async function POST(request: Request) {
  if (!authorized(request)) return reminderReply({ ok: false }, 401);
  // A new opt-in is mandatory; older send flags/cron alone cannot open this release.
  if (!reminderReleaseOptedIn(
    process.env.REMINDER_ZALO_RELEASE_ENABLED, process.env.REMINDER_ZALO_SEND_ENABLED, process.env.VERCEL_ENV,
  )) {
    return reminderReply({ ok: true, enabled: false, claimed: 0 });
  }

  const start = Date.now();
  const activation = reminderActivation(process.env.REMINDER_DISPATCH_NOT_BEFORE, start);
  if (activation === null) return reminderReply({ ok: true, enabled: false, claimed: 0, reason: "dispatch_cutoff" });
  const window = reminderDailyWindow(start);
  if (!window) return reminderReply({ ok: true, enabled: true, claimed: 0, reason: "outside_daily_window" });
  const stats = { claimed: 0, accepted: 0, failed: 0, unknown: 0, delivered: 0 };
  let dueRemaining: number | null = null;
  try {
    const db = getSupabase();
    const sweep = await db.rpc("sweep_appointment_reminders");
    if (sweep.error) throw new Error("reminder sweep");
    for (let i = 0; i < MAX_CLAIMS_PER_TICK && Date.now() - start < 16_000 && Date.now() < window.closes; i++) {
      const { data, error } = await db.rpc("claim_appointment_reminder");
      if (error) throw new Error("reminder claim");
      const job = (data as Job[] | null)?.[0];
      if (!job) break;
      stats.claimed++;
      const result = await guardedReminderDispatch(job.send_at, activation, Date.now(), () => dispatch(db, job, activation));
      const finished = await db.rpc("finish_appointment_reminder", {
        p_id: job.id, p_version: job.version, p_status: result.status,
        p_msg_id: "msgId" in result ? result.msgId ?? null : null, p_error: result.message ?? null,
        p_fee: result.status === "accepted" ? MESSAGE_PRICE_VND : 0,
      });
      // A DB error after provider ACK leaves processing. Sweep later marks unknown;
      // the caller must not dispatch again or automatically release the claim.
      if (finished.error || finished.data !== true) throw new Error("reminder result");
      stats[result.status]++;
    }
    // Expose only a count for the current slot so a full batch is not mistaken for an empty queue.
    const remaining = await db.from("appointment_reminders").select("id", { count: "exact", head: true })
      .eq("status", "pending").eq("send_at", new Date(window.opens).toISOString());
    if (!remaining.error) dueRemaining = remaining.count;
    if (Date.now() - start < 15_000 && Date.now() < window.closes) stats.delivered = await reconcile(db, activation);
    return reminderReply({ ok: true, enabled: true, ...stats, dueRemaining });
  } catch {
    // No credentials, identifiers, provider responses or patient data in cron response.
    return reminderReply({ ok: false, enabled: true, ...stats }, 502);
  }
}
