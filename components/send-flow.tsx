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
import { CONSULTATION_LABELS, CONSULTATION_TYPES, getTemplate, isConsultationSendLocked, isConsultationType, PREGNANCY_CONSULTATION, resolveTemplate, sendableTemplates, type TemplateId } from "@/lib/templates";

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
  const [consultationType, setConsultationType] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<SendResult | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [historyNonce, setHistoryNonce] = useState(0);

  const selected = templateId ? getTemplate(templateId) : null;
  const template = selected ? resolveTemplate(selected.id, consultationType) : null;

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
    setError(reason.message || "Có lỗi. Thử lại.");
  }

  function goHome() {
    setArea("home");
    setStep("phone");
    setLookupStep("phone");
    setPhone("");
    setName("");
    setCustomer(null);
    setTemplateId(null);
    setConsultationType("");
    setResult(null);
    setError("");
    setHistory([]);
    setHistoryError("");
    setExisted(false);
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
      setConsultationType("");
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
    if (selected?.needsConsultation && !isConsultationType(consultationType)) {
      setError("Chọn loại tư vấn");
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
    if (isConsultationSendLocked(template.id) || (selected && isConsultationSendLocked(selected.id))) {
      setError("Mẫu xác nhận tư vấn xét nghiệm đang tạm khóa.");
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
        consultationType: selected?.needsConsultation ? consultationType.trim() : undefined,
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
    setPhone("");
    setName("");
    setCustomer(null);
    setConsultationType("");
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
    consultationType: consultationType.trim(),
  };

  return (
    <main
      className={`mx-auto min-h-dvh w-full max-w-[430px] px-4 pt-[max(1rem,env(safe-area-inset-top))] ${
        typeof balance === "number" ? "pb-[calc(9rem+env(safe-area-inset-bottom))]" : "pb-[max(2rem,env(safe-area-inset-bottom))]"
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
                  setConsultationType("");
                  setError("");
                  setStep("details");
                }}
              >
                <span className="min-w-0 flex-1">
                  {item.needsConsultation ? (
                    <span className="mb-1 inline-flex rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                      Chọn loại xét nghiệm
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
          {selected.needsConsultation ? (
            <fieldset className="space-y-3">
              <legend className="text-sm font-medium">Một loại trong tin</legend>
              <div className="grid grid-cols-2 gap-2">
                {CONSULTATION_TYPES.filter((item) => item !== PREGNANCY_CONSULTATION).map((item) => {
                  const checked = consultationType === item;
                  return (
                    <button
                      key={item}
                      type="button"
                      aria-pressed={checked}
                      className={`min-h-12 rounded-xl border px-3 py-2 text-base font-semibold leading-snug touch-manipulation ${
                        item === "Xét Nghiệm" ? "col-span-2" : ""
                      } ${checked ? "border-primary bg-primary text-white" : "border-black bg-white"}`}
                      onClick={() => setConsultationType(item)}
                    >
                      {CONSULTATION_LABELS[item]}
                    </button>
                  );
                })}
              </div>
              {consultationType && consultationType !== PREGNANCY_CONSULTATION ? (
                <p className="text-sm text-muted-foreground">Khách thấy trong tin: {consultationType}</p>
              ) : null}
              <div className="space-y-2 border-t border-black/10 pt-3">
                <p className="text-sm font-medium">Hoặc cả hai loại trong một tin</p>
                <button
                  type="button"
                  aria-pressed={consultationType === PREGNANCY_CONSULTATION}
                  className={`w-full rounded-xl border px-3 py-3 text-left touch-manipulation ${
                    consultationType === PREGNANCY_CONSULTATION
                      ? "border-primary bg-primary text-white"
                      : "border-black bg-[#fff7f9]"
                  }`}
                  onClick={() => setConsultationType(PREGNANCY_CONSULTATION)}
                >
                  <span className="block text-base font-semibold">{CONSULTATION_LABELS[PREGNANCY_CONSULTATION]}</span>
                  <span
                    className={`mt-1 block text-sm ${
                      consultationType === PREGNANCY_CONSULTATION ? "text-white/90" : "text-muted-foreground"
                    }`}
                  >
                    Mẫu đã ghi sẵn cả hai, không điền tên từng loại.
                  </span>
                </button>
              </div>
            </fieldset>
          ) : null}
          <Field label={selected.dateLabel} htmlFor="notice-date">
            <Input
              id="notice-date"
              type="date"
              value={noticeDate}
              onChange={(event) => setNoticeDate(event.target.value)}
            />
          </Field>
          <p className="text-sm text-muted-foreground">
            Mẫu Zalo để thời gian gửi trong 2 giờ. Gửi sát lúc khách đăng ký hoặc vừa tư vấn.
          </p>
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
          <MessagePreview template={template} values={previewValues} />
          {canAffordMessage(balance) ? null : (
            <p className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
              Số dư không đủ một tin. Báo nạp tiền.
            </p>
          )}
          <Button className="w-full" type="button" disabled={loading || !canAffordMessage(balance)} onClick={send}>
            {loading ? "Đang gửi..." : "Gửi Zalo"}
          </Button>
        </section>
      ) : null}

      {area === "send" && step === "done" && result && template ? (
        <section className="space-y-4">
          <Card>
            <CardContent className="space-y-2 pt-4">
              <p className="flex items-center gap-2 text-lg font-semibold text-primary">
                <Check className="size-5" />
                Đã giao cho Zalo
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
              setConsultationType("");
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
      <BalanceBar balance={balance} />
    </main>
  );
}

function BalanceBar({ balance }: { balance: number | null | undefined }) {
  if (typeof balance !== "number") return null;
  const low = isLowBalance(balance);
  const short = !canAffordMessage(balance);
  const messagesLeft = Math.max(0, Math.floor(balance / MESSAGE_PRICE_VND));
  return (
    <div className="fixed inset-x-0 bottom-0 z-20 flex justify-center">
      <div
        role={low ? "alert" : "status"}
        className={`w-full max-w-[430px] border-t px-4 pt-3 shadow-[0_-10px_30px_rgba(24,24,27,0.06)] backdrop-blur pb-[calc(env(safe-area-inset-bottom)+1.25rem)] ${
          short || low ? "border-destructive/15 bg-[#fff6f7]" : "border-white bg-white/95"
        }`}
      >
        <div className="flex items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-muted-foreground">
              {short ? "Không đủ tiền gửi" : low ? "Sắp hết tiền" : "Số dư gửi tin"}
            </p>
            <p className={`mt-0.5 text-sm ${short || low ? "text-destructive" : "text-muted-foreground"}`}>
              {short
                ? "Báo nạp tiền"
                : low
                  ? "Báo nạp tiền"
                  : `Mỗi tin ${formatVnd(MESSAGE_PRICE_VND)} đã gồm thuế · khoảng ${messagesLeft} tin`}
            </p>
          </div>
          <p className={`shrink-0 text-xl font-bold tabular-nums ${short || low ? "text-destructive" : "text-primary"}`}>
            {formatVnd(balance)}
          </p>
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

function HistoryList({
  items,
  loading,
  error,
  onRefresh,
}: {
  items: HistoryItem[];
  loading: boolean;
  error: string;
  onRefresh: () => void;
}) {
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-base font-semibold">Tin đã gửi</h3>
        <Button type="button" className="h-11 rounded-full border border-black bg-white px-4 text-sm text-foreground" variant="secondary" onClick={onRefresh} disabled={loading}>
          Kiểm tra lại
        </Button>
      </div>
      {loading ? <p className="text-sm text-muted-foreground">Đang hỏi Zalo...</p> : null}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {!loading && !error && items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Chưa gửi tin nào cho số này.</p>
      ) : null}
      {items.map((item) => {
        const template = getTemplate(item.templateId);
        return (
          <div key={item.id} className="space-y-2">
            <div className="px-1">
              <p className="text-sm font-semibold">{item.templateTitle}</p>
              {item.sentAt ? <p className="text-sm text-muted-foreground">{item.sentAt}</p> : null}
              <p
                className={`text-sm ${
                  item.state === "failed" || item.state === "missing"
                    ? "text-destructive"
                    : "text-muted-foreground"
                }`}
              >
                {item.statusLabel}
                {item.deliveryAt ? ` lúc ${item.deliveryAt}` : ""}
              </p>
              {item.errorMessage ? <p className="text-sm text-destructive">{item.errorMessage}</p> : null}
            </div>
            {item.canPreview && template && item.preview ? (
              <MessagePreview template={template} values={item.preview} />
            ) : (
              <p className="px-1 text-sm text-muted-foreground">
                Lần gửi này chưa lưu đủ nội dung để xem trước.
              </p>
            )}
          </div>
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
    <Card className="relative">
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
        className="absolute right-2 top-2 flex size-9 items-center justify-center rounded-full text-muted-foreground"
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
