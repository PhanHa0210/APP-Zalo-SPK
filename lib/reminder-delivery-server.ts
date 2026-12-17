import { getSupabase } from "@/lib/supabase";
import { getMessageStatus, readFreshZaloAccessToken } from "@/lib/zalo";

type DB = ReturnType<typeof getSupabase>;
const DELIVERY_LEASE_MS = 25_000;
const RETRY_PENDING_MS = 60_000;
const RETRY_UNVERIFIED_MS = 90_000;
// Older code reserved 30 minutes even on transient failures. Recover such a lease only after
// it has been held for at least five minutes; new short leases and a fresh send's 5-min grace stay intact.
const LEGACY_LEASE_REMAINING_MS = 25 * 60_000;
const INITIAL_GRACE_MS = 5 * 60_000;

async function reconcile(db: DB, activation: number, options: { plannedSlots?: string[]; ids?: string[]; signal?: AbortSignal }) {
  const now = new Date();
  const cutoff = new Date(Math.max(activation, now.getTime() - 3 * 86_400_000)).toISOString();
  const signal = options.signal ?? AbortSignal.timeout(12_000);
  const leaseDue = now.toISOString();
  const legacyLower = new Date(now.getTime() + INITIAL_GRACE_MS).toISOString();
  const legacyUpper = new Date(now.getTime() + LEGACY_LEASE_REMAINING_MS).toISOString();
  let query = db.from("appointment_reminders")
    .select("id,version,msg_id,next_delivery_check_at,customers(phone)")
    .eq("status", "accepted").not("msg_id", "is", null).gte("sent_at", cutoff)
    .or(`next_delivery_check_at.lte.${leaseDue},and(next_delivery_check_at.gt.${legacyLower},next_delivery_check_at.lte.${legacyUpper})`)
    .order("next_delivery_check_at").limit(4);
  if (options.plannedSlots?.length) query = query.in("send_at", options.plannedSlots);
  if (options.ids) {
    if (!options.ids.length) return new Set<string>();
    query = query.in("id", options.ids);
  }
  const { data, error } = await query.abortSignal(signal);
  if (error) throw new Error("delivery read");
  const rows = data ?? [];
  const delivered = new Set<string>();
  if (!rows.length || signal.aborted) return delivered;
  const token = await readFreshZaloAccessToken(db, signal);
  if (!token || signal.aborted) return delivered;

  await Promise.all(rows.map(async row => {
    const customer = Array.isArray(row.customers) ? row.customers[0] : row.customers;
    const nextCheck = Date.parse(row.next_delivery_check_at);
    const due = nextCheck <= now.getTime();
    const legacy = nextCheck > now.getTime() + INITIAL_GRACE_MS && nextCheck <= now.getTime() + LEGACY_LEASE_REMAINING_MS;
    if (!customer?.phone || !row.msg_id || signal.aborted || (!due && !legacy)) return;
    // Exact compare-and-set is shared by footer refresh and cron. No second call to send.
    const leaseUntil = new Date(Date.now() + DELIVERY_LEASE_MS).toISOString();
    const leased = await db.from("appointment_reminders")
      .update({ next_delivery_check_at: leaseUntil, version: row.version + 1 })
      .eq("id", row.id).eq("version", row.version).eq("status", "accepted").eq("msg_id", row.msg_id)
      .eq("next_delivery_check_at", row.next_delivery_check_at).select("id").abortSignal(signal).maybeSingle();
    if (leased.error || !leased.data || signal.aborted) return;
    const check = await getMessageStatus(token, row.msg_id, customer.phone,
      AbortSignal.any([signal, AbortSignal.timeout(10_000)]), true);
    if (signal.aborted) return; // Unfinished probes can be retried when the short lease expires.
    const clock = Date.now();
    const observedAt = new Date(clock).toISOString();
    const verified = check.state === "delivered";
    const values = verified
      ? { status: "delivered", delivered_at: observedAt, next_delivery_check_at: null, updated_at: observedAt }
      : { next_delivery_check_at: new Date(clock +
          (check.state === "pending" ? RETRY_PENDING_MS : RETRY_UNVERIFIED_MS)).toISOString() };
    const changed = await db.from("appointment_reminders").update({ ...values, version: row.version + 2 })
      .eq("id", row.id).eq("version", row.version + 1).eq("status", "accepted").eq("msg_id", row.msg_id)
      .eq("next_delivery_check_at", leaseUntil).select("id").abortSignal(signal).maybeSingle();
    if (verified && !changed.error && changed.data) delivered.add(row.id);
  }));
  return delivered;
}

export async function reconcileReminderDeliveries(db: DB, activation: number, plannedSlots?: string[]) {
  return (await reconcile(db, activation, { plannedSlots })).size;
}

export async function refreshReminderDeliveries(db: DB, ids: string[]) {
  try {
    return await reconcile(db, 0, { ids, signal: AbortSignal.timeout(3200) });
  } catch {
    return new Set<string>();
  }
}
