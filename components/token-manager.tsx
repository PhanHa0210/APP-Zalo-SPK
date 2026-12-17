"use client";

import { useEffect, useState, type FormEvent } from "react";
import { post, type ApiError } from "@/components/api";
import { useSession } from "@/components/pin-gate";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type TokenStatus = {
  hasToken: boolean;
  accessExpiresAt: string | null;
  updatedAt: string | null;
  refreshExpiresAt: string | null;
};

function formatWhen(value: string | null) {
  if (!value) return "Chưa có";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Chưa có";
  return new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);
}

function daysLeft(value: string | null) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return Math.ceil((date.getTime() - Date.now()) / (24 * 60 * 60 * 1000));
}

export function TokenManager() {
  const { pin, logout } = useSession();
  const [status, setStatus] = useState<TokenStatus | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [openPaste, setOpenPaste] = useState(false);
  const [accessToken, setAccessToken] = useState("");
  const [refreshToken, setRefreshToken] = useState("");

  function fail(caught: unknown, fallback: string) {
    const reason = caught as ApiError;
    if (reason.code === "PIN") logout();
    else setError(reason.message || fallback);
  }

  useEffect(() => {
    let ignore = false;
    post<TokenStatus>("/api/zalo/token", { pin })
      .then((payload) => {
        if (!ignore) setStatus(payload);
      })
      .catch((caught: unknown) => {
        if (!ignore) fail(caught, "Không đọc được hạn token");
      });
    return () => {
      ignore = true;
    };
  }, [pin, logout]);

  async function refreshNow() {
    setError("");
    setNote("");
    setRefreshing(true);
    try {
      const payload = await post<TokenStatus>("/api/zalo/token", { pin, action: "refresh" });
      setStatus(payload);
      setNote("Đã làm mới token.");
    } catch (caught) {
      fail(caught, "Không làm mới được token");
    } finally {
      setRefreshing(false);
    }
  }

  async function savePair(event: FormEvent) {
    event.preventDefault();
    setError("");
    setNote("");
    setPasting(true);
    try {
      const payload = await post<TokenStatus>("/api/zalo/token", {
        pin,
        accessToken,
        refreshToken,
      });
      setStatus(payload);
      setAccessToken("");
      setRefreshToken("");
      setOpenPaste(false);
      setNote("Đã lưu cặp token mới.");
    } catch (caught) {
      fail(caught, "Không lưu được token");
    } finally {
      setPasting(false);
    }
  }

  const refreshDays = daysLeft(status?.refreshExpiresAt ?? null);
  const accessDays = daysLeft(status?.accessExpiresAt ?? null);
  const refreshWarn = refreshDays !== null && refreshDays < 14;

  return (
    <section className="space-y-4">
      <h2 className="text-lg font-semibold">Token Zalo</h2>
      <p className="text-sm text-muted-foreground">
        Access token tự làm mới mỗi ngày. Refresh token 3 tháng cũng được đổi theo, nên thường không phải dán lại.
      </p>
      <Card>
        <CardContent className="space-y-2 pt-4 text-sm">
          {!status?.hasToken ? <p>Chưa có token trong app.</p> : null}
          <p>Access còn đến: {formatWhen(status?.accessExpiresAt ?? null)}</p>
          <p>Lần làm mới cuối: {formatWhen(status?.updatedAt ?? null)}</p>
          <p className={refreshWarn || (accessDays !== null && accessDays < 0) ? "font-medium text-destructive" : ""}>
            Refresh còn khoảng: {refreshDays === null ? "Chưa có" : `${refreshDays} ngày`}
          </p>
          {refreshWarn ? <p className="text-destructive">Refresh sắp hết hạn. Bấm làm mới ngay.</p> : null}
        </CardContent>
      </Card>
      {error ? (
        <p className="rounded-xl bg-danger-surface px-3 py-2 text-sm text-danger-ink" role="alert">
          {error}
        </p>
      ) : null}
      {note ? <p className="text-sm text-brand-ink">{note}</p> : null}
      <Button className="w-full" type="button" disabled={refreshing} onClick={refreshNow}>
        {refreshing ? "Đang làm mới..." : "Làm mới ngay"}
      </Button>
      <Button
        className="w-full border border-control-outline bg-card text-foreground"
        variant="secondary"
        type="button"
        onClick={() => setOpenPaste((value) => !value)}
      >
        {openPaste ? "Đóng ô dán token" : "Dán token mới"}
      </Button>
      {openPaste ? (
        <form className="space-y-3" onSubmit={savePair}>
          <p className="text-sm text-muted-foreground">
            Chỉ dùng khi Zalo báo refresh token đã chết. Lấy cặp OA Access Token trên Zalo, dán cả hai ô.
          </p>
          <div className="space-y-2">
            <Label htmlFor="access-token">Access token</Label>
            <Input
              id="access-token"
              type="password"
              autoComplete="off"
              value={accessToken}
              onChange={(event) => setAccessToken(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="refresh-token">Refresh token</Label>
            <Input
              id="refresh-token"
              type="password"
              autoComplete="off"
              value={refreshToken}
              onChange={(event) => setRefreshToken(event.target.value)}
            />
          </div>
          <Button className="w-full" disabled={pasting}>
            {pasting ? "Đang lưu..." : "Lưu cặp token"}
          </Button>
        </form>
      ) : null}
    </section>
  );
}
