export class AppError extends Error {
  constructor(
    message: string,
    readonly code: "PIN" | "CONFIG" | "VALIDATION" | "NOT_FOUND" | "ZALO" | "NO_ZALO" | "UNKNOWN",
    readonly status: number,
  ) {
    super(message);
  }
}

export async function readJson(request: Request) {
  try {
    return (await request.json()) as Record<string, unknown>;
  } catch {
    throw new AppError("Dữ liệu gửi lên chưa đúng", "VALIDATION", 400);
  }
}

export function jsonError(error: unknown) {
  if (error instanceof AppError) {
    return Response.json(
      { ok: false as const, error: error.message, code: error.code },
      { status: error.status },
    );
  }
  return Response.json(
    { ok: false as const, error: "Có lỗi khi xử lý. Thử lại sau.", code: "UNKNOWN" },
    { status: 500 },
  );
}

export function requireText(value: unknown, message: string) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new AppError(message, "VALIDATION", 400);
  }
  return value.trim();
}
