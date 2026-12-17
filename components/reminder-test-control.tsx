"use client";

import { useEffect, useRef, useState } from "react";
import { Clock3, FlaskConical } from "lucide-react";
import { post, type ApiError } from "@/components/api";
import { ZaloMessageCard } from "@/components/message-preview";
import { useSession } from "@/components/pin-gate";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { VietnameseDateInput } from "@/components/ui/vietnamese-date-input";
import { todayVietnam } from "@/lib/reminder-date";

type TestStatus = "pending" | "processing" | "accepted" | "failed" | "unknown" | "canceled" | "expired";
type TestItem = {
  id: string; version: number; status: TestStatus;
  scheduledAt: string; sentAt: string | null; errorMessage: string | null;
};
type Preview = {
  phone: string; templateId: string; customerName: string; customerCode: string; noticeDate: string;
  consultationType: string; doctorName: string; visitDate: string; scheduledAt: string; confirmation?: string;
};
type Response = { enabled: boolean; locked?: boolean; item: TestItem | null; preview?: Preview };

const TIME = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short", hourCycle: "h23",
});
function localTime(stamp: string) {
  const date = new Date(stamp);
  return Number.isFinite(date.getTime()) ? TIME.format(date) : "—";
}
const statuses: Record<TestStatus, string> = {
  pending: "Đang chờ gửi thử",
  processing: "Đang xử lý tin thử",
  accepted: "Zalo đã tiếp nhận tin thử",
  failed: "Gửi thử không thành công",
  unknown: "Chưa rõ Zalo đã nhận tin thử",
  canceled: "Đã hủy gửi thử",
  expired: "Đã quá giờ gửi thử",
};

export function ReminderTestControl({ disabled, selectedVisitDate }: { disabled: boolean; selectedVisitDate: string }) {
  const { pin, logout } = useSession();
  const dialog = useRef<HTMLDialogElement>(null);
  const lock = useRef(false);
  const [shown, setShown] = useState(false);
  const [phone, setPhone] = useState("");
  const [visitDate, setVisitDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [data, setData] = useState<Response | null>(null);
  const [error, setError] = useState("");
  const canCancel = data?.item?.status === "pending" && Date.parse(data.item.scheduledAt) > Date.now();
  const inProgress = data?.item?.status === "pending" || data?.item?.status === "processing";

  async function sendAction(action: "status" | "preview" | "schedule" | "cancel") {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const item = data?.item;
      const response = await post<Response>("/api/reminders/test", {
        pin,
        phone,
        action,
        ...(action === "preview" || action === "schedule" ? { visitDate: data?.preview?.visitDate ?? visitDate } : {}),
        ...(action === "cancel" && item ? { id: item.id, version: item.version } : {}),
        ...(action === "schedule" && data?.preview?.confirmation ? { confirmation: data.preview.confirmation } : {}),
      });
      setData(response);
    } catch (caught) {
      const api = caught as ApiError;
      if (api.code === "PIN") logout();
      setError(api.code ? api.message : "Không xác nhận được thao tác. Tải lại trạng thái trước khi thử lại.");
      // A save/cancel may have committed before a network failure. Never auto-resubmit.
      if (action !== "preview" && action !== "status") setData(null);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }

  useEffect(() => {
    if (!shown || !inProgress) return;
    const abort = new AbortController();
    const timer = window.setInterval(async () => {
      if (lock.current || document.hidden) return;
      try {
        const response = await post<Response>("/api/reminders/test", { pin, phone, action: "status" }, abort.signal);
        if (!abort.signal.aborted && !lock.current) setData(response);
      } catch (caught) {
        if (!abort.signal.aborted && (caught as ApiError).code === "PIN") logout();
      }
    }, 12_000);
    return () => { abort.abort(); window.clearInterval(timer); };
  }, [shown, inProgress, pin, phone, logout]);

  function open() {
    if (!dialog.current) return;
    setVisitDate(selectedVisitDate || visitDate);
    setData(null);
    setError("");
    dialog.current.showModal();
    setShown(true);
  }

  const preview = data?.preview;
  return (
    <>
      <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={open}
        className="h-8 border border-pink-200 bg-pink-50 px-2.5 text-[#8c2c50] hover:bg-pink-100">
        <FlaskConical className="size-3.5" aria-hidden="true" /> Thử gửi sau 15 phút
      </Button>
      <dialog ref={dialog} aria-labelledby="reminder-test-title"
        onClose={() => setShown(false)} onCancel={(event) => { if (busy) event.preventDefault(); }}
        className="m-auto max-h-[calc(100dvh_-_2rem)] w-[min(28rem,calc(100%_-_2rem))] overflow-y-auto rounded-2xl border border-border bg-white p-4 shadow-2xl backdrop:bg-black/30">
        <div className="space-y-3">
          <div className="space-y-1">
            <h2 id="reminder-test-title" className="text-base font-bold">Thử gửi sau 15 phút</h2>
            <p className="text-sm text-muted-foreground">Gửi một tin Zalo thật sau 15 phút. Nhập số của anh và đúng ngày tái khám đã hẹn. Không tạo lịch hẹn mới.</p>
          </div>
          {!preview && !inProgress && !data?.locked ? (
            <form className="space-y-2" onSubmit={(event) => {
              event.preventDefault();
              if (phone.trim() && visitDate) void sendAction("preview");
            }}>
              <label className="block space-y-1 text-sm font-semibold">
                <span>Số điện thoại nhận thử</span>
                <Input type="tel" inputMode="tel" autoComplete="off" maxLength={16}
                  className="h-10 min-w-0" placeholder="Nhập số điện thoại nhận thử" value={phone}
                  disabled={busy} onChange={(event) => { setPhone(event.target.value); setError(""); setData(null); }} />
              </label>
              <label className="block space-y-1 text-sm font-semibold">
                <span>Ngày tái khám thực tế</span>
                <VietnameseDateInput label="Ngày tái khám thực tế" value={visitDate} min={todayVietnam()}
                  onChange={(value) => { setVisitDate(value); setData(null); setError(""); }} />
              </label>
              <div className="flex flex-wrap justify-end gap-2">
                <Button size="sm" type="button" variant="ghost" disabled={busy || !phone.trim()}
                  onClick={() => void sendAction("status")}>Trạng thái tin thử</Button>
                <Button size="sm" type="submit" variant="secondary" disabled={busy || !phone.trim() || !visitDate}>Xem trước</Button>
              </div>
            </form>
          ) : null}
          {error ? <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-900">{error}</p> : null}
          {busy && !data ? <p role="status" className="text-sm text-muted-foreground">Đang tải trạng thái…</p> : null}
          {data && !data.enabled ? <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-950">Chưa bật gửi thử hoặc số này không được phép.</p> : null}
          {data?.locked && !inProgress ? <p className="text-xs text-muted-foreground">Đã dùng lượt gửi thử. Hệ thống không gửi lại.</p> : null}
          {data?.item && !preview ? <div role="status" className="space-y-1 rounded-xl border border-border bg-secondary/60 px-3 py-2 text-sm">
            <p className="font-semibold">{statuses[data.item.status]}</p>
            <p>Giờ dự kiến: {localTime(data.item.scheduledAt)}</p>
            {data.item.sentAt ? <p>Zalo tiếp nhận: {localTime(data.item.sentAt)}</p> : null}
            {data.item.status === "accepted" ? <p className="text-xs text-muted-foreground">Chưa xác nhận đã nhận trên điện thoại.</p> : null}
            {data.item.errorMessage ? <p className="text-xs text-muted-foreground">{data.item.errorMessage}</p> : null}
          </div> : null}
          {preview && !inProgress ? <>
            <div className="space-y-1 rounded-lg bg-pink-50 px-3 py-2 text-sm text-[#8c2c50]">
              <p><strong>Số thử:</strong> {preview.phone}</p>
              <p className="flex items-center gap-1.5"><Clock3 className="size-4" aria-hidden="true" />
                Khoảng {localTime(preview.scheduledAt)}. Chốt giờ khi xác nhận.
              </p>
              <p className="text-xs">Zalo có thể tính phí tin này.</p>
            </div>
            <ZaloMessageCard className="mx-auto" label={"Bản gửi thử Zalo " + preview.templateId}
              paragraphs={<><p><strong>Xin chào {preview.customerName},</strong></p>
                <p>Phòng khám xin nhắc quý khách về <strong>{preview.consultationType}</strong> được ghi nhận trong lần khám trước.</p></>}
              rows={[{ label: "Mã khách hàng", value: preview.customerCode }, { label: "Ngày tái khám dự kiến", value: preview.noticeDate }]}
              closing={<>Quý khách vui lòng kiểm tra lịch làm việc của bác sĩ <strong>{preview.doctorName}</strong> trước khi đến khám.</>} />
          </> : null}
          <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-3">
            <Button type="button" size="sm" variant="secondary" autoFocus disabled={busy} onClick={() => dialog.current?.close()}>Đóng</Button>
            {preview ? <Button type="button" size="sm" variant="secondary" disabled={busy}
              onClick={() => setData(null)}>Sửa ngày hoặc số</Button> : null}
            {error || (data?.item && !inProgress && !preview && data.enabled && data.locked) ? <Button type="button" size="sm" variant="secondary"
              disabled={busy} onClick={() => void sendAction("status")}>Tải lại trạng thái</Button> : null}
            {canCancel ? <Button type="button" size="sm" variant="ghost" className="border border-rose-200 text-destructive"
              disabled={busy} onClick={() => void sendAction("cancel")}>Hủy tin thử</Button> : null}
            {preview && data.enabled && !data.locked && !inProgress ? <Button type="button" size="sm" disabled={busy}
              onClick={() => void sendAction("schedule")}>{busy ? "Đang lên lịch…" : "Xác nhận gửi thử"}</Button> : null}
          </div>
        </div>
      </dialog>
    </>
  );
}
