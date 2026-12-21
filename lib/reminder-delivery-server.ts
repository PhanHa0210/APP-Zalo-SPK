import { DELIVERY_LEASE_MS, MAX_VISIBLE_DELIVERY_CANDIDATES, MAX_VISIBLE_DELIVERY_CHECKS,
  deliveryInquiryEligible, deliveryInquiryFilter, deliveryInquiryRetryDelay } from "@/lib/reminder-delivery-policy";
import { getSupabase } from "@/lib/supabase";
import { getMessageStatus, readFreshZaloAccessToken } from "@/lib/zalo";

type DB = ReturnType<typeof getSupabase>;
export type ReminderDeliveryObservation =
  | { state: "delivered"; version: number }
  | { state: "pending" | "unknown" };

async function reconcile(db: DB, activation: number, options: { plannedSlots?: string[]; ids?: string[]; signal?: AbortSignal }) {
  const now = Date.now();
  const visible = options.ids !== undefined;
  const cutoff = new Date(Math.max(activation, now - 3 * 86_400_000)).toISOString();
  const signal = options.signal ?? AbortSignal.timeout(12_000);
  const observations = new Map<string, ReminderDeliveryObservation>();
  if (options.ids && !options.ids.length) return observations;

  let query = db.from("appointment_reminders")
    .select("id,version,msg_id,sent_at,next_delivery_check_at,customers(phone)")
    .eq("status", "accepted").not("msg_id", "is", null).gte("sent_at", cutoff)
    .or(deliveryInquiryFilter(now, visible))
    .order("next_delivery_check_at", { nullsFirst: true }).order("id")
    .limit(visible ? MAX_VISIBLE_DELIVERY_CANDIDATES : 4);
  if (options.plannedSlots?.length) query = query.in("send_at", options.plannedSlots);
  if (options.ids) query = query.in("id", options.ids);
  const { data, error } = await query.abortSignal(signal);
  if (error) throw new Error("delivery read");
  const rows = (data ?? []).filter(row => deliveryInquiryEligible(row, now, visible))
    .slice(0, visible ? MAX_VISIBLE_DELIVERY_CHECKS : 4);
  if (!rows.length || signal.aborted) return observations;
  const token = await readFreshZaloAccessToken(db, signal);
  if (!token || signal.aborted) {
    if (visible) rows.forEach(row => observations.set(row.id, { state: "unknown" }));
    return observations;
  }

  await Promise.all(rows.map(async row => {
    const customer = Array.isArray(row.customers) ? row.customers[0] : row.customers;
    if (!customer?.phone || !row.msg_id || signal.aborted) return;
    // Exact compare-and-set is shared by list refresh and cron. This never calls the send API.
    const leaseUntil = new Date(Date.now() + DELIVERY_LEASE_MS).toISOString();
    const lease = db.from("appointment_reminders")
      .update({ next_delivery_check_at: leaseUntil, version: row.version + 1 })
      .eq("id", row.id).eq("version", row.version).eq("status", "accepted").eq("msg_id", row.msg_id);
    const leased = await (row.next_delivery_check_at === null
      ? lease.is("next_delivery_check_at", null)
      : lease.eq("next_delivery_check_at", row.next_delivery_check_at))
      .select("id").abortSignal(signal).maybeSingle();
    if (leased.error || !leased.data || signal.aborted) return;

    const check = await getMessageStatus(token, row.msg_id, customer.phone,
      AbortSignal.any([signal, AbortSignal.timeout(visible ? 3_500 : 10_000)]), true);
    if (signal.aborted) return;
    const clock = Date.now();
    const observedAt = new Date(clock).toISOString();
    const verified = check.state === "delivered";
    const values = verified
      ? { status: "delivered", delivered_at: observedAt, next_delivery_check_at: null, updated_at: observedAt }
      : { next_delivery_check_at: new Date(clock + deliveryInquiryRetryDelay(check.state,
          clock - Date.parse(row.sent_at), visible)).toISOString() };
    const changed = await db.from("appointment_reminders").update({ ...values, version: row.version + 2 })
      .eq("id", row.id).eq("version", row.version + 1).eq("status", "accepted").eq("msg_id", row.msg_id)
      .eq("next_delivery_check_at", leaseUntil).select("id").abortSignal(signal).maybeSingle();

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

export async function refreshReminderDeliveries(db: DB, ids: string[]) {
  try {
    return await reconcile(db, 0, { ids, signal: AbortSignal.timeout(5_000) });
  } catch {
    return new Map<string, ReminderDeliveryObservation>();
  }
}
