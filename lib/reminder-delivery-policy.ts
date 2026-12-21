// Read-only delivery inquiries are independent of the queue that sends reminders.
const FIRST_INQUIRY_GRACE_MS = 5_000;
export const DELIVERY_LEASE_MS = 25_000;
const INITIAL_RESERVATION_MS = 5 * 60_000;
const LEGACY_RESERVATION_MAX_MS = 25 * 60_000;
export const MAX_VISIBLE_DELIVERY_CHECKS = 6;
export const MAX_VISIBLE_DELIVERY_CANDIDATES = 32;

type InquiryRow = { sent_at: string; next_delivery_check_at: string | null };

export function deliveryInquiryEligible(row: InquiryRow, now: number, visible: boolean) {
  const next = Date.parse(row.next_delivery_check_at ?? "");
  const sent = Date.parse(row.sent_at);
  const legacyLower = now + INITIAL_RESERVATION_MS;
  if (next <= now || (next > legacyLower && next <= now + LEGACY_RESERVATION_MAX_MS)) return true;
  if (!visible || !Number.isFinite(sent) || sent > now - FIRST_INQUIRY_GRACE_MS) return false;
  if (row.next_delivery_check_at === null) return true;
  // Existing schema reserves 5 min on first acceptance. Bypass only that recognizable reservation
  // on the visible sent list, never the short lease of a live inquiry.
  return next > now + DELIVERY_LEASE_MS && Math.abs(next - sent - INITIAL_RESERVATION_MS) <= 1_000;
}

export function deliveryInquiryFilter(now: number, visible: boolean) {
  const stamp = (delta = 0) => new Date(now + delta).toISOString();
  return [
    `next_delivery_check_at.lte.${stamp()}`,
    `and(next_delivery_check_at.gt.${stamp(INITIAL_RESERVATION_MS)},next_delivery_check_at.lte.${stamp(LEGACY_RESERVATION_MAX_MS)})`,
    ...(visible ? [
      "next_delivery_check_at.is.null",
      `and(sent_at.lte.${stamp(-FIRST_INQUIRY_GRACE_MS)},next_delivery_check_at.gt.${stamp(DELIVERY_LEASE_MS)},next_delivery_check_at.lte.${stamp(INITIAL_RESERVATION_MS + 1_000)})`,
    ] : []),
  ].join(",");
}

export function deliveryInquiryRetryDelay(state: "pending" | "missing" | "unknown" | "delivered", age: number, visible: boolean) {
  if (!visible) return state === "pending" ? 60_000 : 90_000;
  if (state === "pending") return age < 2 * 60_000 ? 15_000 : age < 10 * 60_000 ? 30_000 : 60_000;
  // A just-accepted message can briefly be absent at the provider. Retain its receipt either way.
  return state === "missing" && age < 2 * 60_000 ? 30_000 : 90_000;
}
