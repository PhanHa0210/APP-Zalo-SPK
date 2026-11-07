import { spendMessageFee, readBalance } from "@/lib/balance";
import { findCustomer, toCustomer } from "@/lib/customers";
import { AppError, jsonError, readJson, requireText } from "@/lib/http";
import { requirePhone } from "@/lib/input";
import { getSupabase } from "@/lib/supabase";
import { canAffordMessage } from "@/lib/money";
import { getTemplate, isConsultationSendLocked, isConsultationType, PREGNANCY_CONSULTATION, resolveTemplate, templateData } from "@/lib/templates";
import { assertNoticeDate, assertPin } from "@/lib/validators";
import {
  getAccessToken,
  isTokenError,
  sendTemplate,
  trackingId,
} from "@/lib/zalo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function logMessage(input: {
  customerId: string;
  templateId: string;
  phone: string;
  trackingId: string;
  msgId: string | null;
  status: "sent" | "failed";
  errorMessage: string | null;
  noticeDate: string | null;
  consultationType: string | null;
}) {
  const base = {
    customer_id: input.customerId,
    template_id: input.templateId,
    phone: input.phone,
    tracking_id: input.trackingId,
    msg_id: input.msgId,
    status: input.status,
    error_message: input.errorMessage,
  };
  const supabase = getSupabase();
  const saved = await supabase.from("messages").insert({
    ...base,
    notice_date: input.noticeDate,
    consultation_type: input.consultationType,
  });
  if (saved.error) {
    await supabase.from("messages").insert(base);
  }
}

export async function POST(request: Request) {
  let context: {
    customerId: string;
    templateId: string;
    phone: string;
    trackingId: string;
    noticeDate: string;
    consultationType: string | null;
  } | null = null;

  try {
    const body = await readJson(request);
    assertPin(body.pin);
    const phone = requirePhone(body.phone);
    const requested = getTemplate(requireText(body.templateId, "Chọn mẫu tin"));
    if (!requested) throw new AppError("Mẫu tin không có trong ứng dụng", "VALIDATION", 400);
    const noticeDate = assertNoticeDate(requireText(body.noticeDate, "Chọn ngày"));
    const rawConsultation =
      requested.needsConsultation || requested.id === "662159"
        ? requireText(body.consultationType, "Chọn loại tư vấn")
        : "";
    if (rawConsultation && !isConsultationType(rawConsultation)) {
      throw new AppError("Chọn loại tư vấn trong danh sách", "VALIDATION", 400);
    }
    const template = resolveTemplate(requested.id, rawConsultation);
    if (!template) throw new AppError("Mẫu tin không có trong ứng dụng", "VALIDATION", 400);
    if (isConsultationSendLocked(requested.id) || isConsultationSendLocked(template.id)) {
      throw new AppError("Mẫu xác nhận tư vấn xét nghiệm đang tạm khóa.", "VALIDATION", 400);
    }
    const consultationType =
      template.id === "662160" || rawConsultation === PREGNANCY_CONSULTATION
        ? rawConsultation
        : undefined;

    const supabase = getSupabase();
    const customer = await findCustomer(supabase, phone);
    if (!customer) {
      throw new AppError("Chưa có hồ sơ khách. Lưu tên trước khi gửi.", "NOT_FOUND", 404);
    }

    const values = {
      customerName: customer.name,
      customerCode: customer.customer_code,
      noticeDate,
      consultationType,
    };
    const tracking = trackingId(template.id);
    const wallet = await readBalance();
    if (!canAffordMessage(wallet.balanceVnd)) {
      throw new AppError("Số dư không đủ một tin. Báo nạp tiền.", "VALIDATION", 400);
    }
    context = {
      customerId: customer.id,
      templateId: template.id,
      phone,
      trackingId: tracking,
      noticeDate,
      consultationType: consultationType ?? null,
    };
    const data = templateData(template, values);

    const sendOnce = async (force: boolean) =>
      sendTemplate({
        accessToken: await getAccessToken(force),
        phone,
        templateId: template.id,
        templateData: data,
        trackingId: tracking,
      });

    let result;
    try {
      result = await sendOnce(false);
    } catch (error) {
      if (!isTokenError(error)) throw error;
      result = await sendOnce(true);
    }

    await logMessage({
      ...context,
      msgId: result.msgId,
      status: "sent",
      errorMessage: null,
    });
    const balanceVnd = await spendMessageFee();

    return Response.json({
      ok: true,
      msgId: result.msgId,
      trackingId: tracking,
      quota: result.quota,
      balanceVnd,
      customer: toCustomer(customer),
    });
  } catch (error) {
    if (context) {
      const message = error instanceof AppError ? error.message : "Có lỗi khi gửi tin";
      await logMessage({ ...context, msgId: null, status: "failed", errorMessage: message });
    }
    return jsonError(error);
  }
}
