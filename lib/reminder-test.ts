import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { normalizePhone, displayPhone } from "@/lib/phone";
import { formatReminderNoticeDate, REMINDER_TEMPLATE_ID } from "@/lib/reminder-date";

const TEMPLATE_KEYS = ["customer_name", "customer_code", "notice_date", "consultation_type_num1", "Doctor_Name"] as const;
type TemplateKey = typeof TEMPLATE_KEYS[number];
export type ReminderTestConfig = { phone: string; recipientGuard: string; templateData: Record<TemplateKey, string> };

function parseTemplateData(input: string | undefined): ReminderTestConfig["templateData"] | null {
  if (!input || input.length > 1000) return null;
  try {
    const parsed: unknown = JSON.parse(input);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || Object.keys(parsed).length !== TEMPLATE_KEYS.length) return null;
    const values = parsed as Record<string, unknown>;
    if (TEMPLATE_KEYS.some(key => !Object.hasOwn(values, key) || typeof values[key] !== "string" ||
        values[key] === "" || (values[key] as string).trim() !== values[key] ||
        (values[key] as string).length > 30 || /[\r\n]/.test(values[key] as string))) return null;
    if (values.consultation_type_num1 !== "lịch tái khám" || values.Doctor_Name !== "Fanpage") return null;
    const date = / \((\d{2})\/(\d{2})\/(\d{4})\)$/.exec(values.notice_date as string);
    if (!date || formatReminderNoticeDate(date[3] + "-" + date[2] + "-" + date[1]) !== values.notice_date) return null;
    return Object.fromEntries(TEMPLATE_KEYS.map(key => [key, values[key]])) as ReminderTestConfig["templateData"];
  } catch {
    return null;
  }
}

export function strictReminderTestPhone(value: unknown) {
  if (typeof value !== "string" || value.length > 24) return null;
  const trimmed = value.trim();
  if (!/^(?:\+84|84|0)[35789]\d{8}$/.test(trimmed)) return null;
  return normalizePhone(trimmed);
}

export function matchesReminderTestPhone(value: unknown, expected: string) {
  const normalized = strictReminderTestPhone(value);
  if (!normalized) return false;
  const candidate = Buffer.from(normalized);
  const configured = Buffer.from(expected);
  return candidate.length === configured.length && timingSafeEqual(candidate, configured);
}

export function getReminderTestConfig(): ReminderTestConfig | null {
  const secret = process.env.REMINDER_TEST_CRON_SECRET ?? "";
  if (process.env.REMINDER_TEST_REAL_ENABLED !== "true" || secret.trim().length < 32) return null;
  const phone = strictReminderTestPhone(process.env.REMINDER_TEST_PHONE);
  const templateData = parseTemplateData(process.env.REMINDER_TEST_TEMPLATE_DATA);
  if (!phone || !templateData) return null;
  const recipientGuard = createHmac("sha256", secret)
    .update("zalo-reminder-real-test-recipient:" + JSON.stringify([phone, templateData])).digest("hex");
  return { phone, recipientGuard, templateData };
}

export function reminderTestPreview(config: ReminderTestConfig, scheduledAt: string) {
  const d = config.templateData;
  const phone = config.phone;
  return {
    templateId: REMINDER_TEMPLATE_ID,
    phone: displayPhone(phone).slice(0,2) + "•• ••• " + phone.slice(-3),
    customerName: d.customer_name,
    customerCode: d.customer_code,
    noticeDate: d.notice_date,
    consultationType: d.consultation_type_num1,
    doctorName: d.Doctor_Name,
    templateData: d,
    scheduledAt,
  };
}

const CONFIRMATION_MS = 5 * 60_000;

function signConfirmation(recipientGuard: string, expires: string, nonce: string) {
  return createHmac("sha256", process.env.REMINDER_TEST_CRON_SECRET ?? "")
    .update(["zalo-reminder-real-test-confirm", recipientGuard, expires, nonce].join(":")).digest("hex");
}

export function createReminderTestConfirmation(recipientGuard: string) {
  const expires = String(Date.now() + CONFIRMATION_MS);
  const nonce = randomUUID();
  return [expires, nonce, signConfirmation(recipientGuard, expires, nonce)].join(".");
}

export function verifyReminderTestConfirmation(confirmation: unknown, recipientGuard: string) {
  if (typeof confirmation !== "string") return null;
  const parts = /^(\d{13})\.([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.([0-9a-f]{64})$/.exec(confirmation);
  if (!parts) return null;
  const [, expires, nonce, signature] = parts;
  const remaining = Number(expires) - Date.now();
  if (remaining <= 0 || remaining > CONFIRMATION_MS) return null;
  const expected = Buffer.from(signConfirmation(recipientGuard, expires, nonce), "hex");
  return timingSafeEqual(Buffer.from(signature, "hex"), expected) ? nonce : null;
}
