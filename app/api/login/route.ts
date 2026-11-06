import { jsonError, readJson } from "@/lib/http";
import { assertPin } from "@/lib/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    assertPin(body.pin);
    return Response.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
