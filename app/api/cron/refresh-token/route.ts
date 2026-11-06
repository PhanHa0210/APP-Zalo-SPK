import { timingSafeEqual } from "crypto";
import { jsonError } from "@/lib/http";
import { getAccessToken } from "@/lib/zalo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function allowed(request: Request) {
  const secret = process.env.CRON_SECRET ?? "";
  const header = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  const given = Buffer.from(header);
  const wanted = Buffer.from(expected);
  if (!secret || given.length !== wanted.length) return false;
  return timingSafeEqual(given, wanted);
}

export async function GET(request: Request) {
  if (!allowed(request)) {
    return Response.json({ ok: false, error: "Không có quyền" }, { status: 401 });
  }
  try {
    await getAccessToken(true);
    return Response.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
