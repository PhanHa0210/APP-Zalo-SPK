import { getSupabase } from "@/lib/supabase";
import { getMessageStatus, readFreshZaloAccessToken } from "@/lib/zalo";

type DB = ReturnType<typeof getSupabase>;

export async function reconcileReminderDeliveries(db: DB, activation: number, plannedSlots?: string[]) {
  const now = new Date();
  const cutoff = new Date(Math.max(activation, now.getTime() - 3 * 86_400_000)).toISOString();
  let query = db.from("appointment_reminders")
    .select("id,version,msg_id,customers(phone)")
    .eq("status", "accepted").gte("sent_at", cutoff).lte("next_delivery_check_at", now.toISOString())
    .order("next_delivery_check_at").limit(4);
  if (plannedSlots?.length) query = query.in("send_at", plannedSlots);
  const { data, error } = await query;
  if (error) throw new Error("delivery read");
  const rows = data ?? [];
  if (!rows.length) return 0;
  const accessToken = await readFreshZaloAccessToken(db);
  if (!accessToken) return 0;
  const checks = await Promise.all(rows.map(row => {
    const related = Array.isArray(row.customers) ? row.customers[0] : row.customers;
    return related?.phone && row.msg_id ? getMessageStatus(accessToken, row.msg_id, related.phone) : null;
  }));

  let delivered = 0;
  for (const [i, row] of rows.entries()) {
    const confirmed = checks[i]?.state === "delivered";
    const values = confirmed
      ? { status: "delivered", delivered_at: new Date().toISOString(), next_delivery_check_at: null }
      : { next_delivery_check_at: new Date(now.getTime() + 30 * 60_000).toISOString() };
    const changed = await db.from("appointment_reminders")
      .update({ ...values, version: row.version + 1, updated_at: new Date().toISOString() })
      .eq("id", row.id).eq("version", row.version).eq("status", "accepted").select("id").maybeSingle();
    if (changed.error) throw new Error("delivery update");
    if (confirmed && changed.data) delivered++;
  }
  return delivered;
}
