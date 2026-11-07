import { toCustomer, updateCustomerName } from "@/lib/customers";
import { jsonError, readJson, requireText } from "@/lib/http";
import { requirePhone } from "@/lib/input";
import { getSupabase } from "@/lib/supabase";
import { publicCustomerName } from "@/lib/templates";
import { assertLabel, assertPin } from "@/lib/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    assertPin(body.pin);
    const phone = requirePhone(body.phone);
    const name = assertLabel(publicCustomerName(requireText(body.name, "Nhập tên khách")), "Tên khách");
    const row = await updateCustomerName(getSupabase(), phone, name);
    return Response.json({ ok: true, customer: toCustomer(row) });
  } catch (error) {
    return jsonError(error);
  }
}
