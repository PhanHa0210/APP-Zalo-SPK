import Image from "next/image";
import type { ReactNode } from "react";
import { REMINDER_DOCTOR_CHANNEL } from "@/lib/reminder-date";
import { cn } from "@/lib/utils";
import { isLabTemplate, templateData, type PreviewValues, type Template } from "@/lib/templates";

function FilledLine({ text, parameters }: { text: string; parameters: Record<string, string> }) {
  const parts = text.split(/(\{[a-z_][a-z0-9_]*\})/gi);
  return (
    <p>
      {parts.map((part, index) => {
        const key = part.slice(1, -1);
        if (index % 2 === 1 && Object.hasOwn(parameters, key)) {
          return (
            <strong key={index} className="font-bold">
              {parameters[key]}
            </strong>
          );
        }
        return <span key={index}>{part}</span>;
      })}
    </p>
  );
}

export function MessagePreview({
  template,
  values,
}: {
  template: Template;
  values: PreviewValues;
}) {
  const lab = isLabTemplate(template.id);
  const parameters = templateData(template, values);
  const rows = [
    ...template.fields.map((field) => ({
      label: field.label,
      value: parameters[field.key],
    })),
    ...(lab
      ? (values.labLines ?? []).map((line, index) => ({
          label: `Xét nghiệm ${index + 1}`,
          value: line,
        }))
      : []),
  ];

  return (
    <ZaloMessageCard
      rows={rows}
      closing={template.closing}
      paragraphs={template.paragraphs.map((paragraph) =>
        <FilledLine key={paragraph} text={paragraph} parameters={parameters} />
      )}
      showOaLink
    />
  );
}

export function ReminderMessagePreview({
  customerName, customerCode, noticeDate, consultationType = "lịch tái khám", doctorChannel = REMINDER_DOCTOR_CHANNEL, className,
}: {
  customerName: string; customerCode: string; noticeDate: string; consultationType?: string; doctorChannel?: string; className?: string;
}) {
  return <ZaloMessageCard className={className} label="Nội dung mẫu Zalo 681359"
    paragraphs={<>
      <p><strong>Xin chào {customerName},</strong></p>
      <p>Phòng khám xin nhắc quý khách về <strong>{consultationType}</strong> được ghi nhận trong lần khám trước.</p>
    </>}
    rows={[
      { label: "Mã khách hàng", value: customerCode },
      { label: "Ngày tái khám dự kiến", value: noticeDate },
    ]}
    closing={<>Quý khách vui lòng kiểm tra lịch làm việc của bác sĩ <strong>{doctorChannel}</strong> trước khi đến khám.</>} />;
}

/** Shared message furniture. Templates remain separate; only show an OA link if that template has one. */
export function ZaloMessageCard({ paragraphs, rows, closing, showOaLink, label, className }: {
  paragraphs: ReactNode;
  rows: { label: string; value: ReactNode }[];
  closing: ReactNode;
  showOaLink?: boolean;
  label?: string;
  className?: string;
}) {
  return (
    <article aria-label={label} className={cn("w-full max-w-[340px] overflow-hidden rounded-panel border border-panel-border bg-card px-3 pb-3 pt-2.5 text-control leading-5 text-foreground", className)}>
      <header className="pb-3">
        <Image
          src="/logo-message.png"
          alt="Sản phụ khoa Màu Hồng"
          width={1024}
          height={193}
          className="h-11 w-auto max-w-full object-contain object-left"
          style={{ width: "auto", height: "2.75rem" }}
        />
      </header>
      <div className="space-y-2">{paragraphs}</div>
      <dl className="mt-3 space-y-2">
        {rows.map((row) => (
          <div key={row.label} className="grid grid-cols-[6.4rem_1fr] gap-x-3">
            <dt>{row.label}</dt>
            <dd><strong className="font-bold">{row.value}</strong></dd>
          </div>
        ))}
      </dl>
      <p className="mt-3">{closing}</p>
      {showOaLink ? <p className="mt-3 rounded-lg bg-provider-link py-2.5 text-center text-control font-semibold text-white">
        Đến trang thông tin OA
      </p> : null}
    </article>
  );
}
