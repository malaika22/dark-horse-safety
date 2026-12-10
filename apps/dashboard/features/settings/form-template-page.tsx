"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { cn } from "@dark-horse-safety/ui";
import { formPrintPath, settingsApi, type FormTemplateDetail } from "@/lib/settings-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { fieldClass, settingsPageClass } from "./settings-frame";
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

  return (
    <div className={settingsPageClass}>
      <div className="flex items-center justify-between gap-3">
        <button type="button" onClick={() => router.push("/settings/forms")} className="rounded-full bg-[#18181B] px-3 py-1.5 font-sans text-[12px] uppercase text-[#E4E4E7]">
          ← Form library
        </button>
        <button type="button" onClick={() => router.push(formPrintPath(doc.name))} className="rounded-full bg-white px-3 py-1.5 font-sans text-[12px] uppercase text-black">
          Preview submission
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
                <span className={cn("rounded-full px-2 py-0.5 font-sans text-[12px] uppercase", doc.status === "PUBLISHED" ? "bg-[#032E15] text-[#05DF72]" : "bg-[#352E1B] text-[#CAC897]")}>{doc.status}</span>
              </div>
              <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">{doc.category} · {doc.version} · {doc.source}</p>
            </div>
          </div>
          <div className="text-right">
            <p className="font-sans text-[28px] font-[590] leading-none text-[#E4E4E7]">{doc.submissionsThisCycle.toLocaleString("en-US")}</p>
            <p className="mt-1 font-sans text-[12px] uppercase tracking-[0.06em] text-[#71717B]">Submissions this cycle</p>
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
    ["CATEGORY", doc.category, "STATUS", doc.status],
    ["VERSION", doc.version, "SOURCE", doc.source],
    ["OWNER MODULE", doc.ownerModule, "USED BY JOB TYPES", doc.jobTypes],
    ["MOBILE ENABLED", doc.mobileEnabled, "APPROVAL REQUIRED", doc.approvalRequired],
    ["PAYROLL BLOCKING", doc.payrollBlocking, "BILLING IMPACT", doc.billingImpact],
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
            <Field label="GPS + PHOTO CAPTURE" value="ON" inline />
            <Field label="OFFLINE DRAFTS" value="ALLOWED" inline />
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
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search critical dates" className={`${fieldClass} max-w-xs`} />
        <button type="button" className="rounded-lg border-[0.5px] border-[#27272A] px-3 py-2 font-sans text-[12px] uppercase text-[#E4E4E7]">Filter</button>
        <span className="ml-auto font-sans text-[12px] uppercase text-[#71717B]">Sort: notice start (nearest)</span>
        <button type="button" onClick={() => toastSuccess("Rules marked reviewed")} className="rounded-lg border-[0.5px] border-[#27272A] px-3 py-2 font-sans text-[12px] uppercase text-[#E4E4E7]">Marked reviewed</button>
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
      <section className="overflow-x-auto rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B]">
        <div className="grid min-w-[860px] grid-cols-[1.1fr_1.1fr_1.6fr_110px_90px_90px] gap-2 border-b-[0.5px] border-[#27272A] px-4 py-2 font-sans text-[12px] uppercase text-[#71717B]">
          <span>Rule name</span><span>Applies to</span><span>Required forms</span><span>Payroll bloc</span><span>Billing</span><span>Active</span>
        </div>
        {rows.map((rule) => (
          <div key={rule.id} className="grid min-w-[860px] grid-cols-[1.1fr_1.1fr_1.6fr_110px_90px_90px] items-center gap-2 border-b-[0.5px] border-[#27272A] px-4 py-3 font-sans text-[12px] uppercase text-[#E4E4E7]">
            <span className="text-[#E4E4E7]">{rule.name}</span>
            <span>{rule.appliesTo}</span>
            <span className="flex flex-wrap gap-1">{rule.forms.split(",").map((form) => <span key={form} className="rounded-md bg-[#27272A] px-2 py-1 text-[12px] text-[#E4E4E7]">{form.trim()}</span>)}</span>
            <Tone value={rule.payrollBloc} />
            <Tone value={rule.billing} />
            <Tone value={rule.active} />
          </div>
        ))}
      </section>
    </div>
  );
}

function Submissions({ rows, note, onOpen }: { rows: FormTemplateDetail["filings"]; note: string | null; onOpen: (id: string) => void }) {
  const columns = "grid min-w-[980px] grid-cols-[140px_minmax(150px,1fr)_130px_1.3fr_110px_140px_100px] gap-2";
  return (
    <section className="overflow-x-auto rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B]">
      {note ? <p className="border-b-[0.5px] border-[#27272A] px-4 py-2 font-sans text-[12px] uppercase tracking-[0.04em] text-[#71717B]">{note}</p> : null}
      <div className={`${columns} border-b-[0.5px] border-[#27272A] px-4 py-2 font-sans text-[12px] uppercase text-[#71717B]`}>
        <span>Submitted</span><span>Form #</span><span>WO number</span><span>Customer / location</span><span>Submitted by</span><span>Review</span><span>Source</span>
      </div>
      {rows.map((row) => (
        <button key={row.id} type="button" onClick={() => onOpen(row.formNumber)} className={`${columns} items-center border-b-[0.5px] border-[#27272A] px-4 py-3 text-left font-sans text-[12px] uppercase text-[#E4E4E7] hover:bg-[#27272A]`}>
          <span>{row.submittedLabel}</span>
          <span className="break-all text-[#E4E4E7]">{row.formNumber}</span>
          <span className="text-[#E4E4E7] underline decoration-white/30">{row.workOrder}</span>
          <span>{row.customer}</span>
          <span>{row.submittedBy}</span>
          <Tone value={row.review} />
          <Tone value={row.source} />
        </button>
      ))}
    </section>
  );
}

function Version({ doc }: { doc: FormTemplateDetail }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] p-4">
        <p className="mb-3 font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">Version history</p>
        <div className="divide-y divide-white/10">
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

function Tone({ value }: { value: string }) {
  const green = value === "YES" || value === "ACTIVE" || value === "APPROVED" || value === "GOCANVAS" || value === "SAFE" || value === "GOOD";
  const brown = value === "NO" || value === "DRAFT";
  const red = value === "REJECTED" || value === "NEEDS CORRECTION" || value === "MISSING LINK" || value === "WO MISMATCH";
  const pending = value === "PENDING REVIEW" || value === "AT-RISK";
  const internal = value === "INTERNAL";
  const tone = green
    ? "bg-[#032E15] text-[#05DF72]"
    : brown
      ? "bg-[#3A2A22] text-[#E7B7A4]"
      : red
        ? "bg-[#3B0A0D] text-[#FB2C36]"
        : pending
          ? "bg-[#352E1B] text-[#CAC897]"
          : internal
            ? "bg-[#312E81] text-[#C4B5FD]"
            : "bg-[#27272A] text-[#E4E4E7]";
  return <span className={cn("w-fit rounded-full px-2 py-1 text-[12px]", tone)}>{value}</span>;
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
