import { spendMessageFee, readBalance } from "@/lib/balance";
import { findCustomer, toCustomer } from "@/lib/customers";
import { todayNoticeDate } from "@/lib/date";
import { AppError, jsonError, readJson, requireText } from "@/lib/http";
import { requirePhone } from "@/lib/input";
import { getSupabase } from "@/lib/supabase";
import { canAffordMessage } from "@/lib/money";
import {
  getTemplate,
  GUIDANCE_PENDING_MESSAGE,
  GUIDANCE_TEMPLATE_ID,
  isConsultationSendLocked,
  isGuidanceSendLocked,
  isLabTemplate,
  isRulesLabTemplate,
  isLabTestKey,
  labPendingMessage,
  labTemplateId,
  LAB_LINE_LIMIT,
  normalizeLabLines,
  orderedLabTests,
  PLAIN_LAB_TEMPLATE_ID,
  POSTPARTUM_CONTRACEPTION_TEMPLATE_ID,
  POSTPARTUM_DEFAULT_DOCTOR,
  POSTPARTUM_DATE_CHANGED_MESSAGE,
  isPostpartumDoctorName,
  templateData,
  type LabTestKey,
} from "@/lib/templates";
import { assertLabel, assertNoticeDate, assertPin } from "@/lib/validators";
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

function requireCustomLines(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 4) {
    throw new AppError("Một tin nhận từ 1 đến 4 xét nghiệm", "VALIDATION", 400);
  }
  if (value.some((item) => typeof item !== "string")) {
    throw new AppError("Nội dung xét nghiệm chưa đúng", "VALIDATION", 400);
  }
  const lines = normalizeLabLines(value);
  if (lines.length === 0) {
    throw new AppError("Nhập ít nhất một xét nghiệm", "VALIDATION", 400);
  }
  if (lines.some((line) => line.length > LAB_LINE_LIMIT)) {
    throw new AppError("Mỗi xét nghiệm tối đa 30 ký tự", "VALIDATION", 400);
  }
  return lines;
}

function requireLabKeys(value: unknown): LabTestKey[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new AppError("Chọn ít nhất một xét nghiệm", "VALIDATION", 400);
  }
  if (value.length > 4) {
    throw new AppError("Một tin chỉ nhận tối đa 4 xét nghiệm", "VALIDATION", 400);
  }
  const keys: LabTestKey[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !isLabTestKey(item) || keys.includes(item)) {
      throw new AppError("Chọn xét nghiệm trong danh sách", "VALIDATION", 400);
    }
    keys.push(item);
  }
  return keys;
}

class PostpartumDateChanged extends AppError {
  constructor() {
    super(POSTPARTUM_DATE_CHANGED_MESSAGE, "VALIDATION", 409);
  }
}

function requirePostpartumDate(previewDate: unknown) {
  const current = todayNoticeDate();
  if (previewDate !== current) throw new PostpartumDateChanged();
  return current;
}

function requirePostpartumDoctor(value: unknown) {
  const doctor = value === undefined ? POSTPARTUM_DEFAULT_DOCTOR : value;
  if (!isPostpartumDoctorName(doctor)) {
    throw new AppError("Chọn bác sĩ trong danh sách", "VALIDATION", 400);
  }
  return doctor;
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
    if (requested.id === "662160" || requested.id === "662159") {
      throw new AppError("Mẫu tư vấn cũ không còn dùng. Chọn lại mẫu xét nghiệm.", "VALIDATION", 400);
    }
    if (isGuidanceSendLocked(requested.id)) {
      throw new AppError(GUIDANCE_PENDING_MESSAGE, "VALIDATION", 400);
    }
    const guidanceTopic = requested.id === GUIDANCE_TEMPLATE_ID
      ? assertLabel(requireText(body.guidanceTopic, "Chọn hoặc nhập nội dung hướng dẫn"), "Nội dung hướng dẫn")
      : undefined;
    const postpartum = requested.id === POSTPARTUM_CONTRACEPTION_TEMPLATE_ID;
    const doctorName = postpartum ? requirePostpartumDoctor(body.doctorName) : undefined;
    // The client echoes the displayed date, but only the server chooses today's date.
    const noticeDate = postpartum
      ? requirePostpartumDate(body.noticeDate)
      : assertNoticeDate(requireText(body.noticeDate, "Chọn ngày"));
    const lab = isLabTemplate(requested.id);
    const combined = isRulesLabTemplate(requested.id);
    if (combined && body.plainLab === true) {
      throw new AppError("Chọn ít nhất một xét nghiệm cho mẫu kết hợp.", "VALIDATION", 400);
    }
    const plainLab = lab && body.plainLab === true;
    const customLines =
      lab && !plainLab && Array.isArray(body.customLines)
        ? requireCustomLines(body.customLines)
        : [];
    const labKeys =
      lab && !plainLab && customLines.length === 0 ? requireLabKeys(body.labTests) : [];
    const labLines = customLines.length > 0 ? customLines : orderedLabTests(labKeys).map((item) => item.line);
    const template = plainLab
      ? getTemplate(PLAIN_LAB_TEMPLATE_ID)
      : lab
        ? getTemplate(labTemplateId(labLines.length, combined) ?? "")
        : requested;
    if (!template) {
      throw new AppError(
        lab ? labPendingMessage(labLines.length) : "Mẫu tin không có trong ứng dụng",
        "VALIDATION",
        400,
      );
    }
    if (isConsultationSendLocked(template.id)) {
      throw new AppError("Mẫu xác nhận tư vấn xét nghiệm đang tạm khóa.", "VALIDATION", 400);
    }
    // Cột này lưu thông số riêng theo mẫu để Tra cứu có thể dựng lại chính nội dung đã gửi.
    const consultationType = isLabTemplate(template.id) ? labLines.join("\n") : guidanceTopic ?? doctorName ?? null;

    const supabase = getSupabase();
    const customer = await findCustomer(supabase, phone);
    if (!customer) {
      throw new AppError("Chưa có hồ sơ khách. Lưu tên trước khi gửi.", "NOT_FOUND", 404);
    }

    const values = {
      customerName: customer.name,
      customerCode: customer.customer_code,
      noticeDate,
      guidanceTopic,
      doctorName,
      labLines,
    };
    const data = templateData(template, values);
    for (const value of Object.values(data)) {
      if (value.length > 30) {
        throw new AppError("Nội dung mẫu vượt 30 ký tự", "VALIDATION", 400);
      }
    }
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
    const sendOnce = async (force: boolean) => {
      if (postpartum) requirePostpartumDate(noticeDate);
      const accessToken = await getAccessToken(force);
      // Customer lookup or token retrieval could straddle midnight. Never submit a stale preview.
      if (postpartum) requirePostpartumDate(noticeDate);
      return sendTemplate({
        accessToken,
        phone,
        templateId: template.id,
        templateData: data,
        trackingId: tracking,
      });
    };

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
    if (context && !(error instanceof PostpartumDateChanged)) {
      const message = error instanceof AppError ? error.message : "Có lỗi khi gửi tin";
      await logMessage({ ...context, msgId: null, status: "failed", errorMessage: message });
    }
    return jsonError(error);
  }
}
