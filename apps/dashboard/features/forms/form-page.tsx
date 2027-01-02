"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ApiError } from "@dark-horse-safety/api-client";
import { DashboardToolbarButton, sentenceCase, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import { formsApi, type FiledForm } from "@/lib/forms-api";
import { listBackHref } from "@/lib/use-url-search";
import { formatYardDate, formatYardDateTime } from "@/lib/yard-time";
import { useSetHeaderActions, useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { useCanManage } from "@/features/app-shell/managers-only";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { MapLink, RecordHeader, RecordLink, RecordPanel, type Fact } from "@/features/records/record-parts";
import { RecordSkeleton } from "@/features/loading/skeletons";
import { FormBody, FormSummary, RecordPageLink } from "./form-parts";
import { FormChanges, FormReviewBar, FormRounds, reviewBadge } from "./form-review";
import { formText, plainForm, versionName } from "./form-text";

const STATUS: Record<string, DashboardBadgeVariant> = { COMPLETED: "success", APPROVED: "success", "NOT COMPLETED": "error", REJECTED: "error", SAFE: "success", "AT RISK": "warning" };

/** A form filed in the app: what the office decided. The client's: their own word for it. */
export const formStatus = (form: FiledForm) =>
  form.review ? reviewBadge(form.review) : form.status ? { label: sentenceCase(form.status.replace(/_/g, " ")), variant: STATUS[form.status] ?? ("neutral" as const) } : undefined;
/** The day, and the hour when the form has it. */
export const formDate = (form: FiledForm) =>
  !form.filedAt ? null : form.filedTime ? `${formatYardDate(form.filedAt)}, ${form.filedTime}` : formatYardDateTime(form.filedAt);

/** When and where a form from the phone was filled in, as far as the phone said. */
export function filledInFacts({ filledIn }: FiledForm): Fact[] {
  const { at, place, sentFrom } = filledIn ?? {};
  const miles = place?.milesFromSite;
  return [
    { label: "Filled in", value: at ? formatYardDateTime(at) : null },
    {
      label: "Where it was filled in",
      value: place ? (
        <>
          <MapLink {...place}>
            {place.lat}, {place.lng}
          </MapLink>
          {miles == null ? null : <span className="block text-[13px] text-[#A1A1AA]">{miles < 0.1 ? "At the job's site" : `${miles.toLocaleString("en-US")} mi from the job's site`}</span>}
        </>
      ) : null,
    },
    {
      label: "Sent from",
      value: sentFrom ? (
        <MapLink {...sentFrom}>
          {sentFrom.lat}, {sentFrom.lng}
        </MapLink>
      ) : null,
    },
  ];
}

/** The version it was filled in on: what it shows is that version, also when the form was changed since. */
function versionFact({ version }: FiledForm): Fact {
  if (!version) return { label: "Form version", value: null };
  const { formId, filed, newest, title } = version;
  return {
    label: "Form version",
    value: (
      <>
        <RecordLink href={`/safety/forms/${formId}?tab=versions`}>{versionName(filed)}</RecordLink>
        {filed === newest ? null : <span className="block text-[13px] text-[#A1A1AA]">The form is {versionName(newest).toLowerCase()} now</span>}
        {title ? <span className="block text-[13px] text-[#A1A1AA]">Then called {formText(title)}</span> : null}
      </>
    ),
  };
}

/** The whole form on a page of its own, for printing and sharing: what it is and who filed it, then the form. */
export function FormViewer({ form, actions, onDecided }: { form: FiledForm; actions?: React.ReactNode; onDecided: () => void }) {
  const { workOrder, customer } = form.links;
  return (
    <div className="@container/form space-y-4 bg-shell p-3 sm:p-5" data-print-root data-readable>
      <RecordHeader
        title={form.name}
        code={form.number}
        status={formStatus(form)}
        clientRecord={form.source === "CLIENT_HISTORY"}
        actions={actions}
        facts={[
          { label: "Job", value: workOrder ? <RecordLink href={workOrder.id ? `/operations/work-orders/${workOrder.id}` : null}>{workOrder.code}</RecordLink> : null },
          { label: "Customer", value: customer ? <RecordLink href={customer.id ? `/crm/accounts/${customer.id}` : null}>{customer.name}</RecordLink> : null },
          { label: "Site", value: form.location },
          {
            label: "Filed by",
            value: form.filedBy ? <RecordLink href={form.filedBy.employeeId ? `/hr/employees/${form.filedBy.employeeId}` : null}>{form.filedBy.name}</RecordLink> : null,
          },
          { label: "Filed", value: formDate(form) },
          ...filledInFacts(form),
          versionFact(form),
        ]}
      />
      <FormReviewBar form={form} onDecided={onDecided} />
      <FormChanges form={form} />
      {form.summary.length ? (
        <RecordPanel title="At a glance">
          <FormSummary form={form} />
        </RecordPanel>
      ) : null}
      <FormBody form={form} />
      <FormRounds form={form} />
    </div>
  );
}

export function FormPage({ id }: { id: string }) {
  const canManage = useCanManage();
  const search = useSearchParams();
  const round = search.get("round");
  const [version, setVersion] = React.useState(0);
  const [result, setResult] = React.useState<{ round: string | null; form?: FiledForm; error?: string; missing?: boolean } | null>(null);
  React.useEffect(() => {
    let live = true;
    formsApi
      .get(id, round)
      .then((res) => live && setResult({ round, form: plainForm(res.data) }))
      .catch(
        (error: unknown) =>
          live &&
          setResult({
            round,
            error: error instanceof Error ? error.message : "Could not load this form",
            missing: error instanceof ApiError && error.status === 404,
          }),
      );
    return () => {
      live = false;
    };
  }, [id, round, version]);
  const form = result?.form;
  // "Print" on a job's form opens this page with ?print=1. Paper needs the pictures and signatures, so it waits for them.
  const router = useRouter();
  const printAsked = search.get("print") === "1";
  const loaded = Boolean(form);
  React.useEffect(() => {
    if (!loaded || !printAsked) return;
    let live = true;
    const done = () => router.replace(`/forms/${encodeURIComponent(id)}`);
    window.addEventListener("afterprint", done);
    const pictures = [...document.querySelectorAll<HTMLImageElement>("[data-print-root] img")].map((picture) => picture.decode().catch(() => undefined));
    const enough = new Promise((resolve) => window.setTimeout(resolve, 10_000));
    void Promise.race([Promise.all(pictures), enough]).then(() => live && window.print());
    return () => {
      live = false;
      window.removeEventListener("afterprint", done);
    };
  }, [loaded, printAsked, id, router]);
  useSetHeaderBreadcrumb(form ? `Safety & Comp. / Forms / ${form.name}` : "Safety & Comp. / Forms");
  useSetHeaderActions(null, [id]);

  return (
    <OpsDetailStateGate
      loading={!result || result.round !== round}
      skeleton={<RecordSkeleton what="the form" facts={5} left={[8, 5]} right={[]} />}
      error={result?.error}
      errorTitle={result?.missing ? "This form does not exist" : undefined}
      backHref={result?.missing ? "/safety/filed-forms" : undefined}
      onRetry={() => {
        setResult(null);
        setVersion((v) => v + 1);
      }}
    >
      {form ? (
        <FormViewer
          form={form}
          onDecided={() => setVersion((v) => v + 1)}
          actions={
            <div className="flex flex-wrap items-center gap-2 print:hidden">
              {form.review ? (
                <RecordLink href={listBackHref("/operations/review")} className="font-sans text-[14px] text-[#D4D4D8]">
                  Review list
                </RecordLink>
              ) : null}
              <RecordPageLink form={form} />
              {form.extendHref && canManage ? (
                <RecordLink href={form.extendHref} className="font-sans text-[14px] text-[#D4D4D8]">
                  Extend this permit
                </RecordLink>
              ) : null}
              <DashboardToolbarButton onClick={() => window.print()}>Print</DashboardToolbarButton>
            </div>
          }
        />
      ) : null}
    </OpsDetailStateGate>
  );
}
