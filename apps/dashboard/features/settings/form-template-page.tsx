"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { cn, DashboardBadge, DashboardDataTable, type DashboardDataTableColumn } from "@dark-horse-safety/ui";
import { formPrintPath, settingsApi, type FormRule, type FormTemplateDetail } from "@/lib/settings-api";
import { toastApiError } from "@/lib/toast";
import { fieldClass, SettingsStatusBadge, settingsPageClass } from "./settings-frame";
import { useSetHeaderBreadcrumb, useSetHeaderPageTitle } from "@/features/app-shell/header-actions-context";

const TABS = ["OVERVIEW", "RULES", "SUBMISSIONS", "VERSION & PERMISSIONS"] as const;

export function FormTemplatePage({ id }: { id: string }) {
  const router = useRouter();
  const [tab, setTab] = React.useState<(typeof TABS)[number]>("OVERVIEW");
  const [doc, setDoc] = React.useState<FormTemplateDetail | null>(null);
  useSetHeaderBreadcrumb(doc ? `Settings / Form Builder / ${doc.title}` : "Settings / Form Builder");
  useSetHeaderPageTitle(doc ? `${doc.title} TEMPLATE` : "Form template");

  React.useEffect(() => {
    settingsApi.formTemplate(id).then((res) => setDoc(res.data)).catch((error) => toastApiError(error));
  }, [id]);

  if (!doc) {
    return (
      <div className={settingsPageClass}>
        <p className="font-sans text-[13px] uppercase text-[#71717B]">Loading template...</p>
      </div>
    );
  }
  // Newest real filing (handoff or mobile); none on file disables the preview.
  const latest = [...doc.filings].sort((a, b) => (Date.parse(b.submittedLabel) || 0) - (Date.parse(a.submittedLabel) || 0))[0];

  return (
    <div className={settingsPageClass}>
      <div className="flex items-center justify-between gap-3">
        <button type="button" onClick={() => router.push("/settings/forms")} className="rounded-full bg-[#18181B] px-3 py-1.5 font-sans text-[12px] uppercase text-[#E4E4E7]">
          ← Form library
        </button>
        <button
          type="button"
          disabled={!latest}
          title={latest ? `Latest filed: ${latest.formNumber}` : "No submission of this form is on file yet"}
          onClick={() => latest && router.push(formPrintPath(latest.formNumber))}
          className="rounded-full bg-white px-3 py-1.5 font-sans text-[12px] uppercase text-black disabled:opacity-40"
        >
          {latest ? "Preview latest submission" : "No submission to preview"}
        </button>
      </div>

      <section className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] p-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 inline-flex h-8 w-8 items-center justify-center rounded-md bg-[#18181B] text-[#E4E4E7]">
              <LockIcon />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="max-w-md font-sans text-[16px] font-[590] uppercase leading-tight text-[#E4E4E7]">{doc.title}</h2>
                {doc.status ? <DashboardBadge variant={doc.status === "PUBLISHED" ? "success" : "warning"}>{doc.status}</DashboardBadge> : null}
              </div>
              <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">{[doc.category, doc.version, doc.source].filter(Boolean).join(" · ")}</p>
            </div>
          </div>
          <div className="text-right">
            <p className="font-sans text-[28px] font-[590] leading-none text-[#E4E4E7]">{doc.submissionsThisCycle?.toLocaleString("en-US") ?? "—"}</p>
            <p className="mt-1 font-sans text-[12px] uppercase tracking-[0.06em] text-[#71717B]">Submissions on file</p>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          {TABS.map((item) => (
            <button key={item} type="button" onClick={() => setTab(item)} className={cn("rounded-full px-3 py-1 font-sans text-[12px] uppercase", tab === item ? "bg-white text-black" : "bg-[#27272A] text-[#E4E4E7]")}>
              {item}
            </button>
          ))}
        </div>
      </section>

      {tab === "OVERVIEW" ? <Overview doc={doc} /> : null}
      {tab === "RULES" ? <Rules doc={doc} /> : null}
      {tab === "SUBMISSIONS" ? <Submissions rows={doc.filings} note={doc.filingsNote} onOpen={(formNumber) => router.push(formPrintPath(formNumber))} /> : null}
      {tab === "VERSION & PERMISSIONS" ? <Version doc={doc} /> : null}
    </div>
  );
}

function Overview({ doc }: { doc: FormTemplateDetail }) {
  const pairs: Array<[string, string, string, string]> = [
    ["CATEGORY", doc.category, "STATUS", doc.status ?? "—"],
    ["VERSION", doc.version ?? "—", "SOURCE", doc.source ?? "—"],
    ["OWNER MODULE", doc.ownerModule, "USED BY JOB TYPES", doc.jobTypes],
    ["MOBILE ENABLED", doc.mobileEnabled, "APPROVAL REQUIRED", doc.approvalRequired ?? "—"],
    ["PAYROLL BLOCKING", doc.payrollBlocking, "BILLING IMPACT", doc.billingImpact ?? "—"],
  ];
  return (
    <div className="grid gap-4 lg:grid-cols-[1.4fr_0.8fr]">
      <section className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] p-4">
        <p className="mb-4 flex items-center gap-2 font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]"><BoltIcon /> Template details</p>
        <div className="space-y-4">
          {pairs.map(([leftLabel, leftValue, rightLabel, rightValue]) => (
            <div key={leftLabel} className="grid gap-4 sm:grid-cols-2">
              <Field label={leftLabel} value={leftValue} />
              <Field label={rightLabel} value={rightValue} />
            </div>
          ))}
        </div>
      </section>
      <div className="space-y-4">
        <section className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] p-4">
          <p className="mb-4 flex items-center gap-2 font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]"><BoltIcon /> Automation</p>
          <div className="space-y-3">
            <Field label="MOBILE ENABLED" value={doc.mobileEnabled} inline />
            <Field label="AUTO-UPDATES RECORD" value={doc.autoUpdates} inline />
          </div>
        </section>
        <section className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] p-4">
          <p className="mb-3 font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">Where it&apos;s used</p>
          <p className="font-sans text-[12px] uppercase leading-relaxed text-[#E4E4E7]">{doc.whereUsed}</p>
        </section>
      </div>
    </div>
  );
}

const WINDOWS = ["ACTIVE", "CURRENT", "FUTURE"];

function Rules({ doc }: { doc: FormTemplateDetail }) {
  const [query, setQuery] = React.useState("");
  const [windows, setWindows] = React.useState(WINDOWS);
  const needle = query.trim().toLowerCase();
  const rows = doc.rules.filter((rule) => {
    const windowOk = windows.some((chip) => chip === rule.window || (chip === "ACTIVE" && (rule.active === "ACTIVE" || rule.active === "DRAFT")));
    const textOk = !needle || `${rule.name} ${rule.appliesTo} ${rule.forms}`.toLowerCase().includes(needle);
    return windowOk && textOk;
  });

  function exportCsv() {
    const header = "Rule,Applies to,Required forms,Payroll bloc,Billing,Active";
    const lines = rows.map((row) => [row.name, row.appliesTo, row.forms, row.payrollBloc, row.billing, row.active].join(","));
    const blob = new Blob([[header, ...lines].join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${doc.id}-rules.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search rules, applies to or forms" className={`${fieldClass} max-w-xs`} />
        <span className="ml-auto font-sans text-[12px] uppercase text-[#71717B]">Sort: notice start (nearest)</span>
        <button type="button" onClick={exportCsv} className="rounded-lg border-[0.5px] border-[#27272A] px-3 py-2 font-sans text-[12px] uppercase text-[#E4E4E7]">Export</button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {WINDOWS.map((window) => (
          <button key={window} type="button" onClick={() => setWindows((current) => current.includes(window) ? current.filter((item) => item !== window) : [...current, window])} className={cn("rounded-full border-[0.5px] px-3 py-1 font-sans text-[12px] uppercase", windows.includes(window) ? "border-white bg-white text-black" : "border-[#27272A] text-[#71717B]")}>
            {window}{windows.includes(window) ? " ×" : ""}
          </button>
        ))}
        <button type="button" onClick={() => { setWindows(WINDOWS); setQuery(""); }} className="font-sans text-[12px] uppercase text-[#71717B]">× Clear all</button>
      </div>
      <DashboardDataTable
        packed
        columns={ruleColumns}
        rows={rows}
        getRowId={(rule) => rule.id}
        emptyMessage="No rules match these filters."
      />
    </div>
  );
}

const ruleColumns: DashboardDataTableColumn<FormRule>[] = [
  { id: "name", header: "Rule name", width: "200px", cell: (rule) => rule.name },
  { id: "applies", header: "Applies to", width: "180px", cell: (rule) => rule.appliesTo },
  {
    id: "forms",
    header: "Required forms",
    width: "280px",
    cell: (rule) => (
      <div className="flex flex-nowrap gap-1">
        {rule.forms.split(",").filter((form) => form.trim()).map((form) => (
          <DashboardBadge key={form} variant="neutral">{form.trim()}</DashboardBadge>
        ))}
      </div>
    ),
  },
  { id: "payroll", header: "Payroll bloc", width: "130px", cell: (rule) => <SettingsStatusBadge value={rule.payrollBloc} /> },
  { id: "billing", header: "Billing", width: "110px", cell: (rule) => <SettingsStatusBadge value={rule.billing} /> },
  { id: "active", header: "Active", width: "120px", cell: (rule) => <SettingsStatusBadge value={rule.active} /> },
];

const filingColumns: DashboardDataTableColumn<FormTemplateDetail["filings"][number]>[] = [
  { id: "submitted", header: "Submitted", width: "128px", cell: (row) => row.submittedLabel },
  { id: "form", header: "Form #", width: "180px", cell: (row) => row.formNumber },
  { id: "wo", header: "WO number", width: "108px", cell: (row) => <span className="underline decoration-white/30 underline-offset-2">{row.workOrder}</span> },
  { id: "customer", header: "Customer / location", width: "460px", cell: (row) => row.customer },
  { id: "by", header: "Submitted by", width: "136px", cell: (row) => row.submittedBy },
  { id: "review", header: "Review", width: "150px", cell: (row) => <SettingsStatusBadge value={row.review} /> },
  { id: "source", header: "Source", width: "116px", cell: (row) => <SettingsStatusBadge value={row.source} /> },
];

function Submissions({ rows, note, onOpen }: { rows: FormTemplateDetail["filings"]; note: string | null; onOpen: (id: string) => void }) {
  return (
    <div className="space-y-2">
      {note ? <p className="font-sans text-[12px] uppercase tracking-[0.04em] text-[#71717B]">{note}</p> : null}
      <DashboardDataTable
        packed
        columns={filingColumns}
        rows={rows}
        getRowId={(row) => row.id}
        onRowClick={(row) => onOpen(row.formNumber)}
        emptyMessage="No submissions on file."
      />
    </div>
  );
}

function Version({ doc }: { doc: FormTemplateDetail }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] p-4">
        <p className="mb-3 font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">Version history</p>
        <div className="divide-y divide-white/10">
          {doc.versions.length ? null : <p className="py-3 font-sans text-[12px] uppercase text-[#71717B]">No version history recorded</p>}
          {doc.versions.map((row) => (
            <div key={`${row.version}-${row.note}`} className="flex items-start justify-between gap-4 py-3">
              <div>
                <p className="font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">{row.version}</p>
                <p className="font-sans text-[12px] uppercase text-[#71717B]">{row.note}</p>
              </div>
              <p className="text-right font-sans text-[12px] uppercase text-[#71717B]">{row.when}</p>
            </div>
          ))}
        </div>
      </section>
      <section className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] p-4">
        <p className="mb-3 font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">Permissions</p>
        <div className="space-y-3">
          {doc.permissions.map((row) => (
            <div key={row.action} className="flex items-start justify-between gap-4">
              <p className="font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">{row.action}</p>
              <p className="text-right font-sans text-[12px] uppercase text-[#E4E4E7]">{row.who}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function Field({ label, value, inline }: { label: string; value: string; inline?: boolean }) {
  if (inline) {
    return (
      <div className="flex items-start justify-between gap-4">
        <p className="font-sans text-[12px] uppercase tracking-[0.04em] text-[#71717B]">{label}</p>
        <p className="text-right font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">{value}</p>
      </div>
    );
  }
  return (
    <div>
      <p className="font-sans text-[12px] uppercase tracking-[0.04em] text-[#71717B]">{label}</p>
      <p className="mt-1 font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">{value}</p>
    </div>
  );
}

function LockIcon() {
  return (
    <svg viewBox="0 0 16 16" className="h-4 w-4" aria-hidden="true">
      <rect x="3" y="7" width="10" height="7" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M5 7V5a3 3 0 0 1 6 0v2" fill="none" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

function BoltIcon() {
  return (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" aria-hidden="true">
      <path d="M9 1 3 9h4l-1 6 6-8H8l1-6z" fill="currentColor" />
    </svg>
  );
}
