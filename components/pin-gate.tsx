"use client";

import { createContext, useCallback, useContext, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { ClinicHeader } from "@/components/clinic-header";
import { post } from "@/components/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const PIN_KEY = "mau-hong-pin";

type Session = {
  pin: string;
  logout: () => void;
};

const SessionContext = createContext<Session | null>(null);

export function useSession() {
  const session = useContext(SessionContext);
  if (!session) throw new Error("Thiếu phiên đăng nhập");
  return session;
}

export function PinGate({ children }: { children: ReactNode }) {
  const [pin, setPin] = useState("");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const saved = sessionStorage.getItem(PIN_KEY) ?? "";
    if (/^\d{4}$/.test(saved)) setPin(saved);
    setReady(true);
  }, []);

  const logout = useCallback(() => {
    sessionStorage.removeItem(PIN_KEY);
    setPin("");
  }, []);

  if (!ready) {
    return (
      <main className="mx-auto min-h-dvh w-full max-w-[430px] px-4 pt-[max(1rem,env(safe-area-inset-top))]">
        <ClinicHeader />
      </main>
    );
  }

  if (!pin) {
    return (
      <Login
        onSuccess={(next) => {
          sessionStorage.setItem(PIN_KEY, next);
          setPin(next);
        }}
      />
    );
  }

  return <SessionContext.Provider value={{ pin, logout }}>{children}</SessionContext.Provider>;
}

function Login({ onSuccess }: { onSuccess: (pin: string) => void }) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (!/^\d{4}$/.test(pin)) {
      setError("Nhập đủ 4 số");
      return;
    }
    setLoading(true);
    try {
      await post("/api/login", { pin });
      onSuccess(pin);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Sai mã PIN");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="mx-auto min-h-dvh w-full max-w-[430px] px-4 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]">
      <ClinicHeader />
      <form className="space-y-4" onSubmit={submit}>
        <h2 className="text-lg font-semibold">Đăng nhập</h2>
        <p className="text-sm text-muted-foreground">Nhập mã 4 số của phòng khám. Đóng app thì nhập lại.</p>
        {error ? (
          <p className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <div className="space-y-2">
          <Label htmlFor="login-pin">Mã PIN</Label>
          <Input
            id="login-pin"
            type="password"
            inputMode="numeric"
            autoComplete="current-password"
            maxLength={4}
            value={pin}
            onChange={(event) => setPin(event.target.value.replace(/\D/g, "").slice(0, 4))}
          />
        </div>
        <Button className="w-full" disabled={loading}>
          {loading ? "Đang kiểm tra..." : "Vào app"}
        </Button>
      </form>
    </main>
  );
}
