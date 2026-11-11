import { findCustomer, toCustomer } from "@/lib/customers";
import { jsonError, readJson } from "@/lib/http";
import { requirePhone } from "@/lib/input";
import { getSupabase } from "@/lib/supabase";
import { getTemplate, previewConsultation } from "@/lib/templates";
import { assertPin } from "@/lib/validators";
import { getAccessToken, getMessageStatus, type DeliveryCheck } from "@/lib/zalo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type MessageRow = {
  id: string;
  template_id: string;
  msg_id: string | null;
  status: "sent" | "failed";
  error_message: string | null;
  created_at: string;
  notice_date?: string | null;
  consultation_type?: string | null;
  customers?: { name: string; customer_code: string } | { name: string; customer_code: string }[] | null;
};

const STATUS_LABEL: Record<DeliveryCheck["state"] | "failed", string> = {
  delivered: "Đã tới máy khách",
  pending: "Zalo đã nhận, chưa tới máy",
  missing: "Không thấy tin trên Zalo",
  unknown: "Zalo đã nhận lệnh. Chưa kiểm tra được máy khách",
  failed: "Không gửi được",
};

function noticeDateFromSend(createdAt: string) {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return "";
  const [year, month, day] = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .format(date)
    .split("-");
  return `${day}/${month}/${year}`;
}

function sentClock(value: string | null) {
  if (!value) return null;
  const numeric = Number(value);
  const date =
    Number.isFinite(numeric) && numeric > 10_000_000_000 ? new Date(numeric) : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const time = new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
  const [year, month, day] = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .format(date)
    .split("-");
  return { date: `${day}/${month}/${year}`, time };
}

export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    assertPin(body.pin);
    const phone = requirePhone(body.phone);
    const supabase = getSupabase();
    const customer = await findCustomer(supabase, phone);
    const detailed = await supabase
      .from("messages")
      .select(
        "id, template_id, msg_id, status, error_message, created_at, notice_date, consultation_type, customers(name, customer_code)",
      )
      .eq("phone", phone)
      .order("created_at", { ascending: false })
      .limit(20);
    const fallback = detailed.error
      ? await supabase
          .from("messages")
          .select("id, template_id, msg_id, status, error_message, created_at, customers(name, customer_code)")
          .eq("phone", phone)
          .order("created_at", { ascending: false })
          .limit(20)
      : null;
    const data = detailed.error ? fallback?.data : detailed.data;
    const error = detailed.error ? fallback?.error : null;
    if (error) {
      return Response.json(
        { ok: false, error: "Không đọc được tin đã gửi", code: "UNKNOWN" },
        { status: 502 },
      );
    }

    const rows = (data ?? []) as MessageRow[];
    let token: string | null = null;
    try {
      token = await getAccessToken();
    } catch {
      token = null;
    }

    const checks = await Promise.all(
      rows.map((row) =>
        row.status === "sent" && row.msg_id && token
          ? getMessageStatus(token, row.msg_id, phone)
          : Promise.resolve(null),
      ),
    );

    if (token && checks.some((item) => item?.tokenExpired)) {
      try {
        token = await getAccessToken(true);
        await Promise.all(
          rows.map(async (row, index) => {
            if (!checks[index]?.tokenExpired || !row.msg_id || !token) return;
            checks[index] = await getMessageStatus(token, row.msg_id, phone);
          }),
        );
      } catch {
        token = null;
      }
    }

    const messages = rows.map((row, index) => {
      const template = getTemplate(row.template_id);
      const templateTitle = template?.title ?? "Mẫu tin";
      const sent = sentClock(row.created_at);
      const linked = Array.isArray(row.customers) ? row.customers[0] : row.customers;
      const preview = {
        customerName: linked?.name ?? customer?.name ?? "",
        customerCode: linked?.customer_code ?? customer?.customer_code ?? "",
        noticeDate: row.notice_date || noticeDateFromSend(row.created_at),
        ...previewConsultation(row.template_id, row.consultation_type),
      };
      const canPreview = Boolean(template && preview.customerName);
      const base = {
        id: row.id,
        templateId: row.template_id,
        templateTitle,
        sentAt: sent ? `${sent.time} ${sent.date}` : null,
        sentDate: sent?.date ?? null,
        sentTime: sent?.time ?? null,
        msgId: row.msg_id,
        deliveryAt: null as string | null,
        errorMessage: row.status === "failed" ? row.error_message : null,
        canPreview,
        preview: canPreview ? preview : null,
      };
      if (row.status !== "sent" || !row.msg_id) {
        const state = row.status === "failed" ? "failed" : "unknown";
        return { ...base, state, statusLabel: STATUS_LABEL[state] };
      }
      const check = checks[index];
      const state = check?.state ?? "unknown";
      return {
        ...base,
        state,
        statusLabel: STATUS_LABEL[state],
        deliveryAt: (() => {
          const arrived = state === "delivered" ? sentClock(check?.deliveryTime ?? null) : null;
          return arrived ? `${arrived.time} ngày ${arrived.date}` : null;
        })(),
      };
    });

    return Response.json({
      ok: true,
      customer: customer ? toCustomer(customer) : null,
      messages,
    });
  } catch (error) {
    return jsonError(error);
  }
}
