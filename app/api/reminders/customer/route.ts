import { lookupReminderCustomer, reminderApiError, reminderInput, reminderReply } from "@/lib/reminders-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await reminderInput(request);
    const value = await lookupReminderCustomer(body.phone);
    return reminderReply({ ok: true, ...value });
  } catch (error) {
    return reminderApiError(error);
  }
}
