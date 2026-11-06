import { jsonError, readJson } from "@/lib/http";
import { assertPin } from "@/lib/validators";
import { getAccessToken, readTokenStatus, replaceZaloTokens } from "@/lib/zalo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function requireSecret(value: unknown) {
  return typeof value === "string" ? value : "";
}

export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    assertPin(body.pin);
    if (body.action === "refresh") {
      await getAccessToken(true);
    } else if (body.accessToken !== undefined || body.refreshToken !== undefined) {
      await replaceZaloTokens(requireSecret(body.accessToken), requireSecret(body.refreshToken));
    }
    return Response.json({ ok: true, ...(await readTokenStatus()) });
  } catch (error) {
    return jsonError(error);
  }
}
