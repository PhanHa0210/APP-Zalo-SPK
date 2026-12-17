import { reminderApiError, reminderInput, reminderReply } from "@/lib/reminders-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Retired. Keep historical records and deny all attempts to create or change a test. */
export async function POST(request: Request) {
  try {
    await reminderInput(request);
    return reminderReply({ ok: false, code: "CONFIG", reason: "retired", error: "Tính năng thử gửi 15 phút đã dừng." }, 410);
  } catch (error) {
    return reminderApiError(error);
  }
}
