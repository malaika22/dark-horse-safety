"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardBadge, DashboardSearchInput, DashboardToolbarButton, cn, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import { useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { formText } from "@/features/forms/form-text";
import { RecordLoad, useRecordData } from "@/features/records/record-list";
import { RecordEmpty, RecordHeader, RecordLink } from "@/features/records/record-parts";
import { useIsAdmin } from "@/features/settings/settings-frame";
import { safetyApi, type FormTemplate, type SafetyFormDetail, type SafetyFormSection } from "@/lib/safety-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { pushUrl, useUrlValue } from "@/lib/use-url-search";
import { CardBones, Skeleton } from "@/features/loading/skeletons";
import { FormReader } from "./form-reader";
import { askedQuestions, formStatus } from "./safety-form-questions";

/** Two of the approved papers are parts of the app, not forms to fill in. `form`: one there is for the same paper, and what to know about it. */
const BUILT_IN = [
  { title: "Sales Ticket", about: "Technicians fill it in on the phone for each job.", href: "/operations/sales-tickets" },
  { title: "Vendor Purchase Order", about: "The office makes it for a job.", href: "/operations/purchase-orders", form: "SF-FIELD-VENDOR-PO", formNote: "What is filed on it does not become a purchase order." },
];

const NEWER = "A newer approved version exists. Your form stays as it is until you change it.";

/** Where a template stands: the furthest any form made from it got. */
function standing({ forms }: FormTemplate): { label: string; variant: DashboardBadgeVariant } {
  const status = ["ACTIVE", "DRAFT", "ARCHIVED"].find((one) => forms.some((form) => form.status === one));
  return status ? formStatus(status) : { label: "Not used yet", variant: "neutral" };
}

const listed = ({ variant }: { variant: DashboardBadgeVariant }) => ({ label: "Already in the list", variant });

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

const GRID = "gap-3 grid-cols-[repeat(auto-fill,minmax(min(100%,220px),1fr))] md:grid-cols-[repeat(auto-fill,minmax(220px,1fr))] xl:grid-cols-[repeat(auto-fill,minmax(220px,1fr))]";

/** A small drawing of the paper: a line for each of its first questions. Only to look at. */
function Paper({ sections }: { sections?: SafetyFormSection[] }) {
  const fields = sections?.flatMap((section, at) => [{ title: true, id: `${at}` }, ...section.fields.slice(0, 3).map((field) => ({ title: false, id: field.id }))]).slice(0, 11) ?? Array.from({ length: 9 }, (_, at) => ({ title: at % 4 === 0, id: `line-${at}` }));
  return (
    <div aria-hidden className="h-28 overflow-hidden rounded-lg bg-[#27272A] px-5 pt-4">
      <div className="mx-auto h-full max-w-[120px] space-y-1.5 rounded-t-[4px] bg-[#E4E4E7] px-2.5 pt-2.5">
        {fields.map(({ title, id }) => (
          <span key={id} className={cn("block rounded-full", title ? "h-1 w-1/2 bg-[#71717A]" : "h-[3px] bg-[#C4C4CC]")} style={title ? undefined : { width: `${62 + ((id.length * 13) % 38)}%` }} />
        ))}
      </div>
    </div>
  );
}

/** One card is one click. */
function Card({ title, about, note, status, warn, sections, blank, disabled, onClick }: { title: string; about: string; note?: string; status?: { label: string; variant: DashboardBadgeVariant }; warn?: string; sections?: SafetyFormSection[]; blank?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex h-full w-full min-w-0 flex-col gap-3 rounded-xl border p-3 text-left font-sans text-[14px] leading-5 outline-none transition-colors hover:border-[#378ADD] focus-visible:border-[#378ADD] focus-visible:ring-1 focus-visible:ring-[#378ADD] disabled:opacity-50",
        blank ? "border-dashed border-[#378ADD]" : "border-[#27272A] bg-[#18181B]",
      )}
    >
      {blank ? <span aria-hidden className="flex h-28 items-center justify-center rounded-lg text-[40px] font-[300] leading-none text-[#7FB8F5]">+</span> : <Paper sections={sections} />}
      <span className="min-w-0 break-words">
        <span className="block text-[15px] font-[510] text-[#FAFAFA]">{title}</span>
        {note ? <span className="block text-[13px] text-[#A1A1AA]">{note}</span> : null}
        <span className="mt-1 block text-[#D4D4D8]">{about}</span>
      </span>
      {status || warn ? (
        <span className="mt-auto flex flex-wrap items-center gap-2">
          {status ? <DashboardBadge variant={status.variant}>{status.label}</DashboardBadge> : null}
          {warn ? <DashboardBadge variant="warning">{warn}</DashboardBadge> : null}
        </span>
      ) : null}
    </button>
  );
}

function Chooser() {
  const router = useRouter();
  const { askPrompt, dialogs } = useCrmDialogs();
  const { data, error, reload } = useRecordData("form-templates", () => safetyApi.formTemplates());
  // Only for the forms of the papers that are built into the app: without the list the page still works.
  const { data: list } = useRecordData("forms", () => safetyApi.listForms());
  const [busy, setBusy] = React.useState(false);
  const [q, setQ] = React.useState("");
  const code = useUrlValue("form");
  const looking = data?.items.find((item) => item.code === code);

  const make = async (create: () => Promise<{ data: SafetyFormDetail }>) => {
    setBusy(true);
    try {
      const { data: form } = await create();
      toastSuccess("Draft made. It reaches the phones when you publish it.");
      router.push(`/safety/forms/${form.id}?edit=1`);
    } catch (err) {
      toastApiError(err);
      setBusy(false);
    }
  };
  const blank = async () => {
    const title = (await askPrompt({ title: "New form for technicians", label: "Name of the form", confirmLabel: "Create draft" }))?.trim();
    if (title) await make(() => safetyApi.createForm(title));
  };

  if (!data)
    return (
      <RecordLoad
        what="the approved forms"
        error={error}
        onRetry={reload}
        skeleton={
          <Skeleton what="the approved forms">
            <CardBones count={12} lines={3} photo className={GRID} />
          </Skeleton>
        }
      />
    );
  if (looking) return <Look key={looking.code} template={looking} busy={busy} onPick={() => void make(() => safetyApi.createFromTemplate(looking.code))} />;

  const fits = ({ title, about }: { title: string; about: string }) => `${title} ${about}`.toLowerCase().includes(q.trim().toLowerCase());
  const cards = (approved: boolean) =>
    data.items.filter((item) => item.approved === approved && fits(item)).map((item) => (
      <Card key={item.code} title={item.title} about={item.about} note={count(askedQuestions(item.sections).length)} status={item.forms.length ? listed(standing(item)) : undefined} warn={onlyOlder(item) ? "Newer approved version" : undefined} sections={item.sections} onClick={() => pushUrl({ form: item.code })} />
    ));
  const builtIn = BUILT_IN.filter(fits).map((item) => {
    const made = item.form ? list?.items.find((form) => form.code === item.form) : undefined;
    return <Card key={item.title} title={item.title} about={made ? `${item.about} There is also a form in the list: ${formText(made.title)}. ${item.formNote}` : item.about} note="Part of the app" status={made && listed(formStatus(made.status))} onClick={() => router.push(item.href)} />;
  });
  const groups = [
    { title: "Approved forms", cards: [q.trim() ? null : <Card key="blank" blank title="Blank form" about="Write your own questions." disabled={busy} onClick={() => void blank()} />, ...cards(true)].filter(Boolean) },
    { title: "Single permits", cards: cards(false) },
    { title: "Built into the app", cards: builtIn },
  ].filter((group) => group.cards.length);

  return (
    <>
      {dialogs}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-sans text-[18px] font-[590] text-[#E4E4E7] md:text-[22px]">New form</h1>
        <DashboardSearchInput containerClassName="w-full flex-none sm:w-[280px]" aria-label="Search the forms to start from" placeholder="Search the forms to start from" value={q} onChange={(event) => setQ(event.target.value)} />
      </div>
      <p className="max-w-3xl font-sans text-[14px] leading-5 text-[#A1A1AA]">
        Pick a form to start from. You get a draft that you can read, change and publish. The forms do not ask who fills them in, when and where, nor the customer and work number of the job: the app keeps those by itself. On a form filed without a job, the customer is not known.
      </p>
      {groups.map((group) => (
        <section key={group.title} className="space-y-2">
          <h2 className="font-sans text-[15px] font-[590] text-[#E4E4E7]">{group.title}</h2>
          <div className={cn("grid", GRID)}>{group.cards}</div>
        </section>
      ))}
      {groups.length ? null : <RecordEmpty title="No form has these words" action={{ label: "Show all forms", onClick: () => setQ("") }} />}
    </>
  );
}

const onlyOlder = ({ forms }: FormTemplate) => forms.length > 0 && forms.every((form) => form.older);
const pickLabel = (template: FormTemplate) => (onlyOlder(template) ? "Use the newer version" : template.forms.length && template.forms.every((form) => form.differs) ? "Use this version" : template.forms.length ? "Make another copy" : "Use this form");

/** The forms that are there already for the same paper, so that a second one is not made by mistake. `differs`: another version of the same paper, and how it differs. */
function Made({ template }: { template: FormTemplate }) {
  return (
    <div className="mt-1 space-y-1 text-[#E4E4E7]">
      {template.forms.map((form) => (
        <p key={form.id}>
          Already in the list: <RecordLink href={`/safety/forms/${form.id}`}>{formText(form.title)}</RecordLink> ({formStatus(form.status).label}). {form.differs ? `Another version of this form: ${form.differs}.` : null}
        </p>
      ))}
      {onlyOlder(template) ? <p className="text-[#FFB900]">{NEWER}</p> : null}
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
      <FormReader title={template.title} sections={template.sections} />
    </div>
  );
}
