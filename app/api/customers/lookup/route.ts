import { findCustomer, toCustomer } from "@/lib/customers";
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
    const row = await findCustomer(getSupabase(), phone);
    if (!row) return Response.json({ ok: true, found: false, phone });
    return Response.json({
      ok: true,
      found: true,
      phone,
      customer: toCustomer(row),
    });
  } catch (error) {
    return jsonError(error);
  }
}
