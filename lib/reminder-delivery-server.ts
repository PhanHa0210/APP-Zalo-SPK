import { createHash } from "node:crypto";
import { DELIVERY_LEASE_MS, MAX_VISIBLE_DELIVERY_CANDIDATES, MAX_VISIBLE_DELIVERY_CHECKS,
  deliveryInquiryEligible, deliveryInquiryFilter, deliveryInquiryRetryDelay } from "@/lib/reminder-delivery-policy";
import { getSupabase } from "@/lib/supabase";
import { getMessageStatus, readFreshZaloAccessToken, ZALO_STATUS_TIMEOUT_MS, type ZaloStatusDiagnostic } from "@/lib/zalo";

type DB = ReturnType<typeof getSupabase>;
// Read, token, lease and settle are bounded separately, leaving the full Zalo status budget.
const VISIBLE_DELIVERY_DB_MS = 2_000;
const VISIBLE_DELIVERY_BUDGET_MS = 20_000;

function deliveryTrace(rowId: string) {
  return createHash("sha256").update(rowId).digest("hex").slice(0, 12);
}

type PreflightStep = "requested" | "environment_blocked" | "no_accepted" | "read_error" |
  "no_candidates" | "not_due" | "token_query_error" | "token_missing" | "token_not_fresh" | "token_unavailable" |
  "receipt_or_contact_missing" | "claim_error" | "claim_not_granted" | "budget_exhausted" | "unexpected_error";

export function logReminderDeliveryPreflight(
  step: PreflightStep,
  fields: { rowId?: string; candidates?: number; code?: string; environment?: "missing" | "preview" | "development" | "other" } = {},
) {
  console.info(JSON.stringify({
    event: "reminder.delivery_preflight",
    step,
    trace: fields.rowId ? deliveryTrace(fields.rowId) : undefined,
    candidates: fields.candidates,
    code: fields.code && /^(?:[A-Z0-9]{5}|PGRST[0-9]{3})$/.test(fields.code) ? fields.code : undefined,
    environment: fields.environment,
  }));
}

function logVisibleInquiry(rowId: string, diagnostic: ZaloStatusDiagnostic | undefined, elapsedMs: number, persisted: boolean) {
  if (!diagnostic) return;
  // Logs must not include a raw row/receipt, phone, URL, token or provider response body.
  console.info(JSON.stringify({
    event: "reminder.delivery_check",
    trace: deliveryTrace(rowId),
    elapsedMs,
    persisted,
    outcome: diagnostic.outcome,
    httpStatus: diagnostic.httpStatus,
    providerError: diagnostic.providerError,
    deliveryStatus: diagnostic.deliveryStatus,
  }));
}
export type ReminderDeliveryObservation =
  | { state: "delivered"; version: number }
  | { state: "pending" | "unknown" };

async function reconcile(db: DB, activation: number, options: {
  plannedSlots?: string[]; ids?: string[]; signal?: AbortSignal; manual?: boolean;
}) {
  const audit = options.manual ? logReminderDeliveryPreflight : undefined;
  const now = Date.now();
  const visible = options.ids !== undefined;
  const cutoff = new Date(Math.max(activation, now - 3 * 86_400_000)).toISOString();
  const signal = options.signal ?? AbortSignal.timeout(12_000);
  const dbSignal = () => visible ? AbortSignal.any([signal, AbortSignal.timeout(VISIBLE_DELIVERY_DB_MS)]) : signal;
  const observations = new Map<string, ReminderDeliveryObservation>();
  if (options.ids && !options.ids.length) {
    audit?.("no_accepted");
    return observations;
  }

  let query = db.from("appointment_reminders")
    .select("id,version,msg_id,sent_at,next_delivery_check_at,customers(phone)")
    .eq("status", "accepted").not("msg_id", "is", null).gte("sent_at", cutoff)
    .or(deliveryInquiryFilter(now, visible))
    .order("next_delivery_check_at", { nullsFirst: true }).order("id")
    .limit(visible ? MAX_VISIBLE_DELIVERY_CANDIDATES : 4);
  if (options.plannedSlots?.length) query = query.in("send_at", options.plannedSlots);
  if (options.ids) query = query.in("id", options.ids);
  const { data, error } = await query.abortSignal(dbSignal());
  if (error) {
    if (!visible) throw new Error("delivery read");
    audit?.("read_error", { code: error.code, rowId: options.ids?.[0] });
    return observations;
  }
  const rows = (data ?? []).filter(row => deliveryInquiryEligible(row, now, visible))
    .slice(0, visible ? MAX_VISIBLE_DELIVERY_CHECKS : 4);
  if (signal.aborted) {
    audit?.("budget_exhausted", { rowId: options.ids?.[0] });
    return observations;
  }
  if (!rows.length) {
    audit?.(data?.length ? "not_due" : "no_candidates", { candidates: data?.length ?? 0, rowId: options.ids?.[0] });
    return observations;
  }
  let tokenReported = false;
  const token = await readFreshZaloAccessToken(db, dbSignal(), audit ? (step, code) => {
    tokenReported = true;
    audit(step, { rowId: rows[0].id, candidates: rows.length, code });
  } : undefined);
  if (!token || signal.aborted) {
    if (!tokenReported) audit?.(signal.aborted ? "budget_exhausted" : "token_unavailable", { rowId: rows[0].id });
    if (visible) rows.forEach(row => observations.set(row.id, { state: "unknown" }));
    return observations;
  }

  await Promise.all(rows.map(async row => {
    const customer = Array.isArray(row.customers) ? row.customers[0] : row.customers;
    if (signal.aborted) {
      audit?.("budget_exhausted", { rowId: row.id });
      return;
    }
    if (!customer?.phone || !row.msg_id) {
      audit?.("receipt_or_contact_missing", { rowId: row.id });
      return;
    }
    // Exact compare-and-set is shared by list refresh and cron. This never calls the send API.
    const leaseUntil = new Date(Date.now() + DELIVERY_LEASE_MS).toISOString();
    const lease = db.from("appointment_reminders")
      .update({ next_delivery_check_at: leaseUntil, version: row.version + 1 })
      .eq("id", row.id).eq("version", row.version).eq("status", "accepted").eq("msg_id", row.msg_id);
    const leased = await (row.next_delivery_check_at === null
      ? lease.is("next_delivery_check_at", null)
      : lease.eq("next_delivery_check_at", row.next_delivery_check_at))
      .select("id").abortSignal(dbSignal()).maybeSingle();
    if (leased.error || !leased.data || signal.aborted) {
      audit?.(leased.error ? "claim_error" : signal.aborted ? "budget_exhausted" : "claim_not_granted",
        { rowId: row.id, code: leased.error?.code });
      return;
    }

    const inquiryStarted = Date.now();
    let diagnostic: ZaloStatusDiagnostic | undefined;
    const check = await getMessageStatus(token, row.msg_id, customer.phone,
      AbortSignal.any([signal, AbortSignal.timeout(ZALO_STATUS_TIMEOUT_MS)]), true,
      visible ? result => { diagnostic = result; } : undefined);
    const inquiryElapsed = Date.now() - inquiryStarted;
    if (signal.aborted) {
      if (visible) logVisibleInquiry(row.id, diagnostic, inquiryElapsed, false);
      return;
    }
    const clock = Date.now();
    const observedAt = new Date(clock).toISOString();
    const verified = check.state === "delivered";
    const values = verified
      ? { status: "delivered", delivered_at: observedAt, next_delivery_check_at: null, updated_at: observedAt }
      : { next_delivery_check_at: new Date(clock + deliveryInquiryRetryDelay(check.state,
          clock - Date.parse(row.sent_at), visible)).toISOString() };
    const changed = await db.from("appointment_reminders").update({ ...values, version: row.version + 2 })
      .eq("id", row.id).eq("version", row.version + 1).eq("status", "accepted").eq("msg_id", row.msg_id)
      .eq("next_delivery_check_at", leaseUntil).select("id").abortSignal(dbSignal()).maybeSingle();

    if (visible) logVisibleInquiry(row.id, diagnostic, inquiryElapsed, !changed.error && Boolean(changed.data));
    if (changed.error || !changed.data) return;
    if (verified) observations.set(row.id, { state: "delivered", version: row.version + 2 });
    else if (visible) observations.set(row.id, { state: check.state === "pending" ? "pending" : "unknown" });
  }));
  return observations;
}

export async function reconcileReminderDeliveries(db: DB, activation: number, plannedSlots?: string[]) {
  const checked = await reconcile(db, activation, { plannedSlots });
  return [...checked.values()].filter(check => check.state === "delivered").length;
}

export async function refreshReminderDeliveries(db: DB, ids: string[], manual = false) {
  try {
    return await reconcile(db, 0, { ids, manual, signal: AbortSignal.timeout(VISIBLE_DELIVERY_BUDGET_MS) });
  } catch {
    if (manual) logReminderDeliveryPreflight("unexpected_error", { rowId: ids[0] });
    return new Map<string, ReminderDeliveryObservation>();
  }
}
