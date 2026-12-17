export type MorningPause = "provider_quota" | "provider_balance" | "provider_rate_limit" | "provider_blocked";
export type MorningOutcome =
  | { status: "accepted"; msgId: string; remaining: number | null }
  | { status: "failed" | "unknown"; message: string; pauseReason?: MorningPause };

export const MORNING_PROVIDER_TIMEOUT_MS = 8_000;
const base = "https://business.openapi.zalo.me/message/";
const exhausted = new Set([-144, -1441, -147]);
const unpaid = new Set([-115, -137]);
const blocked = new Set([-101, -103, -109, -117, -120, -124, -135, -1351, -136, -138, -1381, -145, -216]);
const recipientRejected = new Set([-108, -118, -139, -140, -141]);

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function parseRemainingQuota(value: unknown): number | null {
  if (typeof value !== "number" && (typeof value !== "string" || !/^\d+$/.test(value))) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

export async function readMorningZaloQuota(accessToken: string): Promise<number | null> {
  try {
    const response = await fetch(base + "quota", {
      headers: { access_token: accessToken },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(4_000),
    });
    const payload = record(await response.json());
    return response.ok && payload?.error === 0 ? parseRemainingQuota(record(payload.data)?.remainingQuota) : null;
  } catch {
    return null;
  }
}

export function interpretMorningZaloResponse(status: number, body: unknown): MorningOutcome {
  const payload = record(body);
  const data = record(payload?.data);
  const error = typeof payload?.error === "number" ? payload.error : NaN;
  if (status >= 200 && status < 300 && error === 0 &&
      typeof data?.msg_id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(data.msg_id)) {
    return { status: "accepted", msgId: data.msg_id, remaining: parseRemainingQuota(record(data.quota)?.remainingQuota) };
  }
  if (status === 429) {
    return { status: "unknown", pauseReason: "provider_rate_limit", message: "Zalo giới hạn tốc độ. Dừng khung gửi; kiểm tra tin này trước khi xử lý." };
  }
  if (status >= 500) return unverified();
  if (exhausted.has(error)) return { status: "failed", pauseReason: "provider_quota", message: "Zalo báo hết hạn mức gửi. Tin chưa gửi." };
  if (unpaid.has(error)) return { status: "failed", pauseReason: "provider_balance", message: "Zalo báo thiếu số dư hoặc lỗi thanh toán. Tin chưa gửi." };
  if (blocked.has(error)) return { status: "failed", pauseReason: "provider_blocked", message: "Zalo từ chối quyền, cấu hình hoặc mẫu tin. Tin chưa gửi." };
  if (recipientRejected.has(error)) return { status: "failed", message: "Zalo từ chối gửi cho số này. Tin chưa gửi." };
  return unverified();
}

function unverified(): MorningOutcome {
  return { status: "unknown", message: "Chưa rõ Zalo đã nhận tin. Đối chiếu trước khi gửi lại." };
}

/** Exactly one normal ZBS attempt, no fallback and no token refresh. */
export async function sendMorningTemplate(input: {
  accessToken: string; phone: string; templateId: string; templateData: Record<string, string>; trackingId: string;
}): Promise<MorningOutcome> {
  try {
    const response = await fetch(base + "template", {
      method: "POST",
      headers: { "Content-Type": "application/json", access_token: input.accessToken },
      body: JSON.stringify({ phone: input.phone, template_id: input.templateId, template_data: input.templateData, tracking_id: input.trackingId }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(MORNING_PROVIDER_TIMEOUT_MS),
    });
    return interpretMorningZaloResponse(response.status, await response.json().catch(() => null));
  } catch {
    return unverified();
  }
}
