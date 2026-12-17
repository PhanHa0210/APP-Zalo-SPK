import { mutateReminder, reminderApiError, reminderInput, reminderReply } from "@/lib/reminders-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await reminderInput(request);
    const { id } = await params;
    const value = await mutateReminder(id, body, "cancel");
    return reminderReply({ ok: true, ...value });
  } catch (error) {
    return reminderApiError(error);
  }
}
