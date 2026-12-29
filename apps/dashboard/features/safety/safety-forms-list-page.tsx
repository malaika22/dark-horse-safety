"use client";

import { DashboardBadge, DashboardPanel } from "@dark-horse-safety/ui";
import { useCanManage } from "@/features/app-shell/managers-only";
import { formText } from "@/features/forms/form-text";
import { RecordLoad, useRecordData } from "@/features/records/record-list";
import { RecordEmpty, RecordLink, RecordPanel } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { useIsAdmin } from "@/features/settings/settings-frame";
import { safetyApi, type SafetyFormListItem } from "@/lib/safety-api";
import { formatYardDate } from "@/lib/yard-time";
import { formStatus } from "./safety-form-questions";

const href = (form: SafetyFormListItem) => `/safety/forms/${form.id}`;

const name: RecordColumn<SafetyFormListItem> = {
  id: "title",
  header: "Form",
  cell: (form) => (
    <>
      <RecordLink href={href(form)}>{formText(form.title)}</RecordLink>
      <div className="text-[13px] text-[#A1A1AA]">{form.code}</div>
    </>
  ),
};
const filed: RecordColumn<SafetyFormListItem> = { id: "filed", header: "Filed", align: "right", className: "w-[110px]", cell: (form) => form.submissionCount.toLocaleString("en-US") };
const columns: RecordColumn<SafetyFormListItem>[] = [
  name,
  {
    id: "status",
    header: "Status",
    className: "w-[220px]",
    cell: (form) => {
      const { label, variant } = formStatus(form.status);
      return <DashboardBadge variant={variant}>{label}</DashboardBadge>;
    },
  },
  { id: "changed", header: "Last changed", className: "w-[160px]", cell: (form) => formatYardDate(form.updatedAt) },
  filed,
];

const ORDER = ["DRAFT", "ACTIVE", "ARCHIVED"];

/** Safety → Form templates: which forms technicians have, which wait to be published, and the client's old ones. */
export function SafetyFormsListPage() {
  const canManage = useCanManage();
  const isAdmin = useIsAdmin();
  const { data, error, reload } = useRecordData("forms", () => safetyApi.listForms());
  const own = (data?.items ?? [])
    .filter((form) => !form.clientHistory)
    .sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || a.title.localeCompare(b.title));
  const client = (data?.items ?? []).filter((form) => form.clientHistory);

  return (
    <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
      <p className="max-w-3xl font-sans text-[14px] leading-5 text-[#A1A1AA]">
        Technicians see only the forms that are on the phones.{" "}
        {isAdmin ? "Open a draft to read it, change it and publish it." : canManage ? "You can open and change a draft; an admin publishes it." : "An admin decides which ones those are."}
      </p>
      {!data ? (
        <DashboardPanel className="p-4">
          <RecordLoad what="the forms" error={error} onRetry={reload} />
        </DashboardPanel>
      ) : (
        <>
          {own.length ? (
            <DashboardPanel className="p-4">
              <RecordTable label="Forms for technicians" columns={columns} rows={own} getKey={(form) => form.id} rowHref={href} />
            </DashboardPanel>
          ) : (
            <RecordEmpty title="No forms for technicians yet" later="A form made in Settings → Form Builder shows here as a draft." link={isAdmin && { label: "Open the Form Builder", href: "/settings/forms/builder" }} />
          )}
          {client.length ? (
            <RecordPanel title="The client's old forms">
              <p className="mb-3 font-sans text-[14px] leading-5 text-[#A1A1AA]">Filed before this app. They can be read, not changed or filled in again.</p>
              <RecordTable label="The client's old forms" columns={[name, filed]} rows={client} getKey={(form) => form.id} rowHref={href} />
            </RecordPanel>
          ) : null}
        </>
      )}
    </div>
  );
}
