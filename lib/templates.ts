export type TemplateId = "662162" | "662160" | "662159";

export type TemplateFieldKey = "customer_code" | "notice_date";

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

export const PREGNANCY_CONSULTATION = "Xét Nghiệm Thai Kỳ Mẹ, Nhiễm Trùng";

export const CONSULTATION_TYPES = [
  "Xét Nghiệm NIPT",
  "Xét Nghiệm Tiền Sản Giật",
  "Xét Nghiệm Thai Kỳ Mẹ",
  "Xét Nghiệm Nhiễm Trùng",
  "Xét Nghiệm",
  PREGNANCY_CONSULTATION,
] as const;

export type ConsultationType = (typeof CONSULTATION_TYPES)[number];

export const CONSULTATION_LABELS: Record<ConsultationType, string> = {
  "Xét Nghiệm NIPT": "NIPT",
  "Xét Nghiệm Tiền Sản Giật": "Tiền sản giật",
  "Xét Nghiệm Thai Kỳ Mẹ": "Thai kỳ mẹ",
  "Xét Nghiệm Nhiễm Trùng": "Nhiễm trùng",
  "Xét Nghiệm": "Xét nghiệm",
  [PREGNANCY_CONSULTATION]: "Thai kỳ mẹ và nhiễm trùng",
};

const CONSULTATION_SET = new Set<string>(CONSULTATION_TYPES);

export function isConsultationType(value: string): value is ConsultationType {
  return CONSULTATION_SET.has(value);
}

export const TEMPLATES: Template[] = [
  {
    id: "662162",
    title: "Xác nhận quy định",
    purpose: "Báo khách đã đăng ký khám thành công",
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
];

export type PreviewValues = {
  customerName: string;
  customerCode: string;
  noticeDate: string;
  consultationType?: string;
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
  return CONSULTATION_SEND_LOCKED && (id === "662160" || id === "662159");
}

export function sendableTemplates() {
  return TEMPLATES.filter((item) => item.id !== "662159");
}

export function resolveTemplate(id: string, consultationType?: string) {
  const selected = getTemplate(id);
  if (!selected) return null;
  if (consultationType === PREGNANCY_CONSULTATION) return getTemplate("662159") ?? selected;
  return selected;
}

const CLINIC_NAME_MARK = /\(\s*(?:KO\s*)?ƯT\s*\)/g;

export function publicCustomerName(name: string) {
  return name.replace(CLINIC_NAME_MARK, " ").replace(/\s+/g, " ").trim();
}

export function fill(text: string, values: PreviewValues) {
  return text
    .replaceAll("{customer_name}", publicCustomerName(values.customerName))
    .replaceAll("{consultation_type}", values.consultationType ?? "");
}

export function templateData(template: Template, values: PreviewValues) {
  const data: Record<string, string> = {
    customer_name: publicCustomerName(values.customerName),
    customer_code: values.customerCode,
    notice_date: values.noticeDate,
  };
  if (template.needsConsultation) {
    data.consultation_type = values.consultationType ?? "";
  }
  return data;
}
