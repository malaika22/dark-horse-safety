"use client";

import * as React from "react";
import Link from "next/link";
import { DashboardBadge, DashboardPanel, DashboardToolbarButton, cn, personCase } from "@dark-horse-safety/ui";
import type { CrmJobPacket, FiledForm as JobForm } from "@/lib/crm-api";
import { formsApi, type FiledForm } from "@/lib/forms-api";
import { pushUrl, useUrlValue } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { useCanManage } from "@/features/app-shell/managers-only";
import { EmptyLine, Facts, RecordEmpty, RecordLink, RecordNeighbors, RecordPanel, RelatedList, RelatedRow } from "@/features/records/record-parts";
import { FormBody, FormSummary, RecordPageLink } from "./form-parts";
import { filledInFacts, formDate, formStatus } from "./form-page";
import { FormChanges, FormReviewBar, FormRounds } from "./form-review";
import { formName, formText, plainForm } from "./form-text";

// A job's forms, read on the job page: the list beside the open form.

const GROUPS: Array<{ kind: JobForm["kind"]; title: string }> = [
  { kind: "JSA", title: "Job safety analyses" },
  { kind: "PERMIT", title: "Permits" },
  { kind: "AIR", title: "Air quality and sampling" },
  { kind: "SITE", title: "Site equipment inspections" },
  { kind: "ASSET", title: "Asset inspections" },
  { kind: "CALIBRATION", title: "Monitor and calibration reports" },
  { kind: "SUBMITTAL", title: "Documentation submittals" },
  { kind: "AUDIT", title: "Audits" },
  { kind: "OTHER", title: "Other forms" },
];

/** Every problem text by form id; null when they could not be loaded, undefined until then. */
export type JobFormProblems = Record<string, string[]> | null | undefined;
export function useJobFormProblems(workOrderId: string, version: number) {
  const [problems, setProblems] = React.useState<JobFormProblems>();
  React.useEffect(() => {
    let live = true;
    formsApi
      .problems(workOrderId)
      .then((res) => live && setProblems(res.data))
      .catch(() => live && setProblems(null));
    return () => {
      live = false;
    };
  }, [workOrderId, version]);
  return problems;
}

/** A draft has no id to open; its number still names it in the address. */
const keyOf = (form: JobForm) => form.id ?? `draft-${form.number ?? form.name}`;
const problemsOf = (form: JobForm, problems: JobFormProblems) => (form.id ? (problems?.[form.id] ?? []) : []);
const UNCHECKED = "The forms could not be checked for problems. Refresh to try again.";

/** Opens the form on this page, as a step that Back undoes. The address also works in a new tab or sent to someone. */
function FormLink({ formKey, current, className, children, ...props }: { formKey: string; current?: boolean; className?: string; children: React.ReactNode; "data-form"?: string }) {
  return (
    <a
      {...props}
      href={`?tab=forms&form=${encodeURIComponent(formKey)}`}
      aria-current={current ? "true" : undefined}
      className={className}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        openForm(formKey);
      }}
    >
      {children}
    </a>
  );
}

const PANE = "job-form-title";
function openForm(formKey: string) {
  pushUrl({ tab: "forms", form: formKey });
  // Keyboard and screen reader follow to the form. After the paint: on a phone its title is hidden until then.
  window.setTimeout(() => {
    const title = document.getElementById(PANE);
    title?.focus({ preventScroll: true });
    title?.scrollIntoView({ block: "nearest" });
  });
}
function closeForm(formKey: string) {
  pushUrl({ form: "" });
  window.setTimeout(() => document.querySelector<HTMLElement>(`[data-form="${CSS.escape(formKey)}"]`)?.focus());
}

const whoAndWhen = (form: JobForm) => [form.date ? formatYardDate(form.date) : null, form.by && personCase(form.by)].filter(Boolean).join(" · ");

/** On the job's Overview: each form in a line, the ones with a problem first. */
export function JobFormsSummary({ packet, problems }: { packet: CrmJobPacket; problems: JobFormProblems }) {
  return (
    <>
      <RelatedList
        title="Safety forms"
        icon="clipboard"
        items={wrongFirst(packet.forms, problems)}
        getKey={(form, index) => `${keyOf(form)}-${index}`}
        render={(form) => (
          <RelatedRow
            title={
              <FormLink formKey={keyOf(form)} className="underline decoration-[#52525B] underline-offset-2 hover:decoration-current">
                {formName(form.name)}
              </FormLink>
            }
            meta={[whoAndWhen(form), form.draft ? "Draft, not sent yet" : form.returned ? "Returned to the technician" : null, problemText(problemsOf(form, problems), "Problem: ")]}
          />
        )}
      />
      {problems === null && packet.forms.length ? <EmptyLine>{UNCHECKED}</EmptyLine> : null}
    </>
  );
}

/** In words and in color. */
function problemText(texts: string[], word = "") {
  if (!texts.length) return null;
  return (
    <span className="text-[#FF8A8C]">
      {word}
      {texts.join("; ")}
    </span>
  );
}

/** Those with a problem first, as on the Overview: a short list never hides them. */
const wrongFirst = (forms: JobForm[], problems: JobFormProblems) => {
  const wrong = forms.filter((form) => problemsOf(form, problems).length);
  return [...wrong, ...forms.filter((form) => !wrong.includes(form))];
};

const STATES = { NOT_FILED: "Not filed", FILED: "Filed", RETURNED: "Returned", APPROVED: "Approved" } as const;

/** What the job needs, when it is due and where it stands. The client's own jobs have no such list. */
function RequiredForms({ packet, onRequest, onAllowStart }: { packet: CrmJobPacket; onRequest?: (name: string) => void; onAllowStart?: () => void }) {
  const finished = ["COMPLETE", "ARCHIVED"].includes(packet.status);
  if (!packet.formsNeeded.length) {
    return (
      <div className="px-3">
        <EmptyLine>No form is required for this job.</EmptyLine>
      </div>
    );
  }
  return (
    <section aria-label="Required forms" className="px-3">
      <h3 className="font-sans text-[13px] leading-5 text-[#A1A1AA]">Required forms · {packet.formsNeeded.length}</h3>
      <ul className="mt-2 space-y-2 font-sans text-[14px] leading-5 text-[#E4E4E7]">
        {packet.formsNeeded.map((form) => {
          const due = form.state === "NOT_FILED" || form.state === "RETURNED";
          return (
            <li key={form.formId ?? form.name} className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 break-words">
                {form.submissionId ? (
                  <FormLink formKey={form.submissionId} className="underline decoration-[#52525B] underline-offset-2 hover:decoration-current">
                    {formText(form.name)}
                  </FormLink>
                ) : (
                  formText(form.name)
                )}
                <span className="block text-[13px] text-[#A1A1AA]">
                  {form.stage === "BEFORE_WORK" ? "Before work" : "Before closeout"} · <span className={due && !finished ? "text-[#FFB900]" : undefined}>{STATES[form.state]}</span>
                </span>
              </span>
              {form.state === "NOT_FILED" && onRequest ? (
                <DashboardToolbarButton aria-label={`Request ${formText(form.name)}`} onClick={() => onRequest(form.name)}>
                  Request
                </DashboardToolbarButton>
              ) : null}
            </li>
          );
        })}
      </ul>
      {packet.startRefused ? (
        <div className="mt-3 space-y-2 font-sans text-[13px] leading-5 text-[#FFB900]">
          <p>The technician can&apos;t start this job until the before-work forms are sent.</p>
          {onAllowStart ? <DashboardToolbarButton onClick={onAllowStart}>Allow the start</DashboardToolbarButton> : null}
        </div>
      ) : null}
    </section>
  );
}

const FIRST = 5;

function FormGroup({ title, forms, open, problems }: { title: string; forms: JobForm[]; open?: string; problems: JobFormProblems }) {
  const [all, setAll] = React.useState(false);
  if (!forms.length) return null;
  const wrong = forms.filter((form) => problemsOf(form, problems).length).length;
  // The open form always shows, wherever it is in the list, and so does every form with a problem (they come first).
  const first = Math.max(FIRST, wrong);
  const shown = all ? forms : forms.filter((form, index) => index < first || keyOf(form) === open);
  return (
    <section aria-label={title}>
      <h3 className="px-3 font-sans text-[13px] leading-5 text-[#A1A1AA]">
        {title} · {forms.length}
        {wrong && forms.length > 1 ? <span className="text-[#FF8A8C]"> · {wrong} with a problem</span> : null}
      </h3>
      <ul className="mt-1 space-y-0.5 font-sans text-[14px] leading-5 text-[#E4E4E7]">
        {shown.map((form, index) => {
          const current = keyOf(form) === open;
          return (
            <li key={`${keyOf(form)}-${index}`}>
              <FormLink
                formKey={keyOf(form)}
                data-form={keyOf(form)}
                current={current}
                className={cn(
                  "block break-words rounded-md border-l-[3px] border-transparent px-3 py-2 hover:bg-white/5",
                  current && "@3xl/forms:border-[#E4E4E7] @3xl/forms:bg-white/10",
                )}
              >
                {formName(form.name)}
                <span className="block text-[13px] text-[#A1A1AA]">
                  {[whoAndWhen(form), form.devices ? `${form.devices} ${form.devices === 1 ? "device" : "devices"}` : null, form.assets?.length === 1 ? form.assets[0]!.code : form.assets?.length ? `${form.assets.length} assets` : null]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                {form.draft || form.returned ? <DashboardBadge className="mt-1">{form.draft ? "Draft" : "Returned"}</DashboardBadge> : null}
                <span className="block text-[13px]">{problemText(problemsOf(form, problems))}</span>
              </FormLink>
            </li>
          );
        })}
      </ul>
      {forms.length > first ? (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll((v) => !v)}
          className="mx-3 mt-1 font-sans text-[13px] leading-6 text-[#A1A1AA] underline underline-offset-2 hover:text-[#E4E4E7]"
        >
          {all ? "Show fewer" : `View all ${forms.length}`}
        </button>
      ) : null}
    </section>
  );
}

/** The job's forms on the left, the open one on the right. Where there is no room for two (a phone): the list, then one form with a way back. */
export function JobFormsTab({
  packet,
  problems,
  onRequest,
  onAllowStart,
  onDecided,
}: {
  packet: CrmJobPacket;
  problems: JobFormProblems;
  /** Only for roles and jobs that can still ask for one. */
  onRequest?: (name: string) => void;
  /** Managers: let the work start without the forms. */
  onAllowStart?: () => void;
  /** A form was approved or returned: the job may stand differently now. */
  onDecided: () => void;
}) {
  const picked = useUrlValue("form");
  // In the order of the list, so "next" is the line below.
  const forms = GROUPS.flatMap(({ kind }) => wrongFirst(packet.forms.filter((form) => form.kind === kind), problems));
  const index = picked ? forms.findIndex((form) => keyOf(form) === picked) : 0;
  const form = forms[index];
  // Their order depends on the problems, so nothing moves or opens before those are in.
  if (problems === undefined) {
    return (
      <DashboardPanel className="min-h-[70dvh] animate-pulse motion-reduce:animate-none">
        <span role="status" className="sr-only">Loading the forms</span>
      </DashboardPanel>
    );
  }
  // The required ones are listed with their state; what is left is only on the closeout's own list.
  const missing = packet.imported ? packet.missingForms : packet.missingForms.filter((name) => !packet.formsNeeded.some((form) => form.name === name));
  const step = (to: number) => (forms[to] ? () => openForm(keyOf(forms[to]!)) : null);
  return (
    <div className="@container/forms">
      <div className="grid grid-cols-1 items-start gap-4 @3xl/forms:grid-cols-[280px_minmax(0,1fr)] @5xl/forms:grid-cols-[320px_minmax(0,1fr)]">
        <nav
          aria-label="Forms on this job"
          className={cn(
            "min-w-0 @3xl/forms:sticky @3xl/forms:top-3 @3xl/forms:max-h-[calc(100dvh-96px)] @3xl/forms:overflow-y-auto",
            picked && "@max-3xl/forms:hidden",
          )}
        >
          <DashboardPanel className="space-y-5 px-1 py-4">
            {packet.imported || (missing.length && !packet.formsNeeded.length) ? null : <RequiredForms packet={packet} onRequest={onRequest} onAllowStart={onAllowStart} />}
            {missing.length ? (
              <section aria-label="Missing forms" className="px-3">
                <h3 className="font-sans text-[13px] leading-5 text-[#FFB900]">Missing · {missing.length}</h3>
                <ul className="mt-2 space-y-2 font-sans text-[14px] leading-5 text-[#E4E4E7]">
                  {missing.map((name, i) => (
                    <li key={`${name}-${i}`} className="flex flex-wrap items-center justify-between gap-2">
                      <span className="min-w-0 break-words">{formText(name)}</span>
                      {onRequest ? (
                        <DashboardToolbarButton aria-label={`Request ${formText(name)}`} onClick={() => onRequest(name)}>
                          Request
                        </DashboardToolbarButton>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            {GROUPS.map(({ kind, title }) => (
              <FormGroup key={kind} title={title} forms={forms.filter((item) => item.kind === kind)} open={form && keyOf(form)} problems={problems} />
            ))}
            {problems === null && forms.length ? (
              <div className="px-3">
                <EmptyLine>{UNCHECKED}</EmptyLine>
              </div>
            ) : null}
          </DashboardPanel>
        </nav>
        <div className={cn("@container/form min-w-0 space-y-4", !picked && "@max-3xl/forms:hidden")}>
          {picked ? (
            <button
              type="button"
              onClick={() => closeForm(picked)}
              className="font-sans text-[14px] leading-6 text-[#D4D4D8] underline decoration-[#52525B] underline-offset-2 hover:decoration-current @3xl/forms:hidden"
            >
              <span aria-hidden>‹ </span>All forms on this job
            </button>
          ) : null}
          {form ? (
            <FormPane
              key={keyOf(form)}
              form={form}
              onDecided={onDecided}
              neighbors={forms.length > 1 ? <RecordNeighbors what="form" position={index + 1} total={forms.length} onPrevious={step(index - 1)} onNext={step(index + 1)} /> : null}
            />
          ) : forms.length ? (
            <RecordEmpty icon="clipboard" title="This form is not on this job" why="The link may be for another job." action={{ label: "Open the first form", onClick: () => openForm(keyOf(forms[0]!)) }} />
          ) : (
            <RecordEmpty icon="clipboard" title="No forms filed yet" why="The forms this job still needs are in the list." />
          )}
        </div>
      </div>
    </div>
  );
}

/** One form of the job. Its name, date and person come from the list, so the top is there at once and nothing moves when the answers arrive. */
function FormPane({ form, neighbors, onDecided }: { form: JobForm; neighbors: React.ReactNode; onDecided: () => void }) {
  const canManage = useCanManage();
  const [version, setVersion] = React.useState(0);
  const [result, setResult] = React.useState<{ version: number; filed?: FiledForm } | null>(null);
  const { id } = form;
  React.useEffect(() => {
    if (!id) return;
    let live = true;
    formsApi
      .get(id)
      .then((res) => live && setResult({ version, filed: plainForm(res.data) }))
      .catch(() => live && setResult({ version }));
    return () => {
      live = false;
    };
  }, [id, version]);
  const loading = Boolean(id) && result?.version !== version;
  const filed = result?.filed;
  const status = filed && formStatus(filed);
  const who = [
    { label: "Filed by", value: filed?.filedBy ? <RecordLink href={filed.filedBy.employeeId ? `/hr/employees/${filed.filedBy.employeeId}` : null}>{filed.filedBy.name}</RecordLink> : form.by && personCase(form.by) },
    { label: "Filed", value: (filed && formDate(filed)) ?? (form.date ? formatYardDate(form.date) : null) },
    ...(filed ? filledInFacts(filed) : []),
  ];
  return (
    <article aria-labelledby={PANE} aria-busy={loading} className="space-y-4">
      <DashboardPanel className="p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 font-sans">
            {/* On the number's line, so that the status that comes with the answers moves nothing. */}
            <p className="flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1 break-words text-[13px] leading-5 text-[#A1A1AA]">
              {form.number}
              {status ? <DashboardBadge variant={status.variant}>{status.label}</DashboardBadge> : form.draft || form.returned ? <DashboardBadge>{form.draft ? "Draft" : "Returned"}</DashboardBadge> : null}
            </p>
            <h2 id={PANE} tabIndex={-1} className="scroll-mt-4 break-words text-[18px] font-[590] leading-6 text-[#E4E4E7] outline-offset-4">
              {formName(form.name)}
            </h2>
          </div>
          {neighbors}
        </div>
        {/* Room for two rows of the summary while it loads. */}
        <div className="mt-3 min-h-[106px] border-t-[0.5px] border-[#27272A] pt-3">
          {filed ? <FormSummary form={filed} more={who} /> : <Facts items={who} className="grid-cols-2 @2xl/form:grid-cols-4" />}
        </div>
        {filed ? (
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1">
            <RecordLink href={`/forms/${encodeURIComponent(filed.id)}`} className="font-sans text-[14px] text-[#D4D4D8]">
              Open full page
            </RecordLink>
            <RecordLink href={`/forms/${encodeURIComponent(filed.id)}?print=1`} className="font-sans text-[14px] text-[#D4D4D8]">
              Print
            </RecordLink>
            <RecordPageLink form={filed} />
            {filed.extendHref && canManage ? (
              <RecordLink href={filed.extendHref} className="font-sans text-[14px] text-[#D4D4D8]">
                Extend this permit
              </RecordLink>
            ) : null}
          </div>
        ) : (
          <div className="mt-3 h-6" />
        )}
      </DashboardPanel>
      {filed ? (
        <>
          <FormReviewBar
            form={filed}
            onDecided={() => {
              setVersion((v) => v + 1);
              onDecided();
            }}
          />
          <FormChanges form={filed} />
          <FormBody form={filed} />
          <FormRounds form={filed} />
        </>
      ) : loading ? (
        <div role="status" className="min-h-[70dvh] space-y-4">
          <span className="sr-only">Loading the form</span>
          {[0, 1, 2].map((n) => (
            <DashboardPanel key={n} className="h-40 animate-pulse motion-reduce:animate-none">
              {null}
            </DashboardPanel>
          ))}
        </div>
      ) : (
        <NotOpen form={form} onRetry={id ? () => setVersion((v) => v + 1) : undefined} />
      )}
    </article>
  );
}

/** A draft, or a form that did not load: what the list knows about it is above; here is why, and today's page for it. */
function NotOpen({ form, onRetry }: { form: JobForm; onRetry?: () => void }) {
  return (
    <>
      <RecordEmpty
        icon="document"
        kind={onRetry ? "failed" : "none"}
        title={onRetry ? "The answers could not be loaded" : "This form is not sent yet"}
        why={onRetry ? null : "It was started on the phone app. Its answers show here once it is sent."}
        action={onRetry && { label: "Try again", onClick: onRetry }}
        link={form.href && !form.href.startsWith("/forms/") ? { label: "Open its own page", href: form.href } : null}
      />
      {form.assets?.length ? (
        <RecordPanel title={`Assets on the form · ${form.assets.length}`}>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 font-sans text-[14px] leading-6 text-[#E4E4E7]">
            {form.assets.map((asset) => (
              <li key={asset.href}>
                <Link href={asset.href} className="underline decoration-[#52525B] underline-offset-2">
                  {asset.code}
                </Link>
              </li>
            ))}
          </ul>
        </RecordPanel>
      ) : null}
    </>
  );
}
