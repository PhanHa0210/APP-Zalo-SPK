import { timingSafeEqual } from "node:crypto";
import { REMINDER_TEMPLATE_ID } from "@/lib/reminder-date";
import { getReminderTestConfig, getReminderTestDetails } from "@/lib/reminder-test";
import { reminderReply } from "@/lib/reminders-server";
import { getSupabase } from "@/lib/supabase";
import { readFreshZaloAccessToken } from "@/lib/zalo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const TEST_SEND_WINDOW_MS = 10 * 60_000;
type Job = { id: string; version: number; tracking_id: string; scheduled_at: string; recipient_guard: string; visit_date: string };
type DB = ReturnType<typeof getSupabase>;
type Outcome =
  | { status: "accepted"; msgId: string }
  | { status: "failed" | "unknown"; message: string };

function authorized(request: Request) {
  const secret = process.env.REMINDER_TEST_CRON_SECRET ?? "";
  if (secret.length < 32) return false;
  const expected = Buffer.from("Bearer " + secret);
  const supplied = Buffer.from(request.headers.get("authorization") ?? "");
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}

async function sendApprovedTest(db: DB, job: Job, config: NonNullable<ReturnType<typeof getReminderTestConfig>>): Promise<Outcome> {
  const due = Date.parse(job.scheduled_at);
  function withinWindow() {
    const age = Date.now() - due;
    return Number.isFinite(age) && age >= 0 && age < TEST_SEND_WINDOW_MS;
  }
  if (!withinWindow()) return { status: "failed", message: "Đã quá cửa sổ gửi thử. Tin chưa gửi." };
  if (!/^test[0-9a-f]{32}$/.test(job.tracking_id)) {
    return { status: "failed", message: "Mã tin thử không hợp lệ. Tin chưa gửi." };
  }
  let details: Awaited<ReturnType<typeof getReminderTestDetails>>;
  try {
    details = await getReminderTestDetails(db, config, job.visit_date);
  } catch {
    return { status: "failed", message: "Không xác nhận được hồ sơ hoặc ngày tái khám. Tin chưa gửi." };
  }
  if (job.recipient_guard !== details.recipientGuard) {
    return { status: "failed", message: "Hồ sơ, ngày tái khám hoặc số gửi thử đã thay đổi. Tin chưa gửi." };
  }
  let accessToken: string | null;
  try {
    // Never bootstrap, refresh, or rotate the clinic's shared token here.
    accessToken = await readFreshZaloAccessToken(db);
  } catch {
    accessToken = null;
  }
  if (!accessToken) return { status: "failed", message: "Chưa có token Zalo còn hạn. Tin chưa gửi." };
  if (!withinWindow()) return { status: "failed", message: "Đã quá cửa sổ gửi thử. Tin chưa gửi." };
  const unknown: Outcome = { status: "unknown", message: "Chưa rõ Zalo đã nhận tin thử. Kiểm tra trên Zalo trước khi thử lại." };
  try {
    // One standard ZBS request for the dedicated one-test claim. No fallback or retry.
    const response = await fetch("https://business.openapi.zalo.me/message/template", {
      method: "POST",
      headers: { "Content-Type": "application/json", access_token: accessToken },
      body: JSON.stringify({
        phone: details.phone,
        template_id: REMINDER_TEMPLATE_ID,
        template_data: details.templateData,
        tracking_id: job.tracking_id,
      }),
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    const payload: unknown = await response.json();
    if (!payload || typeof payload !== "object" || !("error" in payload) || response.status >= 500) return unknown;
    if (response.ok && payload.error === 0 && "data" in payload && payload.data && typeof payload.data === "object" &&
        "msg_id" in payload.data && typeof payload.data.msg_id === "string" &&
        /^[A-Za-z0-9_-]{1,128}$/.test(payload.data.msg_id)) {
      return { status: "accepted", msgId: payload.data.msg_id };
    }
    if (typeof payload.error === "number" && Number.isSafeInteger(payload.error) && payload.error < 0) {
      return {
        status: "failed",
        message: `Zalo từ chối tin thử (mã ${payload.error}). Kiểm tra cấu hình và mẫu tin Zalo.`,
      };
    }
    return unknown;
  } catch {
    return unknown;
  }
}

export async function POST(request: Request) {
  if (!authorized(request)) return reminderReply({ ok: false }, 401);
  const config = getReminderTestConfig();
  if (!config) return reminderReply({ ok: true, enabled: false, claimed: 0 });
  let claimed = 0;
  try {
    const db = getSupabase();
    const claim = await db.rpc("claim_reminder_test");
    if (claim.error) return reminderReply({ ok: false, enabled: true, claimed, reason: "queue" }, 502);
    const job = (claim.data as Job[] | null)?.[0];
    if (!job) return reminderReply({ ok: true, enabled: true, claimed });
    claimed = 1;
    const result = await sendApprovedTest(db, job, config);
    const finished = await db.rpc("finish_reminder_test", {
      p_id: job.id,
      p_version: job.version,
      p_status: result.status,
      p_msg_id: result.status === "accepted" ? result.msgId : null,
      p_error: result.status === "accepted" ? null : result.message,
    });
    if (finished.error || finished.data !== true) {
      // Leave processing for the SQL sweep to mark unknown; never retry.
      return reminderReply({ ok: false, enabled: true, claimed, reason: "result" }, 502);
    }
    return reminderReply({ ok: true, enabled: true, claimed, status: result.status });
  } catch {
    return reminderReply({ ok: false, enabled: true, claimed }, 502);
  }
}
