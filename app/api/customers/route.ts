import { createCustomer, toCustomer } from "@/lib/customers";
import { AppError, jsonError, readJson, requireText } from "@/lib/http";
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
    const saved = await createCustomer(getSupabase(), phone, name);
    if (!saved.row.customer_code) {
      throw new AppError("Không cấp được mã KH", "UNKNOWN", 502);
    }
    return Response.json({
      ok: true,
      existed: saved.existed,
      customer: toCustomer(saved.row),
    });
  } catch (error) {
    return jsonError(error);
  }
}
