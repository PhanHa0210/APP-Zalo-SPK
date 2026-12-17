"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { BookOpen, CalendarDays, Check, ChevronLeft, ChevronRight, ClipboardCheck, FlaskConical, ListChecks, Search, Send, X } from "lucide-react";
import { post, type ApiError } from "@/components/api";
import { ClinicHeader } from "@/components/clinic-header";
import { DailyMessageList } from "@/components/daily-messages";
import { CustomerCard, type Customer } from "@/components/customer-card";
import { MessagePreview, ReminderMessagePreview } from "@/components/message-preview";
import { ReminderFlow } from "@/components/reminder-flow";
import { MESSAGE_STATUS, type MessageState } from "@/components/message-status";
import { useSession } from "@/components/pin-gate";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { todayInputValue, toNoticeDate } from "@/lib/date";
import { REMINDER_TEMPLATE_ID } from "@/lib/reminder-date";
import { canAffordMessage, formatVnd, isLowBalance, MESSAGE_PRICE_VND } from "@/lib/money";
import { displayPhone, normalizePhone } from "@/lib/phone";
import { getTemplate, GUIDANCE_CONSULTATION_TYPE, GUIDANCE_PENDING_MESSAGE, GUIDANCE_TEMPLATE_ID, GUIDANCE_TOPICS, isConsultationSendLocked, isGuidanceSendLocked, isLabTemplate, isRulesLabTemplate, LAB_CONSULTATION_TYPE, LAB_LINE_LIMIT, LAB_TESTS, emptyLabLines, labPendingMessage, labTemplateId, normalizeLabLines, orderedLabTests, PLAIN_LAB_TEMPLATE_ID, sendableTemplates, type LabTestKey, type TemplateId } from "@/lib/templates";

const DESKTOP_QUERY = "(min-width: 64rem)";
const SEND_NOTIFICATION_MS = 4000;
const PRIMARY_MENU_BUTTON =
  "h-11 min-w-28 gap-2 rounded-xl border border-transparent bg-white px-3.5 text-[0.9375rem] font-semibold text-[#51444c] " +
  "hover:bg-[#fff5f8] focus-visible:ring-[#994165] focus-visible:ring-offset-2 " +
  "aria-[current=page]:border-[#f16891] aria-[current=page]:bg-[#fdebf2] aria-[current=page]:font-bold " +
  "aria-[current=page]:text-[#241b21] aria-[current=page]:hover:bg-[#fce2ec]";

type Area = "home" | "send" | "lookup" | "daily";
type Step = "phone" | "customer" | "template" | "details" | "confirm";

type SendResult = {
  msgId: string;
  customer: Customer;
  balanceVnd: number | null;
};

type HistoryItem = {
  id: string;
  templateId: string;
  templateTitle: string;
  sentAt: string | null;
  sentDate?: string | null;
  sentTime?: string | null;
  msgId: string | null;
  state: MessageState;
  statusLabel: string;
  deliveryAt: string | null;
  errorMessage: string | null;
  canPreview: boolean;
  preview: {
    customerName: string;
    customerCode: string;
    noticeDate: string;
    consultationType?: string;
    guidanceTopic?: string;
    labLines?: string[];
    reminder?: true;
  } | null;
};

export function SendFlow() {
  const { pin, logout } = useSession();
  const [desktop, setDesktop] = useState(false);
  const [mode, setMode] = useState<"send" | "reminders">("send");
  const [reminderCustomer, setReminderCustomer] = useState<Customer | null>(null);
  const [reminderComposing, setReminderComposing] = useState(false);
  const reminders = mode === "reminders";
  const [area, setArea] = useState<Area>("home");
  const [step, setStep] = useState<Step>("phone");
  const [templateId, setTemplateId] = useState<TemplateId | null>(null);
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [balance, setBalance] = useState<number | null | undefined>(undefined);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [existed, setExisted] = useState(false);
  const [noticeDate, setNoticeDate] = useState("");
  const [guidanceTopic, setGuidanceTopic] = useState("");
  const [customGuidanceTopic, setCustomGuidanceTopic] = useState("");
  const [customGuidanceOpen, setCustomGuidanceOpen] = useState(false);
  const [labKeys, setLabKeys] = useState<LabTestKey[]>([]);
  const [plainLab, setPlainLab] = useState(false);
  const [customLines, setCustomLines] = useState<string[]>(emptyLabLines);
  const [customOpen, setCustomOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [sendNotification, setSendNotification] = useState<{ msgId: string; customer: Customer } | null>(null);
  const [recentRecipient, setRecentRecipient] = useState<Customer | null>(null);
  const [sendRevision, setSendRevision] = useState(0);
  const [noZaloPhone, setNoZaloPhone] = useState("");

  const selected = templateId ? getTemplate(templateId) : null;
  const template = selected;
  const guidance = selected?.id === GUIDANCE_TEMPLATE_ID;
  const guidanceValue = (customGuidanceTopic.trim() || guidanceTopic).replace(/\s+/g, " ").trim();
  const usingCustomGuidance = customGuidanceTopic.trim().length > 0;
  const lab = selected ? isLabTemplate(selected.id) : false;
  const combined = selected ? isRulesLabTemplate(selected.id) : false;
  const pendingGuidanceMessage = selected && isGuidanceSendLocked(selected.id) ? GUIDANCE_PENDING_MESSAGE : "";
  const typedLines = normalizeLabLines(customLines);
  const usingCustom = typedLines.length > 0;
  const labLines = usingCustom ? typedLines : orderedLabTests(labKeys).map((item) => item.line);
  const pendingLabMessage = lab && labLines.length > 0 && !labTemplateId(labLines.length, combined)
    ? labPendingMessage(labLines.length)
    : "";

  useEffect(() => {
    const media = window.matchMedia(DESKTOP_QUERY);
    const update = () => {
      setDesktop(media.matches);
      if (media.matches) setArea("send");
    };
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!sendNotification) return;
    const timer = window.setTimeout(() => setSendNotification(null), SEND_NOTIFICATION_MS);
    return () => window.clearTimeout(timer);
  }, [sendNotification]);

  useEffect(() => {
    setNoticeDate(todayInputValue());
  }, []);

  useEffect(() => {
    let ignore = false;
    post<{ balanceVnd: number | null }>("/api/balance", { pin })
      .then((payload) => {
        if (!ignore) setBalance(payload.balanceVnd);
      })
      .catch((caught: ApiError) => {
        if (!ignore && caught.code === "PIN") logout();
      });
    return () => {
      ignore = true;
    };
  }, [pin, logout]);

  useEffect(() => {
    if (!noZaloPhone) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setNoZaloPhone("");
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [noZaloPhone]);

  function fail(caught: unknown) {
    const reason = caught as ApiError;
    if (reason.code === "PIN") logout();
    if (reason.code === "NO_ZALO") {
      setError("");
      setNoZaloPhone(customer?.phone || phone);
      return;
    }
    setError(reason.message || "Có lỗi. Thử lại.");
  }

  function clearCustom() {
    setCustomLines(emptyLabLines());
    setCustomOpen(false);
  }

  function clearGuidance() {
    setGuidanceTopic("");
    setCustomGuidanceTopic("");
    setCustomGuidanceOpen(false);
  }

  function goHome() {
    setArea("home");
    resetSendForm();
    setRecentRecipient(null);
    setNoZaloPhone("");
  }

  function openSend() {
    goHome();
    setArea("send");
  }

  function openReminders(prefilled: Customer | null = null) {
    if (reminders && !prefilled) return;
    setReminderCustomer(prefilled);
    setReminderComposing(Boolean(prefilled));
    setMode("reminders");
  }

  async function lookup(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (!normalizePhone(phone)) {
      setError("Số điện thoại Việt Nam chưa đúng");
      return;
    }
    setLoading(true);
    try {
      const payload = await post<{
        found: boolean;
        phone: string;
        customer?: Customer;
      }>("/api/customers/lookup", { pin, phone });
      setTemplateId(null);
      clearGuidance();
      setLabKeys([]);
      setPlainLab(false);
      clearCustom();
      if (payload.found && payload.customer) {
        setCustomer(payload.customer);
        setExisted(true);
        setStep("template");
      } else {
        setCustomer(null);
        setExisted(false);
        setName("");
        setStep("customer");
      }
    } catch (caught) {
      fail(caught);
    } finally {
      setLoading(false);
    }
  }

  async function saveCustomer(event: FormEvent) {
    event.preventDefault();
    setError("");
    const trimmed = name.replace(/\s+/g, " ").trim();
    if (trimmed.length < 1 || trimmed.length > 30) {
      setError("Tên khách từ 1 đến 30 ký tự");
      return;
    }
    setLoading(true);
    try {
      const payload = await post<{ existed: boolean; customer: Customer }>("/api/customers", {
        pin,
        phone,
        name: trimmed,
      });
      setCustomer(payload.customer);
      setExisted(payload.existed);
      setStep("template");
    } catch (caught) {
      fail(caught);
    } finally {
      setLoading(false);
    }
  }

  function openConfirm(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (!toNoticeDate(noticeDate)) {
      setError("Chọn ngày");
      return;
    }
    if (guidance && (!guidanceValue || guidanceValue.length > 30)) {
      setError("Chọn hoặc nhập nội dung hướng dẫn từ 1 đến 30 ký tự");
      return;
    }
    if (lab && !plainLab && labLines.length === 0) {
      setError(combined ? "Chọn ít nhất một xét nghiệm hoặc nhập XN khác" : "Chọn ít nhất một xét nghiệm, nhập XN khác, hoặc bấm Đã tích XN");
      return;
    }
    if (selected && isConsultationSendLocked(selected.id)) {
      setError("Mẫu xác nhận tư vấn xét nghiệm đang tạm khóa.");
      return;
    }
    setStep("confirm");
  }

  async function send() {
    if (!template || !customer) return;
    if (pendingGuidanceMessage) {
      setError(pendingGuidanceMessage);
      return;
    }
    if (isConsultationSendLocked(template.id) || (selected && isConsultationSendLocked(selected.id))) {
      setError("Mẫu xác nhận tư vấn xét nghiệm đang tạm khóa.");
      return;
    }
    if (pendingLabMessage) {
      setError(pendingLabMessage);
      return;
    }
    if (!canAffordMessage(balance)) {
      setError("Số dư không đủ một tin. Báo nạp tiền.");
      return;
    }
    setError("");
    setLoading(true);
    try {
      const payload = await post<SendResult>("/api/send", {
        pin,
        phone,
        templateId: template.id,
        noticeDate: toNoticeDate(noticeDate),
        labTests:
          lab && !plainLab && !usingCustom
            ? orderedLabTests(labKeys).map((item) => item.key)
            : undefined,
        customLines: lab && !plainLab && usingCustom ? typedLines : undefined,
        plainLab: lab ? plainLab : undefined,
        guidanceTopic: guidance ? guidanceValue : undefined,
      });
      if (typeof payload.balanceVnd === "number") setBalance(payload.balanceVnd);
      setRecentRecipient(payload.customer);
      setSendNotification({ msgId: payload.msgId, customer: payload.customer });
      resetSendForm();
    } catch (caught) {
      fail(caught);
    } finally {
      setLoading(false);
      setSendRevision((value) => value + 1);
    }
  }

  function resetSendForm() {
    clearGuidance();
    setPhone("");
    setName("");
    setCustomer(null);
    setLabKeys([]);
    setPlainLab(false);
    clearCustom();
    setNoticeDate(todayInputValue());
    setError("");
    setTemplateId(null);
    setExisted(false);
    setStep("phone");
  }

  function chooseAnotherTemplate(recipient: Customer) {
    setPhone(recipient.phone);
    setCustomer(recipient);
    setExisted(true);
    setError("");
    setTemplateId(null);
    clearGuidance();
    setLabKeys([]);
    setPlainLab(false);
    clearCustom();
    setStep("template");
  }

  function syncCustomer(updated: Customer) {
    setCustomer((current) => current?.phone === updated.phone ? updated : current);
    setRecentRecipient((current) => current?.phone === updated.phone ? updated : current);
  }

  const previewValues = {
    customerName: customer?.name ?? "",
    customerCode: customer?.customerCode ?? "",
    noticeDate: toNoticeDate(noticeDate),
    consultationType: guidance ? GUIDANCE_CONSULTATION_TYPE : lab ? LAB_CONSULTATION_TYPE : "",
    guidanceTopic: guidance ? guidanceValue : undefined,
    labLines: lab && !plainLab ? labLines : undefined,
  };

  const workflow = (
    <main
      className={`mx-auto w-full max-w-[430px] px-4 lg:col-start-2 lg:row-start-2 ${
        typeof balance === "number"
          ? "pb-[calc(6.25rem+env(safe-area-inset-bottom))] lg:pb-8"
          : "pb-[max(2rem,env(safe-area-inset-bottom))]"
      }`}
    >
      {area === "send" && (!desktop || step === "details" || step === "confirm") ? <StepBar step={step} /> : null}

      {error ? (
        <p className="mb-3 rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}

      {area === "home" && !desktop ? (
        <section className="space-y-3 lg:hidden">
          <h2 className="text-lg font-semibold">Chọn việc cần làm</h2>
          <button
            type="button"
            className="flex w-full items-center gap-3 rounded-xl border border-black bg-white p-5 text-left shadow-sm touch-manipulation"
            onClick={openSend}
          >
            <span className="min-w-0 flex-1">
              <span className="block text-lg font-bold text-primary">Gửi tin</span>
              <span className="mt-1 block text-sm text-muted-foreground">
                Nhập số khách và gửi mẫu Zalo
              </span>
            </span>
            <ChevronRight className="size-5 shrink-0" />
          </button>
          <button
            type="button"
            className="flex w-full items-center gap-3 rounded-xl border border-black bg-white p-5 text-left shadow-sm touch-manipulation"
            onClick={() => setArea("daily")}
          >
            <span className="min-w-0 flex-1 text-lg font-bold text-primary">Xem các tin trong ngày</span>
            <ChevronRight className="size-5 shrink-0" />
          </button>
          <button
            type="button"
            className="flex w-full items-center gap-3 rounded-xl border border-black bg-white p-5 text-left shadow-sm touch-manipulation"
            onClick={() => setArea("lookup")}
          >
            <span className="min-w-0 flex-1">
              <span className="block text-lg font-bold text-primary">Tra cứu</span>
              <span className="mt-1 block text-sm text-muted-foreground">
                Xem tin đã gửi và tin đã tới máy chưa
              </span>
            </span>
            <ChevronRight className="size-5 shrink-0" />
          </button>
        </section>
      ) : null}

      {area === "send" && step === "phone" ? (
        <form className="space-y-4" onSubmit={lookup}>
          {desktop ? (
            <h2 className="text-lg font-semibold">Gửi tin Zalo</h2>
          ) : <Back label="Tìm khách" to="Trang chủ" onBack={goHome} />}
          <Field label="Số điện thoại" htmlFor="phone">
            <Input
              id="phone"
              inputMode="tel"
              autoComplete="tel"
              placeholder="0912 345 678"
              value={phone}
              disabled={loading}
              autoFocus={desktop}
              onChange={(event) => setPhone(event.target.value)}
            />
          </Field>
          <Button className="w-full" disabled={loading}>
            {loading ? "Đang tìm..." : "Tìm hồ sơ"}
          </Button>
          {recentRecipient && !phone && !loading ? (
            <Button
              type="button"
              variant="secondary"
              className="h-auto w-full flex-col gap-0.5 whitespace-normal py-2.5 text-center text-sm"
              onClick={() => chooseAnotherTemplate(recentRecipient)}
            >
              <span>Gửi tiếp cho {recentRecipient.name}</span>
              <span className="text-xs font-normal text-muted-foreground">{readablePhone(recentRecipient.phone)}</span>
            </Button>
          ) : null}
          {loading ? (
            <div className="lookup-status space-y-2" role="status" aria-live="polite">
              <div className="h-1 overflow-hidden rounded-full bg-primary/15">
                <div className="lookup-bar h-full w-1/3 rounded-full bg-primary/70" />
              </div>
              <p className="text-sm text-muted-foreground">Đang lấy tên từ hồ sơ phòng khám...</p>
            </div>
          ) : null}
        </form>
      ) : null}

      {area === "lookup" && !desktop ? <MessageLookup onBack={goHome} onCustomerUpdated={syncCustomer} /> : null}

      {area === "daily" && !desktop ? (
        <section className="space-y-3">
          <Back to="Trang chủ" onBack={goHome} />
          <DailyMessageList sendRevision={sendRevision} mobile />
        </section>
      ) : null}

      {area === "send" && step === "customer" ? (
        <form className="space-y-4" onSubmit={saveCustomer}>
          <Back
            label="Khách chưa có hồ sơ"
            to="Đổi số"
            onBack={resetSendForm}
          />
          <Card>
            <CardContent className="pt-4 text-sm">
              Số {displayPhone(normalizePhone(phone) ?? phone)} chưa có trong danh sách. Nhập tên để cấp mã KH.
            </CardContent>
          </Card>
          <Field label="Tên khách" htmlFor="name">
            <Input
              id="name"
              maxLength={30}
              placeholder="Nhập tên"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <Button className="w-full" disabled={loading}>
            {loading ? "Đang lưu..." : "Lưu và chọn tin"}
          </Button>
        </form>
      ) : null}

      {area === "send" && step === "template" && customer ? (
        <section className="space-y-3">
          <Back to="Đổi số" onBack={resetSendForm} />
          <CustomerCard
            customer={customer}
            note={existed ? "Hồ sơ đã có." : "Đã lưu hồ sơ và cấp mã KH."}
            onUpdated={setCustomer}
          />
          <Button type="button" size="sm" className="w-full bg-[#c02e64] text-white hover:bg-[#a82354]
            focus-visible:ring-[#994165] focus-visible:ring-offset-2" onClick={() => openReminders(customer)}>
            <CalendarDays className="size-4" aria-hidden="true" /> Nhắc tái khám
          </Button>
          <section aria-labelledby="send-template-heading" className="space-y-2.5">
            <h2 id="send-template-heading" className="px-0.5 pt-1 text-sm font-semibold tracking-wide">
              CHỌN MỤC TIN NHẮN CẦN GỬI
            </h2>
            <ul className="space-y-2">
              {sendableTemplates().map((item) => {
                const locked = isConsultationSendLocked(item.id);
                const combined = isRulesLabTemplate(item.id);
                const Icon = combined ? ListChecks : isLabTemplate(item.id) ? FlaskConical :
                  item.id === GUIDANCE_TEMPLATE_ID ? BookOpen : ClipboardCheck;
                const description = locked ? "Tạm khóa" :
                  isGuidanceSendLocked(item.id) ? "Đang chờ duyệt" : item.purpose;

                return (
                  <li key={item.id}>
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={locked}
                      className="group h-auto min-h-[4.5rem] w-full justify-start gap-3 whitespace-normal border border-border bg-card px-3 py-3 text-left font-normal shadow-sm hover:border-primary/50 hover:bg-primary/5 active:bg-primary/10"
                      onClick={() => {
                        setTemplateId(item.id);
                        clearGuidance();
                        setLabKeys([]);
                        setPlainLab(false);
                        clearCustom();
                        setError("");
                        setStep("details");
                      }}
                    >
                      <span className={`grid size-10 shrink-0 place-items-center rounded-lg ${
                        combined ? "bg-primary/10 text-primary" : "bg-secondary text-secondary-foreground"
                      }`}>
                        <Icon className="size-5" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-base font-semibold leading-snug">{item.title}</span>
                        <span className="mt-0.5 block text-sm leading-snug text-secondary-foreground">{description}</span>
                      </span>
                      {locked ? null : <ChevronRight className="size-4 shrink-0 text-muted-foreground group-hover:text-primary" aria-hidden="true" />}
                    </Button>
                  </li>
                );
              })}
            </ul>
          </section>
        </section>
      ) : null}

      {area === "send" && step === "details" && selected && customer ? (
        <form className="space-y-4" onSubmit={openConfirm}>
          <Back
            label="Nội dung tin"
            to="Đổi mẫu"
            onBack={() => {
              setError("");
              setStep("template");
            }}
          />
          <CustomerCard customer={customer} onUpdated={setCustomer} />
          <Field label={selected.dateLabel} htmlFor="notice-date">
            <Input
              id="notice-date"
              type="date"
              value={noticeDate}
              onChange={(event) => setNoticeDate(event.target.value)}
            />
          </Field>
          {guidance ? (
            <fieldset className="space-y-3">
              <legend className="text-sm font-medium">Chọn nội dung hướng dẫn</legend>
              <div className="grid grid-cols-2 gap-2">
                {GUIDANCE_TOPICS.map((topic) => {
                  const checked = guidanceTopic === topic;
                  return (
                    <button
                      key={topic}
                      type="button"
                      aria-pressed={checked}
                      className={`min-h-12 rounded-xl border px-3 py-2 text-base font-semibold leading-snug touch-manipulation ${
                        checked ? "border-primary bg-primary text-white" : "border-black bg-white"
                      }`}
                      onClick={() => {
                        setGuidanceTopic(topic);
                        setCustomGuidanceTopic("");
                        setCustomGuidanceOpen(false);
                      }}
                    >
                      {topic}
                    </button>
                  );
                })}
              </div>
              <hr className="border-dashed border-black/35" />
              <button
                type="button"
                aria-expanded={customGuidanceOpen}
                aria-controls="custom-guidance-content"
                className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border px-3 py-2 text-base font-semibold leading-snug touch-manipulation ${
                  usingCustomGuidance ? "border-primary bg-primary text-white" : "border-black bg-white"
                }`}
                onClick={() => setCustomGuidanceOpen((open) => !open)}
              >
                Các Hướng dẫn khác
                <ChevronRight className={`size-5 shrink-0 transition-transform ${customGuidanceOpen ? "rotate-90" : ""}`} />
              </button>
              {customGuidanceOpen ? (
                <div id="custom-guidance-content" className="space-y-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <Label htmlFor="custom-guidance-topic">Nội dung hướng dẫn</Label>
                    <span className="text-xs text-muted-foreground">{customGuidanceTopic.length}/30</span>
                  </div>
                  <Input
                    id="custom-guidance-topic"
                    maxLength={30}
                    value={customGuidanceTopic}
                    placeholder="Nhập nội dung hướng dẫn"
                    onChange={(event) => {
                      setGuidanceTopic("");
                      setCustomGuidanceTopic(event.target.value.slice(0, 30));
                    }}
                  />
                </div>
              ) : null}
              {pendingGuidanceMessage ? (
                <p className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
                  {pendingGuidanceMessage}
                </p>
              ) : null}
            </fieldset>
          ) : null}
          {lab ? (
            <fieldset className="space-y-3">
              <legend className="text-sm font-medium">Mỗi xét nghiệm một dòng</legend>
              <div className="grid grid-cols-2 gap-2">
                {LAB_TESTS.map((item) => {
                  const checked = labKeys.includes(item.key);
                  return (
                    <button
                      key={item.key}
                      type="button"
                      aria-pressed={checked}
                      className={`min-h-12 rounded-xl border px-3 py-2 text-base font-semibold leading-snug touch-manipulation ${
                        checked ? "border-primary bg-primary text-white" : "border-black bg-white"
                      }`}
                      onClick={() => {
                        setPlainLab(false);
                        clearCustom();
                        setLabKeys((current) =>
                          current.includes(item.key)
                            ? current.filter((key) => key !== item.key)
                            : [...current, item.key],
                        );
                      }}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
              {usingCustom || plainLab ? null : labLines.length > 0 ? (
                <div className="text-sm text-muted-foreground">
                  {labLines.map((line, index) => (
                    <p key={line}>
                      Xét nghiệm {index + 1}: <span className="font-semibold text-foreground">{line}</span>
                    </p>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">Tích một hoặc nhiều loại. Mỗi loại một dòng trong tin.</p>
              )}
              {!combined ? (
                <div className={`space-y-2 rounded-2xl border-2 px-3 py-3 ${plainLab ? "border-primary bg-primary/15" : "border-primary bg-[#fff1f5]"}`}>
                  <p className="text-center text-sm font-semibold leading-5 text-foreground">
                    Không kèm tên từng xét nghiệm.
                  </p>
                  <button
                    type="button"
                    aria-pressed={plainLab}
                    className={`flex min-h-12 w-full items-center justify-center rounded-xl border-2 border-primary px-3 py-2 text-base font-bold leading-snug touch-manipulation ${
                      plainLab ? "bg-primary text-white" : "bg-white text-primary"
                    }`}
                    onClick={() => {
                      setLabKeys([]);
                      setPlainLab(true);
                      clearCustom();
                    }}
                  >
                    Đã tích XN
                  </button>
                </div>
              ) : null}
              <hr className="border-dashed border-black/35" />
              <button
                type="button"
                aria-expanded={customOpen}
                className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border px-3 py-2 text-base font-semibold leading-snug touch-manipulation ${
                  usingCustom ? "border-primary bg-primary text-white" : "border-black bg-white"
                }`}
                onClick={() => setCustomOpen((open) => !open)}
              >
                XN khác
                <ChevronRight className={`size-5 shrink-0 transition-transform ${customOpen ? "rotate-90" : ""}`} />
              </button>
              {customOpen ? (
                <div className="space-y-3">
                  {customLines.map((line, index) => (
                    <div key={index} className="space-y-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <Label htmlFor={`custom-xn-${index}`}>Xét nghiệm {index + 1}</Label>
                        <span className="text-xs text-muted-foreground">
                          {line.length}/{LAB_LINE_LIMIT}
                        </span>
                      </div>
                      <Input
                        id={`custom-xn-${index}`}
                        maxLength={LAB_LINE_LIMIT}
                        value={line}
                        placeholder="Nhập tên xét nghiệm"
                        onChange={(event) => {
                          const next = event.target.value.slice(0, LAB_LINE_LIMIT);
                          setPlainLab(false);
                          setLabKeys([]);
                          setCustomLines((current) =>
                            current.map((item, slot) => (slot === index ? next : item)),
                          );
                        }}
                      />
                    </div>
                  ))}
                </div>
              ) : null}
              {pendingLabMessage ? (
                <p className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
                  {pendingLabMessage}
                </p>
              ) : null}
            </fieldset>
          ) : null}
          <hr className="border-dashed border-black/35" />
          <Button className="w-full">Xem trước tin</Button>
        </form>
      ) : null}

      {area === "send" && step === "confirm" && template && customer ? (
        <section className="space-y-4">
          <Back
            label="Xem trước tin"
            to="Sửa nội dung"
            onBack={() => {
              setError("");
              setStep("details");
            }}
          />
          <div className="flex justify-center">
            <MessagePreview template={template} values={previewValues} />
          </div>
          {pendingGuidanceMessage ? (
            <p className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
              {pendingGuidanceMessage}
            </p>
          ) : null}
          {pendingLabMessage ? (
            <p className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
              {pendingLabMessage}
            </p>
          ) : null}
          {canAffordMessage(balance) ? null : (
            <p className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
              Số dư không đủ một tin. Báo nạp tiền.
            </p>
          )}
          <Button
            className="w-full"
            type="button"
            disabled={loading || !canAffordMessage(balance) || Boolean(pendingLabMessage) || Boolean(pendingGuidanceMessage)}
            onClick={send}
          >
            {loading ? "Đang gửi..." : pendingGuidanceMessage ? "Đang chờ Zalo duyệt" : "Gửi Zalo"}
          </Button>
        </section>
      ) : null}

      {noZaloPhone ? (
        <div
          className="fixed inset-0 z-30 flex items-center justify-center bg-black/40 px-4"
          role="presentation"
          onClick={() => setNoZaloPhone("")}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="no-zalo-title"
            className="w-full max-w-[430px] rounded-2xl border border-black bg-white p-5 shadow-lg"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="no-zalo-title" className="text-lg font-semibold">Số này không có Zalo</h2>
            <p className="mt-2 text-base leading-6">
              Số <strong className="font-semibold">{readablePhone(noZaloPhone)}</strong> không có Zalo, nên tin không gửi được.
            </p>
            <Button className="mt-4 w-full" type="button" onClick={() => setNoZaloPhone("")}>
              Đã rõ
            </Button>
          </div>
        </div>
      ) : null}
    </main>
  );

  return (
    <div className={`min-h-dvh lg:mx-auto lg:grid lg:max-w-[96rem] lg:content-start lg:gap-x-4 lg:px-4 ${
      reminders ? "lg:grid-cols-[minmax(0,1fr)_15rem]" : "lg:grid-cols-[minmax(22rem,1fr)_minmax(0,430px)_minmax(11rem,1fr)]"
    }`}>
      <div className="px-4 pb-4 pt-[max(0.8rem,env(safe-area-inset-top))] lg:col-span-full lg:row-start-1">
        <ClinicHeader compact />
        <nav className="flex justify-center" aria-label="Chọn tác vụ">
          <div className="inline-flex max-w-full gap-1.5 rounded-2xl border border-[#f0dce5] bg-white p-1.5 shadow-[0_3px_12px_rgb(87_31_57/0.08)]">
            <Button type="button" variant="ghost" size="sm" aria-current={!reminders ? "page" : undefined}
              className={PRIMARY_MENU_BUTTON}
              onClick={() => setMode("send")}><Send className="size-[1rem]" aria-hidden="true" /> Gửi tin</Button>
            <Button type="button" variant="ghost" size="sm" aria-current={reminders ? "page" : undefined}
              className={PRIMARY_MENU_BUTTON}
              onClick={() => openReminders()}><CalendarDays className="size-[1rem]" aria-hidden="true" /> Nhắc lịch</Button>
          </div>
        </nav>
      </div>
      {desktop && !reminders ? <DailyMessageList sendRevision={sendRevision} /> : null}
      {reminders ? <div className={reminderComposing ? "min-w-0 lg:col-span-full lg:row-start-2" : "min-w-0 lg:col-start-1 lg:row-start-2"}>
        <ReminderFlow initialCustomer={reminderCustomer} onComposingChange={setReminderComposing} />
      </div> : workflow}
      {desktop && (!reminders || !reminderComposing) ? (
        <aside className={`hidden w-full min-w-0 max-w-60 self-start lg:sticky lg:top-[max(1.25rem,env(safe-area-inset-top))] lg:row-start-2 lg:block ${reminders ? "lg:col-start-2" : "lg:col-start-3"}`}>
          <div className="space-y-3">
            <BalanceBar balance={balance} desktop />
            <MessageLookup desktop onCustomerUpdated={syncCustomer} />
          </div>
        </aside>
      ) : !reminders && !desktop ? <BalanceBar balance={balance} /> : null}
      <div
        className="pointer-events-none fixed inset-x-4 top-[max(1.25rem,calc(env(safe-area-inset-top)+0.5rem))] z-40 flex justify-center"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {sendNotification ? (
          <div
            key={sendNotification.msgId}
            className="send-notification flex w-full max-w-sm items-center gap-3 rounded-2xl border border-t-4 border-emerald-300 border-t-emerald-600 bg-white px-4 py-3.5 shadow-[0_16px_40px_rgba(6,78,59,0.28)] sm:px-5"
            style={{ animationDuration: `${SEND_NOTIFICATION_MS}ms` }}
          >
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-emerald-700 text-white">
              <Check className="size-5" strokeWidth={3} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-base font-bold leading-tight text-emerald-950 sm:text-lg">Đã gửi tin nhắn</p>
              <p className="mt-0.5 wrap-anywhere text-sm text-secondary-foreground">
                {sendNotification.customer.name} · {readablePhone(sendNotification.customer.phone)}
              </p>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function BalanceBar({ balance, desktop = false }: { balance: number | null | undefined; desktop?: boolean }) {
  if (typeof balance !== "number") return null;
  const low = isLowBalance(balance);
  const short = !canAffordMessage(balance);
  const alert = short || low;
  const messagesLeft = new Intl.NumberFormat("vi-VN").format(Math.max(0, Math.floor(balance / MESSAGE_PRICE_VND)));
  const title = short ? "Không đủ tiền gửi" : low ? "Sắp hết tiền" : "Số dư gửi tin";
  const note = alert ? "Báo nạp tiền" : `Còn khoảng ${messagesLeft} tin`;
  return (
    <div
      className={desktop ? undefined : "fixed inset-x-0 bottom-0 z-20 flex justify-center lg:hidden"}
    >
      <div
        role={low ? "alert" : "status"}
        className={`w-full max-w-[430px] border-t px-4 pt-3 shadow-[0_-10px_30px_rgba(24,24,27,0.06)] backdrop-blur pb-[calc(env(safe-area-inset-bottom)+0.75rem)] lg:max-w-60 lg:rounded-2xl lg:border lg:px-4 lg:py-3 lg:pb-3 lg:shadow-[0_12px_32px_rgba(24,24,27,0.12)] ${
          alert ? "border-destructive/15 bg-[#fff6f7] lg:border-destructive/25" : "border-white bg-white/95 lg:border-black/10"
        }`}
      >
        <div className="flex items-center justify-between gap-4 lg:hidden">
          <div className="min-w-0">
            <p className={`text-xs font-medium ${alert ? "text-destructive" : "text-muted-foreground"}`}>{title}</p>
            <p className={`mt-0.5 text-sm ${alert ? "text-destructive" : "text-muted-foreground"}`}>{note}</p>
          </div>
          <p className={`shrink-0 text-3xl font-bold leading-none tabular-nums ${alert ? "text-destructive" : "text-primary"}`}>
            {formatVnd(balance)}
          </p>
        </div>
        <div className="hidden lg:block">
          <p className={`text-xs font-medium ${alert ? "text-destructive" : "text-muted-foreground"}`}>{title}</p>
          <p className={`mt-1 wrap-anywhere text-xl font-bold leading-none tabular-nums xl:text-2xl ${alert ? "text-destructive" : "text-primary"}`}>
            {formatVnd(balance)}
          </p>
          <p className={`mt-1.5 text-sm ${alert ? "text-destructive" : "text-muted-foreground"}`}>{note}</p>
        </div>
      </div>
    </div>
  );
}

function StepBar({ step }: { step: Step }) {
  const items = [
    { id: "phone", label: "SĐT" },
    { id: "template", label: "Mẫu" },
    { id: "details", label: "Nội dung" },
    { id: "confirm", label: "Gửi" },
  ];
  const current = step === "template" ? 1 : step === "details" ? 2 : step === "confirm" ? 3 : 0;

  return (
    <ol className="mb-4 grid grid-cols-4 gap-2">
      {items.map((item, index) => {
        const now = index === current;
        const done = index < current;
        return (
          <li key={item.id} className="space-y-1">
            <div className={`h-1.5 rounded-full ${now || done ? "bg-primary" : "bg-zinc-200"}`} />
            <p
              className={`text-center text-xs font-semibold ${
                now ? "text-primary" : done ? "text-foreground" : "text-muted-foreground"
              }`}
            >
              {index + 1}. {item.label}
            </p>
          </li>
        );
      })}
    </ol>
  );
}

function Back({ label, to, onBack }: { label?: string; to: string; onBack: () => void }) {
  return (
    <div className="space-y-3">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex h-11 items-center gap-1 rounded-full border border-black bg-white px-4 text-sm font-semibold touch-manipulation"
      >
        <ChevronLeft className="size-5" />
        {to}
      </button>
      {label ? <h2 className="text-lg font-semibold">{label}</h2> : null}
    </div>
  );
}

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
    </div>
  );
}

function sentSubject(item: HistoryItem) {
  if (item.preview?.guidanceTopic) return item.preview.guidanceTopic;
  const lines = item.preview?.labLines?.filter(Boolean) ?? [];
  if (lines.length) {
    return isRulesLabTemplate(item.templateId) ? `Quy định + ${lines.join(", ")}` : lines.join(", ");
  }
  if (item.templateId === PLAIN_LAB_TEMPLATE_ID) return LAB_CONSULTATION_TYPE;
  const kind = item.preview?.consultationType?.trim();
  if (kind && kind !== "Tích Xét Nghiệm") return kind;
  return item.templateTitle;
}

function readablePhone(phone: string) {
  const local = displayPhone(phone).replace(/\D/g, "");
  if (local.length !== 10) return displayPhone(phone);
  return `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`;
}

function MessageLookup({ desktop = false, onBack, onCustomerUpdated }: {
  desktop?: boolean;
  onBack?: () => void;
  onCustomerUpdated: (customer: Customer) => void;
}) {
  const { pin, logout } = useSession();
  const [phone, setPhone] = useState("");
  const [searchedPhone, setSearchedPhone] = useState("");
  const [formError, setFormError] = useState("");
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [historyWarning, setHistoryWarning] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const showResults = Boolean(searchedPhone);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!desktop || !showResults || !dialog) return;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, [desktop, showResults]);

  useEffect(() => {
    if (!searchedPhone) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setHistoryWarning("");
    post<{ messages: HistoryItem[]; customer: Customer | null; reminderHistoryWarning?: string }>(
      "/api/messages", { pin, phone: searchedPhone }, controller.signal,
    ).then((payload) => {
      if (controller.signal.aborted) return;
      setHistory(payload.messages);
      setHistoryWarning(payload.reminderHistoryWarning ?? "");
      setCustomer(payload.customer);
    }).catch((caught: ApiError) => {
      if (controller.signal.aborted) return;
      if (caught.code === "PIN") logout();
      setError(caught.code ? caught.message : "Không xem được tin đã gửi");
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [logout, pin, revision, searchedPhone]);

  function search(event: FormEvent) {
    event.preventDefault();
    const normalized = normalizePhone(phone);
    if (!normalized) {
      setFormError("Số điện thoại Việt Nam chưa đúng");
      return;
    }
    setFormError("");
    setError("");
    setCustomer(null);
    setHistory([]);
    setLoading(true);
    setSearchedPhone(normalized);
    setRevision((value) => value + 1);
  }

  const phoneId = desktop ? "desktop-lookup-phone" : "lookup-phone";
  const form = (
    <form className={desktop ? "space-y-2.5" : "space-y-4"} onSubmit={search}>
      <Label htmlFor={phoneId} className={desktop ? "sr-only" : "block"}>Số điện thoại</Label>
      <Input
        id={phoneId}
        inputMode="tel"
        autoComplete="tel"
        placeholder={desktop ? "Nhập SĐT khách" : "0912 345 678"}
        className={desktop ? "h-10" : undefined}
        value={phone}
        aria-invalid={Boolean(formError)}
        aria-describedby={formError ? `${phoneId}-error` : undefined}
        onChange={(event) => {
          setPhone(event.target.value);
          setFormError("");
        }}
      />
      {formError ? <p id={`${phoneId}-error`} role="alert" className="text-xs text-destructive">{formError}</p> : null}
      <Button type="submit" size={desktop ? "sm" : "default"} className="w-full">
        {desktop ? <Search className="size-4" aria-hidden="true" /> : null}
        {desktop ? "Tra cứu" : "Xem tin đã gửi"}
      </Button>
    </form>
  );
  const results = showResults ? (
    <div className="space-y-3">
      {customer ? (
        <CustomerCard customer={customer} onUpdated={(updated) => {
          setCustomer(updated);
          onCustomerUpdated(updated);
        }} />
      ) : null}
      <HistoryList
        phone={searchedPhone}
        items={history}
        loading={loading}
        error={error}
        warning={historyWarning}
        onRefresh={() => setRevision((value) => value + 1)}
      />
    </div>
  ) : null;

  if (!desktop && onBack) {
    return showResults ? (
      <section className="space-y-3">
        <Back label="Tin đã gửi" to="Đổi số" onBack={() => setSearchedPhone("")} />
        {results}
      </section>
    ) : (
      <section className="space-y-4">
        <Back label="Tra cứu tin đã gửi" to="Trang chủ" onBack={onBack} />
        {form}
      </section>
    );
  }

  return (
    <>
      <Card className="space-y-3 border-black/10 p-3 xl:p-4">
        <h2 className="text-sm font-semibold">Tra cứu tin đã gửi</h2>
        {form}
      </Card>
      <dialog
        ref={dialogRef}
        aria-labelledby="lookup-panel-title"
        className="lookup-drawer fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-[min(100%,27rem)] max-w-none overflow-hidden rounded-l-2xl bg-background text-foreground shadow-2xl backdrop:bg-black/25"
        onClose={() => setSearchedPhone("")}
        onClick={(event) => {
          if (event.currentTarget === event.target) event.currentTarget.close();
        }}
      >
        <div className="flex h-full flex-col">
          <header className="flex items-center justify-between gap-3 border-b bg-white px-4 py-3">
            <div>
              <h2 id="lookup-panel-title" className="text-base font-semibold">Tin đã gửi</h2>
              <p className="mt-0.5 text-sm text-muted-foreground">{readablePhone(searchedPhone)}</p>
            </div>
            <Button type="button" variant="secondary" size="sm" autoFocus onClick={() => dialogRef.current?.close()}>
              <X className="size-4" aria-hidden="true" />
              Đóng
            </Button>
          </header>
          <div className="flex-1 overflow-auto overscroll-contain p-4">{results}</div>
        </div>
      </dialog>
    </>
  );
}

function HistoryList({
  phone,
  items,
  loading,
  error,
  warning,
  onRefresh,
}: {
  phone: string;
  items: HistoryItem[];
  loading: boolean;
  error: string;
  warning: string;
  onRefresh: () => void;
}) {
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-base font-semibold">
          {loading && items.length === 0 ? "Đang hỏi Zalo..." : items.length ? `${items.length} tin` : warning ? "Chưa đủ kết quả" : "Chưa có tin"}
        </h3>
        <Button
          type="button"
          className="h-11 rounded-full border border-black bg-white px-4 text-sm text-foreground"
          variant="secondary"
          onClick={onRefresh}
          disabled={loading}
        >
          {loading ? "Đang kiểm tra..." : "Kiểm tra lại"}
        </Button>
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {warning ? <p className="text-sm text-muted-foreground" role="status">{warning}</p> : null}
      {!loading && !error && !warning && items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Chưa gửi tin nào cho số này.</p>
      ) : null}
      {items.map((item) => {
        const template = getTemplate(item.templateId);
        const status = MESSAGE_STATUS[item.state];
        return (
          <Card key={item.id} className="overflow-hidden">
            <CardContent className="space-y-3 pt-4">
              <span className={`inline-flex rounded-full px-2.5 py-1 text-sm font-semibold ${status.chip}`}>
                {status.label}
              </span>
              <p className="text-[15px] leading-6">
                {item.state === "failed" ? "Không gửi được " : "Đã gửi "}
                <strong className="font-semibold">{sentSubject(item)}</strong>
                {" tới số "}
                <strong className="font-semibold">{readablePhone(phone)}</strong>
                {item.sentDate && item.sentTime ? (
                  <>
                    {" ngày "}
                    <strong className="font-semibold">{item.sentDate}</strong>
                    {", "}
                    <strong className="font-semibold">{item.sentTime}</strong>
                  </>
                ) : item.sentAt ? (
                  <>
                    {" lúc "}
                    <strong className="font-semibold">{item.sentAt}</strong>
                  </>
                ) : null}
                .
              </p>
              {item.deliveryAt ? (
                <p className="text-sm text-muted-foreground">Tới máy {item.deliveryAt}</p>
              ) : status.note ? (
                <p className="text-sm text-muted-foreground">{status.note}</p>
              ) : null}
              {item.errorMessage ? <p className="text-sm text-destructive">{item.errorMessage}</p> : null}
              {item.canPreview && item.preview && (template || (item.templateId === REMINDER_TEMPLATE_ID && item.preview.reminder)) ? (
                <div className="flex justify-center pt-1">
                  {template ? <MessagePreview template={template} values={item.preview} /> :
                    <ReminderMessagePreview customerName={item.preview.customerName}
                      customerCode={item.preview.customerCode} noticeDate={item.preview.noticeDate} />}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">Lần gửi này chưa lưu đủ nội dung để xem lại.</p>
              )}
            </CardContent>
          </Card>
        );
      })}
    </section>
  );
}
