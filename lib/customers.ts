import type { SupabaseClient } from "@supabase/supabase-js";
import { AppError } from "@/lib/http";
import { publicCustomerName } from "@/lib/templates";

export type CustomerRow = {
  id: string;
  phone: string;
  name: string;
  customer_code: string;
};

export function toCustomer(row: CustomerRow) {
  return {
    name: publicCustomerName(row.name),
    customerCode: row.customer_code,
    phone: row.phone,
  };
}

export async function findCustomer(supabase: SupabaseClient, phone: string) {
  const { data, error } = await supabase
    .from("customers")
    .select("id, phone, name, customer_code")
    .eq("phone", phone)
    .maybeSingle();
  if (error) throw new AppError("Không tra được hồ sơ khách", "UNKNOWN", 502);
  return (data as CustomerRow | null) ?? null;
}

export async function createCustomer(
  supabase: SupabaseClient,
  phone: string,
  name: string,
) {
  const { data, error } = await supabase
    .from("customers")
    .insert({ phone, name: publicCustomerName(name) })
    .select("id, phone, name, customer_code")
    .single();

  if (error?.code === "23505") {
    const existing = await findCustomer(supabase, phone);
    if (existing) return { row: existing, existed: true };
  }
  if (error || !data) throw new AppError("Không lưu được khách mới", "UNKNOWN", 502);
  return { row: data as CustomerRow, existed: false };
}

export async function updateCustomerName(supabase: SupabaseClient, phone: string, name: string) {
  const { data, error } = await supabase
    .from("customers")
    .update({ name: publicCustomerName(name) })
    .eq("phone", phone)
    .select("id, phone, name, customer_code")
    .maybeSingle();
  if (error || !data) throw new AppError("Không sửa được tên khách", "UNKNOWN", 502);
  return data as CustomerRow;
}
