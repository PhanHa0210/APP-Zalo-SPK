"use client";

import { useEffect, useRef, useState } from "react";
import { post, type ApiError } from "@/components/api";
import { ZaloMessageCard } from "@/components/message-preview";
import { MoneyAmount } from "@/components/money-amount";
import { Button } from "@/components/ui/button";
import { displayPhone } from "@/lib/phone";

type Preview = {
  phone: string;
  customerName: string;
  customerCode: string;
  noticeDate: string;
  consultationType: string;
  doctorName: string;
  confirmation: string;
  feeVnd: number;
};
type State = "accepted" | "unknown" | "failed";
type Outcome = { state: State; message: string };

export function ReminderSendNowDialog({ id, version, pin, onClose, onLogout, onOutcome }: {
  id: string;
  version: number;
  pin: string;
  onClose: () => void;
  onLogout: () => void;
  onOutcome: (outcome: Outcome) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const inFlight = useRef(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const endpoint = "/api/reminders/" + encodeURIComponent(id) + "/send-now";

  useEffect(() => {
    const node = dialog.current;
    if (node && !node.open) node.showModal();
    const controller = new AbortController();
    void post<{ enabled: boolean; preview?: Preview }>(endpoint, { pin, version, action: "preview" }, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.enabled && result.preview?.confirmation) setPreview(result.preview);
        else setError("Tính năng Gửi ngay chưa được bật.");
      })
      .catch((caught: ApiError) => {
        if (controller.signal.aborted) return;
        if (caught.code === "PIN") onLogout();
        else setError(caught.code ? caught.message : "Không tải được nội dung tin nhắc.");
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [endpoint, pin, version, onLogout]);

  async function confirm() {
    if (!preview || inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    setError("");
    try {
      const result = await post<Outcome>(endpoint, { pin, version, action: "send", confirmation: preview.confirmation });
      onOutcome(result);
    } catch (caught) {
      const api = caught as ApiError;
      if (api.code === "PIN") onLogout();
      else onOutcome(api.code && api.code !== "UNKNOWN"
        ? { state: "failed", message: api.message }
        : { state: "unknown", message: "Chưa rõ kết quả. Vui lòng kiểm tra lịch sử và Zalo trước khi thao tác lại." });
    } finally {
      setSending(false);
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby="send-now-title" aria-describedby="send-now-detail"
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(29rem,calc(100%_-_2rem))] overflow-y-auto rounded-2xl border border-border bg-card p-5 shadow-2xl backdrop:bg-black/30"
      onClose={onClose} onCancel={(event) => { if (inFlight.current) event.preventDefault(); }}>
      <h2 id="send-now-title" className="text-lg font-bold">Gửi ngay tin nhắc?</h2>
      <p id="send-now-detail" className="mt-2 text-sm leading-6 text-secondary-foreground">
        Khi lượt gửi ngay bắt đầu, lịch này sẽ không gửi lại vào 09:00.
      </p>
      {loading ? <p role="status" className="mt-3 text-sm text-muted-foreground">Đang tải bản xem trước…</p> : null}
      {error ? <p role="alert" className="mt-3 text-sm text-danger-ink">{error}</p> : null}
      {preview ? <div className="mt-4 space-y-3">
        <p className="text-sm"><strong>Người nhận:</strong> {preview.customerName} · {displayPhone(preview.phone)}</p>
        <ZaloMessageCard className="mx-auto" label="Nội dung mẫu Zalo 681359"
          paragraphs={<>
            <p><strong>Xin chào {preview.customerName},</strong></p>
            <p>Phòng khám xin nhắc quý khách về <strong>{preview.consultationType}</strong> được ghi nhận trong lần khám trước.</p>
          </>}
          rows={[
            { label: "Mã khách hàng", value: preview.customerCode },
            { label: "Ngày tái khám dự kiến", value: preview.noticeDate },
          ]}
          closing={<>Quý khách vui lòng kiểm tra lịch làm việc của bác sĩ <strong>{preview.doctorName}</strong> trước khi đến khám.</>}
        />
        <p className="text-sm text-muted-foreground">Phí dự kiến: <MoneyAmount className="font-semibold">{new Intl.NumberFormat("vi-VN").format(preview.feeVnd)} ₫</MoneyAmount> nếu Zalo tiếp nhận. Phí thực tế theo Zalo.</p>
      </div> : null}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <Button type="button" size="sm" variant="secondary" autoFocus disabled={sending} onClick={() => dialog.current?.close()}>Đóng</Button>
        {preview ? <Button type="button" size="sm" disabled={sending} onClick={() => void confirm()}>
          {sending ? "Đang gửi…" : "Xác nhận gửi ngay"}
        </Button> : null}
      </div>
    </dialog>
  );
}
