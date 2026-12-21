import type { SupabaseClient } from "@supabase/supabase-js";
import { AppError } from "@/lib/http";
import { getSupabase } from "@/lib/supabase";

type TokenRow = {
  access_token: string;
  refresh_token: string;
  access_expires_at: string;
};

const FRESH_MS = 5 * 60 * 1000;
const TOKEN_ERROR = new Set([-124, -216]);

let inflight: Promise<string> | null = null;

function isFresh(row: TokenRow) {
  return new Date(row.access_expires_at).getTime() - Date.now() > FRESH_MS;
}

async function readToken(supabase: SupabaseClient) {
  const { data, error } = await supabase
    .from("zalo_tokens")
    .select("access_token, refresh_token, access_expires_at")
    .eq("id", 1)
    .maybeSingle();
  if (error) throw new AppError("Không đọc được token Zalo", "ZALO", 502);
  return (data as TokenRow | null) ?? null;
}

/** Reminder checks never read the refresh token, bootstrap, or rotate OAuth credentials. */
export async function readFreshZaloAccessToken(
  supabase: SupabaseClient,
  signal?: AbortSignal,
  observe?: (reason: "token_query_error" | "token_missing" | "token_not_fresh", code?: string) => void,
): Promise<string | null> {
  const query = supabase.from("zalo_tokens")
    .select("access_token, access_expires_at")
    .eq("id", 1);
  const { data, error } = await (signal ? query.abortSignal(signal) : query).maybeSingle();
  if (error) {
    observe?.("token_query_error", error.code);
    return null;
  }
  if (!data || typeof data.access_token !== "string" || !data.access_token.trim()) {
    observe?.("token_missing");
    return null;
  }
  if (!(Date.parse(data.access_expires_at) - Date.now() > FRESH_MS)) {
    observe?.("token_not_fresh");
    return null;
  }
  return data.access_token;
}

async function bootstrap(supabase: SupabaseClient) {
  const accessToken = process.env.ZALO_ACCESS_TOKEN ?? "";
  const refreshToken = process.env.ZALO_REFRESH_TOKEN ?? "";
  if (!accessToken || !refreshToken) {
    throw new AppError("Chưa có token Zalo", "CONFIG", 500);
  }
  const row = {
    id: 1,
    access_token: accessToken,
    refresh_token: refreshToken,
    access_expires_at: new Date(Date.now() + 20 * 60 * 60 * 1000).toISOString(),
    refresh_locked_until: null,
  };
  const { error } = await supabase.from("zalo_tokens").upsert(row);
  if (error) throw new AppError("Không lưu được token Zalo", "ZALO", 502);
  return {
    access_token: accessToken,
    refresh_token: refreshToken,
    access_expires_at: row.access_expires_at,
  } satisfies TokenRow;
}

async function delay(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function callRefresh(refreshToken: string) {
  const appId = process.env.ZALO_APP_ID ?? "";
  const secret = process.env.ZALO_APP_SECRET ?? "";
  if (!appId || !secret) throw new AppError("Chưa cấu hình ứng dụng Zalo", "CONFIG", 500);

  const response = await fetch("https://oauth.zaloapp.com/v4/oa/access_token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      secret_key: secret,
    },
    body: new URLSearchParams({
      refresh_token: refreshToken,
      app_id: appId,
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(10000),
  });
  const payload = (await response.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: string | number;
    error_description?: string;
    error_name?: string;
  };
  if (!payload.access_token || !payload.refresh_token) {
    throw new AppError(
      payload.error_description || payload.error_name || "Không làm mới được token Zalo",
      "ZALO",
      502,
    );
  }
  const expiresIn = Number(payload.expires_in || 90000);
  return {
    access_token: payload.access_token,
    refresh_token: payload.refresh_token,
    access_expires_at: new Date(Date.now() + expiresIn * 1000).toISOString(),
  } satisfies TokenRow;
}

async function claim(supabase: SupabaseClient) {
  const { data, error } = await supabase.rpc("claim_zalo_token_refresh");
  if (error) throw new AppError("Không khóa được token Zalo", "ZALO", 502);
  if (!data || (Array.isArray(data) && data.length === 0)) return null;
  return (Array.isArray(data) ? data[0] : data) as TokenRow;
}

async function saveToken(supabase: SupabaseClient, row: TokenRow) {
  const { error } = await supabase
    .from("zalo_tokens")
    .update({
      access_token: row.access_token,
      refresh_token: row.refresh_token,
      access_expires_at: row.access_expires_at,
      refresh_locked_until: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", 1);
  if (error) throw new AppError("Không lưu được token Zalo mới", "ZALO", 502);
}

async function clearLock(supabase: SupabaseClient) {
  await supabase.from("zalo_tokens").update({ refresh_locked_until: null }).eq("id", 1);
}

async function loadToken(force: boolean) {
  const supabase = getSupabase();
  let row = await readToken(supabase);
  if (!row) row = await bootstrap(supabase);
  if (!force && isFresh(row)) return row.access_token;

  for (let attempt = 0; attempt < 6; attempt += 1) {
    const claimed = await claim(supabase);
    if (claimed) {
      if (!force && isFresh(claimed)) {
        await clearLock(supabase);
        return claimed.access_token;
      }
      try {
        const next = await callRefresh(claimed.refresh_token);
        await saveToken(supabase, next);
        return next.access_token;
      } catch (error) {
        await clearLock(supabase);
        throw error;
      }
    }
    await delay(800);
    const latest = await readToken(supabase);
    if (latest && isFresh(latest)) return latest.access_token;
  }
  throw new AppError("Hệ thống đang làm mới token Zalo. Thử lại sau vài giây.", "ZALO", 503);
}

export function getAccessToken(force = false) {
  if (inflight && !force) return inflight;
  let run!: Promise<string>;
  run = loadToken(force).finally(() => {
    if (inflight === run) inflight = null;
  });
  inflight = run;
  return run;
}

export async function readTokenStatus() {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from("zalo_tokens")
    .select("access_expires_at, updated_at")
    .eq("id", 1)
    .maybeSingle();
  if (error) throw new AppError("Không đọc được hạn token Zalo", "ZALO", 502);
  if (!data?.access_expires_at || !data.updated_at) {
    return {
      hasToken: false,
      accessExpiresAt: null,
      updatedAt: null,
      refreshExpiresAt: null,
    };
  }
  const updatedAt = String(data.updated_at);
  const refreshExpiresAt = new Date(
    new Date(updatedAt).getTime() + 90 * 24 * 60 * 60 * 1000,
  ).toISOString();
  return {
    hasToken: true,
    accessExpiresAt: String(data.access_expires_at),
    updatedAt,
    refreshExpiresAt,
  };
}

export async function replaceZaloTokens(accessToken: string, refreshToken: string) {
  const access = accessToken.trim();
  const refresh = refreshToken.trim();
  if (access.length < 20 || refresh.length < 20) {
    throw new AppError("Dán đủ access token và refresh token", "VALIDATION", 400);
  }
  const supabase = getSupabase();
  const { error } = await supabase.from("zalo_tokens").upsert({
    id: 1,
    access_token: access,
    refresh_token: refresh,
    access_expires_at: new Date(Date.now() + 20 * 60 * 60 * 1000).toISOString(),
    refresh_locked_until: null,
    updated_at: new Date().toISOString(),
  });
  if (error) throw new AppError("Không lưu được token Zalo", "ZALO", 502);
}

export function trackingId(templateId: string) {
  const stamp = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 6);
  return `s${templateId}${stamp}${rand}`.replace(/[^a-z0-9]/gi, "").slice(0, 48);
}

type SendResult = {
  msgId: string;
  quota: { dailyQuota?: string; remainingQuota?: string } | null;
};

export async function sendTemplate(input: {
  accessToken: string;
  phone: string;
  templateId: string;
  templateData: Record<string, string>;
  trackingId: string;
}): Promise<SendResult> {
  let response: Response;
  try {
    response = await fetch("https://business.openapi.zalo.me/message/template", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        access_token: input.accessToken,
      },
      body: JSON.stringify({
        phone: input.phone,
        template_id: input.templateId,
        template_data: input.templateData,
        tracking_id: input.trackingId,
      }),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new AppError(
      "Chưa rõ Zalo đã nhận tin chưa. Kiểm tra lịch sử trước khi gửi lại.",
      "ZALO",
      502,
    );
  }

  let payload: {
    error?: number;
    message?: string;
    data?: {
      msg_id?: string;
      quota?: { dailyQuota?: string; remainingQuota?: string };
    };
  };
  try {
    payload = await response.json();
  } catch {
    throw new AppError(
      "Zalo chưa trả kết quả rõ. Kiểm tra lịch sử trước khi gửi lại.",
      "ZALO",
      502,
    );
  }

  if (payload.error !== 0 || !payload.data?.msg_id) {
    const zaloError = Number(payload.error);
    if (zaloError === -118 || /account not exist/i.test(payload.message ?? "")) {
      throw new AppError("Số này không có Zalo", "NO_ZALO", 422);
    }
    const tokenError = TOKEN_ERROR.has(zaloError);
    throw new AppError(
      payload.message || "Zalo chưa nhận tin",
      "ZALO",
      tokenError ? 401 : 502,
    );
  }
  return { msgId: payload.data.msg_id, quota: payload.data.quota ?? null };
}

export function isTokenError(error: unknown) {
  return error instanceof AppError && error.status === 401 && error.code === "ZALO";
}

export type DeliveryCheck = {
  state: "delivered" | "pending" | "missing" | "unknown";
  deliveryTime: string | null;
  tokenExpired: boolean;
};

export const ZALO_STATUS_TIMEOUT_MS = 10_000;
export type ZaloStatusDiagnostic = {
  outcome: "response" | "timeout" | "transport_error" | "http_error" |
    "invalid_json" | "token_expired" | "provider_error" | "invalid_status";
  httpStatus?: number;
  providerError?: number;
  deliveryStatus?: -1 | 0 | 1;
};

export async function getMessageStatus(
  accessToken: string,
  messageId: string,
  phone: string,
  signal = AbortSignal.timeout(ZALO_STATUS_TIMEOUT_MS),
  requireHttpOk = false,
  observe?: (diagnostic: ZaloStatusDiagnostic) => void,
): Promise<DeliveryCheck> {
  const url = new URL("https://business.openapi.zalo.me/message/status");
  url.searchParams.set("message_id", messageId);
  url.searchParams.set("phone", phone);
  const unknown = { state: "unknown", deliveryTime: null, tokenExpired: false } as const;

  let response: Response;
  try {
    response = await fetch(url, {
      headers: { access_token: accessToken },
      signal,
      ...(requireHttpOk ? { redirect: "error" as const } : {}),
    });
  } catch {
    observe?.({ outcome: signal.aborted ? "timeout" : "transport_error" });
    return unknown;
  }

  const httpStatus = response.status;
  if (requireHttpOk && !response.ok) {
    observe?.({ outcome: "http_error", httpStatus });
    return unknown;
  }

  let payload: {
    error?: number | string;
    data?: { status?: number | string; delivery_time?: string };
  };
  try {
    const body = await response.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      observe?.({ outcome: "invalid_json", httpStatus });
      return unknown;
    }
    payload = body;
  } catch {
    observe?.({ outcome: signal.aborted ? "timeout" : "invalid_json", httpStatus });
    return unknown;
  }

  const code = (typeof payload.error === "number" || typeof payload.error === "string") ? Number(payload.error) : NaN;
  const providerError = Number.isSafeInteger(code) && Math.abs(code) <= 99_999_999 ? code : undefined;
  if (TOKEN_ERROR.has(code)) {
    observe?.({ outcome: "token_expired", httpStatus, providerError });
    return { ...unknown, tokenExpired: true };
  }
  if (payload.error !== 0) {
    observe?.({ outcome: "provider_error", httpStatus, providerError });
    return unknown;
  }

  const status = payload.data?.status;
  if (status === 1 || status === "1") {
    observe?.({ outcome: "response", httpStatus, providerError, deliveryStatus: 1 });
    return { state: "delivered", deliveryTime: payload.data?.delivery_time ?? null, tokenExpired: false };
  }
  if (status === 0 || status === "0") {
    observe?.({ outcome: "response", httpStatus, providerError, deliveryStatus: 0 });
    return { state: "pending", deliveryTime: null, tokenExpired: false };
  }
  if (status === -1 || status === "-1") {
    observe?.({ outcome: "response", httpStatus, providerError, deliveryStatus: -1 });
    return { state: "missing", deliveryTime: null, tokenExpired: false };
  }
  observe?.({ outcome: "invalid_status", httpStatus, providerError });
  return unknown;
}

export async function getMessageStatuses(messages: readonly { phone: string; msgId: string | null }[]) {
  const checks = Array<DeliveryCheck | null>(messages.length).fill(null);
  const targets = messages.flatMap(({ phone, msgId }, index) => msgId ? [{ phone, msgId, index }] : []);
  if (!targets.length) return checks;

  async function checkStatuses(token: string, batchTargets: typeof targets) {
    const batchSize = 25;
    for (let start = 0; start < batchTargets.length; start += batchSize) {
      await Promise.all(batchTargets.slice(start, start + batchSize).map(async ({ phone, msgId, index }) => {
        checks[index] = await getMessageStatus(token, msgId, phone);
      }));
    }
  }

  try {
    await checkStatuses(await getAccessToken(), targets);
    const expired = targets.filter(({ index }) => checks[index]?.tokenExpired);
    if (expired.length) await checkStatuses(await getAccessToken(true), expired);
  } catch {
    // Keep any delivery states fetched before a token error.
    return checks;
  }
  return checks;
}
