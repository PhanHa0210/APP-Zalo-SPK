import { AppError, requireText } from "@/lib/http";
import { normalizePhone } from "@/lib/phone";

export function requirePhone(value: unknown) {
  const phone = normalizePhone(requireText(value, "Nhập số điện thoại"));
  if (!phone) throw new AppError("Số điện thoại Việt Nam chưa đúng", "VALIDATION", 400);
  return phone;
}
