import { timingSafeEqual } from "node:crypto";
import { requirePhone } from "@/lib/input";
import { jsonError } from "@/lib/http";
import { getSupabase } from "@/lib/supabase";
import { getTemplate, previewConsultation } from "@/lib/templates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: Request) {
  const secret = process.env.ZALO_HISTORY_API_KEY;
  if (!secret) return reply({ ok: false, code: "CONFIG", error: "Chưa cấu hình khóa tra cứu lịch sử." }, 503);
  const authorization = request.headers.get("authorization") ?? "";
  const supplied = Buffer.from(authorization);
  const expected = Buffer.from(`Bearer ${secret}`);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return reply({ ok: false, code: "UNAUTHORIZED", error: "Khóa kết nối không hợp lệ." }, 401);
  }
  try {
    const params = new URL(request.url).searchParams;
    const phone = requirePhone(params.get("phone"));
    const limit = Number(params.get("limit") ?? "20");
    const offset = Number(params.get("offset") ?? "0");
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0 || offset > 1000000) {
      return reply({ ok: false, code: "VALIDATION", error: "limit từ 1–100; offset từ 0–1000000 và phải là số nguyên." }, 400);
    }
    const { data, error } = await getSupabase().from("messages")
      .select("id, phone, template_id, msg_id, status, error_message, notice_date, consultation_type, created_at, customers(name, customer_code)")
      .eq("phone", phone)
      .order("created_at", { ascending: false }).order("id", { ascending: false })
      .range(offset, offset + limit);
    if (error) return reply({ ok: false, code: "DATABASE", error: "Không đọc được lịch sử tin nhắn." }, 502);
    const rows = data ?? [];
    const hasMore = rows.length > limit;
    const messages = rows.slice(0, limit).map((row) => {
      const customer = Array.isArray(row.customers) ? row.customers[0] : row.customers;
      return {
        id: row.id, phone: row.phone, templateId: row.template_id,
        templateTitle: getTemplate(row.template_id)?.title ?? "Mẫu tin",
        sentAt: row.created_at, status: row.status, msgId: row.msg_id,
        errorMessage: row.error_message, noticeDate: row.notice_date,
        storedContent: row.consultation_type,
        customer: customer ? { name: customer.name, customerCode: customer.customer_code } : null,
        preview: previewConsultation(row.template_id, row.consultation_type),
      };
    });
    return reply({ ok: true, phone, messages, pagination: { limit, offset, hasMore, nextOffset: hasMore ? offset + limit : null } });
  } catch (error) {
    const response = jsonError(error);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
