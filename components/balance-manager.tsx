"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { post, type ApiError } from "@/components/api";
import { ClinicHeader } from "@/components/clinic-header";
import { MoneyAmount } from "@/components/money-amount";
import { useSession } from "@/components/pin-gate";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TokenManager } from "@/components/token-manager";
import { MonthlyMessageCounts } from "@/components/monthly-message-counts";
import { formatVnd, isLowBalance, MESSAGE_PRICE_VND } from "@/lib/money";

type BalancePayload = {
  balanceVnd: number | null;
  ready: boolean;
};

export function BalanceManager() {
  const { pin, logout } = useSession();
  const [current, setCurrent] = useState<number | null>(null);
  const [ready, setReady] = useState(true);
  const [amount, setAmount] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let ignore = false;
    post<BalancePayload>("/api/balance", { pin })
      .then((payload) => {
        if (ignore) return;
        setCurrent(payload.balanceVnd);
        setReady(payload.ready);
        if (payload.balanceVnd !== null) setAmount(String(payload.balanceVnd));
      })
      .catch((caught: ApiError) => {
        if (ignore) return;
        if (caught.code === "PIN") logout();
        else setError(caught.message || "Không đọc được số dư");
      });
    return () => {
      ignore = true;
    };
  }, [pin, logout]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setError("");
    setSaved(false);
    if (!/^\d+$/.test(amount)) {
      setError("Nhập số tiền đang có");
      return;
    }
    setLoading(true);
    try {
      const payload = await post<BalancePayload>("/api/balance", {
        pin,
        balanceVnd: Number(amount),
      });
      setCurrent(payload.balanceVnd);
      setReady(true);
      setSaved(true);
    } catch (caught) {
      const reason = caught as ApiError;
      if (reason.code === "PIN") logout();
      else setError(reason.message || "Không lưu được số dư");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="mx-auto min-h-dvh w-full max-w-[430px] px-4 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]">
      <ClinicHeader />
      <form className="space-y-4" onSubmit={save}>
        <h2 className="text-lg font-semibold">Số dư gửi tin</h2>
        <p className="text-sm text-muted-foreground">
          Nhập số đang có lúc kiểm tra tài khoản ZBS lần cuối. App trừ <MoneyAmount className="font-semibold">{formatVnd(MESSAGE_PRICE_VND)}</MoneyAmount> mỗi tin Zalo nhận, đã gồm thuế.
          Dưới 10.000₫, lễ tân thấy nhắc báo nạp.
        </p>
        {current !== null ? (
          <p className={`text-sm ${isLowBalance(current) ? "font-medium text-destructive" : "text-muted-foreground"}`}>
            Đang tính: <MoneyAmount className="font-semibold" warning={isLowBalance(current)}>{formatVnd(current)}</MoneyAmount>
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">Chưa nhập số tiền.</p>
        )}
        {!ready ? (
          <p className="text-sm text-destructive" role="alert">
            Chưa có bảng số dư. Chạy phần SQL số dư trong schema.sql.
          </p>
        ) : null}
        {error ? (
          <p className="rounded-xl bg-danger-surface px-3 py-2 text-sm text-danger-ink" role="alert">
            {error}
          </p>
        ) : null}
        {saved ? <p className="text-sm text-brand-ink">Đã lưu. Các tin gửi sau sẽ trừ vào số này.</p> : null}
        <div className="space-y-2">
          <Label htmlFor="balance">Số tiền đang có</Label>
          <Input
            id="balance"
            inputMode="numeric"
            autoComplete="off"
            placeholder="150000"
            value={amount}
            onChange={(event) => setAmount(event.target.value.replace(/\D/g, ""))}
          />
        </div>
        <Button className="w-full" disabled={loading}>
          {loading ? "Đang lưu..." : "Lưu số đang có"}
        </Button>
      </form>
      <div className="my-8 h-px bg-border" />
      <MonthlyMessageCounts />
      <div className="my-8 h-px bg-border" />
      <TokenManager />
      <Button className="mt-8 w-full border border-control-outline bg-card text-foreground" variant="secondary" asChild>
        <Link href="/">Về trang chủ</Link>
      </Button>
    </main>
  );
}
