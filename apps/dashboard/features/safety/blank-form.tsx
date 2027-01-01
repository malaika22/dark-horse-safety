"use client";

import * as React from "react";
import { DashboardToolbarButton } from "@dark-horse-safety/ui";
import { safetyApi, type SafetyFormSection } from "@/lib/safety-api";
import { useUrlSearch } from "@/lib/use-url-search";
import { formText, versionName } from "@/features/forms/form-text";
import { RecordSkeleton } from "@/features/loading/skeletons";
import { RecordLoad, useRecordData } from "@/features/records/record-list";
import { RecordLink } from "@/features/records/record-parts";
import { FormReader } from "./form-reader";
import { PhoneQuestion } from "./phone-view";

/** The whole form with nothing filled in, every line of it, for paper. */
export function BlankForm({ title, note, sections }: { title: string; note?: string; sections: SafetyFormSection[] }) {
  const all = sections.flatMap((section) => section.fields);
  return (
    <article aria-label={`Blank form: ${formText(title)}`} className="space-y-5 font-sans text-[14px] leading-5">
      <header>
        <h1 className="break-words text-[18px] font-[590] leading-6 text-[#FAFAFA]">{formText(title)}</h1>
        {note ? <p className="text-[13px]">{note}</p> : null}
      </header>
      {sections.map((section, at) => (
        <section key={section.id || at} className="space-y-4">
          <h2 className="break-words border-b-[0.5px] border-[#3F3F46] pb-1 text-[15px] font-[590] text-[#FAFAFA]">{formText(section.title)}</h2>
          {section.fields.map((field, index) => <PhoneQuestion key={field.id || index} field={field} all={all} />)}
        </section>
      ))}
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
      <div className="flex flex-wrap items-start justify-between gap-3 font-sans text-[14px] leading-5 print:hidden">
        <div className="min-w-0">
          <h1 className="break-words text-[18px] font-[590] text-[#E4E4E7] md:text-[22px]">{formText(data.title)}</h1>
          {data.note ? <p className="text-[#A1A1AA]">{data.note}</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <RecordLink href={`/safety/forms/${formId}`}>Back to the form</RecordLink>
          <DashboardToolbarButton onClick={() => window.print()}>Print a blank one</DashboardToolbarButton>
        </div>
      </div>
      <div className="print:hidden">
        <FormReader title={data.title} sections={data.sections} phone={!version} />
      </div>
      <div className="hidden print:block">
        <BlankForm title={data.title} note={data.note} sections={data.sections} />
      </div>
    </div>
  );
}
