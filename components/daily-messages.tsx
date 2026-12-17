"use client";

import { useEffect, useState } from "react";
import { post, type ApiError } from "@/components/api";
import { MESSAGE_STATUS, type MessageState } from "@/components/message-status";
import { useSession } from "@/components/pin-gate";
import { MESSAGE_LIST, MessageListCard, MessageStatusBadge } from "@/components/message-list";
import { todayInputValue, toNoticeDate } from "@/lib/date";
import { displayPhone } from "@/lib/phone";

const REFRESH_MS = 15_000;
const timeFormat = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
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
      className={mobile ? "min-w-0" : "hidden min-w-0 self-start lg:sticky lg:top-[max(1.25rem,env(safe-area-inset-top))] lg:col-start-1 lg:row-start-2 lg:block"}
      aria-labelledby="daily-message-title"
    >
      <MessageListCard headingId="daily-message-title" title="Tin gửi hôm nay" subtitle={toNoticeDate(today)}
        checkedAt={current?.checkedAt} loading={loading} error={error} refreshLabel="tin gửi hôm nay"
        onRefresh={() => setRefresh((value) => value + 1)}>
        {mobile ? (
          <div className="border-t" aria-busy={loading}>
            {current?.messages.length ? (
              <ul className={MESSAGE_LIST.body}>
                {current.messages.map((message) => (
                  <li key={message.id} className={MESSAGE_LIST.entry}>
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
            ) : <p className={MESSAGE_LIST.empty + " px-4 text-sm"}>{emptyText}</p>}
          </div>
        ) : (
          <div
            className={MESSAGE_LIST.region}
            role="region"
            aria-label="Danh sách tin gửi hôm nay"
            aria-busy={loading}
            tabIndex={0}
          >
            <table className={MESSAGE_LIST.table + " table-fixed"}>
              <colgroup>
                <col className="w-[5.8rem] xl:w-[7rem]" />
                <col />
                <col />
                <col className="w-[7.2rem] xl:w-[8.6rem]" />
              </colgroup>
              <thead className={MESSAGE_LIST.head}>
                <tr>
                  <th scope="col" className={MESSAGE_LIST.headerCell + " xl:px-4"}>SĐT</th>
                  <th scope="col" className={MESSAGE_LIST.headerCell}>Tên</th>
                  <th scope="col" className={MESSAGE_LIST.headerCell}>Loại tin</th>
                  <th scope="col" className={MESSAGE_LIST.headerCell}>Trạng thái gửi</th>
                </tr>
              </thead>
              <tbody className={MESSAGE_LIST.body}>
                {current?.messages.map((message) => (
                  <tr key={message.id} className={MESSAGE_LIST.row}>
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
                    <td colSpan={4} className={MESSAGE_LIST.empty + " px-3"}>{emptyText}</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        )}
      </MessageListCard>
    </section>
  );
}

function DeliveryBadge({ message }: { message: DailyMessage }) {
  return <MessageStatusBadge status={MESSAGE_STATUS[message.state]} error={message.errorMessage} />;
}
