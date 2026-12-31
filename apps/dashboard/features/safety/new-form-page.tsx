"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardBadge, DashboardPanel, DashboardToolbarButton, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import { useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { formText } from "@/features/forms/form-text";
import { RecordLoad, useRecordData } from "@/features/records/record-list";
import { RecordEmpty, RecordHeader, RecordLink, RecordPanel, RecordRows } from "@/features/records/record-parts";
import { useIsAdmin } from "@/features/settings/settings-frame";
import { safetyApi, type FormTemplate, type SafetyFormDetail } from "@/lib/safety-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { pushUrl, useUrlValue } from "@/lib/use-url-search";
import { LinesSkeleton } from "@/features/loading/skeletons";
import { FormQuestions, askedQuestions, formStatus } from "./safety-form-questions";

/** Two of the approved papers are parts of the app, not forms to fill in. `form`: one there is for the same paper, and what to know about it. */
const BUILT_IN = [
  { title: "Sales Ticket", about: "Technicians fill it in on the phone for each job.", href: "/operations/sales-tickets", link: "Open sales tickets" },
  { title: "Vendor Purchase Order", about: "The office makes it for a job.", href: "/operations/purchase-orders", link: "Open purchase orders", form: "SF-FIELD-VENDOR-PO", formNote: "What is filed on it does not become a purchase order." },
];

const NEWER = "A newer approved version exists. Your form stays as it is until you change it.";

/** Where a template stands: the furthest any form made from it got. */
function standing({ forms }: FormTemplate): { label: string; variant: DashboardBadgeVariant } {
  const status = ["ACTIVE", "DRAFT", "ARCHIVED"].find((one) => forms.some((form) => form.status === one));
  return status ? formStatus(status) : { label: "Not used yet", variant: "neutral" };
}

const count = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "question" : "questions"}`;

/** Safety → Form templates → New form: a form the client approved, or an empty one. Both start as a draft. */
export function NewFormPage() {
  useSetHeaderBreadcrumb("Safety & Comp. / Forms / New form");
  return (
    <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
      {useIsAdmin() ? <Chooser /> : <RecordEmpty title="Only an admin can add a form" link={{ label: "Back to the forms", href: "/safety/forms" }} />}
    </div>
  );
}

function Chooser() {
  const router = useRouter();
  const { askPrompt, dialogs } = useCrmDialogs();
  const { data, error, reload } = useRecordData("form-templates", () => safetyApi.formTemplates());
  // Only for the forms of the papers that are built into the app: without the list the page still works.
  const { data: list } = useRecordData("forms", () => safetyApi.listForms());
  const [busy, setBusy] = React.useState(false);
  const code = useUrlValue("form");
  const looking = data?.items.find((item) => item.code === code);

  const make = async (create: () => Promise<{ data: SafetyFormDetail }>) => {
    setBusy(true);
    try {
      const { data: form } = await create();
      toastSuccess("Draft made. It reaches the phones when you publish it.");
      router.push(`/safety/forms/${form.id}`);
    } catch (err) {
      toastApiError(err);
      setBusy(false);
    }
  };
  const pick = (template: FormTemplate) => void make(() => safetyApi.createFromTemplate(template.code));
  const blank = async () => {
    const title = (await askPrompt({ title: "New form for technicians", label: "Name of the form", confirmLabel: "Create draft" }))?.trim();
    if (title) await make(() => safetyApi.createForm(title));
  };

  if (!data) {
    return (
      <DashboardPanel className="p-4">
        <RecordLoad what="the approved forms" error={error} onRetry={reload} skeleton={<LinesSkeleton what="the approved forms" lines={10} />} />
      </DashboardPanel>
    );
  }
  if (looking) return <Look key={looking.code} template={looking} busy={busy} onPick={() => pick(looking)} />;

  const group = (approved: boolean) => (
    <RecordRows
      items={data.items.filter((item) => item.approved === approved)}
      getKey={(item) => item.code}
      render={(item) => (
        <Choice title={item.title} about={item.about} note={count(askedQuestions(item.sections).length)} status={standing(item)} more={<Made template={item} />}>
          <DashboardToolbarButton onClick={() => pushUrl({ form: item.code })} aria-label={`See the questions of ${item.title}`}>
            See the questions
          </DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" disabled={busy} onClick={() => pick(item)} aria-label={`${pickLabel(item)}: ${item.title}`}>
            {pickLabel(item)}
          </DashboardToolbarButton>
        </Choice>
      )}
    />
  );

  return (
    <>
      {dialogs}
      <p className="max-w-3xl font-sans text-[14px] leading-5 text-[#A1A1AA]">
        Pick a form to start from. You get a draft that you can read, change and publish. The forms do not ask who fills them in, when and where, nor the customer and work number of the job: the app keeps those by itself. On a form filed without a job, the customer is not known.
      </p>
      <RecordPanel title="Approved forms">{group(true)}</RecordPanel>
      <RecordPanel title="Single permits">{group(false)}</RecordPanel>
      <RecordPanel title="Built into the app">
        <RecordRows
          items={BUILT_IN}
          getKey={(item) => item.title}
          render={(item) => (
            <Choice title={item.title} about={item.about} more={item.form ? <Listed forms={list?.items.filter((form) => form.code === item.form) ?? []} note={item.formNote} /> : null}>
              <RecordLink href={item.href}>{item.link}</RecordLink>
            </Choice>
          )}
        />
      </RecordPanel>
      <RecordPanel title="Blank form">
        <Choice about="Write your own questions.">
          <DashboardToolbarButton disabled={busy} onClick={() => void blank()}>
            Start a blank form
          </DashboardToolbarButton>
        </Choice>
      </RecordPanel>
    </>
  );
}

const onlyOlder = ({ forms }: FormTemplate) => forms.length > 0 && forms.every((form) => form.older);
/** `differs`: another version of the same paper, and how it differs. */
type Listed = Pick<FormTemplate["forms"][number], "id" | "title" | "status"> & { differs?: string };
const pickLabel = (template: FormTemplate) => (onlyOlder(template) ? "Use the newer version" : template.forms.length && template.forms.every((form: Listed) => form.differs) ? "Use this version" : template.forms.length ? "Make another copy" : "Use this form");

function Choice({ title, about, note, status, more, children }: { title?: string; about: string; note?: string; status?: { label: string; variant: DashboardBadgeVariant }; more?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 font-sans text-[14px] leading-5 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <div className="min-w-0 break-words">
        {title ? (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[15px] font-[510] text-[#E4E4E7]">
            {title}
            {status ? <DashboardBadge variant={status.variant}>{status.label}</DashboardBadge> : null}
          </p>
        ) : null}
        <p className="text-[#A1A1AA]">{about}</p>
        {note ? <p className="text-[13px] text-[#A1A1AA]">{note}</p> : null}
        {more}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

/** The forms that are there already for the same paper, so that a second one is not made by mistake. */
function Made({ template }: { template: FormTemplate }) {
  return (
    <>
      <Listed forms={template.forms} />
      {onlyOlder(template) ? <p className="mt-1 text-[13px] text-[#FFB900]">{NEWER}</p> : null}
    </>
  );
}

function Listed({ forms, note }: { forms: Listed[]; note?: string }) {
  if (!forms.length) return null;
  return (
    <div className="mt-1 space-y-1 text-[13px] text-[#E4E4E7]">
      {forms.map((form) => (
        <p key={form.id}>
          Already in the list: <RecordLink href={`/safety/forms/${form.id}`}>{formText(form.title)}</RecordLink> ({formStatus(form.status).label}).{" "}
          {form.differs ? `Another version of this form: ${form.differs}.` : note}
        </p>
      ))}
    </div>
  );
}

/** The questions of one template before it is picked. */
function Look({ template, busy, onPick }: { template: FormTemplate; busy: boolean; onPick: () => void }) {
  const top = React.useRef<HTMLDivElement>(null);
  // The list may have been scrolled far down.
  React.useEffect(() => {
    top.current?.scrollIntoView();
  }, []);
  const questions = askedQuestions(template.sections);
  return (
    <div ref={top} className="space-y-4">
      <RecordHeader
        title={template.title}
        status={standing(template)}
        facts={[
          { label: "Questions", value: questions.length.toLocaleString("en-US") },
          { label: "Required", value: questions.filter((field) => field.required).length.toLocaleString("en-US") },
        ]}
        actions={
          <>
            <DashboardToolbarButton onClick={() => pushUrl({ form: "" })}>All forms</DashboardToolbarButton>
            <DashboardToolbarButton variant="primary" disabled={busy} onClick={onPick}>
              {pickLabel(template)}
            </DashboardToolbarButton>
          </>
        }
      />
      <div className="font-sans text-[14px] leading-5 text-[#A1A1AA]">
        <p>{template.about}</p>
        <Made template={template} />
      </div>
      <FormQuestions sections={template.sections} />
    </div>
  );
}
