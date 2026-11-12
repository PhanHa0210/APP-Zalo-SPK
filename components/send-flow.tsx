"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Check, ChevronLeft, ChevronRight, Pencil } from "lucide-react";
import { post, type ApiError } from "@/components/api";
import { ClinicHeader } from "@/components/clinic-header";
import { MessagePreview } from "@/components/message-preview";
import { useSession } from "@/components/pin-gate";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { todayInputValue, toNoticeDate } from "@/lib/date";
import { canAffordMessage, formatVnd, isLowBalance, MESSAGE_PRICE_VND } from "@/lib/money";
import { displayPhone, normalizePhone } from "@/lib/phone";
import { getTemplate, GUIDANCE_CONSULTATION_TYPE, GUIDANCE_PENDING_MESSAGE, GUIDANCE_TEMPLATE_ID, GUIDANCE_TOPICS, isConsultationSendLocked, isGuidanceSendLocked, isLabTemplate, LAB_CONSULTATION_TYPE, LAB_LINE_LIMIT, LAB_TESTS, emptyLabLines, labPendingMessage, labTemplateId, normalizeLabLines, orderedLabTests, PLAIN_LAB_TEMPLATE_ID, sendableTemplates, type LabTestKey, type TemplateId } from "@/lib/templates";

type Customer = {
  name: string;
  customerCode: string;
  phone: string;
};

type Area = "home" | "send" | "lookup";
type Step = "phone" | "customer" | "template" | "details" | "confirm" | "done";
type LookupStep = "phone" | "result";

type SendResult = {
  msgId: string;
  trackingId: string;
  customer: Customer;
  balanceVnd: number | null;
  quota: { dailyQuota?: string; remainingQuota?: string } | null;
};

type HistoryItem = {
  id: string;
  templateId: string;
  templateTitle: string;
  sentAt: string | null;
  sentDate?: string | null;
  sentTime?: string | null;
  msgId: string | null;
  state: "delivered" | "pending" | "missing" | "unknown" | "failed";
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
  } | null;
};

export function SendFlow() {
  const { pin, logout } = useSession();
  const [area, setArea] = useState<Area>("home");
  const [step, setStep] = useState<Step>("phone");
  const [lookupStep, setLookupStep] = useState<LookupStep>("phone");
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
  const [result, setResult] = useState<SendResult | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [historyNonce, setHistoryNonce] = useState(0);
  const [noZaloPhone, setNoZaloPhone] = useState("");

  const selected = templateId ? getTemplate(templateId) : null;
  const template = selected;
  const guidance = selected?.id === GUIDANCE_TEMPLATE_ID;
  const guidanceValue = (customGuidanceTopic.trim() || guidanceTopic).replace(/\s+/g, " ").trim();
  const usingCustomGuidance = customGuidanceTopic.trim().length > 0;
  const lab = selected ? isLabTemplate(selected.id) : false;
  const pendingGuidanceMessage = selected && isGuidanceSendLocked(selected.id) ? GUIDANCE_PENDING_MESSAGE : "";
  const typedLines = normalizeLabLines(customLines);
  const usingCustom = typedLines.length > 0;
  const labLines = usingCustom ? typedLines : orderedLabTests(labKeys).map((item) => item.line);
  const pendingLabMessage = lab && labLines.length > 0 && !labTemplateId(labLines.length)
    ? labPendingMessage(labLines.length)
    : "";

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

  useEffect(() => {
    if (area !== "lookup" || lookupStep !== "result") return;
    let ignore = false;
    setHistoryLoading(true);
    setHistoryError("");
    post<{ messages: HistoryItem[]; customer: Customer | null }>("/api/messages", { pin, phone })
      .then((payload) => {
        if (ignore) return;
        setHistory(payload.messages);
        setCustomer(payload.customer);
      })
      .catch((caught: ApiError) => {
        if (ignore) return;
        setHistory([]);
        setHistoryError(caught.message || "Không xem được tin đã gửi");
      })
      .finally(() => {
        if (!ignore) setHistoryLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [area, lookupStep, phone, pin, historyNonce]);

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
    setStep("phone");
    setLookupStep("phone");
    setPhone("");
    setName("");
    setCustomer(null);
    setTemplateId(null);
    clearGuidance();
    setLabKeys([]);
    setPlainLab(false);
    clearCustom();
    setResult(null);
    setError("");
    setHistory([]);
    setHistoryError("");
    setExisted(false);
    setNoZaloPhone("");
  }

  function openSend() {
    goHome();
    setArea("send");
  }

  function openLookup() {
    goHome();
    setArea("lookup");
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

  function searchLookup(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (!normalizePhone(phone)) {
      setError("Số điện thoại Việt Nam chưa đúng");
      return;
    }
    setCustomer(null);
    setHistory([]);
    setLookupStep("result");
    setHistoryNonce((value) => value + 1);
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
      setError("Chọn ít nhất một xét nghiệm, nhập XN khác, hoặc bấm Đã tích XN");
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
      setResult(payload);
      if (typeof payload.balanceVnd === "number") setBalance(payload.balanceVnd);
      setCustomer(payload.customer);
      setStep("done");
    } catch (caught) {
      fail(caught);
    } finally {
      setLoading(false);
    }
  }

  function sendAnother() {
    clearGuidance();
    setPhone("");
    setName("");
    setCustomer(null);
    setLabKeys([]);
    setPlainLab(false);
    clearCustom();
    setNoticeDate(todayInputValue());
    setResult(null);
    setError("");
    setHistory([]);
    setHistoryError("");
    setTemplateId(null);
    setExisted(false);
    setStep("phone");
  }

  const previewValues = {
    customerName: customer?.name ?? "",
    customerCode: customer?.customerCode ?? "",
    noticeDate: toNoticeDate(noticeDate),
    consultationType: guidance ? GUIDANCE_CONSULTATION_TYPE : lab ? LAB_CONSULTATION_TYPE : "",
    guidanceTopic: guidance ? guidanceValue : undefined,
    labLines: lab && !plainLab ? labLines : undefined,
  };

  return (
    <main
      className={`mx-auto min-h-dvh w-full max-w-[430px] px-4 pt-[max(1rem,env(safe-area-inset-top))] ${
        typeof balance === "number"
          ? "pb-[calc(6.25rem+env(safe-area-inset-bottom))] lg:pb-8"
          : "pb-[max(2rem,env(safe-area-inset-bottom))]"
      }`}
    >
      <ClinicHeader />

      {area === "send" && step !== "done" ? <StepBar step={step} /> : null}

      {error ? (
        <p className="mb-3 rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}

      {area === "home" ? (
        <section className="space-y-3">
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
            onClick={openLookup}
          >
            <span className="min-w-0 flex-1">
              <span className="block text-lg font-bold text-primary">Tra cứu</span>
              <span className="mt-1 block text-sm text-muted-foreground">
                Xem tin đã gửi và tin đã tới máy chưa
              </span>
            </span>
            <ChevronRight className="size-5 shrink-0" />
          </button>
          <button
            type="button"
            className="flex h-12 w-full items-center justify-center rounded-xl border border-black bg-white text-sm font-semibold touch-manipulation"
            onClick={logout}
          >
            Khóa app
          </button>
        </section>
      ) : null}

      {area === "send" && step === "phone" ? (
        <form className="space-y-4" onSubmit={lookup}>
          <Back label="Tìm khách" to="Trang chủ" onBack={goHome} />
          <Field label="Số điện thoại" htmlFor="phone">
            <Input
              id="phone"
              inputMode="tel"
              autoComplete="tel"
              placeholder="0912 345 678"
              value={phone}
              disabled={loading}
              onChange={(event) => setPhone(event.target.value)}
            />
          </Field>
          <Button className="w-full" disabled={loading}>
            {loading ? "Đang tìm..." : "Tìm hồ sơ"}
          </Button>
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

      {area === "lookup" && lookupStep === "phone" ? (
        <form className="space-y-4" onSubmit={searchLookup}>
          <Back label="Tra cứu tin đã gửi" to="Trang chủ" onBack={goHome} />
          <Field label="Số điện thoại" htmlFor="lookup-phone">
            <Input
              id="lookup-phone"
              inputMode="tel"
              autoComplete="tel"
              placeholder="0912 345 678"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
            />
          </Field>
          <Button className="w-full">Xem tin đã gửi</Button>
        </form>
      ) : null}

      {area === "lookup" && lookupStep === "result" ? (
        <section className="space-y-3">
          <Back
            label="Tin đã gửi"
            to="Đổi số"
            onBack={() => {
              setError("");
              setLookupStep("phone");
            }}
          />
          {customer ? <CustomerCard customer={customer} onUpdated={setCustomer} /> : null}
          <HistoryList
            phone={customer?.phone || phone}
            items={history}
            loading={historyLoading}
            error={historyError}
            onRefresh={() => setHistoryNonce((value) => value + 1)}
          />
        </section>
      ) : null}

      {area === "send" && step === "customer" ? (
        <form className="space-y-4" onSubmit={saveCustomer}>
          <Back
            label="Khách chưa có hồ sơ"
            to="Đổi số"
            onBack={() => {
              setError("");
              setStep("phone");
            }}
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
          <Back
            label="Chọn tin cần gửi"
            to="Đổi số"
            onBack={() => {
              setError("");
              setStep("phone");
            }}
          />
          <CustomerCard
            customer={customer}
            note={existed ? "Hồ sơ đã có." : "Đã lưu hồ sơ và cấp mã KH."}
            onUpdated={setCustomer}
          />
          <p className="text-sm text-muted-foreground">
            Mỗi tin qua SĐT tính {formatVnd(MESSAGE_PRICE_VND)}, đã gồm thuế.
          </p>
          {sendableTemplates().map((item) => {
            const locked = isConsultationSendLocked(item.id);
            return (
              <button
                key={item.id}
                type="button"
                disabled={locked}
                className={`flex w-full items-center gap-3 rounded-xl border border-black bg-white p-4 text-left shadow-sm touch-manipulation ${
                  locked ? "cursor-not-allowed opacity-60" : ""
                }`}
                onClick={() => {
                  if (locked) return;
                  setTemplateId(item.id);
                  clearGuidance();
                  setLabKeys([]);
                  setPlainLab(false);
                  clearCustom();
                  setError("");
                  setStep("details");
                }}
              >
                <span className="min-w-0 flex-1">
                  {isLabTemplate(item.id) || isGuidanceSendLocked(item.id) ? (
                    <span className="mb-1 inline-flex rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                      {isGuidanceSendLocked(item.id) ? "Đang chờ duyệt" : "Chọn loại xét nghiệm"}
                    </span>
                  ) : null}
                  <span className="block text-base font-semibold">{item.title}</span>
                  <span className="mt-1 block text-sm text-muted-foreground">
                    {locked ? "Tạm khóa" : item.purpose}
                  </span>
                </span>
                {locked ? null : <ChevronRight className="size-5 shrink-0" />}
              </button>
            );
          })}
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
              <hr className="border-dashed border-black/35" />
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

      {area === "send" && step === "done" && result && template ? (
        <section className="space-y-4">
          <Card>
            <CardContent className="space-y-2 pt-4">
              <p className="flex items-center gap-2 text-lg font-semibold text-primary">
                <Check className="size-5" />
                Đã gửi tới Zalo khách
              </p>
              <p>{template.title}</p>
              <p>
                {result.customer.name} · {result.customer.customerCode}
              </p>
              <p className="text-sm text-muted-foreground">Mã tin {result.msgId}</p>
              {result.quota?.remainingQuota ? (
                <p className="text-sm text-muted-foreground">
                  Còn {result.quota.remainingQuota} tin trong hạn mức hôm nay
                </p>
              ) : null}
            </CardContent>
          </Card>
          <Button className="w-full" onClick={sendAnother}>
            Gửi khách khác
          </Button>
          <Button className="w-full border border-black bg-white text-foreground" variant="secondary" onClick={() => {
              setResult(null);
              setError("");
              setTemplateId(null);
              clearGuidance();
              setLabKeys([]);
              setPlainLab(false);
              clearCustom();
              setStep("template");
            }}
          >
            Gửi tin khác cho khách này
          </Button>
          <button type="button" className="flex h-12 w-full items-center justify-center gap-1 rounded-xl border border-black bg-white text-base font-semibold touch-manipulation" onClick={goHome}>
            <ChevronLeft className="size-5" />
            Về trang chủ
          </button>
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
      <BalanceBar balance={balance} />
    </main>
  );
}

function useDeskWalletTop() {
  const [top, setTop] = useState<number | null>(null);
  useEffect(() => {
    const query = window.matchMedia("(min-width: 1024px)");
    const rest = 104;
    const high = 20;
    const sync = () => {
      if (!query.matches) {
        setTop(null);
        return;
      }
      setTop(Math.max(high, rest - window.scrollY));
    };
    sync();
    query.addEventListener("change", sync);
    window.addEventListener("scroll", sync, { passive: true });
    window.addEventListener("resize", sync);
    return () => {
      query.removeEventListener("change", sync);
      window.removeEventListener("scroll", sync);
      window.removeEventListener("resize", sync);
    };
  }, []);
  return top;
}

function BalanceBar({ balance }: { balance: number | null | undefined }) {
  if (typeof balance !== "number") return null;
  const low = isLowBalance(balance);
  const short = !canAffordMessage(balance);
  const alert = short || low;
  const messagesLeft = new Intl.NumberFormat("vi-VN").format(Math.max(0, Math.floor(balance / MESSAGE_PRICE_VND)));
  const title = short ? "Không đủ tiền gửi" : low ? "Sắp hết tiền" : "Số dư gửi tin";
  const note = alert ? "Báo nạp tiền" : `Còn khoảng ${messagesLeft} tin`;
  const deskTop = useDeskWalletTop();

  return (
    <div
      className="fixed inset-x-0 bottom-0 z-20 flex justify-center lg:inset-auto lg:top-[calc(max(1rem,env(safe-area-inset-top))+5.5rem)] lg:left-[calc(50%+215px+1rem)]"
      style={deskTop === null ? undefined : { top: `max(${deskTop}px, env(safe-area-inset-top))` }}
    >
      <div
        role={low ? "alert" : "status"}
        className={`w-full max-w-[430px] border-t px-4 pt-3 shadow-[0_-10px_30px_rgba(24,24,27,0.06)] backdrop-blur pb-[calc(env(safe-area-inset-bottom)+0.75rem)] lg:w-60 lg:rounded-2xl lg:border lg:px-4 lg:py-3 lg:pb-3 lg:shadow-[0_12px_32px_rgba(24,24,27,0.12)] ${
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
          <p className={`mt-1 text-2xl font-bold leading-none tabular-nums ${alert ? "text-destructive" : "text-primary"}`}>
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

function Back({ label, to, onBack }: { label: string; to: string; onBack: () => void }) {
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
      <h2 className="text-lg font-semibold">{label}</h2>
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

const HISTORY_STATUS: Record<
  HistoryItem["state"],
  { label: string; note: string; chip: string }
> = {
  delivered: { label: "Đã tới máy", note: "", chip: "bg-emerald-50 text-emerald-800" },
  pending: {
    label: "Chưa tới máy",
    note: "Zalo đã nhận, máy khách chưa nhận.",
    chip: "bg-amber-50 text-amber-950",
  },
  missing: {
    label: "Không thấy tin",
    note: "Zalo không còn tin này.",
    chip: "bg-destructive/10 text-destructive",
  },
  unknown: {
    label: "Chưa kiểm được",
    note: "Zalo đã nhận lệnh, chưa hỏi được máy khách.",
    chip: "bg-zinc-100 text-zinc-700",
  },
  failed: { label: "Không gửi được", note: "", chip: "bg-destructive/10 text-destructive" },
};

function sentSubject(item: HistoryItem) {
  if (item.preview?.guidanceTopic) return item.preview.guidanceTopic;
  const lines = item.preview?.labLines?.filter(Boolean) ?? [];
  if (lines.length) return lines.join(", ");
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

function HistoryList({
  phone,
  items,
  loading,
  error,
  onRefresh,
}: {
  phone: string;
  items: HistoryItem[];
  loading: boolean;
  error: string;
  onRefresh: () => void;
}) {
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-base font-semibold">
          {loading && items.length === 0 ? "Đang hỏi Zalo..." : items.length ? `${items.length} tin` : "Chưa có tin"}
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
      {!loading && !error && items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Chưa gửi tin nào cho số này.</p>
      ) : null}
      {items.map((item) => {
        const template = getTemplate(item.templateId);
        const status = HISTORY_STATUS[item.state];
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
              {item.canPreview && template && item.preview ? (
                <div className="flex justify-center pt-1">
                  <MessagePreview template={template} values={item.preview} />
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

function CustomerCard({
  customer,
  note,
  onUpdated,
}: {
  customer: Customer;
  note?: string;
  onUpdated: (customer: Customer) => void;
}) {
  const { pin, logout } = useSession();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(customer.name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setName(customer.name);
  }, [customer.name]);

  async function save() {
    const trimmed = name.replace(/\s+/g, " ").trim();
    if (trimmed.length < 1 || trimmed.length > 30) {
      setError("Tên khách từ 1 đến 30 ký tự");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const payload = await post<{ customer: Customer }>("/api/customers/name", {
        pin,
        phone: customer.phone,
        name: trimmed,
      });
      onUpdated(payload.customer);
      setEditing(false);
    } catch (caught) {
      const reason = caught as ApiError;
      if (reason.code === "PIN") logout();
      else setError(reason.message || "Không sửa được tên");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="sticky top-[max(0.5rem,env(safe-area-inset-top))] z-10 shadow-md lg:top-[max(1.25rem,env(safe-area-inset-top))]">
      <CardContent className="space-y-1 pt-4 pr-12">
        {editing ? (
          <div className="space-y-2">
            <Input
              aria-label="Tên khách"
              maxLength={30}
              value={name}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void save();
                }
              }}
            />
            <Button className="w-full" size="sm" type="button" disabled={saving} onClick={save}>
              {saving ? "Đang lưu..." : "Lưu tên"}
            </Button>
          </div>
        ) : (
          <p className="text-lg font-semibold">{customer.name}</p>
        )}
        <p className="text-sm">{customer.customerCode}</p>
        <p className="text-sm text-muted-foreground">{displayPhone(customer.phone)}</p>
        {note && !editing ? <p className="text-sm text-muted-foreground">{note}</p> : null}
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
      </CardContent>
      <button
        type="button"
        className="absolute right-2 top-2 flex size-9 items-center justify-center rounded-full bg-primary text-white"
        aria-label={editing ? "Hủy sửa tên" : "Sửa tên khách"}
        onClick={() => {
          setError("");
          setName(customer.name);
          setEditing((value) => !value);
        }}
      >
        {editing ? <span className="text-lg leading-none">×</span> : <Pencil className="size-4" />}
      </button>
    </Card>
  );
}
