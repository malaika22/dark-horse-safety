"use client";

import * as React from "react";
import { ApiError } from "@dark-horse-safety/api-client";
import { DashboardSelectField, DashboardToolbarButton, nameCase, personCase, plainText, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import { assetUrl } from "@/lib/api";
import { crmApi } from "@/lib/crm-api";
import { reviewApi, type FormRequest } from "@/lib/review-api";
import { refreshReviewCount } from "@/lib/review-count";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { listBackHref } from "@/lib/use-url-search";
import { formatYardDateTime } from "@/lib/yard-time";
import { useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { useCanManage } from "@/features/app-shell/managers-only";
import { ReasonDialog, ReviewPanel } from "@/features/forms/form-review";
import { useRecordData } from "@/features/records/record-list";
import { EmptyLine, RecordHeader, RecordLink, RecordPanel, RecordRows, RelatedRow } from "@/features/records/record-parts";
import { RecordSkeleton } from "@/features/loading/skeletons";
import { OpsDetailStateGate } from "./operations-states";
import { REVIEW_PATH } from "./review-page";

type Step = "approve" | "deny" | "ask";
const APPROVED = { label: "Approved, the form is on the job", variant: "success" as const };
const STATUS: Record<FormRequest["status"], { label: string; variant: DashboardBadgeVariant }> = {
  PENDING: { label: "Waiting for the office", variant: "warning" },
  NEEDS_INFO: { label: "Waiting for the technician's answer", variant: "operations" },
  APPROVED,
  FORM_ADDED: APPROVED,
  DENIED: { label: "Denied", variant: "neutral" },
};
const ASK: Record<Step, { title: string; label: string; hint: string; confirm: string; done: string }> = {
  approve: { title: "Add a form to the job", label: "Note (optional)", hint: "The technician is told, and fills in the form on the phone. From then on the job needs this form.", confirm: "Add the form", done: "The form is on the job" },
  deny: { title: "Deny this request", label: "Why is no form needed?", hint: "The technician reads this on the phone.", confirm: "Deny", done: "Request denied" },
  ask: { title: "Ask the technician", label: "What do you need to know?", hint: "The technician reads this on the phone and answers. The request then waits for the office again.", confirm: "Send the question", done: "Question sent" },
};
const STAGE: Record<FormRequest["stage"], string> = { BEFORE_WORK: "Before the work goes on", BEFORE_CLOSEOUT: "Before the closeout" };
const URGENCY: Record<FormRequest["urgency"], string> = { LOW: "Low", MEDIUM: "Medium", HIGH: "High" };

/** Operations → Review → a technician asks for a form that was not on the job. */
export function FormRequestPage({ id }: { id: string }) {
  const canManage = useCanManage();
  const { data: request, error, reload } = useRecordData(id, () => reviewApi.request(id));
  const [asking, setAsking] = React.useState<Step | null>(null);
  const [busy, setBusy] = React.useState(false);
  useSetHeaderBreadcrumb(request ? `Operations / Review / ${request.code}` : "Operations / Review / Extra form request");

  async function act(step: Step, send: () => Promise<unknown>) {
    setBusy(true);
    try {
      await send();
      toastSuccess(ASK[step].done);
    } catch (err) {
      toastApiError(err);
      // Someone else was first: show what they did. Anything else can be tried again.
      if (!(err instanceof ApiError && err.status === 409)) return;
    } finally {
      setBusy(false);
    }
    setAsking(null);
    void refreshReviewCount();
    reload();
  }

  const last = request?.history.at(-1);
  return (
    <OpsDetailStateGate loading={!request && !error} skeleton={<RecordSkeleton what="the request" facts={8} />} error={error} backHref={listBackHref(REVIEW_PATH)} onRetry={reload}>
      {request ? (
        <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
          <RecordHeader
            code={request.code}
            title={`Extra form: ${nameCase(plainText(request.formRequested))}`}
            status={STATUS[request.status]}
            problem={request.workStopped && request.can.deny ? { tone: "error", text: "The technician stopped work until this is decided." } : null}
            facts={[
              { label: "Job", value: request.job && <RecordLink href={`/operations/work-orders/${request.job.id}`}>{request.job.code}</RecordLink> },
              { label: "Customer", value: <RecordLink href={request.customer.id && `/crm/accounts/${request.customer.id}`}>{nameCase(request.customer.name)}</RecordLink> },
              { label: "Site", value: request.location },
              { label: "Asked by", value: <RecordLink href={request.technician.id && `/hr/employees/${request.technician.id}`}>{personCase(request.technician.name)}</RecordLink> },
              { label: "Asked", value: formatYardDateTime(request.sentAt) },
              { label: "Urgency", value: URGENCY[request.urgency] },
              { label: "Form is due", value: request.status === "FORM_ADDED" || request.status === "APPROVED" ? STAGE[request.stage] : null },
              { label: "Reviewed by", value: request.reviewer && personCase(request.reviewer) },
            ]}
          />
          <ReviewPanel
            title={STATUS[request.status].label}
            lines={[request.status === "PENDING" || !last ? null : last.text, canManage && request.status === "PENDING" && !request.can.approve ? request.job ? "The job is finished, so no form can be added. Deny the request, or open the job again first." : "The request names no job, so no form can be added. Ask the technician, or deny it." : null]}
            actions={
              <>
                <RecordLink href={listBackHref(REVIEW_PATH)} className="text-[14px] text-[#E4E4E7]">
                  Review list
                </RecordLink>
                {canManage && request.can.deny ? <DashboardToolbarButton onClick={() => setAsking("deny")}>Deny</DashboardToolbarButton> : null}
                {canManage && request.can.ask ? <DashboardToolbarButton onClick={() => setAsking("ask")}>Ask the technician</DashboardToolbarButton> : null}
                {canManage && request.can.approve ? (
                  <DashboardToolbarButton variant="primary" onClick={() => setAsking("approve")}>
                    Add a form
                  </DashboardToolbarButton>
                ) : null}
              </>
            }
          />
          <RecordPanel title="Why the technician asks">
            <div className="space-y-1 font-sans text-[14px] leading-5 text-[#E4E4E7]">
              {[...new Set([request.reasonShort, request.reason])].filter(Boolean).map((line) => (
                <p key={line} className="whitespace-pre-line break-words">
                  {line}
                </p>
              ))}
            </div>
            <p className="mt-3 font-sans text-[13px] leading-5 text-[#A1A1AA]">Rule: {request.rule}</p>
          </RecordPanel>
          <RecordPanel title="History" icon="activity">
            {request.history.length ? (
              <RecordRows
                items={[...request.history].reverse()}
                getKey={(_, index) => String(index)}
                render={(step) => (
                  <RelatedRow
                    title={<span className="whitespace-pre-line">{step.text}</span>}
                    meta={[
                      step.when && formatYardDateTime(step.when),
                      step.url && (
                        <a key="file" href={assetUrl(step.url)} target="_blank" rel="noreferrer" className="underline decoration-[#52525B] underline-offset-2 hover:decoration-current">
                          Open the attachment
                        </a>
                      ),
                    ]}
                  />
                )}
              />
            ) : (
              <EmptyLine>No steps recorded</EmptyLine>
            )}
          </RecordPanel>
          {asking === "approve" ? (
            <AddForm request={request} busy={busy} onClose={() => setAsking(null)} onAdd={(body) => void act("approve", () => reviewApi.approveRequest(id, body))} />
          ) : asking ? (
            <ReasonDialog key={asking} {...ASK[asking]} busy={busy} onClose={() => setAsking(null)} onSend={(words) => void act(asking, () => (asking === "deny" ? reviewApi.denyRequest(id, words) : reviewApi.askRequest(id, words)))} />
          ) : null}
        </div>
      ) : null}
    </OpsDetailStateGate>
  );
}

/** The forms technicians can open. The one that was asked for is picked, when it is one of them. */
function AddForm({ request, busy, onClose, onAdd }: { request: FormRequest; busy: boolean; onClose: () => void; onAdd: (body: Parameters<typeof reviewApi.approveRequest>[1]) => void }) {
  const { data, error } = useRecordData("forms", () => crmApi.formRuleOptions());
  const [formId, setFormId] = React.useState(request.form?.live ? request.form.id : "");
  const [stage, setStage] = React.useState(request.stage);
  return (
    <ReasonDialog {...ASK.approve} optional ready={!!formId} busy={busy} onClose={onClose} onSend={(note) => onAdd({ formId, stage, note: note || undefined })}>
      <div className="mb-4 space-y-4">
        <DashboardSelectField
          label={`Form for "${plainText(request.formRequested)}"`}
          placeholder="Choose a form"
          loading={!data && !error}
          emptyMessage="No form is published yet"
          options={(data?.forms ?? []).map((form) => ({ value: form.id, label: form.title }))}
          value={formId}
          error={error ? "Could not load the forms. Close this and try again." : undefined}
          hint={data && !data.forms.length ? "An admin makes and publishes one in Safety, Form templates." : "Only published forms, because those are on the phones."}
          onChange={(event) => setFormId(event.target.value)}
        />
        <DashboardSelectField
          label="When is it due?"
          options={(Object.keys(STAGE) as FormRequest["stage"][]).map((value) => ({ value, label: STAGE[value] }))}
          value={stage}
          hint="Before the work goes on: the phone tells the technician to fill it in first."
          onChange={(event) => setStage(event.target.value as FormRequest["stage"])}
        />
      </div>
    </ReasonDialog>
  );
}
