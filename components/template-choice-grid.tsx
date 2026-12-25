import { BookOpen, ChevronRight, ClipboardCheck, FlaskConical, HeartHandshake, ListChecks, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  GUIDANCE_TEMPLATE_ID,
  POSTPARTUM_CONTRACEPTION_TEMPLATE_ID,
  isConsultationSendLocked,
  isLabTemplate,
  isRulesLabTemplate,
  sendableTemplates,
  type Template,
  type TemplateId,
} from "@/lib/templates";
import styles from "./template-choice-grid.module.css";

type ChoiceKind = "rules" | "lab" | "guidance" | "combined" | "postpartum";
type ChoicePresentation = { kind: ChoiceKind; label: string; Icon: LucideIcon };

function choicePresentation(template: Template): ChoicePresentation {
  // Stable template identities, not grid positions or labels.
  if (isRulesLabTemplate(template.id)) {
    return { kind: "combined", label: "Quy định + XN", Icon: ListChecks };
  }
  if (isLabTemplate(template.id)) {
    return { kind: "lab", label: "Xét nghiệm", Icon: FlaskConical };
  }
  if (template.id === GUIDANCE_TEMPLATE_ID) {
    return { kind: "guidance", label: "Hướng dẫn", Icon: BookOpen };
  }
  if (template.id === POSTPARTUM_CONTRACEPTION_TEMPLATE_ID) {
    return { kind: "postpartum", label: template.title, Icon: HeartHandshake };
  }
  return { kind: "rules", label: template.id === "662162" ? "Quy định" : template.title, Icon: ClipboardCheck };
}

/** Five direct choices, in catalog order. Selecting a tile only opens its details. */
export function TemplateChoiceGrid({ onChoose }: { onChoose: (id: TemplateId) => void }) {
  return (
    <section aria-labelledby="send-template-heading" className="space-y-2.5">
      <h2 id="send-template-heading" className="px-0.5 pt-1 text-sm font-semibold tracking-wide">
        CHỌN MỤC TIN NHẮN CẦN GỬI
      </h2>
      <ul className={styles.grid}>
        {sendableTemplates().map((template) => {
          const locked = isConsultationSendLocked(template.id);
          const { kind, label, Icon } = choicePresentation(template);
          return (
            <li key={template.id} data-choice-kind={kind} className={styles.item}>
              <Button
                type="button"
                variant="ghost"
                disabled={locked}
                data-template-id={template.id}
                className={styles.card}
                onClick={() => onChoose(template.id)}
              >
                <span className={styles.icon}>
                  <Icon aria-hidden="true" />
                </span>
                <span className={styles.label}>{label}</span>
                {locked ? null : <ChevronRight className={styles.chevron} aria-hidden="true" />}
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
