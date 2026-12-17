export type ApiError = Error & { code?: string; reason?: string };

export async function post<T>(url: string, body: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  const payload = (await response.json()) as T & { ok: boolean; error?: string; code?: string; reason?: string };
  if (!payload.ok) {
    const error = new Error(payload.error || "Có lỗi") as ApiError;
    error.code = payload.code;
    error.reason = payload.reason;
    throw error;
  }
  return payload;
}
