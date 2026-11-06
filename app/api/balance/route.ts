import { readBalance, writeBalance } from "@/lib/balance";
import { jsonError, readJson } from "@/lib/http";
import { isLowBalance, MESSAGE_PRICE_VND } from "@/lib/money";
import { assertBalance, assertPin } from "@/lib/validators";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    assertPin(body.pin);
    const current =
      body.balanceVnd === undefined
        ? await readBalance()
        : { balanceVnd: await writeBalance(assertBalance(body.balanceVnd)), ready: true };
    const { balanceVnd, ready } = current;
    return Response.json({
      ok: true,
      balanceVnd,
      ready,
      low: isLowBalance(balanceVnd),
      priceVnd: MESSAGE_PRICE_VND,
    });
  } catch (error) {
    return jsonError(error);
  }
}
