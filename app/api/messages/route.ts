import { findCustomer, toCustomer } from "@/lib/customers";
import { jsonError, readJson } from "@/lib/http";
import { requirePhone } from "@/lib/input";
import { formatReminderNoticeDate, REMINDER_TEMPLATE_ID } from "@/lib/reminder-date";
import { getSupabase } from "@/lib/supabase";
import { getTemplate, POSTPARTUM_CONTRACEPTION_TEMPLATE_ID, previewConsultation } from "@/lib/templates";
import { assertPin } from "@/lib/validators";
import { getMessageStatuses, type DeliveryCheck } from "@/lib/zalo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const HISTORY_LIMIT = 20;
type MessageRow = {
  id: string;
  phone: string;
  template_id: string;
  msg_id: string | null;
  status: "sent" | "failed";
  error_message: string | null;
  created_at: string;
  notice_date?: string | null;
  consultation_type?: string | null;
  customers?: { name: string; customer_code: string } | { name: string; customer_code: string }[] | null;
};

type SentReminder = {
  id: string;
  customer_id: string;
  visit_date: string;
  sent_at: string;
  msg_id: string;
  status: "accepted" | "delivered";
};
type Entry = { source: "message"; row: MessageRow; time: number } | { source: "reminder"; row: SentReminder; time: number };

const STATUS_LABEL: Record<DeliveryCheck["state"] | "failed", string> = {
  delivered: "Đã tới máy khách",
  pending: "Đang gửi",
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
    const found = await findCustomer(supabase, phone);
    const customer = found?.phone === phone ? found : null;
    const normalHistory = supabase.from("messages")
      .select("id, phone, template_id, msg_id, status, error_message, created_at, notice_date, consultation_type, customers(name, customer_code)")
      .eq("phone", phone).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(HISTORY_LIMIT);
    const reminderHistory = customer ? supabase.from("appointment_reminders")
      // Only accounted-for sends, never queued, canceled, failed-before-send or ambiguous attempts.
      .select("id, customer_id, visit_date, sent_at, status, msg_id")
      .eq("customer_id", customer.id).in("status", ["accepted", "delivered"])
      .not("sent_at", "is", null).not("msg_id", "is", null)
      .order("sent_at", { ascending: false }).order("id", { ascending: false }).limit(HISTORY_LIMIT)
      .abortSignal(AbortSignal.timeout(3_000)) : null;
    const [detailed, reminders] = await Promise.all([normalHistory, reminderHistory]);
    const fallback = detailed.error
      ? await supabase.from("messages")
          .select("id, phone, template_id, msg_id, status, error_message, created_at, customers(name, customer_code)")
          .eq("phone", phone).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(HISTORY_LIMIT)
      : null;
    const ordinary = detailed.error ? fallback : detailed;
    if (!ordinary || ordinary.error) {
      return Response.json(
        { ok: false, error: "Không đọc được tin đã gửi", code: "UNKNOWN" },
        { status: 502 },
      );
    }

    const verifiedReminders = ((reminders?.data ?? []) as SentReminder[]).filter((row) =>
      row.customer_id === customer?.id && (row.status === "accepted" || row.status === "delivered") &&
      typeof row.msg_id === "string" && Boolean(row.msg_id.trim()) && Number.isFinite(Date.parse(row.sent_at)));
    const reminderIds = new Set(verifiedReminders.map((row) => row.msg_id.trim()));
    const entries: Entry[] = [
      ...verifiedReminders.map((row) => ({ source: "reminder" as const, row, time: Date.parse(row.sent_at) })),
      ...((ordinary.data ?? []) as MessageRow[])
        .filter((row) => row.phone === phone && (!row.msg_id || !reminderIds.has(row.msg_id.trim())))
        .map((row) => ({ source: "message" as const, row, time: Date.parse(row.created_at) || 0 })),
    ];
    entries.sort((a, b) => b.time - a.time || b.row.id.localeCompare(a.row.id));
    const seen = new Set<string>();
    const recent = entries.filter(({ row }) => {
      const key = row.msg_id?.trim();
      if (!key) return true;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, HISTORY_LIMIT);
    const checks = await getMessageStatuses(recent.map((entry) => ({
      phone,
      msgId: entry.source === "message" && entry.row.status === "sent" ? entry.row.msg_id : null,
    })));

    const messages = recent.map((entry, index) => {
      if (entry.source === "reminder") {
        const { row } = entry;
        const sent = sentClock(row.sent_at);
        const state = row.status === "delivered" ? "delivered" : "pending";
        const currentCustomer = customer ? toCustomer(customer) : null;
        const canPreview = Boolean(currentCustomer?.name && currentCustomer.customerCode && /^20\d{2}-\d{2}-\d{2}$/.test(row.visit_date));
        return {
          id: "reminder:" + row.id,
          templateId: REMINDER_TEMPLATE_ID,
          templateTitle: "Nhắc lịch tái khám",
          sentAt: sent ? `${sent.time} ${sent.date}` : null,
          sentDate: sent?.date ?? null,
          sentTime: sent?.time ?? null,
          msgId: null, // No provider ID is needed in the browser.
          state,
          statusLabel: STATUS_LABEL[state],
          // Stored reminder delivery timestamp is the check time, not the handset's arrival time.
          deliveryAt: null,
          errorMessage: null,
          canPreview,
          preview: canPreview && currentCustomer ? {
            reminder: true,
            customerName: currentCustomer.name,
            customerCode: currentCustomer.customerCode,
            noticeDate: formatReminderNoticeDate(row.visit_date),
          } : null,
        };
      }
      const { row } = entry;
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
      const hasPostpartumDetails = row.template_id !== POSTPARTUM_CONTRACEPTION_TEMPLATE_ID
        || Boolean(row.notice_date && row.consultation_type?.trim());
      const canPreview = Boolean(template && preview.customerName && hasPostpartumDetails);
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
      ...(reminders?.error ? { reminderHistoryWarning: "Chưa tra được tin nhắc tái khám; vẫn hiển thị tin gửi thường." } : {}),
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
