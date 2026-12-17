import { createReminder, reminderApiError, reminderInput, reminderReply } from "@/lib/reminders-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await reminderInput(request);
    const value = await createReminder(body);
    return reminderReply({ ok: true, ...value }, 201);
  } catch (error) {
    return reminderApiError(error);
  }
}
