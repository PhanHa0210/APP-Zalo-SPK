import { displayPhone } from "@/lib/phone";
import { publicCustomerName } from "@/lib/templates";

const NAME_LIMIT = 30;

export async function lookupClinicName(phone: string): Promise<string | null> {
  const base = (process.env.CLINIC_API_URL ?? "").trim().replace(/\/$/, "");
  const key = (process.env.INTERNAL_API_KEY ?? "").trim();
  if (!base || !key) return null;

  const url = new URL("/api/khach-hang", `${base}/`);
  url.searchParams.set("dienthoai", displayPhone(phone));

  try {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${key}` },
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { found?: unknown; tenbenhnhan?: unknown };
    if (data.found !== true || typeof data.tenbenhnhan !== "string") return null;
    const name = publicCustomerName(data.tenbenhnhan);
    if (name.length < 1 || name.length > NAME_LIMIT) return null;
    return name;
  } catch {
    return null;
  }
}
