import { timingSafeEqual } from "node:crypto";
import { reminderReply } from "@/lib/reminders-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Retired regardless of old environment settings. Never read a queue or call Zalo. */
export async function POST(request: Request) {
  const secret = process.env.REMINDER_TEST_CRON_SECRET ?? "";
  const expected = Buffer.from("Bearer " + secret);
  const supplied = Buffer.from(request.headers.get("authorization") ?? "");
  if (secret.trim().length < 32 || expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
    return reminderReply({ ok: false }, 401);
  }
  return reminderReply({ ok: true, enabled: false, claimed: 0, reason: "retired" });
}
