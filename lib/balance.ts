import { AppError } from "@/lib/http";
import { MESSAGE_PRICE_VND } from "@/lib/money";
import { getSupabase } from "@/lib/supabase";

function missingTable(error: { code?: string; message?: string }) {
  const message = error.message ?? "";
  return error.code === "PGRST205" || error.code === "42P01" || message.includes("clinic_balance");
}

export async function readBalance() {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from("clinic_balance")
    .select("balance_vnd")
    .eq("id", 1)
    .maybeSingle();
  if (error) {
    if (missingTable(error)) return { balanceVnd: null, ready: false };
    throw new AppError("Không đọc được số dư", "UNKNOWN", 502);
  }
  if (!data || data.balance_vnd === null || data.balance_vnd === undefined) {
    return { balanceVnd: null, ready: true };
  }
  return { balanceVnd: Number(data.balance_vnd), ready: true };
}

export async function writeBalance(amount: number) {
  const supabase = getSupabase();
  const { error } = await supabase.from("clinic_balance").upsert({
    id: 1,
    balance_vnd: amount,
    updated_at: new Date().toISOString(),
  });
  if (error) {
    throw new AppError(
      "Không lưu được số dư. Chạy phần SQL số dư trong schema.sql.",
      "UNKNOWN",
      502,
    );
  }
  return amount;
}

export async function spendMessageFee(amount = MESSAGE_PRICE_VND) {
  const supabase = getSupabase();
  const { data, error } = await supabase.rpc("spend_message_fee", { amount });
  if (error || data === null || data === undefined) return null;
  return Number(data);
}
