import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { normalizePhone, displayPhone } from "@/lib/phone";
import type { SupabaseClient } from "@supabase/supabase-js";
import { findCustomer, toCustomer } from "@/lib/customers";
import { AppError } from "@/lib/http";
import { reminderTemplateData, REMINDER_TEMPLATE_ID } from "@/lib/reminder-date";

export type ReminderTestConfig = { phone: string };
export type ReminderTestDetails = {
  phone: string;
  visitDate: string;
  recipientGuard: string;
  templateData: ReturnType<typeof reminderTemplateData>;
};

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
  return phone ? { phone } : null;
}

export async function getReminderTestDetails(
  db: SupabaseClient, config: ReminderTestConfig, visitDate: unknown,
): Promise<ReminderTestDetails> {
  if (typeof visitDate !== "string") throw new AppError("Chọn ngày tái khám thật.", "VALIDATION", 400);
  // Date validation happens before looking up any customer.
  try {
    reminderTemplateData("", "", visitDate);
  } catch {
    throw new AppError("Chọn ngày tái khám hợp lệ.", "VALIDATION", 400);
  }
  const found = await findCustomer(db, config.phone);
  if (!found) throw new AppError("Không tìm thấy hồ sơ cho số được phép gửi thử. Không tạo hồ sơ mới.", "NOT_FOUND", 404);
  const { name, customerCode } = toCustomer(found);
  const templateData = reminderTemplateData(name, customerCode, visitDate);
  if (Object.values(templateData).some(v => !v.trim() || v.length > 30 || /[\r\n]/.test(v))) {
    throw new AppError("Hồ sơ không vừa mẫu Zalo. Chưa lên lịch gửi.", "VALIDATION", 400);
  }
  const recipientGuard = createHmac("sha256", process.env.REMINDER_TEST_CRON_SECRET ?? "")
    .update("zalo-reminder-real-test-visit:" + JSON.stringify([config.phone, visitDate, templateData])).digest("hex");
  return { phone: config.phone, visitDate, recipientGuard, templateData };
}

export function reminderTestPreview(config: ReminderTestDetails, scheduledAt: string) {
  const d = config.templateData;
  const phone = config.phone;
  return {
    templateId: REMINDER_TEMPLATE_ID,
    phone: displayPhone(phone).slice(0,2) + "•• ••• " + phone.slice(-3),
    customerName: d.customer_name,
    customerCode: d.customer_code,
    noticeDate: d.notice_date,
    visitDate: config.visitDate,
    consultationType: d.consultation_type_num1,
    doctorName: d.Doctor_Name,
    templateData: d,
    scheduledAt,
  };
}

const CONFIRMATION_MS = 5 * 60_000;

function signConfirmation(recipientGuard: string, expires: string, nonce: string) {
  return createHmac("sha256", process.env.REMINDER_TEST_CRON_SECRET ?? "")
    .update(["zalo-reminder-real-test-visit-confirm", recipientGuard, expires, nonce].join(":")).digest("hex");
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
