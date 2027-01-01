"use client";

import * as React from "react";
import { DashboardBadge, DashboardPanel, DashboardToggle, nameCase, personCase, sentenceCase, useConfirm } from "@dark-horse-safety/ui";
import { crmApi, type CrmFormRule } from "@/lib/crm-api";
import { safetyApi, type PhoneProblem, type SafetyFormDetail, type SafetyFormListItem, type SafetyFormSection, type SafetyFormVersion, type UpdateSafetyFormInput } from "@/lib/safety-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { pushUrl, useDebouncedValue } from "@/lib/use-url-search";
import { formatYardDateTime } from "@/lib/yard-time";
import { ruleStage } from "@/features/crm/form-rules-page";
import { useSession } from "@/features/app-shell/session-context";
import { formText, versionName } from "@/features/forms/form-text";
import { TableSkeleton } from "@/features/loading/skeletons";
import { RecordLoad, useRecordData } from "@/features/records/record-list";
import { EmptyLine, RecordEmpty, RecordLink, RecordPanel, RecordRows, RelatedRow } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { useIsAdmin } from "@/features/settings/settings-frame";

// The tabs of a form made for the phones, next to its questions and its filed forms.

const note = "font-sans text-[14px] leading-5 text-[#A1A1AA]";

/** The phone check of questions that are being changed, a moment after the last change. Null while nothing was checked yet. */
export function usePhoneCheck(sections: SafetyFormSection[], on: boolean) {
  const [problems, setProblems] = React.useState<PhoneProblem[] | null>(null);
  const text = useDebouncedValue(JSON.stringify(sections), 600);
  React.useEffect(() => {
    if (!on) return;
    let live = true;
    safetyApi
      .checkForm(JSON.parse(text) as SafetyFormSection[])
      .then((res) => live && setProblems(res.data.phoneCheck))
      // Publishing checks again, so a check that did not arrive stops nobody.
      .catch(() => live && setProblems(null));
    return () => {
      live = false;
    };
  }, [text, on]);
  return on ? problems : null;
}

/** Whether the phone can use the form, and what is in the way if not. Before it is published, and while it is changed. */
export function PhoneCheck({ problems }: { problems: PhoneProblem[] }) {
  if (!problems.length) return <p className={note}>The phone can read this form: every question can be shown and answered.</p>;
  return (
    <DashboardPanel className="space-y-2 border-[#633806] p-4 font-sans text-[14px] leading-5 text-[#E4E4E7]">
      <h2 className="font-[590] text-[#FAC775]">The phone can&apos;t use this form yet</h2>
      <ul className="list-disc space-y-1 pl-5">
        {problems.map(({ message }, index) => (
          <li key={index} className="break-words">{message}</li>
        ))}
      </ul>
    </DashboardPanel>
  );
}

/**
 * Deletes a draft after asking. `canDelete` says who is offered it; the server refuses, with the reason, a form that was on
 * the phones or that a filing, a rule or a job points at. Put `dialog` on the page.
 */
export function useDeleteDraft(onDeleted: () => void) {
  const { user } = useSession();
  const isAdmin = useIsAdmin();
  const [confirm, dialog] = useConfirm();
  const canDelete = (form: SafetyFormListItem) => form.status === "DRAFT" && !form.clientHistory && (isAdmin || Boolean(user && form.createdById === user.id));
  const remove = async (form: SafetyFormListItem) => {
    if (!(await confirm(`Delete the draft “${formText(form.title)}”? Its questions are gone for good. Technicians never had it.`, { confirmLabel: "Delete the draft", destructive: true }))) return;
    try {
      await safetyApi.deleteForm(form.id);
      toastSuccess("Draft deleted");
      onDeleted();
    } catch (err) {
      toastApiError(err);
    }
  };
  return { canDelete, remove, dialog };
}

/** What happens with a form once it is filed, and who can file it. `onSave` is left out for people who may not change it. */
export function FormSettings({ form, busy, onSave }: { form: SafetyFormDetail; busy: boolean; onSave?: (change: UpdateSafetyFormInput) => void }) {
  const row = (title: string, about: string, on: boolean, change: UpdateSafetyFormInput) => (
    <div className="flex items-start justify-between gap-6 font-sans">
      <div className="min-w-0">
        <p className="text-[15px] leading-5 text-[#FAFAFA]">{title}</p>
        <p className="mt-1 max-w-[70ch] text-[14px] leading-5 text-[#A1A1AA]">{about}</p>
      </div>
      {onSave ? (
        <DashboardToggle label={on ? "Yes" : "No"} checked={on} onCheckedChange={() => { if (!busy) onSave(change); }} className="w-auto shrink-0 border-0 bg-transparent p-0" />
      ) : (
        <span className="shrink-0 text-[14px] text-[#E4E4E7]">{on ? "Yes" : "No"}</span>
      )}
    </div>
  );
  return (
    <RecordPanel title="Settings">
      <div className="space-y-5">
        {row(
          "Needs approval",
          form.needsApproval
            ? "Each one that is filed waits in the review list until a manager opens it and approves or returns it. Approving is final."
            : "Each one counts as filed at once and does not go to the review list. A manager can still open it and return it. Forms filed before this was changed stay as they are.",
          form.needsApproval,
          { needsApproval: !form.needsApproval },
        )}
        {row(
          "Only admins and supervisors can file it",
          form.managersOnly
            ? "Technicians don't get this form in their list. One whose job requires it can still fill it in, so the job can go on."
            : "Everyone with the phone app can fill it in.",
          form.managersOnly,
          { managersOnly: !form.managersOnly },
        )}
        {onSave ? null : <p className={note}>{form.status === "ACTIVE" ? "This form is on the phones, so only an admin can change this." : "Only admins and supervisors can change this."}</p>}
      </div>
    </RecordPanel>
  );
}

const ruleColumns: RecordColumn<CrmFormRule>[] = [
  { id: "customer", header: "Applies to", cell: (rule) => (rule.customer ? nameCase(rule.customer.name) : "All customers") },
  { id: "jobType", header: "Job type", cell: (rule) => (rule.jobType ? sentenceCase(rule.jobType) : "All job types") },
  { id: "stage", header: "Needed", cell: (rule) => ruleStage(rule.stage) },
  { id: "on", header: "Rule", cell: (rule) => <DashboardBadge variant={rule.on ? "success" : "neutral"}>{rule.on ? "On" : "Off"}</DashboardBadge> },
];
const RULES_SHOWN = 100;

/** The rules that ask for this form, and the open jobs that still wait for it. */
export function WhereRequired({ form }: { form: SafetyFormDetail }) {
  const { data, error, reload } = useRecordData(form.id, () => crmApi.listFormRules({ formId: form.id, pageSize: RULES_SHOWN }));
  const jobs = form.neededBy?.jobs ?? [];
  return (
    <>
      <p className={note}>
        Which jobs need which form is set in one place: <RecordLink href="/crm/form-rules">Required forms</RecordLink>
      </p>
      {!data ? (
        <RecordLoad what="the rules" error={error} onRetry={reload} skeleton={<TableSkeleton what="the rules" cols={ruleColumns.length} rows={3} records />} />
      ) : data.items.length ? (
        <RecordPanel title={data.total === 1 ? "One rule asks for it" : `${data.total} rules ask for it`}>
          <RecordTable label="Rules that ask for this form" columns={ruleColumns} rows={data.items} getKey={(rule) => rule.id} rowHref={(rule) => `/crm/form-rules?rule=${rule.id}`} />
          {data.total > data.items.length ? <EmptyLine>The first {data.items.length} are listed.</EmptyLine> : null}
        </RecordPanel>
      ) : (
        <RecordEmpty title="No rule asks for this form" why="Technicians can still pick it themselves while it is on the phones." />
      )}
      {jobs.length ? (
        <RecordPanel title={jobs.length === 1 ? "One open job still waits for it" : `${jobs.length} open jobs still wait for it`}>
          <RecordRows items={jobs} getKey={(job) => job.id} render={(job) => <RelatedRow title={<RecordLink href={`/operations/work-orders/${job.id}`}>{job.code}</RecordLink>} />} />
        </RecordPanel>
      ) : null}
    </>
  );
}

/** Every version that was on the phones: who put it there, what changed, and how many were filed on it. */
export function FormVersions({ form }: { form: SafetyFormDetail }) {
  const { data, error, reload } = useRecordData(`${form.id}|${form.updatedAt}`, () => safetyApi.formVersions(form.id));
  if (!data) return <RecordLoad what="the versions" error={error} onRetry={reload} skeleton={<TableSkeleton what="the versions" cols={4} rows={3} records />} />;
  const columns: RecordColumn<SafetyFormVersion>[] = [
    {
      id: "version",
      header: "Version",
      className: "w-[170px]",
      cell: (one) => (
        <>
          <RecordLink href={`/safety/forms/${form.id}/preview?version=${encodeURIComponent(one.version)}`}>{versionName(one.version)}</RecordLink>
          {one.current ? <div className="mt-1"><DashboardBadge variant="success">On the phones</DashboardBadge></div> : null}
        </>
      ),
    },
    {
      id: "published",
      header: "Published",
      className: "w-[220px]",
      cell: (one) => (
        <>
          {one.publishedAt ? formatYardDateTime(one.publishedAt) : "Before this was kept"}
          {one.publishedByName ? <div className="text-[13px] text-[#A1A1AA]">By {personCase(one.publishedByName)}</div> : null}
        </>
      ),
    },
    {
      id: "changes",
      header: "What changed",
      cell: ({ changes }) => (changes ? <ul className="space-y-1">{changes.map((line) => <li key={line} className="break-words">{line}</li>)}</ul> : "The first version"),
    },
    {
      id: "filed",
      header: "Filed",
      align: "right",
      className: "w-[90px]",
      cell: (one) =>
        one.filed ? (
          <button type="button" className="action-link" title={`Show the forms filed on ${versionName(one.version).toLowerCase()}`} onClick={() => pushUrl({ tab: "filed", version: one.version })}>
            {one.filed.toLocaleString("en-US")}
          </button>
        ) : "0",
    },
  ];
  return (
    <>
      <p className={note}>A filed form keeps the version it was filled in on, also when the form changes later.</p>
      {data.unpublished.length ? (
        <RecordPanel title="Changed since, not on the phones yet">
          <RecordRows items={data.unpublished} getKey={(line) => line} render={(line) => <span className="break-words">{line}</span>} />
        </RecordPanel>
      ) : null}
      <DashboardPanel className="p-4">
        <RecordTable label="Versions" columns={columns} rows={data.items} getKey={(one) => one.version} />
      </DashboardPanel>
    </>
  );
}
