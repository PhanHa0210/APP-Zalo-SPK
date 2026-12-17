import { timingSafeEqual } from "node:crypto";
import { canAffordMessage, MESSAGE_PRICE_VND } from "@/lib/money";
import { MORNING_PROVIDER_TIMEOUT_MS, readMorningZaloQuota, sendMorningTemplate, type MorningOutcome, type MorningPause } from "@/lib/morning-zalo";
import { MORNING_REMINDER_HOUR, REMINDER_TEMPLATE_ID, isReminderAtHour, morningReminderPlanningEnabled, reminderMorningWindow, reminderTemplateData } from "@/lib/reminder-date";
import { reminderActivation, reminderReleaseOptedIn } from "@/lib/reminder-dispatch-guard";
import { reconcileReminderDeliveries } from "@/lib/reminder-delivery-server";
import { reminderReply } from "@/lib/reminders-server";
import { getSupabase } from "@/lib/supabase";
import { publicCustomerName } from "@/lib/templates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_TICK_CLAIMS = 5;
const TICK_BUDGET_MS = 47_000;
const DB_TIMEOUT_MS = 3_000;
const CLAIM_RESERVE_MS = MORNING_PROVIDER_TIMEOUT_MS + 3 * DB_TIMEOUT_MS + 1_000;
const BEFORE_SEND_RESERVE_MS = MORNING_PROVIDER_TIMEOUT_MS + DB_TIMEOUT_MS + 1_000;
type DB = ReturnType<typeof getSupabase>;
type Job = { id: string; version: number; customer_id: string; tracking_id: string; visit_date: string; send_at: string };
type Counts = { due_remaining: number; old_pending: number; legacy_pending: number; paused: boolean; pause_reason: MorningPause | null };

function authorized(request: Request) {
  const secret = process.env.REMINDER_CRON_SECRET ?? "";
  if (secret.trim().length < 32) return false;
  const expected = Buffer.from("Bearer " + secret);
  const supplied = Buffer.from(request.headers.get("authorization") ?? "");
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}

async function morningCounts(db: DB, sendAt: string): Promise<Counts | null> {
  const r = await db.rpc("morning_reminder_counts", { p_send_at: sendAt }).abortSignal(AbortSignal.timeout(DB_TIMEOUT_MS));
  if (r.error) return null;
  return (r.data as Counts[] | null)?.[0] ?? null;
}

async function freshAccessToken(db: DB) {
  const { data, error } = await db.from("zalo_tokens")
    .select("access_token,access_expires_at").eq("id", 1).abortSignal(AbortSignal.timeout(DB_TIMEOUT_MS)).maybeSingle();
  if (error || typeof data?.access_token !== "string" || !data.access_token.trim() ||
      !(Date.parse(data.access_expires_at) - Date.now() > 5 * 60_000)) return null;
  return data.access_token;
}

async function balancePermits(db: DB) {
  const { data, error } = await db.from("clinic_balance")
    .select("balance_vnd").eq("id", 1).abortSignal(AbortSignal.timeout(DB_TIMEOUT_MS)).maybeSingle();
  if (error || data?.balance_vnd == null || !Number.isFinite(Number(data.balance_vnd))) return null;
  return canAffordMessage(Number(data.balance_vnd));
}

async function sendClaim(db: DB, job: Job, sendAt: string, accessToken: string, deadline: number) {
  let data: ReturnType<typeof reminderTemplateData>;
  let phone: string;
  if (Date.parse(job.send_at) !== Date.parse(sendAt) || !isReminderAtHour(job.send_at, MORNING_REMINDER_HOUR)) {
    return { status: "failed", message: "Giờ gửi không khớp lịch sáng. Tin chưa gửi." } satisfies MorningOutcome;
  }
  try {
    const customer = await db.from("customers").select("phone,name,customer_code")
      .eq("id", job.customer_id).abortSignal(AbortSignal.timeout(DB_TIMEOUT_MS)).single();
    if (customer.error || !customer.data) return { status: "failed", message: "Không đọc được hồ sơ khách. Tin chưa gửi." } satisfies MorningOutcome;
    phone = customer.data.phone;
    data = reminderTemplateData(publicCustomerName(customer.data.name), customer.data.customer_code, job.visit_date);
    if (Object.values(data).some(v => !v.trim() || v.length > 30)) {
      return { status: "failed", message: "Dữ liệu vượt giới hạn mẫu Zalo. Tin chưa gửi." } satisfies MorningOutcome;
    }
  } catch {
    return { status: "failed", message: "Chưa chuẩn bị được nội dung tin. Tin chưa gửi." } satisfies MorningOutcome;
  }
  const now = Date.now();
  if (now + BEFORE_SEND_RESERVE_MS >= deadline || !reminderMorningWindow(now)?.inside) {
    return { status: "failed", message: "Không còn đủ thời gian an toàn trong khung gửi sáng. Tin chưa gửi." } satisfies MorningOutcome;
  }
  return sendMorningTemplate({ accessToken, phone, templateId: REMINDER_TEMPLATE_ID, templateData: data, trackingId: job.tracking_id });
}

export async function POST(request: Request) {
  if (!authorized(request)) return reminderReply({ ok: false }, 401);
  if (!morningReminderPlanningEnabled() || !reminderReleaseOptedIn(
    process.env.REMINDER_ZALO_MORNING_RELEASE_ENABLED, process.env.REMINDER_ZALO_SEND_ENABLED, process.env.VERCEL_ENV,
  )) return reminderReply({ ok: true, enabled: false, claimed: 0 });

  const start = Date.now();
  const activation = reminderActivation(process.env.REMINDER_MORNING_DISPATCH_NOT_BEFORE, start);
  if (activation === null) return reminderReply({ ok: true, enabled: false, claimed: 0, reason: "dispatch_cutoff" });
  const morning = reminderMorningWindow(start);
  if (!morning?.inside) return reminderReply({ ok: true, enabled: true, claimed: 0, reason: "outside_morning_window" });
  if (morning.opens < activation) return reminderReply({ ok: true, enabled: true, claimed: 0, reason: "before_cutover" });

  const sendAt = new Date(morning.opens).toISOString();
  const deadline = Math.min(start + TICK_BUDGET_MS, morning.closes);
  const stats = { claimed: 0, accepted: 0, failed: 0, unknown: 0, delivered: 0 };
  try {
    const db = getSupabase();
    const expired = await db.rpc("sweep_morning_reminder_leases", { p_send_at: sendAt })
      .abortSignal(AbortSignal.timeout(DB_TIMEOUT_MS));
    if (expired.error) return reminderReply({ ok: false, enabled: true, ...stats, reason: "morning_queue_unavailable" }, 502);
    const before = await morningCounts(db, sendAt);
    if (!before) return reminderReply({ ok: false, enabled: true, ...stats, reason: "morning_queue_unavailable" }, 502);
    let reason: string | null = before.pause_reason;
    let paused = before.paused;

    const summary = async () => {
      const remaining = Date.now() + DB_TIMEOUT_MS < deadline ? await morningCounts(db, sendAt) : null;
      return reminderReply({
        ok: true, enabled: true, ...stats, reason,
        dueRemaining: remaining?.due_remaining ?? (stats.claimed ? null : before.due_remaining),
        legacyPending: remaining?.legacy_pending ?? before.legacy_pending,
        pastPending: remaining?.old_pending ?? before.old_pending,
        paused: remaining?.paused ?? paused,
      });
    };

    if (before.due_remaining > 0 && !before.paused) {
      if (Date.now() + CLAIM_RESERVE_MS >= deadline) { reason = "not_enough_tick_time"; return summary(); }
      const accessToken = await freshAccessToken(db);
      if (!accessToken) { reason = "token_unavailable"; return summary(); }
      let quota = await readMorningZaloQuota(accessToken);
      if (quota === null) { reason = "quota_unverified"; return summary(); }
      if (quota === 0) {
        reason = "provider_quota";
        const stop = await db.rpc("pause_morning_reminders", { p_send_at: sendAt, p_reason: reason }).abortSignal(AbortSignal.timeout(DB_TIMEOUT_MS));
        if (stop.error) return reminderReply({ ok: false, enabled: true, ...stats, reason }, 502);
        paused = true;
        return summary();
      }

      for (let i = 0; i < MAX_TICK_CLAIMS; i++) {
        if (Date.now() + CLAIM_RESERVE_MS >= deadline) { reason = "not_enough_tick_time"; break; }
        const wallet = await balancePermits(db);
        if (wallet !== true) { reason = wallet === false ? "clinic_balance" : "balance_unverified"; break; }
        if (Date.now() + CLAIM_RESERVE_MS >= deadline) { reason = "not_enough_tick_time"; break; }
        const claim = await db.rpc("claim_morning_reminder", { p_send_at: sendAt, p_deadline: new Date(deadline).toISOString() })
          .abortSignal(AbortSignal.timeout(DB_TIMEOUT_MS));
        if (claim.error) return reminderReply({ ok: false, enabled: true, ...stats, reason: "claim_unconfirmed" }, 502);
        const job = (claim.data as Job[] | null)?.[0];
        if (!job) { reason = "no_eligible_claim"; break; }
        stats.claimed++;
        const outcome: MorningOutcome = await sendClaim(db, job, sendAt, accessToken, deadline);
        if (outcome.status === "accepted") quota = Math.min(quota - 1, outcome.remaining ?? quota - 1);
        const pause = outcome.status === "accepted" ? (quota <= 0 ? "provider_quota" : null) : outcome.pauseReason ?? null;
        const finish = await db.rpc("finish_morning_reminder", {
          p_send_at: sendAt, p_id: job.id, p_version: job.version, p_status: outcome.status,
          p_msg_id: outcome.status === "accepted" ? outcome.msgId : null,
          p_error: outcome.status === "accepted" ? null : outcome.message,
          p_fee: outcome.status === "accepted" ? MESSAGE_PRICE_VND : 0,
          p_pause_reason: pause,
        }).abortSignal(AbortSignal.timeout(DB_TIMEOUT_MS));
        // The SQL lease is never reset to pending after an unclear provider/finish response.
        if (finish.error || finish.data !== true) return reminderReply({ ok: false, enabled: true, ...stats, reason: "finish_unconfirmed" }, 502);
        stats[outcome.status]++;
        if (pause || outcome.status === "unknown") { paused = Boolean(pause); reason = pause ?? "provider_unverified"; break; }
      }
    }

    if (Date.now() + 16_000 < deadline && reason !== "provider_unverified" && reason !== "provider_rate_limit") {
      const slots = [0, 1, 2].map(days => new Date(morning.opens - days * 86_400_000).toISOString());
      stats.delivered = await reconcileReminderDeliveries(db, activation, slots);
    }
    return summary();
  } catch {
    return reminderReply({ ok: false, enabled: true, ...stats, reason: "worker_uncertain" }, 502);
  }
}
