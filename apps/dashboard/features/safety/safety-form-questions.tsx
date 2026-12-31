"use client";

import { sentenceCase, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import { RecordPanel, RecordRows } from "@/features/records/record-parts";
import { formText } from "@/features/forms/form-text";
import type { SafetyFormField as StoredField, SafetyFormSection } from "@/lib/safety-api";

/** `requiredInLine`: needed on every line that was started. `maxPhotos`: the most pictures one question takes. */
type SafetyFormField = StoredField & { validation?: { requiredInLine?: boolean; maxPhotos?: number } };

/** Whether technicians have the form, in words. */
export function formStatus(status: string): { label: string; variant: DashboardBadgeVariant } {
  if (status === "ACTIVE") return { label: "On the phones", variant: "success" };
  if (status === "DRAFT") return { label: "Draft: not on the phones", variant: "warning" };
  return { label: "Archived", variant: "neutral" };
}

const CHOICES = ["DROPDOWN", "SINGLE_CHOICE", "MULTIPLE_CHOICES"];
const TYPES: Record<string, string> = {
  TEXT: "Text",
  CHECKBOX: "Tick box",
  STATIC_TEXT: "Text to read",
  STATIC_IMAGE: "Picture to look at",
  GPS: "Position of the phone",
};

function answerKind({ type, options, validation }: SafetyFormField) {
  if (type === "PHOTO" && (validation?.maxPhotos ?? 0) > 1) return `Up to ${validation!.maxPhotos} photos`;
  if (!CHOICES.includes(type)) return TYPES[type] ?? sentenceCase(type.replace(/_/g, " "));
  return `${type === "MULTIPLE_CHOICES" ? "Choose any" : "Choose one"}: ${(options ?? []).map((option) => formText(option)).join(", ") || "no choices yet"}`;
}

/** "Asked only when “Language barrier?” is “Yes”". Null for a question that is always asked. */
export function askedWhen(field: SafetyFormField, all: SafetyFormField[]): string | null {
  if (!field.visibleWhen) return null;
  const { field: id, equals } = field.visibleWhen;
  const other = all.find((one) => one.id === id);
  const answer = equals === true ? "ticked" : equals === false ? "not ticked" : `“${formText(String(equals))}”`;
  return other ? `Asked only when “${formText(other.label)}” is ${answer}` : "Never asked: the question it depends on is not on the form";
}

/** Lines of one group are numbered in the id: "crew__2__name". The questions repeat from line to line. */
const line = (id: string) => {
  const [, group, number] = /^(.+)__(\d+)__.+$/.exec(id) ?? [];
  return group ? { group, number: Number(number) } : null;
};

/** What a technician is asked: words to read are no question, and the lines of a group ask the same again. */
export const askedQuestions = (sections: SafetyFormSection[]) =>
  sections.flatMap((section) => section.fields).filter((field) => !field.type.startsWith("STATIC_") && (line(field.id)?.number ?? 1) === 1);

function Question({ field, asked }: { field: SafetyFormField; asked: string | null }) {
  return (
    <div className="min-w-0 break-words">
      <p className="whitespace-pre-line">
        {formText(field.label)}
        {field.required ? <span className="text-[13px] text-[#FFB900]"> · Required</span> : field.validation?.requiredInLine ? <span className="text-[13px] text-[#A1A1AA]"> · Required once the line is started</span> : null}
      </p>
      <p className="text-[13px] text-[#A1A1AA]">{answerKind(field)}</p>
      {asked ? <p className="text-[13px] text-[#A1A1AA]">{asked}</p> : null}
    </div>
  );
}

/** The form as a technician gets it: every question in order, how it is answered, and when it is asked. */
export function FormQuestions({ sections }: { sections: SafetyFormSection[] }) {
  const all = sections.flatMap((section) => section.fields);
  return (
    <>
      {sections.map((section) => {
        const conditions = section.fields.map((field) => askedWhen(field, all));
        // Said once when the whole section depends on one answer.
        const whole = section.fields.length > 1 && conditions[0] && conditions.every((one) => one === conditions[0]) ? conditions[0] : null;
        const fields: SafetyFormField[] = section.fields;
        const lines = new Map<string, number>();
        for (const field of section.fields) {
          const at = line(field.id);
          if (at) lines.set(at.group, Math.max(at.number, lines.get(at.group) ?? 0));
        }
        const shown = section.fields.filter((field) => (line(field.id)?.number ?? 1) === 1);
        const repeated = [...lines.values()].filter((count) => count > 1);
        return (
          <RecordPanel key={section.id} title={formText(section.title)}>
            {whole ? <p className="mb-3 font-sans text-[14px] leading-5 text-[#A1A1AA]">{whole}</p> : null}
            <RecordRows items={shown} getKey={(field) => field.id} render={(field) => <Question field={field} asked={whole ? null : askedWhen(field, all)} />} />
            {repeated.length ? (
              <p className="mt-3 border-t-[0.5px] border-[#27272A] pt-3 font-sans text-[14px] leading-5 text-[#A1A1AA]">
                The numbered questions are asked again for {repeated.map((count) => (count === 2 ? "line 2" : `lines 2 to ${count}`)).join(" and ")}. Those lines can stay empty{fields.some((field) => field.validation?.requiredInLine) ? "; one that is started needs its required answers" : ""}.
              </p>
            ) : null}
          </RecordPanel>
        );
      })}
    </>
  );
}
