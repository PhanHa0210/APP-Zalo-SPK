import { timingSafeEqual } from "crypto";
import { AppError } from "@/lib/http";

export function assertPin(pin: unknown) {
  const expected = process.env.APP_PIN ?? "";
  const given = typeof pin === "string" ? pin : "";
  if (expected.length < 4) {
    throw new AppError("Chưa cấu hình PIN phòng khám", "CONFIG", 500);
  }
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new AppError("Sai mã PIN", "PIN", 401);
  }
}

const DATE_RE = /^(\d{2})\/(\d{2})\/(\d{4})$/;

export function assertBalance(value: unknown) {
  const amount = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(amount) || amount < 0 || amount > 1_000_000_000) {
    throw new AppError("Số tiền từ 0 đến 1.000.000.000", "VALIDATION", 400);
  }
  return amount;
}

export function assertNoticeDate(value: string) {
  const match = DATE_RE.exec(value);
  if (!match) throw new AppError("Ngày theo dạng DD/MM/YYYY", "VALIDATION", 400);
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  const valid =
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day;
  if (!valid || year < 2020 || year > 2100) {
    throw new AppError("Ngày không hợp lệ", "VALIDATION", 400);
  }
  return value;
}

export function assertLabel(value: string, label: string) {
  const text = value.replace(/\s+/g, " ").trim();
  if (text.length < 1 || text.length > 30 || /[\r\n]/.test(value)) {
    throw new AppError(`${label} từ 1 đến 30 ký tự`, "VALIDATION", 400);
  }
  return text;
}
