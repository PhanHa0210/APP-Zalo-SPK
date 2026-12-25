export type TemplateId = "662162" | "662160" | "662159" | "663420" | "664608" | "664606" | "664601" | "665045" | "665926" | "686375"
  | (typeof RULES_XN_TEMPLATE_IDS)[keyof typeof RULES_XN_TEMPLATE_IDS];

export type TemplateFieldKey = "customer_code" | "notice_date" | "guidance_topic";

export type Template = {
  id: TemplateId;
  title: string;
  purpose: string;
  dateLabel: string;
  needsConsultation: boolean;
  paragraphs: string[];
  fields: Array<{ label: string; key: TemplateFieldKey }>;
  closing: string;
};

/** Giá trị cố định của tham số consultation_type trên mẫu xét nghiệm mới. */
export const LAB_CONSULTATION_TYPE = "Tích Xét Nghiệm";
const RULES_CONSULTATION_TYPE = "Đọc Quy Định";
const COMBINED_LAB_CONSULTATION_TYPE = "Đã Tích Xét Nghiệm";
const RULES_XN_TEMPLATE_IDS = { 1: "672174", 2: "672173", 3: "672171", 4: "671362" } as const;
export const RULES_XN_TITLE = "Xác nhận quy định + xét nghiệm";

export function isRulesLabTemplate(id: string) {
  return Object.values(RULES_XN_TEMPLATE_IDS).some((templateId) => templateId === id);
}

export const POSTPARTUM_CONTRACEPTION_TEMPLATE_ID = "686375" satisfies TemplateId;
export const POSTPARTUM_DEFAULT_DOCTOR = "Nguyễn Trọng Hùng";
export const POSTPARTUM_DOCTORS = [POSTPARTUM_DEFAULT_DOCTOR] as const;
export const POSTPARTUM_DATE_CHANGED_MESSAGE = "Đã sang ngày mới. Bấm xem trước lại để kiểm tra ngày gửi.";

export function isPostpartumDoctorName(value: unknown): value is (typeof POSTPARTUM_DOCTORS)[number] {
  return POSTPARTUM_DOCTORS.some((doctor) => doctor === value);
}

export const GUIDANCE_TEMPLATE_ID = "665926" satisfies TemplateId;
export const GUIDANCE_CONSULTATION_TYPE = "Hướng Dẫn";
export const GUIDANCE_TOPICS = [
  "Đếm cử động thai tại nhà",
  "Tìm hiểu xét nghiệm liên cầu B",
  "XÉT NGHIỆM DUNG NẠP ĐƯỜNG",
] as const;

export const GUIDANCE_SEND_LOCKED = false;
export const GUIDANCE_PENDING_MESSAGE = "Mẫu xác nhận hướng dẫn khách hàng đang chờ Zalo duyệt, chưa gửi được.";

export function isGuidanceSendLocked(id: string) {
  return GUIDANCE_SEND_LOCKED && id === GUIDANCE_TEMPLATE_ID;
}

export const LAB_TESTS = [
  { key: "nipt", label: "NIPT", line: "Xét nghiệm NIPT" },
  { key: "preeclampsia", label: "Tiền sản giật", line: "Xét nghiệm Tiền sản giật" },
  { key: "maternal", label: "Thai kỳ mẹ", line: "Xét nghiệm Thai kỳ mẹ" },
  { key: "infection", label: "Nhiễm trùng", line: "Xét nghiệm Nhiễm trùng" },
] as const;

export type LabTestKey = (typeof LAB_TESTS)[number]["key"];

export const LAB_LINE_LIMIT = 30;
export const LAB_LINE_SLOTS = 4;

export function emptyLabLines() {
  return Array.from({ length: LAB_LINE_SLOTS }, () => "");
}

export function normalizeLabLines(values: readonly string[]) {
  return values.map((line) => line.trim()).filter((line) => line.length > 0);
}

/** Mẫu chỉ gửi «Tích Xét Nghiệm», không có dòng xn. */
export const PLAIN_LAB_TEMPLATE_ID = "665045" satisfies TemplateId;

/** Mã Zalo theo số xét nghiệm đã tích. */
export const XN_TEMPLATE_IDS: Record<1 | 2 | 3 | 4, TemplateId> = {
  1: "663420",
  2: "664608",
  3: "664606",
  4: "664601",
};

const LAB_KEY_SET = new Set<string>(LAB_TESTS.map((item) => item.key));

export function isLabTestKey(value: string): value is LabTestKey {
  return LAB_KEY_SET.has(value);
}

export function orderedLabTests(keys: readonly string[]) {
  const picked = new Set(keys);
  return LAB_TESTS.filter((item) => picked.has(item.key));
}

export function labTemplateId(count: number, combined = false): TemplateId | null {
  if (count !== 1 && count !== 2 && count !== 3 && count !== 4) return null;
  return combined ? RULES_XN_TEMPLATE_IDS[count] : XN_TEMPLATE_IDS[count];
}

export function labPendingMessage(count: number) {
  return `Mẫu ${count} xét nghiệm đang chờ Zalo duyệt, chưa gửi được.`;
}

export function isLabTemplate(id: string) {
  return id === PLAIN_LAB_TEMPLATE_ID || isRulesLabTemplate(id) || (Object.values(XN_TEMPLATE_IDS) as string[]).includes(id);
}

export const TEMPLATES: Template[] = [
  {
    id: "662162",
    title: "Xác nhận quy định",
    purpose: "Xác nhận đăng ký khám và mời đọc quy định",
    dateLabel: "Ngày tiếp nhận",
    needsConsultation: false,
    paragraphs: [
      "Xin chào {customer_name},",
      "Xác nhận đã đăng ký khám thành công.",
    ],
    fields: [
      { label: "Mã khách hàng", key: "customer_code" },
      { label: "Ngày tiếp nhận", key: "notice_date" },
    ],
    closing: "Phòng Khám Xác Nhận Đã Mời Quý Khách Đọc Quy Định Của Phòng Khám.",
  },
  {
    id: "662160",
    title: "Xác nhận tư vấn xét nghiệm",
    purpose: "Báo loại tư vấn bác sĩ đã thực hiện",
    dateLabel: "Ngày tư vấn",
    needsConsultation: true,
    paragraphs: [
      "Xin chào {customer_name},",
      "Phòng Khám Xác Nhận Bác Sĩ Đã Tư Vấn {consultation_type} Cho Khách Hàng.",
    ],
    fields: [
      { label: "Mã khách hàng", key: "customer_code" },
      { label: "Ngày tư vấn", key: "notice_date" },
    ],
    closing: "Trân trọng cảm ơn quý khách.",
  },
  {
    id: "662159",
    title: "Xác nhận tư vấn xét nghiệm",
    purpose: "Xác nhận đã tư vấn xét nghiệm thai kỳ",
    dateLabel: "Ngày tư vấn",
    needsConsultation: false,
    paragraphs: [
      "Xin chào {customer_name},",
      "Phòng Khám Xác Nhận Bác Sĩ Đã Tư Vấn Xét Nghiệm Thai Kỳ Mẹ, Xét Nghiệm Nhiễm Trùng Mốc Khám Hôm Nay.",
    ],
    fields: [
      { label: "Mã khách hàng", key: "customer_code" },
      { label: "Ngày tư vấn", key: "notice_date" },
    ],
    closing: "Trân trọng cảm ơn quý khách.",
  },
  ...(["663420", "664608", "664606", "664601", "665045"] as const).map(
    (id): Template => ({
      id,
      title: "Xác nhận tư vấn xét nghiệm",
      purpose: "Chọn các xét nghiệm đã tư vấn",
      dateLabel: "Ngày tư vấn",
      needsConsultation: true,
      paragraphs: [
        "Xin chào {customer_name},",
        "Phòng Khám Xác Nhận Bác Sĩ Đã {consultation_type} Trong Lần Khám Hôm Nay.",
      ],
      fields: [
        { label: "Mã khách hàng", key: "customer_code" },
        { label: "Ngày tư vấn", key: "notice_date" },
      ],
      closing: "Trân trọng cảm ơn quý khách.",
    }),
  ),
  ...Object.values(RULES_XN_TEMPLATE_IDS).map((id): Template => ({
    id,
    title: RULES_XN_TITLE,
    purpose: "Đọc quy định và tích 1–4 xét nghiệm trong một tin",
    dateLabel: "Ngày tư vấn",
    needsConsultation: true,
    paragraphs: [
      "Xin chào {customer_name},",
      "Xác Nhận Đã Đăng Ký Khám Thành Công.",
      "Phòng Khám Xác Nhận Đã Mời Quý Khách {consultation_type_num1} Của Phòng Khám.",
      "Bác Sĩ {consultation_type_num2} Trong Lần Khám Hôm Nay:",
    ],
    fields: [
      { label: "Mã khách hàng", key: "customer_code" },
      { label: "Ngày tư vấn", key: "notice_date" },
    ],
    closing: "Trân trọng cảm ơn quý khách.",
  })),
  {
    id: GUIDANCE_TEMPLATE_ID,
    title: "Xác nhận hướng dẫn khách hàng",
    purpose: "Chọn chủ đề đã hướng dẫn",
    dateLabel: "Ngày hướng dẫn",
    needsConsultation: true,
    paragraphs: [
      "Xin chào {customer_name},",
      "Phòng Khám Xác Nhận Đã {consultation_type} Về Nội Dung Sau Trong Lần Khám:",
    ],
    fields: [
      { label: "Nội dung hướng dẫn", key: "guidance_topic" },
      { label: "Mã khách hàng", key: "customer_code" },
      { label: "Ngày hướng dẫn", key: "notice_date" },
    ],
    closing: "Trân trọng cảm ơn quý khách.",
  },
  {
    id: POSTPARTUM_CONTRACEPTION_TEMPLATE_ID,
    title: "Tư vấn tránh thai sau sinh",
    purpose: "Chăm sóc khách hàng sau thăm khám",
    dateLabel: "Ngày gửi",
    needsConsultation: false,
    paragraphs: [
      "Xin chào {customer_name},",
      "Lưu ý sau thăm khám: Chưa có kinh trở lại sau sinh vẫn có thể mang thai.",
      "Nếu chưa có kế hoạch sinh thêm, hãy chủ động lựa chọn biện pháp tránh thai phù hợp.",
      "Quý khách có thể trao đổi với Bác Sĩ {Doctor_Name} để được khám và tư vấn.",
    ],
    fields: [
      { label: "Mã khách hàng", key: "customer_code" },
      { label: "Ngày gửi", key: "notice_date" },
    ],
    closing: "Trân trọng cảm ơn quý khách.",
  },
];

export type PreviewValues = {
  customerName: string;
  customerCode: string;
  noticeDate: string;
  consultationType?: string;
  guidanceTopic?: string;
  doctorName?: string;
  labLines?: string[];
};

const TEMPLATE_IDS = new Set<string>(TEMPLATES.map((item) => item.id));

export function isTemplateId(value: string): value is TemplateId {
  return TEMPLATE_IDS.has(value);
}

export function getTemplate(id: string) {
  return TEMPLATES.find((item) => item.id === id) ?? null;
}

export const CONSULTATION_SEND_LOCKED = false;

export function isConsultationSendLocked(id: string) {
  return CONSULTATION_SEND_LOCKED && isLabTemplate(id);
}

export function sendableTemplates() {
  return ["662162", XN_TEMPLATE_IDS[1], GUIDANCE_TEMPLATE_ID, RULES_XN_TEMPLATE_IDS[1], POSTPARTUM_CONTRACEPTION_TEMPLATE_ID]
    .map(getTemplate)
    .filter((template) => template !== null);
}

const CLINIC_NAME_MARK = /\(\s*(?:KO\s*)?ƯT\s*\)/g;

export function publicCustomerName(name: string) {
  return name.replace(CLINIC_NAME_MARK, " ").replace(/\s+/g, " ").trim();
}

export function fill(text: string, values: PreviewValues) {
  return text
    .replaceAll("{customer_name}", publicCustomerName(values.customerName))
    .replaceAll("{consultation_type}", values.consultationType ?? "")
    .replaceAll("{guidance_topic}", values.guidanceTopic ?? "")
    .replaceAll("{Doctor_Name}", () => values.doctorName ?? POSTPARTUM_DEFAULT_DOCTOR);
}

export function previewConsultation(templateId: string, stored: string | null | undefined) {
  if (templateId === POSTPARTUM_CONTRACEPTION_TEMPLATE_ID) {
    return { doctorName: stored?.trim() || undefined };
  }
  if (templateId === GUIDANCE_TEMPLATE_ID) {
    return {
      consultationType: GUIDANCE_CONSULTATION_TYPE,
      guidanceTopic: stored || "Chưa lưu",
      labLines: undefined,
    };
  }
  if (isLabTemplate(templateId)) {
    return {
      consultationType: LAB_CONSULTATION_TYPE,
      labLines: (stored ?? "")
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
    };
  }
  const template = getTemplate(templateId);
  return {
    consultationType: stored || (template?.needsConsultation ? "Chưa lưu" : ""),
    labLines: undefined,
  };
}

export function templateData(template: Template, values: PreviewValues) {
  const data: Record<string, string> = {
    customer_name: publicCustomerName(values.customerName),
    customer_code: values.customerCode,
    notice_date: values.noticeDate,
  };
  if (isLabTemplate(template.id)) {
    if (isRulesLabTemplate(template.id)) {
      data.consultation_type_num1 = RULES_CONSULTATION_TYPE;
      data.consultation_type_num2 = COMBINED_LAB_CONSULTATION_TYPE;
    } else {
      data.consultation_type = LAB_CONSULTATION_TYPE;
    }
    for (const [index, line] of (values.labLines ?? []).entries()) {
      data[`xn_${index + 1}`] = line;
    }
  } else if (template.id === GUIDANCE_TEMPLATE_ID) {
    data.consultation_type = GUIDANCE_CONSULTATION_TYPE;
    data.guidance_topic = values.guidanceTopic?.trim() ?? "";
  } else if (template.id === POSTPARTUM_CONTRACEPTION_TEMPLATE_ID) {
    data.Doctor_Name = values.doctorName ?? POSTPARTUM_DEFAULT_DOCTOR;
  } else if (template.needsConsultation) {
    data.consultation_type = values.consultationType ?? "";
  }
  return data;
}
