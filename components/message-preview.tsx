import Image from "next/image";
import { isLabTemplate, publicCustomerName, type PreviewValues, type Template } from "@/lib/templates";

function fieldValue(key: string, values: PreviewValues) {
  if (key === "customer_code") return values.customerCode;
  if (key === "notice_date") return values.noticeDate;
  if (key === "guidance_topic") return values.guidanceTopic ?? "";
  return "";
}

function FilledLine({ text, values }: { text: string; values: PreviewValues }) {
  const parts = text.split(/(\{customer_name\}|\{consultation_type\})/g);
  return (
    <p>
      {parts.map((part, index) => {
        if (part === "{customer_name}" || part === "{consultation_type}") {
          const value =
            part === "{customer_name}" ? publicCustomerName(values.customerName) : (values.consultationType ?? "");
          return (
            <strong key={index} className="font-bold">
              {value}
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
  const rows = [
    ...template.fields.map((field) => ({
      label: field.label,
      value: fieldValue(field.key, values),
    })),
    ...(lab
      ? (values.labLines ?? []).map((line, index) => ({
          label: `Xét nghiệm ${index + 1}`,
          value: line,
        }))
      : []),
  ];

  return (
    <article className="w-full max-w-[340px] overflow-hidden rounded-2xl border border-[#e6e6e6] bg-white px-3 pb-3 pt-2.5 text-[14px] leading-5 text-[#222]">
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
      <div className="space-y-2">
        {template.paragraphs.map((paragraph) => (
          <FilledLine key={paragraph} text={paragraph} values={values} />
        ))}
      </div>
      <dl className="mt-3 space-y-2">
        {rows.map((row) => (
          <div key={row.label} className="grid grid-cols-[6.4rem_1fr] gap-x-3">
            <dt>{row.label}</dt>
            <dd className="font-bold">{row.value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3">{template.closing}</p>
      <p className="mt-3 rounded-lg bg-[#0068ff] py-2.5 text-center text-[14px] font-semibold text-white">
        Đến trang thông tin OA
      </p>
    </article>
  );
}
