import { lookupClinicName } from "@/lib/clinic";
import { createCustomer, findCustomer, toCustomer } from "@/lib/customers";
import { jsonError, readJson } from "@/lib/http";
import { requirePhone } from "@/lib/input";
import { getSupabase } from "@/lib/supabase";
import { assertPin } from "@/lib/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    assertPin(body.pin);
    const phone = requirePhone(body.phone);
    const supabase = getSupabase();
    const existing = await findCustomer(supabase, phone);
    if (existing) {
      return Response.json({
        ok: true,
        found: true,
        phone,
        customer: toCustomer(existing),
      });
    }

    const name = await lookupClinicName(phone);
    if (!name) return Response.json({ ok: true, found: false, phone });

    try {
      const saved = await createCustomer(supabase, phone, name);
      if (!saved.row.customer_code) return Response.json({ ok: true, found: false, phone });
      return Response.json({
        ok: true,
        found: true,
        phone,
        customer: toCustomer(saved.row),
      });
    } catch {
      return Response.json({ ok: true, found: false, phone });
    }
  } catch (error) {
    return jsonError(error);
  }
}
