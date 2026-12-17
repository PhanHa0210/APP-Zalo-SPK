import { AppError } from "@/lib/http";
import { messageCountMonth } from "@/lib/message-count-month";
import { reminderApiError, reminderInput, reminderReply } from "@/lib/reminders-server";
import { getSupabase } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await reminderInput(request);
    const bounds = messageCountMonth(body.month);
    if (!bounds) throw new AppError("Chọn tháng hợp lệ, không muộn hơn tháng hiện tại.", "VALIDATION", 400);
    const { data, error } = await getSupabase().rpc("monthly_message_counts", {
      p_start: bounds.start, p_end: bounds.end,
    }).abortSignal(AbortSignal.timeout(5_000));
    if (error?.code === "PGRST202" || error?.code === "42883") {
      throw new AppError("Máy chủ chưa cập nhật báo cáo số lượng tin theo tháng.", "CONFIG", 503);
    }
    if (error) throw new AppError("Không đọc được báo cáo số lượng tin.", "UNKNOWN", 502);

    const items = (data ?? []).map((row: { template_id: string; kind: "message" | "reminder"; count: number | string }) => ({
      templateId: row.template_id, kind: row.kind, count: Number(row.count),
    }));
    return reminderReply({ ok: true, month: bounds.month, items, total: items.reduce((n: number, row: { count: number }) => n + row.count, 0) });
  } catch (error) {
    return reminderApiError(error);
  }
}
