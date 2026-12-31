"use client";

import { useRouter } from "next/navigation";
import { DashboardBadge, DashboardPanel, DashboardToolbarButton } from "@dark-horse-safety/ui";
import { useCanManage } from "@/features/app-shell/managers-only";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { formText } from "@/features/forms/form-text";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { RecordLoad, useRecordData } from "@/features/records/record-list";
import { RecordEmpty, RecordLink } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { RecordTabs } from "@/features/records/record-tabs";
import { useIsAdmin } from "@/features/settings/settings-frame";
import { safetyApi, type SafetyFormListItem } from "@/lib/safety-api";
import { toastApiError } from "@/lib/toast";
import { openListTab, useUrlReady, useUrlValue } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { ClientFormList } from "./client-form-list";
import { FiledFormList } from "./filed-form-list";
import { formStatus } from "./safety-form-questions";

const href = (form: SafetyFormListItem) => `/safety/forms/${form.id}`;

const columns: RecordColumn<SafetyFormListItem>[] = [
  {
    id: "title",
    header: "Form",
    cell: (form) => (
      <>
        <RecordLink href={href(form)}>{formText(form.title)}</RecordLink>
        <div className="text-[13px] text-[#A1A1AA]">{form.code}</div>
      </>
    ),
  },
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
  { id: "filed", header: "Filed", align: "right", className: "w-[110px]", cell: (form) => form.submissionCount.toLocaleString("en-US") },
];

const ORDER = ["DRAFT", "ACTIVE", "ARCHIVED"];

/** Safety → Form templates: the forms made for the phones, the forms the client used before, and everything that was filed on either. */
export function SafetyFormsListPage() {
  // The first render may still read the previous page's URL: wait for this page's filters.
  return useUrlReady() ? <FormTabs /> : <OpsDetailStateGate loading>{null}</OpsDetailStateGate>;
}

function FormTabs() {
  const tab = useUrlValue("tab");
  const templates = useRecordData("templates", () => safetyApi.listForms());
  const old = useRecordData("old", () => safetyApi.clientForms());
  const own = templates.data?.items.filter((form) => !form.clientHistory);
  return (
    <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
      <RecordTabs
        label="Form templates"
        value={tab}
        onChange={openListTab}
        tabs={[
          { id: "templates", label: "Templates", count: own?.length, render: () => <Templates forms={own} error={templates.error} onRetry={templates.reload} /> },
          { id: "old-forms", label: "Client's old forms", count: old.data?.items.length, render: () => <ClientFormList forms={old.data?.items} error={old.error} onRetry={old.reload} /> },
          { id: "filed", label: "Filed forms", count: old.data?.filed, render: () => <FiledFormList /> },
        ]}
      />
    </div>
  );
}

function Templates({ forms, error, onRetry }: { forms?: SafetyFormListItem[]; error: string | null; onRetry: () => void }) {
  const router = useRouter();
  const canManage = useCanManage();
  const isAdmin = useIsAdmin();
  const { askPrompt, dialogs } = useCrmDialogs();
  const add = async () => {
    const title = (await askPrompt({ title: "New form for technicians", label: "Name of the form", confirmLabel: "Create draft" }))?.trim();
    if (!title) return;
    try {
      const { data } = await safetyApi.createForm(title);
      router.push(`/safety/forms/${data.id}`);
    } catch (err) {
      toastApiError(err);
    }
  };
  const own = [...(forms ?? [])].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || a.title.localeCompare(b.title));

  return (
    <>
      {dialogs}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-3xl font-sans text-[14px] leading-5 text-[#A1A1AA]">
          Technicians see only the forms that are on the phones.{" "}
          {isAdmin ? "Open a draft to read it, change it and publish it." : canManage ? "You can open and change a draft; an admin publishes it." : "An admin decides which ones those are."}
        </p>
        {isAdmin ? <DashboardToolbarButton onClick={() => void add()}>New form</DashboardToolbarButton> : null}
      </div>
      {!forms ? (
        <DashboardPanel className="p-4">
          <RecordLoad what="the forms" error={error} onRetry={onRetry} />
        </DashboardPanel>
      ) : own.length ? (
        <DashboardPanel className="p-4">
          <RecordTable label="Forms for technicians" columns={columns} rows={own} getKey={(form) => form.id} rowHref={href} />
        </DashboardPanel>
      ) : (
        <RecordEmpty title="No forms for technicians yet" later="A new form starts as a draft. It reaches the phones when an admin publishes it." />
      )}
    </>
  );
}
