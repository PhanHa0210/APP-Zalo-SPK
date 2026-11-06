import Image from "next/image";
import { fill, type PreviewValues, type Template } from "@/lib/templates";

export function MessagePreview({
  template,
  values,
}: {
  template: Template;
  values: PreviewValues;
}) {
  return (
    <div className="rounded-xl bg-muted p-3">
      <article className="rounded-xl border border-black bg-white p-4">
        <Image
          src="/logo-tag.png"
          alt="Sản phụ khoa Màu Hồng"
          width={1837}
          height={347}
          className="mb-3 h-12 w-auto max-w-full object-contain object-left"
          style={{ width: "auto", height: "3rem" }}
        />
        <div className="space-y-3 text-[15px] leading-6">
          {template.paragraphs.map((paragraph) => (
            <p key={paragraph}>{fill(paragraph, values)}</p>
          ))}
          <dl className="space-y-2 rounded-xl bg-secondary px-3 py-2">
            {template.fields.map((field) => (
              <div key={field.key}>
                <dt className="text-xs text-muted-foreground">{field.label}</dt>
                <dd className="font-semibold">
                  {field.key === "customer_code" ? values.customerCode : values.noticeDate}
                </dd>
              </div>
            ))}
          </dl>
          <p>{template.closing}</p>
        </div>
      </article>
    </div>
  );
}
