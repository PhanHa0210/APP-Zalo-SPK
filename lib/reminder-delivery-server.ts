import { getSupabase } from "@/lib/supabase";
import { getMessageStatus, readFreshZaloAccessToken } from "@/lib/zalo";

type DB = ReturnType<typeof getSupabase>;

async function reconcile(db: DB, activation: number, options: { plannedSlots?: string[]; ids?: string[]; signal?: AbortSignal }) {
  const now = new Date();
  const cutoff = new Date(Math.max(activation, now.getTime() - 3 * 86_400_000)).toISOString();
  const signal = options.signal ?? AbortSignal.timeout(12_000);
  let query = db.from("appointment_reminders")
    .select("id,version,msg_id,customers(phone)")
    .eq("status", "accepted").not("msg_id", "is", null).gte("sent_at", cutoff)
    .lte("next_delivery_check_at", now.toISOString()).order("next_delivery_check_at").limit(4);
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
    if (!customer?.phone || !row.msg_id || signal.aborted) return;
    // Both cron and operator refresh reserve the row before requesting Zalo.
    const leased = await db.from("appointment_reminders")
      .update({ next_delivery_check_at: new Date(now.getTime() + 30 * 60_000).toISOString(), version: row.version + 1 })
      .eq("id", row.id).eq("version", row.version).eq("status", "accepted").eq("msg_id", row.msg_id)
      .lte("next_delivery_check_at", now.toISOString()).select("id").abortSignal(signal).maybeSingle();
    if (leased.error || !leased.data || signal.aborted) return;
    const check = await getMessageStatus(token, row.msg_id, customer.phone,
      AbortSignal.any([signal, AbortSignal.timeout(10_000)]), true);
    if (check.state !== "delivered" || signal.aborted) return;
    const observedAt = new Date().toISOString();
    const changed = await db.from("appointment_reminders")
      .update({ status: "delivered", delivered_at: observedAt, next_delivery_check_at: null, version: row.version + 2, updated_at: observedAt })
      .eq("id", row.id).eq("version", row.version + 1).eq("status", "accepted").eq("msg_id", row.msg_id)
      .select("id").abortSignal(signal).maybeSingle();
    if (!changed.error && changed.data) delivered.add(row.id);
  }));
  return delivered;
}

export async function reconcileReminderDeliveries(db: DB, activation: number, plannedSlots?: string[]) {
  return (await reconcile(db, activation, { plannedSlots })).size;
}

export async function refreshReminderDeliveries(db: DB, ids: string[]) {
  try {
    return await reconcile(db, 0, { ids, signal: AbortSignal.timeout(2500) });
  } catch {
    return new Set<string>();
  }
}
