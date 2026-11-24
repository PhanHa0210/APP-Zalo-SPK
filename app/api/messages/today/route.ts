import { todayInputValue } from "@/lib/date";
import { AppError, jsonError, readJson } from "@/lib/http";
import { getSupabase } from "@/lib/supabase";
import { getTemplate, isLabTemplate, isRulesLabTemplate, LAB_CONSULTATION_TYPE } from "@/lib/templates";
import { assertPin } from "@/lib/validators";
import { getMessageStatuses } from "@/lib/zalo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const READ_BATCH_SIZE = 250;
const DAY_MS = 24 * 60 * 60 * 1000;

// Delivery is final. During the day, only recheck messages without a confirmation.
let confirmed = { date: "", messages: new Set<string>() };

async function readDailyMessages(start: string, end: string) {
  const supabase = getSupabase();
  function readBatch(before?: { created_at: string; id: string }) {
    const query = supabase.from("messages")
      .select("id, phone, template_id, msg_id, status, error_message, created_at, customers(name)")
      .gte("created_at", start)
      .lt("created_at", end)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(READ_BATCH_SIZE);
    if (!before) return query;
    const timestamp = `"${before.created_at}"`;
    return query.or(`created_at.lt.${timestamp},and(created_at.eq.${timestamp},id.lt.${before.id})`);
  }

  const rows: NonNullable<Awaited<ReturnType<typeof readBatch>>["data"]> = [];
  for (;;) {
    const { data, error } = await readBatch(rows.at(-1));
    if (error) throw new AppError("Không đọc được tin gửi hôm nay", "UNKNOWN", 502);
    if (!data?.length) return rows;
    rows.push(...data);
    if (data.length < READ_BATCH_SIZE) return rows;
  }
}

export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    assertPin(body.pin);
    const date = todayInputValue();
    const start = new Date(`${date}T00:00:00+07:00`);
    const end = new Date(start.getTime() + DAY_MS);
    if (confirmed.date !== date) confirmed = { date, messages: new Set() };
    const delivered = confirmed.messages;
    const rows = await readDailyMessages(start.toISOString(), end.toISOString());
    const checks = await getMessageStatuses(rows.map((row) => ({
      phone: row.phone,
      msgId: row.status === "sent" && !delivered.has(row.id) ? row.msg_id : null,
    })));

    const messages = rows.map((row, index) => {
      if (checks[index]?.state === "delivered") delivered.add(row.id);
      const state = row.status === "failed" ? "failed" :
        delivered.has(row.id) ? "delivered" : checks[index]?.state ?? "unknown";
      const customer = Array.isArray(row.customers) ? row.customers[0] : row.customers;
      return {
        id: row.id,
        phone: row.phone,
        customerName: customer?.name ?? "",
        messageType: isLabTemplate(row.template_id) && !isRulesLabTemplate(row.template_id) ? LAB_CONSULTATION_TYPE :
          getTemplate(row.template_id)?.title ?? "Mẫu tin",
        state,
        errorMessage: row.status === "failed" ? row.error_message : null,
        sentAt: row.created_at,
      };
    });

    return Response.json({
      ok: true,
      date,
      messages,
      checkedAt: new Date().toISOString(),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
