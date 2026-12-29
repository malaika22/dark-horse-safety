"use client";

import * as React from "react";
import Link from "next/link";
import { ApiError } from "@dark-horse-safety/api-client";
import { DashboardToolbarButton, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import { formsApi, type FiledForm } from "@/lib/forms-api";
import { formatYardDate, formatYardDateTime } from "@/lib/yard-time";
import { useSetHeaderActions, useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { useCanManage } from "@/features/app-shell/managers-only";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { RecordHeader, RecordLink } from "@/features/records/record-parts";
import { FormSections } from "./form-parts";

const STATUS: Record<string, DashboardBadgeVariant> = { COMPLETED: "success", APPROVED: "success", "NOT COMPLETED": "error", REJECTED: "error" };

/** The whole form as a page of paper: what it is and who filed it, then its sections. */
export function FormViewer({ form, actions }: { form: FiledForm; actions?: React.ReactNode }) {
  const { workOrder, customer } = form.links;
  const date = form.filedTime ? `${formatYardDate(form.filedAt)}, ${form.filedTime}` : formatYardDateTime(form.filedAt);
  return (
    <div className="space-y-4 bg-shell p-3 sm:p-5" data-print-root>
      <RecordHeader
        title={form.name}
        code={form.number}
        status={form.status ? { label: form.status.replace(/_/g, " "), variant: STATUS[form.status] ?? "neutral" } : undefined}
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
          { label: "Filed", value: form.filedAt ? date : null },
        ]}
      />
      <FormSections sections={form.sections} unused={form.unused} />
    </div>
  );
}

export function FormPage({ id }: { id: string }) {
  const canManage = useCanManage();
  const [version, setVersion] = React.useState(0);
  const [result, setResult] = React.useState<{ version: number; form?: FiledForm; error?: string; missing?: boolean } | null>(null);
  React.useEffect(() => {
    let live = true;
    formsApi
      .get(id)
      .then((res) => live && setResult({ version, form: res.data }))
      .catch(
        (error: unknown) =>
          live &&
          setResult({
            version,
            error: error instanceof Error ? error.message : "Could not load this form",
            missing: error instanceof ApiError && error.status === 404,
          }),
      );
    return () => {
      live = false;
    };
  }, [id, version]);
  const form = result?.form;
  useSetHeaderBreadcrumb(form ? `Safety & Comp. / Forms / ${form.name}` : "Safety & Comp. / Forms");
  useSetHeaderActions(null, [id]);

  return (
    <OpsDetailStateGate
      loading={result?.version !== version}
      error={result?.error}
      errorTitle={result?.missing ? "This form does not exist" : undefined}
      backHref={result?.missing ? "/safety/permits" : undefined}
      onRetry={() => setVersion((v) => v + 1)}
    >
      {form ? (
        <FormViewer
          form={form}
          actions={
            <div className="flex flex-wrap items-center gap-2 print:hidden">
              {form.reviewHref && canManage ? (
                <Link href={form.reviewHref} className="font-sans text-[13px] uppercase text-[#E4E4E7] underline decoration-[#52525B] underline-offset-2">
                  Review this form
                </Link>
              ) : null}
              <DashboardToolbarButton onClick={() => window.print()}>Print</DashboardToolbarButton>
            </div>
          }
        />
      ) : null}
    </OpsDetailStateGate>
  );
}
