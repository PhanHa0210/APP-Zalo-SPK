"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { CustomerCard, type Customer } from "@/components/customer-card";
import { ReminderMessagePreview } from "@/components/message-preview";
import { ReminderSendNowDialog } from "@/components/reminder-send-now-dialog";
import { ChevronLeft, Clock3, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { post, type ApiError } from "@/components/api";
import { useSession } from "@/components/pin-gate";
import { MESSAGE_LIST, MessageListCard, MessageStatusBadge } from "@/components/message-list";
import { MESSAGE_STATUS } from "@/components/message-status";
import { Button } from "@/components/ui/button";
import { SECONDARY_TAB, SECONDARY_TAB_GROUP } from "@/components/ui/tabs";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { VietnameseDateInput } from "@/components/ui/vietnamese-date-input";
import { LEGACY_REMINDER_HOUR, calculateReminder, formatReminderNoticeDate, isReminderAtHour, morningReminderPlanningEnabled, todayVietnam } from "@/lib/reminder-date";
import { displayPhone, normalizePhone } from "@/lib/phone";

type View = "pending" | "today";
type Screen = "list" | "form" | "preview";
type DayChoice = "3" | "5" | "7" | "custom";
type Status = "pending" | "processing" | "accepted" | "delivered" | "failed" | "unknown" | "canceled";
type Reminder = {
  id: string; version: number; customerName: string; customerCode: string; phone: string;
  visitDate: string; sendAt: string; sentAt: string | null; status: Status; errorMessage?: string | null;
  deliveryCheck?: "pending" | "unknown";
};
type MorningQueue = {
  dueRemaining: number | null; legacyPending: number | null; pastPending: number | null; reason: string | null; afterWindow: boolean;
};
type ReminderList = { date?: string; items: Reminder[]; exceptions: Reminder[]; hasMore?: boolean; morningQueue?: MorningQueue };
const MORNING_STOP_LABELS: Record<string, string> = {
  provider_quota: "Zalo đã báo hết hạn mức gửi.",
  provider_balance: "Zalo đã báo lỗi số dư hoặc thanh toán.",
  provider_rate_limit: "Zalo đã giới hạn tốc độ gửi.",
  provider_blocked: "Zalo không cho phép gửi theo cấu hình hoặc mẫu hiện tại.",
  provider_unverified: "Chưa xác nhận được trạng thái Zalo.",
};

const EXCEPTION_STATUS = new Set<Status>(["processing", "failed", "unknown"]);
const LIST_TIMEOUT_MS = 12_000;
const LIST_DELIVERY_TIMEOUT_MS = 27_000; // List query plus the bounded server-side Zalo status check.
const LIST_PENDING_POLL_MS = 15_000;
const LIST_IDLE_POLL_MS = 30_000;
const LIST_HISTORY_POLL_MS = 30_000;
const LIST_TODAY_DELIVERY_POLL_MS = 15_000;
const LIST_RETRY_MS = [5_000, 15_000, 30_000, 60_000] as const;
const DATE_TIME = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

function dateText(date: string) {
  const [year, month, day] = date.split("-");
  return year && month && day ? [day, month, year].join("/") : "—";
}

function sendText(stamp: string | null) {
  if (!stamp || !Number.isFinite(Date.parse(stamp))) return "—";
  const parts = new Map(DATE_TIME.formatToParts(new Date(stamp)).map(({ type, value }) => [type, value]));
  return [parts.get("hour"), parts.get("minute")].join(":") + " · " +
    [parts.get("day"), parts.get("month"), parts.get("year")].join("/");
}

function offsetDate(days: string, now = new Date()) {
  const n = Number(days);
  if (!/^\d{1,3}$/.test(days) || !Number.isInteger(n) || n < 1 || n > 365) return "";
  const date = new Date(todayVietnam(now) + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + n);
  return date.toISOString().slice(0, 10);
}

function statusInfo(status: Status, deliveryCheck?: Reminder["deliveryCheck"]) {
  switch (status) {
    case "delivered": return MESSAGE_STATUS.delivered;
    case "accepted":
      if (deliveryCheck === "pending") return MESSAGE_STATUS.pending;
      if (deliveryCheck === "unknown") return { ...MESSAGE_STATUS.unknown, note: "Tin đã có mã tiếp nhận. Chưa xác nhận tới máy." };
      return { ...MESSAGE_STATUS.pending, note: "Chưa có xác nhận giao tới máy." };
    case "processing": return { label: "Đang xử lý", chip: MESSAGE_STATUS.unknown.chip };
    case "failed": return MESSAGE_STATUS.failed;
    case "unknown": return { label: "Chưa rõ đã gửi", chip: MESSAGE_STATUS.unknown.chip };
    case "canceled": return { label: "Đã hủy", chip: MESSAGE_STATUS.unknown.chip };
    default: return { label: "Chờ gửi", chip: "bg-info-surface text-info-ink" };
  }
}

function ReminderTime({ stamp }: { stamp: string | null }) {
  return stamp ? <time dateTime={stamp} className="tabular-nums">{sendText(stamp)}</time> : <span>—</span>;
}

function ReminderStatus({ item, pending }: { item: Reminder; pending: boolean }) {
  return (
    <>
      <MessageStatusBadge status={statusInfo(item.status, item.deliveryCheck)} error={item.errorMessage} />
      {pending && morningReminderPlanningEnabled() && isReminderAtHour(item.sendAt, LEGACY_REMINDER_HOUR)
        ? <span className="mt-1 block text-[11px] text-muted-foreground">Lịch tối cũ · không tự gửi</span> : null}
    </>
  );
}

export function ReminderFlow({ initialCustomer, onComposingChange }: {
  initialCustomer: Customer | null;
  onComposingChange: (active: boolean) => void;
}) {
  const { pin, logout } = useSession();
  const [screen, setScreen] = useState<Screen>(initialCustomer ? "form" : "list");
  const [view, setView] = useState<View>("today");
  const [pendingDate, setPendingDate] = useState("");
  const [sendItem, setSendItem] = useState<Reminder | null>(null);
  const [confirmedSent, setConfirmedSent] = useState<ReadonlySet<string>>(() => new Set());
  const [sendNotice, setSendNotice] = useState<{ state: "accepted" | "unknown" | "failed"; message: string } | null>(null);
  const [historyDate, setHistoryDate] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [list, setList] = useState<ReminderList | null>(null);
  const [refresh, setRefresh] = useState(0);
  const deliveryRefreshRequested = useRef(false);
  const listScope = useRef<string | null>(null);
  const [loadingList, setLoadingList] = useState(false);
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [listError, setListError] = useState("");
  const [info, setInfo] = useState("");
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);
  const [lookupPhone, setLookupPhone] = useState(initialCustomer ? displayPhone(initialCustomer.phone) : "");
  const [customer, setCustomer] = useState<Customer | null>(initialCustomer);
  const [editing, setEditing] = useState<Reminder | null>(null);
  const [choice, setChoice] = useState<DayChoice | "">("");
  const [custom, setCustom] = useState("");
  const [selectedVisitDate, setSelectedVisitDate] = useState("");
  const [previewDate, setPreviewDate] = useState("");
  const [previewSendAt, setPreviewSendAt] = useState("");
  const [cancelItem, setCancelItem] = useState<Reminder | null>(null);
  const [cancelError, setCancelError] = useState("");
  const [now, setNow] = useState(() => new Date());
  const cancelDialog = useRef<HTMLDialogElement>(null);
  const actionInFlight = useRef(false);
  const search = useRef<HTMLInputElement>(null);
  const lookupInput = useRef<HTMLInputElement>(null);
  const vietnamToday = todayVietnam(now);
  const selectedHistory = historyDate ?? vietnamToday;
  const isToday = selectedHistory === vietnamToday;

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (screen !== "list") return;
    let stopped = false;
    let scheduled: number | undefined;
    let activeRequest: AbortController | null = null;
    let lastStarted = 0;
    let checkOnReturn = false;
    let failures = 0;
    let hasPending = true;
    let hasAccepted = false;
    let refreshDelivery = view === "today" && deliveryRefreshRequested.current;
    deliveryRefreshRequested.current = false;
    const scope = view === "today" ? `sent:${selectedHistory}` : `pending:${pendingDate}:${query.trim()}`;
    setLoadingList(true);
    if (listScope.current !== scope) {
      listScope.current = scope;
      setList(null);
      setCheckedAt(null);
    }
    setListError("");

    function schedule(delay: number) {
      window.clearTimeout(scheduled);
      if (!stopped && !document.hidden) scheduled = window.setTimeout(() => { void load(); }, delay);
    }

    async function load() {
      if (stopped || document.hidden || activeRequest) return;
      const request = new AbortController();
      activeRequest = request;
      lastStarted = Date.now();
      const operatorCheck = refreshDelivery;
      const automaticCheck = view === "today" && isToday;
      refreshDelivery = false;
      const timeout = window.setTimeout(() => request.abort(),
        operatorCheck || automaticCheck ? LIST_DELIVERY_TIMEOUT_MS : LIST_TIMEOUT_MS);
      try {
        const result = await post<ReminderList>("/api/reminders/list", {
          pin, view, ...(view === "pending" ? { query: query.trim(), ...(pendingDate ? { date: pendingDate } : {}) }
            : { date: selectedHistory, ...(operatorCheck ? { refreshDelivery: true } : automaticCheck ? { checkDelivery: true } : {}) }),
        }, request.signal);
        if (stopped || request.signal.aborted) return;
        failures = 0;
        hasPending = result.items.some((item) => item.status === "pending");
        hasAccepted = result.items.some((item) => item.status === "accepted");
        setList(previous => {
          if (view !== "today" || !previous || previous.date !== result.date) return result;
          const previousItems = new Map(previous.items.map(item => [item.id, item]));
          return { ...result, items: result.items.map(item => {
            const prior = previousItems.get(item.id);
            if (!prior || prior.sentAt !== item.sentAt || item.status !== "accepted") return item;
            // A stale read from another replica/request cannot undo a saved delivery confirmation.
            if (prior.status === "delivered") return prior;
            if (!item.deliveryCheck && prior.deliveryCheck) return { ...item, deliveryCheck: prior.deliveryCheck };
            return item;
          }) };
        });
        setCheckedAt(new Date().toISOString());
        setListError("");
      } catch (error) {
        if (stopped) return;
        failures++;
        const api = error as ApiError;
        if (!request.signal.aborted && api.code === "PIN") logout();
        else setListError(request.signal.aborted ? "Tải danh sách quá lâu. App sẽ thử lại." :
          (api.message || "Chưa tải được lịch nhắc."));
      } finally {
        window.clearTimeout(timeout);
        activeRequest = null;
        if (!stopped) {
          setLoadingList(false);
          const delay = failures
            ? LIST_RETRY_MS[Math.min(failures - 1, LIST_RETRY_MS.length - 1)]
            : view === "today" ? (isToday && hasAccepted ? LIST_TODAY_DELIVERY_POLL_MS : LIST_HISTORY_POLL_MS)
              : hasPending ? LIST_PENDING_POLL_MS : LIST_IDLE_POLL_MS;
          const followUp = checkOnReturn && !document.hidden;
          checkOnReturn = false;
          schedule(followUp ? 0 : delay);
        }
      }
    }
    function recheckOnReturn() {
      if (stopped) return;
      if (document.hidden) { window.clearTimeout(scheduled); return; }
      if (activeRequest) {
        // Opening the tab may emit both focus and visibilitychange; coalesce duplicate events.
        if (Date.now() - lastStarted > 500) checkOnReturn = true;
      } else schedule(0);
    }
    schedule(view === "pending" && query ? 220 : 0);
    document.addEventListener("visibilitychange", recheckOnReturn);
    window.addEventListener("focus", recheckOnReturn);
    window.addEventListener("online", recheckOnReturn);
    window.addEventListener("pageshow", recheckOnReturn);
    return () => {
      stopped = true;
      activeRequest?.abort();
      window.clearTimeout(scheduled);
      document.removeEventListener("visibilitychange", recheckOnReturn);
      window.removeEventListener("focus", recheckOnReturn);
      window.removeEventListener("online", recheckOnReturn);
      window.removeEventListener("pageshow", recheckOnReturn);
    };
  }, [pin, logout, view, query, screen, refresh, selectedHistory, pendingDate, isToday]);

  useEffect(() => {
    if (cancelItem && cancelDialog.current && !cancelDialog.current.open) cancelDialog.current.showModal();
  }, [cancelItem]);

  function textError(error: unknown) {
    const api = error as ApiError;
    if (api.code === "PIN") logout();
    return api.message || "Có lỗi. Vui lòng thử lại.";
  }

  function go(screen: Screen) {
    setScreen(screen);
    setFormError("");
    onComposingChange(screen !== "list");
    window.scrollTo(0, 0);
  }

  function clearCustomerSelection() {
    setCustomer(null);
    setChoice("");
    setCustom("");
    setSelectedVisitDate("");
    setPreviewDate("");
    setPreviewSendAt("");
  }

  function changeCustomer() {
    clearCustomerSelection();
    setLookupPhone("");
    setFormError("");
    window.requestAnimationFrame(() => lookupInput.current?.focus());
  }

  function startEdit(item?: Reminder) {
    if (item && !canEdit(item)) return;
    setEditing(item ?? null);
    setCustomer(item ? { name: item.customerName, customerCode: item.customerCode, phone: item.phone } : null);
    setLookupPhone("");
    setChoice("");
    setCustom("");
    setSelectedVisitDate("");
    setPreviewDate("");
    setPreviewSendAt("");
    setInfo("");
    go("form");
  }

  async function findCustomer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (actionInFlight.current) return;
    setFormError("");
    clearCustomerSelection();
    const requestedPhone = normalizePhone(lookupPhone);
    if (!requestedPhone) {
      setFormError("Nhập đúng số điện thoại Việt Nam.");
      return;
    }
    actionInFlight.current = true;
    setBusy(true);
    try {
      const result = await post<{ found: boolean; customer?: Customer }>("/api/reminders/customer", { pin, phone: requestedPhone });
      if (!result.found) {
        setFormError("Chưa có hồ sơ cho số này. Tạo hồ sơ bên Gửi tin trước khi lên lịch nhắc.");
      } else if (!result.customer || normalizePhone(result.customer.phone) !== requestedPhone) {
        setFormError("Hồ sơ trả về không khớp số vừa nhập. Vui lòng tìm lại.");
      } else setCustomer(result.customer);
    } catch (caught) {
      setFormError(textError(caught));
    } finally {
      actionInFlight.current = false;
      setBusy(false);
    }
  }

  // An untouched edit keeps the original appointment and dispatch timestamps.
  const savedDays = editing
    ? (Date.parse(editing.visitDate + "T00:00:00Z") - Date.parse(vietnamToday + "T00:00:00Z")) / 86_400_000
    : 0;
  const savedChoice = savedDays === 3 || savedDays === 5 || savedDays === 7
    ? String(savedDays) : savedDays > 0 && savedDays <= 365 ? "custom" : "";
  const activeChoice = choice || savedChoice;
  const customDays = !choice && savedChoice === "custom" ? String(savedDays) : custom;
  const visitDate = choice ? selectedVisitDate : editing?.visitDate ?? "";

  function selectDays(next: DayChoice) {
    setChoice(next);
    setFormError("");
    if (next === "custom" && !choice && editing && savedChoice === "custom") {
      setCustom(String(savedDays));
      setSelectedVisitDate(editing.visitDate);
    } else {
      setSelectedVisitDate(offsetDate(next === "custom" ? custom : next));
    }
  }

  function enterCustomDays(value: string) {
    setChoice("custom");
    setCustom(value);
    setSelectedVisitDate(offsetDate(value));
    setFormError("");
  }

  const timing = visitDate ? calculateReminder(visitDate, now) : null;
  const unchanged = Boolean(editing && editing.visitDate === visitDate);

  function openPreview() {
    if (!customer || !visitDate || unchanged || busy) return;
    const current = new Date();
    const result = calculateReminder(visitDate, current);
    if (!result.ok) {
      setFormError(result.message);
      setNow(current);
      return;
    }
    setPreviewDate(result.visitDate);
    setPreviewSendAt(result.sendAt);
    go("preview");
  }

  async function save() {
    if (!customer || !previewDate || actionInFlight.current) return;
    const recalculated = calculateReminder(previewDate, new Date());
    if (!recalculated.ok || recalculated.sendAt !== previewSendAt) {
      go("form");
      setNow(new Date());
      setFormError(recalculated.ok ? "Giờ dự kiến đã thay đổi. Kiểm tra lại trước khi lưu." : recalculated.message);
      return;
    }
    actionInFlight.current = true;
    setBusy(true);
    setFormError("");
    try {
      if (editing) {
        await post("/api/reminders/" + encodeURIComponent(editing.id) + "/edit", {
          pin, visitDate: previewDate, expectedSendAt: previewSendAt, version: editing.version,
        });
      } else {
        await post("/api/reminders/create", { pin, phone: customer.phone, visitDate: previewDate, expectedSendAt: previewSendAt });
      }
      setInfo(editing ? "Đã cập nhật lịch nhắc. Tin chưa được gửi." : "Đã lưu lịch nhắc. Tin chưa được gửi.");
      setPendingDate("");
      setView("pending");
      setQuery("");
      setRefresh((value) => value + 1);
      go("list");
    } catch (caught) {
      if ((caught as ApiError).reason === "STALE") {
        setInfo("Lịch nhắc đã đổi trạng thái. Vui lòng mở lại để kiểm tra.");
        setRefresh((value) => value + 1);
        go("list");
      } else if ((caught as ApiError).reason === "SCHEDULE_CHANGED") {
        go("form");
        setNow(new Date());
        setFormError("Giờ dự kiến đã thay đổi. Kiểm tra lại trước khi lưu.");
      } else setFormError(textError(caught));
    } finally {
      actionInFlight.current = false;
      setBusy(false);
    }
  }

  function canEdit(item: Reminder) {
    return item.status === "pending" && Date.parse(item.sendAt) > now.getTime();
  }

  async function confirmCancel() {
    if (!cancelItem || actionInFlight.current) return;
    actionInFlight.current = true;
    setBusy(true);
    setCancelError("");
    try {
      await post("/api/reminders/" + encodeURIComponent(cancelItem.id) + "/cancel", { pin, version: cancelItem.version });
      setInfo("Đã hủy tin nhắc cho " + cancelItem.customerName + ".");
      cancelDialog.current?.close();
      setRefresh((value) => value + 1);
      setTimeout(() => search.current?.focus(), 0);
    } catch (caught) {
      setCancelError(textError(caught));
      if ((caught as ApiError).reason === "STALE") setRefresh((value) => value + 1);
    } finally {
      actionInFlight.current = false;
      setBusy(false);
    }
  }

  const exceptions = list?.exceptions?.filter((item) => EXCEPTION_STATUS.has(item.status) || Boolean(item.errorMessage)) ?? [];
  const listRows = (list?.items ?? []).filter((item) => view !== "pending" || !confirmedSent.has(item.id));
  const morning = view === "pending" ? list?.morningQueue : undefined;
  const morningStop = morning?.reason && Object.hasOwn(MORNING_STOP_LABELS, morning.reason)
    ? MORNING_STOP_LABELS[morning.reason] : null;
  const showMorningWarning = morning && Boolean(
    morning.legacyPending || morning.pastPending || (morning.afterWindow && morning.dueRemaining) || morningStop
  );

  const pending = view === "pending";
  const listHeading = pending ? "Chờ gửi" : isToday ? "Đã gửi hôm nay" : "Đã gửi ngày " + dateText(selectedHistory);
  const listLabel = pending ? "Danh sách chờ gửi" : isToday ? "Danh sách đã gửi hôm nay" : "Danh sách đã gửi ngày " + dateText(selectedHistory);
  const timeHeading = pending ? "Giờ dự kiến gửi" : "Giờ đã gửi";
  const emptyText = listError ? "Bấm Làm mới để thử lại." : loadingList ? "Đang tải…" : pending
    ? (query.trim() || pendingDate ? "Không tìm thấy lịch chờ gửi phù hợp." : "Chưa có lịch chờ gửi.")
    : (isToday ? "Chưa có tin đã gửi hôm nay." : "Chưa có tin đã gửi ngày " + dateText(selectedHistory) + ".");

  function pendingActions(item: Reminder) {
    if (item.status !== "pending") return <span className="text-xs text-muted-foreground">Đã đến giờ gửi</span>;
    return (
      <div className="inline-flex flex-wrap gap-1.5">
        <Button type="button" size="xs" variant="outline" disabled={!canEdit(item)} aria-label={"Sửa lịch nhắc " + item.customerName} onClick={() => startEdit(item)}><Pencil className="size-4" aria-hidden="true" /> Sửa</Button>
        <Button type="button" size="xs" variant="destructive" aria-label={"Hủy nhắc " + item.customerName}
          onClick={() => { setCancelError(""); setCancelItem(item); }}><Trash2 className="size-4" aria-hidden="true" /> Hủy nhắc</Button>
        {item.visitDate > vietnamToday ? <Button type="button" size="xs" disabled={busy}
          aria-label={"Gửi ngay cho " + item.customerName}
          onClick={() => { setInfo(""); setSendNotice(null); setSendItem(item); }}>Gửi ngay</Button> : null}
      </div>
    );
  }

  if (screen === "list") return (
    <main className="space-y-4 px-4 pb-8 lg:px-0" aria-labelledby="reminder-heading">
      <div>
        <h1 id="reminder-heading" className="text-xl font-bold">Nhắc lịch</h1>
        <p className="mt-1 text-sm text-muted-foreground">Quản lý tin nhắc tái khám qua Zalo.</p>
      </div>
      <div className="flex w-fit max-w-full flex-wrap items-center gap-x-3 gap-y-2" aria-label="Thanh công cụ nhắc lịch" role="group">
        <div role="group" aria-label="Lọc lịch nhắc"
          className={SECONDARY_TAB_GROUP}>
          {([["today", isToday ? "Đã gửi hôm nay" : "Đã gửi"], ["pending", "Chờ gửi"]] as const).map(([value, label]) => (
            <Button key={value} type="button" variant="ghost" size="sm" aria-pressed={view === value}
              className={SECONDARY_TAB}
              onClick={() => { setView(value); setInfo(""); setSendNotice(null); }}>{label}</Button>
          ))}
        </div>
        <Button type="button" size="sm"
          className="ml-auto shrink-0 gap-1.5 rounded-full px-2 text-control-emphasis font-bold sm:px-3"
          onClick={() => startEdit()}><Plus className="size-4 stroke-[2.5]" aria-hidden="true" /> Tạo lịch nhắc</Button>
      </div>
      {view === "pending" ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-end gap-2">
            <div className="relative w-full sm:max-w-[365px]">
              <Search className="pointer-events-none absolute top-3 left-3 size-4 text-muted-foreground" aria-hidden="true" />
              <Input ref={search} type="search" aria-label="Tìm lịch chờ gửi" placeholder="Tên, số điện thoại hoặc mã khách"
                maxLength={60} className="h-10 bg-card pl-9 text-sm" value={query} onChange={(e) => setQuery(e.target.value)} />
            </div>
            <label className="space-y-1">
              <span className="block text-xs font-semibold text-secondary-foreground">Lọc theo ngày gửi</span>
              <VietnameseDateInput label="Ngày gửi dự kiến" className="w-44" min="2000-01-01" max="2099-12-31"
                placeholder="Tất cả ngày" value={pendingDate} onChange={setPendingDate} />
            </label>
            {pendingDate ? <Button type="button" size="sm" variant="secondary" className="border border-border bg-card"
              onClick={() => setPendingDate("")}>Tất cả ngày</Button> : null}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="flex flex-wrap items-end gap-2">
            <label className="space-y-1">
              <span className="block text-xs font-semibold text-secondary-foreground">Lọc theo ngày gửi</span>
              <VietnameseDateInput label="Ngày đã gửi" className="w-44" min="2000-01-01"
                value={selectedHistory} max={vietnamToday} onChange={(next) => {
                  if (next && next <= vietnamToday) setHistoryDate(next === vietnamToday ? null : next);
                }} />
            </label>
            <Button type="button" size="sm" variant="secondary" className="border border-border bg-card"
              disabled={isToday} onClick={() => setHistoryDate(null)}>Hôm nay</Button>
          </div>
        </div>
      )}
      {info ? <p role="status" className="rounded-xl bg-success-surface px-3 py-2 text-sm text-success-ink">{info}</p> : null}
      {sendNotice ? <p role={sendNotice.state === "accepted" ? "status" : "alert"}
        className={"rounded-xl px-3 py-2 text-sm " + (sendNotice.state === "accepted" ? "bg-success-surface text-success-ink" : "bg-warning-surface text-warning-ink")}>{sendNotice.message}</p> : null}
      {showMorningWarning ? <div role="status" className="space-y-1 rounded-xl border border-warning-ink/20 bg-warning-surface px-3 py-2 text-sm text-warning-ink">
        {morning.legacyPending ? <p>{morning.legacyPending} lịch 20:00 cũ còn chờ; không tự đổi giờ hoặc gửi.</p> : null}
        {morning.pastPending ? <p>{morning.pastPending} lịch trước khung sáng nay còn chờ, gồm cả lịch cũ nếu có. Không gửi bù.</p> : null}
        {morning.afterWindow && morning.dueRemaining ? <p>Đã qua khung sáng. {morning.dueRemaining} tin chưa được gửi; cần rà soát.</p> : null}
        {morningStop ? <p>{morningStop}</p> : null}
      </div> : null}
      <MessageListCard headingId="reminder-list-title" title={listHeading}
        subtitle={pending ? "Sắp theo giờ gửi · Giờ Việt Nam" : dateText(selectedHistory) + " · Giờ gửi thực tế tại Việt Nam"}
        checkedAt={checkedAt} loading={loadingList} error={listError} refreshLabel="lịch nhắc"
        onRefresh={() => {
          deliveryRefreshRequested.current = !pending;
          setRefresh((v) => v + 1);
        }}>
        <div className="border-t md:hidden" aria-busy={loadingList}>
          {listRows.length ? <ul className={MESSAGE_LIST.body} aria-label={listLabel}>
            {listRows.map((item) => <li key={item.id} className={MESSAGE_LIST.entry}>
              <div className="flex items-start justify-between gap-2">
                <p className="min-w-0 wrap-anywhere text-sm font-semibold">{item.customerName}</p>
                <div className="max-w-[56%] text-right"><ReminderStatus item={item} pending={pending} /></div>
              </div>
              <p className="text-xs tabular-nums text-muted-foreground">{displayPhone(item.phone)} · {item.customerCode}</p>
              <dl className="grid grid-cols-2 gap-x-2 py-1 text-xs">
                <div className="space-y-0.5">
                  <dt className="text-muted-foreground">{timeHeading}</dt>
                  <dd><ReminderTime stamp={pending ? item.sendAt : item.sentAt} /></dd>
                </div>
                <div className="space-y-0.5">
                  <dt className="text-muted-foreground">Lịch tái khám</dt>
                  <dd className="tabular-nums">{dateText(item.visitDate)}</dd>
                </div>
              </dl>
              {pending ? <div className="pt-1">{pendingActions(item)}</div> : null}
            </li>)}
          </ul> : <p className={MESSAGE_LIST.empty + " px-4 text-sm"} role="status">{emptyText}</p>}
        </div>
        <div className={MESSAGE_LIST.region + " hidden md:block"} role="region" aria-labelledby="reminder-list-title"
          aria-busy={loadingList} tabIndex={0}>
          <table className={MESSAGE_LIST.table} aria-label={listLabel}>
            <thead className={MESSAGE_LIST.head}>
              <tr>
                <th scope="col" className={MESSAGE_LIST.headerCell + " xl:px-4"}>Khách hàng</th>
                <th scope="col" className={MESSAGE_LIST.headerCell}>{timeHeading}</th>
                <th scope="col" className={MESSAGE_LIST.headerCell}>Lịch tái khám</th>
                <th scope="col" className={MESSAGE_LIST.headerCell}>Trạng thái gửi</th>
                {pending ? <th scope="col" className={MESSAGE_LIST.headerCell + " text-right xl:px-4"}>Thao tác</th> : null}
              </tr>
            </thead>
            <tbody className={MESSAGE_LIST.body}>
              {listRows.map((item) => <tr key={item.id} className={MESSAGE_LIST.row}>
                <th scope="row" className={MESSAGE_LIST.cell + " min-w-24 text-left font-medium xl:px-4"}>
                  <span className="block wrap-anywhere">{item.customerName}</span>
                  <span className="mt-0.5 block tabular-nums text-[11px] font-normal text-muted-foreground">{displayPhone(item.phone)} · {item.customerCode}</span>
                </th>
                <td className={MESSAGE_LIST.cell + " whitespace-nowrap"}><ReminderTime stamp={pending ? item.sendAt : item.sentAt} /></td>
                <td className={MESSAGE_LIST.cell + " whitespace-nowrap tabular-nums"}>{dateText(item.visitDate)}</td>
                <td className={MESSAGE_LIST.cell}><ReminderStatus item={item} pending={pending} /></td>
                {pending ? <td className={MESSAGE_LIST.cell + " text-right xl:px-4"}>{pendingActions(item)}</td> : null}
              </tr>)}
              {!listRows.length ? <tr><td colSpan={pending ? 5 : 4}
                className={MESSAGE_LIST.empty + " px-3"} role="status">{emptyText}</td></tr> : null}
            </tbody>
          </table>
        </div>
      </MessageListCard>
      {list?.hasMore ? <p className="text-xs text-muted-foreground">
        {view === "pending" ? "Danh sách giới hạn. Tìm theo tên, số điện thoại hoặc mã khách để lọc." : "Đang hiển thị các tin gửi gần nhất hôm nay."}
      </p> : null}
      {view === "today" && isToday && exceptions.length ? (
        <details className="overflow-hidden rounded-xl border border-border bg-card text-sm shadow-sm">
          <summary className="cursor-pointer px-3 py-3 font-semibold">Tin cần kiểm tra ({exceptions.length})</summary>
          <ul className={MESSAGE_LIST.body + " border-t"}>
            {exceptions.map((item) => <li key={item.id} className={MESSAGE_LIST.entry}>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-semibold">{item.customerName} · {item.customerCode}</span>
                <span className="tabular-nums text-muted-foreground">{dateText(item.visitDate)}</span>
                <MessageStatusBadge status={EXCEPTION_STATUS.has(item.status) ? statusInfo(item.status) :
                  { label: "Cần đối soát phí", chip: MESSAGE_STATUS.pending.chip }} error={item.errorMessage} />
              </div>
            </li>)}
          </ul>
          <p className="border-t px-4 py-2.5 text-xs text-muted-foreground">Không tự gửi lại tin chưa rõ kết quả. Kiểm tra trạng thái trong Zalo trước.</p>
        </details>
      ) : null}
      {sendItem ? <ReminderSendNowDialog key={sendItem.id + ":" + sendItem.version} id={sendItem.id} version={sendItem.version}
        pin={pin} onLogout={logout} onClose={() => setSendItem(null)}
        onOutcome={(result) => {
          // Only a persisted provider acknowledgement for this exact reminder wins over a stale queue response.
          if (result.state === "accepted") {
            const id = sendItem.id;
            setConfirmedSent((items) => new Set([...items, id].slice(-200)));
          }
          setSendItem(null);
          setSendNotice(result);
          setRefresh((v) => v + 1);
        }} /> : null}
      <dialog ref={cancelDialog} aria-labelledby="cancel-reminder-title" aria-describedby="cancel-reminder-detail"
        className="m-auto w-[min(27rem,calc(100%_-_2rem))] rounded-2xl border border-border bg-card p-5 shadow-2xl backdrop:bg-black/30"
        onClose={() => setCancelItem(null)} onCancel={(event) => { if (busy) event.preventDefault(); }}>
        <h2 id="cancel-reminder-title" className="text-lg font-bold">Hủy lịch nhắc?</h2>
        <p id="cancel-reminder-detail" className="mt-2 text-sm leading-6 text-secondary-foreground">
          Tin nhắc của <strong>{cancelItem?.customerName}</strong> cho ngày <strong>{dateText(cancelItem?.visitDate ?? "")}</strong> sẽ không được gửi. Không xóa hồ sơ khách hay đổi lịch hẹn thực tế.
        </p>
        {cancelError ? <p role="alert" className="mt-2 text-sm text-danger-ink">{cancelError}</p> : null}
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" size="sm" variant="secondary" autoFocus disabled={busy} onClick={() => cancelDialog.current?.close()}>Giữ lịch</Button>
          <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={confirmCancel}>{busy ? "Đang hủy…" : "Hủy lịch nhắc"}</Button>
        </div>
      </dialog>
    </main>
  );

  return (
    <main className="mx-auto max-w-[550px] space-y-3 px-4 pb-8" aria-labelledby="reminder-compose-heading">
      <div className="flex items-center justify-between gap-2">
        <Button type="button" size="sm" variant="ghost" disabled={busy} className="border border-border bg-card"
          onClick={() => go(screen === "preview" ? "form" : "list")}>
          <ChevronLeft className="size-4" aria-hidden="true" /> {screen === "preview" ? "Sửa nội dung" : "Nhắc lịch"}
        </Button>
        <h1 id="reminder-compose-heading" className="text-lg font-bold">{screen === "preview" ? "Xem trước tin" : editing ? "Sửa lịch nhắc" : "Tạo lịch nhắc"}</h1>
      </div>
      {formError ? <p role="alert" className="rounded-xl bg-danger-surface px-3 py-2 text-sm text-danger-ink">{formError}</p> : null}
      {screen === "form" ? (
        <>
          <section aria-label="Khách hàng" className="space-y-2">
            {customer ? (
              <>
                <CustomerCard customer={customer} note="Hồ sơ đã có." sticky={false} />
                {!editing ? <button type="button" className="text-xs font-semibold text-brand-ink underline"
                  onClick={changeCustomer}>Đổi khách</button> : null}
              </>
            ) : !editing ? (
              <Card className="space-y-2 border-border p-4">
                <h2 className="text-sm font-semibold">Khách hàng</h2>
                <p className="text-xs text-muted-foreground">Tìm đúng hồ sơ trước khi chọn ngày gửi.</p>
                <form className="flex items-center gap-2" onSubmit={findCustomer}>
                  <Input ref={lookupInput} aria-label="Số điện thoại khách" inputMode="tel" name="phone" type="tel" maxLength={22} placeholder="Nhập SĐT khách"
                    value={lookupPhone} disabled={busy} onChange={(e) => {
                      clearCustomerSelection();
                      setLookupPhone(e.target.value);
                      setFormError("");
                    }} className="h-10 min-w-0" />
                  <Button size="sm" variant="secondary" disabled={busy}><Search className="size-4" aria-hidden="true" /> {busy ? "Đang tìm…" : "Tìm khách"}</Button>
                </form>
              </Card>
            ) : null}
          </section>
          {customer ? <div className="space-y-3" aria-label="Chi tiết lịch nhắc">
            <Card className="space-y-3 border-border p-4">
              <fieldset className="space-y-2 border-t border-border">
                <legend className="pt-0 text-sm font-semibold">Tái khám sau bao nhiêu ngày?</legend>
                <div className="flex flex-wrap gap-1.5">
                  {([["3", "3 ngày"], ["5", "5 ngày"], ["7", "7 ngày"], ["custom", "Nhập số ngày"]] as const).map(([value, label]) =>
                    <Button key={value} type="button" size="sm" variant="ghost" aria-pressed={activeChoice === value}
                      className="h-8 border border-border bg-card px-2.5 aria-pressed:border-brand-border aria-pressed:bg-brand-soft aria-pressed:text-brand-ink"
                      onClick={() => selectDays(value)}>{label}</Button>
                  )}
                </div>
                {activeChoice === "custom" ? <Input type="number" aria-label="Số ngày tái khám" min={1} max={365} placeholder="1–365 ngày" value={customDays}
                  className="h-9" autoFocus={choice === "custom"} onChange={(e) => enterCustomDays(e.target.value)} /> : null}
              </fieldset>
              <dl className="grid grid-cols-2 overflow-hidden rounded-xl border border-border text-sm" aria-live="polite">
                <div className="space-y-1 bg-secondary/50 px-2.5 py-2">
                  <dt className="text-xs font-medium text-muted-foreground">Ngày tái khám</dt><dd className="font-semibold">{timing?.ok ? formatReminderNoticeDate(visitDate) : visitDate ? dateText(visitDate) : "Chưa chọn"}</dd>
                </div>
                <div className="space-y-1 border-l border-border bg-brand-soft px-2.5 py-2">
                  <dt className="flex flex-wrap justify-between gap-x-1 text-xs font-medium text-brand-ink">
                    <span>Zalo dự kiến gửi</span>{timing?.ok && !unchanged ? <span>Trước {timing.leadDays} ngày</span> : null}
                  </dt>
                  <dd className="font-semibold text-brand-ink">{unchanged && editing ? sendText(editing.sendAt) : timing?.ok ? sendText(timing.sendAt) : "—"}</dd>
                </div>
              </dl>
              {!unchanged && timing && !timing.ok ? <p role="status" className="text-xs font-medium text-danger-ink">{timing.message}</p> : null}
              {choice === "custom" && custom && !visitDate ? <p role="status" className="text-xs text-danger-ink">Nhập số ngày từ 1 đến 365.</p> : null}
              {unchanged ? <p className="text-xs text-muted-foreground">Đổi số ngày nếu cần cập nhật lịch nhắc.</p> : null}
            </Card>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5">
              <p className="text-xs text-muted-foreground">Kiểm tra nội dung tin ở bước tiếp theo.</p>
              <Button type="button" size="sm" disabled={!timing?.ok || unchanged || busy} onClick={openPreview}>OK, xem trước</Button>
            </div>
          </div> : null}
        </>
      ) : customer ? (
        <>
          <div className="mx-auto flex w-full max-w-[340px] flex-wrap items-center justify-between gap-1.5 rounded-xl border border-brand-border bg-brand-soft px-3 py-2 text-sm text-brand-ink">
            <span className="inline-flex items-center gap-1"><Clock3 className="size-4" aria-hidden="true" /> Zalo dự kiến gửi</span><strong>{sendText(previewSendAt)}</strong>
          </div>
          <ReminderMessagePreview className="mx-auto" customerName={customer.name} customerCode={customer.customerCode}
            noticeDate={formatReminderNoticeDate(previewDate)} />
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5">
            <p className="text-xs text-muted-foreground">Chỉ lưu lịch nhắc, không gửi tin ngay.</p>
            <Button type="button" size="sm" disabled={busy} onClick={save}>{busy ? "Đang lưu…" : editing ? "Lưu thay đổi" : "Lưu lịch nhắc"}</Button>
          </div>
        </>
      ) : null}
    </main>
  );
}

