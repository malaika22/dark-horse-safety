"use client";

import * as React from "react";
import { DashboardToolbarButton } from "@dark-horse-safety/ui";
import { safetyApi, type SafetyFormField, type SafetyFormSection } from "@/lib/safety-api";
import { useUrlSearch } from "@/lib/use-url-search";
import { formText, versionName } from "@/features/forms/form-text";
import { RecordSkeleton } from "@/features/loading/skeletons";
import { RecordLoad, useRecordData } from "@/features/records/record-list";
import { RecordLink } from "@/features/records/record-parts";
import { askedWhen } from "./safety-form-questions";

const WRITE_IN: Record<string, { hint: string; tall?: boolean }> = {
  DATE: { hint: "Date" },
  TIME: { hint: "Time" },

  NUMBER: { hint: "Number" },
  PHOTO: { hint: "Photo", tall: true },
  SIGNATURE: { hint: "Signature", tall: true },
  DRAWING: { hint: "Drawing", tall: true },
  GPS: { hint: "Filled in by the phone: where it is" },
};

/** The place for the answer, empty. */
function Answer({ field }: { field: SafetyFormField }) {
  if (field.type.startsWith("STATIC_")) return null;
  const mark = (round: boolean) => <span aria-hidden className={`mt-0.5 inline-block size-4 shrink-0 border border-[#71717A] ${round ? "rounded-full" : "rounded-[3px]"}`} />;
  if (field.type === "CHECKBOX") return <span className="mt-2 flex gap-2">{mark(false)} Yes</span>;
  if (["DROPDOWN", "SINGLE_CHOICE", "MULTIPLE_CHOICES"].includes(field.type))
    return (
      <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
        {(field.options ?? []).map((option, index) => (
          <li key={index} className="flex gap-2">
            {mark(field.type !== "MULTIPLE_CHOICES")} {formText(option)}
          </li>
        ))}
      </ul>
    );
  const { hint, tall } = WRITE_IN[field.type] ?? { hint: field.placeholder ?? "" };
  return <div className={`mt-2 rounded-[6px] border border-[#3F3F46] px-3 py-2 text-[13px] text-[#A1A1AA] ${tall ? "h-20" : "h-9"}`}>{hint}</div>;
}

/** The form as it opens on the phone, with nothing filled in: on the screen as wide as a phone, on paper as wide as the page. */
export function BlankForm({ title, note, sections }: { title: string; note?: string; sections: SafetyFormSection[] }) {
  const all = sections.flatMap((section) => section.fields);
  return (
    <article aria-label={`Blank form: ${formText(title)}`} className="mx-auto w-full max-w-[420px] space-y-5 rounded-[12px] border-[0.5px] border-divider bg-panel p-4 font-sans text-[14px] leading-5 text-[#E4E4E7] print:max-w-none print:border-0 print:p-0">
      <header>
        <h1 className="break-words text-[18px] font-[590] leading-6 text-[#FAFAFA]">{formText(title)}</h1>
        {note ? <p className="text-[13px] text-[#A1A1AA]">{note}</p> : null}
      </header>
      {sections.map((section, at) => (
        <section key={section.id || at} className="space-y-4">
          <h2 className="break-words border-b-[0.5px] border-[#3F3F46] pb-1 text-[15px] font-[590] text-[#FAFAFA]">{formText(section.title)}</h2>
          {section.fields.map((field, index) => {
            const when = askedWhen(field, all);
            return (
              <div key={field.id || index} data-print-keep className="min-w-0 break-words">
                <p className="whitespace-pre-line">
                  {formText(field.label)}
                  {field.required ? <span className="text-[13px] text-[#FFB900]"> · Required</span> : null}
                </p>
                {when ? <p className="text-[13px] text-[#A1A1AA]">{when}</p> : null}
                <Answer field={field} />
              </div>
            );
          })}
        </section>
      ))}
      {all.length ? null : <p className="text-[#A1A1AA]">This form has no questions yet.</p>}
    </article>
  );
}

/** /safety/forms/<form>/preview: the form as it is now, or one version of it (?version=), blank. */
export function BlankFormPage({ formId }: { formId: string }) {
  const [version] = useUrlSearch("version");
  const { data, error, reload } = useRecordData(`${formId}|${version}`, async () => {
    if (version) return { data: { ...(await safetyApi.formVersion(formId, version)).data, note: versionName(version) as string | undefined } };
    const { data: form } = await safetyApi.getForm(formId);
    const now = form.status === "ACTIVE" ? `${versionName(form.version ?? "")}, on the phones now` : form.status === "DRAFT" ? "Draft: not on the phones" : form.clientHistory ? undefined : "Archived: not on the phones";
    return { data: { title: form.title, sections: form.sections, note: now } };
  });
  if (!data) return <RecordLoad what="the form" error={error} onRetry={reload} skeleton={<RecordSkeleton what="the form" left={[8, 5]} right={[]} />} />;
  return (
    <div className="space-y-4 bg-shell p-3 sm:p-5" data-print-root data-readable>
      <div className="mx-auto flex max-w-[420px] flex-wrap items-center justify-between gap-3 font-sans text-[14px] print:hidden">
        <RecordLink href={`/safety/forms/${formId}`}>Back to the form</RecordLink>
        <DashboardToolbarButton onClick={() => window.print()}>Print</DashboardToolbarButton>
      </div>
      <BlankForm title={data.title} note={data.note} sections={data.sections} />
    </div>
  );
}
