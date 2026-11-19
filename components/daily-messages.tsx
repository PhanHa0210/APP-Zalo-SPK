"use client";

import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { post, type ApiError } from "@/components/api";
import { MESSAGE_STATUS, type MessageState } from "@/components/message-status";
import { useSession } from "@/components/pin-gate";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { todayInputValue, toNoticeDate } from "@/lib/date";
import { displayPhone } from "@/lib/phone";

const REFRESH_MS = 15_000;
const timeFormat = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const refreshTimeFormat = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

type DailyMessage = {
  id: string;
  phone: string;
  customerName: string;
  messageType: string;
  state: MessageState;
  errorMessage: string | null;
  sentAt: string;
};

type DailyMessages = {
  date: string;
  checkedAt: string;
  messages: DailyMessage[];
};

export function DailyMessageList({ sendRevision, mobile = false }: { sendRevision: number; mobile?: boolean }) {
  const { pin, logout } = useSession();
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<DailyMessages | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const today = todayInputValue();

  useEffect(() => {
    const controller = new AbortController();
    let inFlight = false;

    async function load() {
      if (inFlight || document.hidden) return;
      inFlight = true;
      setLoading(true);
      try {
        const data = await post<DailyMessages>("/api/messages/today", { pin }, controller.signal);
        if (controller.signal.aborted) return;
        setResult(data);
        setError("");
      } catch (caught) {
        if (controller.signal.aborted) return;
        const failure = caught as ApiError;
        if (failure.code === "PIN") logout();
        setError(failure.code ? failure.message : "Chưa cập nhật được tin gửi hôm nay");
      } finally {
        inFlight = false;
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void load();
    const timer = window.setInterval(load, REFRESH_MS);
    document.addEventListener("visibilitychange", load);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [logout, pin, refresh, sendRevision, today]);

  const current = result?.date === today ? result : null;
  const emptyText = current ? "Chưa có tin trong ngày." : error ? "Bấm Làm mới để thử lại." : "Đang tải tin trong ngày…";

  return (
    <section
      className={mobile ? "min-w-0" : "hidden min-w-0 self-start lg:sticky lg:top-[max(1.25rem,env(safe-area-inset-top))] lg:col-start-1 lg:row-start-1 lg:mt-[calc(max(1rem,env(safe-area-inset-top))+5.5rem)] lg:block"}
      aria-labelledby="daily-message-title"
    >
      <Card className="overflow-hidden border-black/10 shadow-[0_12px_32px_rgba(24,24,27,0.08)]">
        <header className="flex items-center justify-between gap-2 px-3 py-3 xl:px-4">
          <div>
            <h2 id="daily-message-title" className="text-base font-semibold">Tin gửi hôm nay</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {toNoticeDate(today)}
              {current ? ` · Cập nhật ${refreshTimeFormat.format(new Date(current.checkedAt))}` : ""}
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="h-9 shrink-0"
            onClick={() => setRefresh((value) => value + 1)}
            disabled={loading}
            aria-label={loading ? "Đang làm mới tin gửi hôm nay" : "Làm mới tin gửi hôm nay"}
          >
            <RefreshCw className={`size-3.5 ${loading ? "motion-safe:animate-spin" : ""}`} aria-hidden="true" />
            Làm mới
          </Button>
        </header>
        {error ? <p className="border-t px-3 py-2 text-xs text-destructive" role="status">{error}</p> : null}
        {mobile ? (
          <div className="border-t" aria-busy={loading}>
            {current?.messages.length ? (
              <ul className="divide-y">
                {current.messages.map((message) => (
                  <li key={message.id} className="space-y-1 px-4 py-3 odd:bg-card even:bg-muted">
                    <div className="flex items-start justify-between gap-2">
                      <p className="min-w-0 wrap-anywhere text-sm font-semibold">{message.customerName || displayPhone(message.phone)}</p>
                      <DeliveryBadge message={message} />
                    </div>
                    <p className="text-sm">{message.messageType}</p>
                    <p className="text-xs tabular-nums text-muted-foreground">
                      {displayPhone(message.phone)} · <time dateTime={message.sentAt}>{timeFormat.format(new Date(message.sentAt))}</time>
                    </p>
                    {message.errorMessage ? <p className="text-xs text-destructive">{message.errorMessage}</p> : null}
                  </li>
                ))}
              </ul>
            ) : <p className="px-4 py-6 text-center text-sm text-muted-foreground">{emptyText}</p>}
          </div>
        ) : (
          <div
            className="max-h-[60dvh] overflow-auto border-t"
            role="region"
            aria-label="Danh sách tin gửi hôm nay"
            aria-busy={loading}
            tabIndex={0}
          >
            <table className="w-full table-fixed text-left text-xs">
              <colgroup>
                <col className="w-[5.8rem] xl:w-[7rem]" />
                <col />
                <col />
                <col className="w-[7.2rem] xl:w-[8.6rem]" />
              </colgroup>
              <thead className="sticky top-0 bg-muted text-secondary-foreground">
                <tr>
                  <th scope="col" className="px-2 py-2 font-semibold xl:px-4">SĐT</th>
                  <th scope="col" className="px-2 py-2 font-semibold">Tên</th>
                  <th scope="col" className="px-2 py-2 font-semibold">Loại tin</th>
                  <th scope="col" className="px-2 py-2 font-semibold">Trạng thái gửi</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {current?.messages.map((message) => (
                  <tr key={message.id} className="align-top odd:bg-card even:bg-muted hover:bg-zinc-100/80">
                    <td className="px-2 py-2.5 xl:px-4">
                      <span className="whitespace-nowrap font-medium tabular-nums">{displayPhone(message.phone)}</span>
                      <time dateTime={message.sentAt} className="mt-0.5 block text-[11px] text-muted-foreground tabular-nums">
                        {timeFormat.format(new Date(message.sentAt))}
                      </time>
                    </td>
                    <td className="wrap-anywhere px-2 py-2.5 font-medium">{message.customerName || "—"}</td>
                    <td className="wrap-anywhere px-2 py-2.5">{message.messageType}</td>
                    <td className="px-2 py-2.5">
                      <DeliveryBadge message={message} />
                    </td>
                  </tr>
                ))}
                {!current?.messages.length ? (
                  <tr>
                    <td colSpan={4} className="px-3 py-6 text-center text-muted-foreground">{emptyText}</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </section>
  );
}

function DeliveryBadge({ message }: { message: DailyMessage }) {
  const status = MESSAGE_STATUS[message.state];
  return (
    <span
      className={`inline-block shrink-0 rounded-full px-2 py-1 text-[11px] font-semibold leading-tight ${status.chip}`}
      title={message.errorMessage || status.note || undefined}
    >
      {status.label}
    </span>
  );
}
