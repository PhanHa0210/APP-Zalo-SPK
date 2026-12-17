import { reminderApiError, reminderInput, reminderReply } from "@/lib/reminders-server";
import { reminderSendNow, sendNowSigningSecret } from "@/lib/reminder-send-now";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await reminderInput(request);
    const secret = sendNowSigningSecret();
    if (!secret) {
      const message = "Gửi ngay chưa được bật trên máy chủ.";
      if (body.action === "send") return reminderReply({ ok: false, error: message, code: "CONFIG" }, 503);
      return reminderReply({ ok: true, enabled: false, message });
    }
    const { id } = await params;
    return reminderReply(await reminderSendNow(id, body, secret));
  } catch (error) {
    return reminderApiError(error);
  }
}
