"use client";

import * as React from "react";
import {
  DashboardBadge,
  DashboardDataTable,
  DashboardDrawer,
  DashboardExportMenu,
  DashboardMenuPopover,
  DashboardPanel,
  DashboardRowActionMenu,
  DashboardSearchInput,
  DashboardSelectField,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  type DashboardBadgeVariant,
  type DashboardDataTableColumn,
} from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { safetyRecordsApi, type OshaCase, type OshaLog } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
import { SafetyFormModal, type SafetyFormField } from "@/features/safety/safety-form-modal";
import { useUrlSearch } from "@/lib/use-url-search";

function classTone(value: string): DashboardBadgeVariant {
  return value === "DAYS AWAY" ? "error" : "warning";
}

const CERTIFY_FIELDS: SafetyFormField[] = [
  { name: "name", label: "Company executive", required: true },
  { name: "title", label: "Title", required: true },
];

export function OshaLogPage() {
  const [tab, setTab] = React.useState<"300" | "300A">("300");
  const [year, setYear] = React.useState("2026");
  const [yearOpen, setYearOpen] = React.useState(false);
  const yearRef = React.useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useUrlSearch();
  const [chip, setChip] = React.useState("");
  const [log, setLog] = React.useState<OshaLog | null>(null);
  const [formula, setFormula] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState({ classification: "", injury: "", location: "", privacy: "" });
  const [applied, setApplied] = React.useState(draft);

  const load = React.useCallback(() => {
    safetyRecordsApi.osha({
      year,
      q: query || undefined,
      chip: chip || undefined,
      classification: applied.classification || undefined,
      injury: applied.injury || undefined,
      location: applied.location || undefined,
      privacy: applied.privacy || undefined,
    }).then((res) => setLog(res.data)).catch((error) => toastApiError(error));
  }, [year, query, chip, applied]);

  React.useEffect(() => { load(); }, [load]);

  const [caseOpen, setCaseOpen] = React.useState(false);
  const [certifyOpen, setCertifyOpen] = React.useState(false);
  const eligible = log?.eligibleIncidents;
  const caseFields = React.useMemo<SafetyFormField[]>(() => [
    { name: "incidentId", label: "Recordable incident", type: "select", required: true, options: (eligible ?? []).map((row) => ({ value: row.id, label: row.label })) },
    { name: "classification", label: "Classification", type: "select", required: true, initial: "OTHER RECORDABLE", options: ["DAYS AWAY", "RESTRICTED / TRANSFER", "OTHER RECORDABLE", "DEATH"].map((value) => ({ value, label: value })) },
    { name: "daysAway", label: "Days away", type: "number" },
    { name: "daysRestricted", label: "Days restricted", type: "number" },
  ], [eligible]);
  const certification = log?.certification;
  useSetHeaderActions(
    tab === "300" ? (
      <div className="flex gap-2">
        <DashboardToolbarButton onClick={() => window.print()}>Export 300 log</DashboardToolbarButton>
        <DashboardToolbarButton
          variant="primary"
          disabled={!eligible?.length}
          title={eligible && !eligible.length ? "No recordable incidents waiting · mark an incident recordable first" : undefined}
          onClick={() => setCaseOpen(true)}
        >
          Add case from incident
        </DashboardToolbarButton>
        <SafetyFormModal
          open={caseOpen}
          onClose={() => setCaseOpen(false)}
          title="Add case from incident"
          submitLabel="Add to 300 log"
          fields={caseFields}
          onSubmit={(v) => safetyRecordsApi.addOshaCase({ incidentId: v.incidentId, classification: v.classification, daysAway: Number(v.daysAway) || 0, daysRestricted: Number(v.daysRestricted) || 0 }).then(() => load())}
        />
      </div>
    ) : (
      <div className="flex gap-2">
        <DashboardToolbarButton onClick={() => window.print()}>Export 300A</DashboardToolbarButton>
        <DashboardToolbarButton onClick={() => window.print()}>Print for posting</DashboardToolbarButton>
        <DashboardToolbarButton variant="primary" disabled={Boolean(certification)} onClick={() => setCertifyOpen(true)}>
          {certification ? `Certified · ${certification.name} · ${certification.date}` : "Certify"}
        </DashboardToolbarButton>
        <SafetyFormModal
          open={certifyOpen}
          onClose={() => setCertifyOpen(false)}
          title={`Certify ${year} Form 300A`}
          submitLabel="Certify"
          fields={CERTIFY_FIELDS}
          onSubmit={(v) => safetyRecordsApi.certify300A(Number(year), { name: v.name, title: v.title }).then(() => load())}
        />
      </div>
    ),
    [tab, caseOpen, certifyOpen, caseFields, certification, year, load],
  );

  if (!log) {
    return (
      <div className="overflow-x-hidden bg-[#09090B] p-5">
        <p className="font-sans text-[13px] uppercase text-[#71717B]">Loading OSHA log...</p>
      </div>
    );
  }
  const summary = log.summary;
  const columns: DashboardDataTableColumn<OshaCase>[] = [
    { id: "case", header: "CASE #", cell: (row) => <div><p>{row.id}</p><p className="text-[12px] text-[#71717B]">{row.incidentId}</p></div> },
    { id: "employee", header: "EMPLOYEE", cell: (row) => row.employee },
    { id: "title", header: "JOB TITLE", cell: (row) => row.title },
    { id: "date", header: "DATE", cell: (row) => row.date },
    { id: "where", header: "WHERE OCCURRED", cell: (row) => row.where },
    { id: "description", header: "DESCRIPTION", cell: (row) => row.description },
    { id: "class", header: "CLASSIFY", cell: (row) => <DashboardBadge pill variant={classTone(row.classification)}>{row.classification}</DashboardBadge> },
    { id: "away", header: "DAYS AWAY", cell: (row) => row.daysAway },
    { id: "restr", header: "DAYS RESTR", cell: (row) => row.daysRestricted },
    { id: "injury", header: "INJURY TYPE", cell: (row) => row.injuryType },
    { id: "privacy", header: "PRIVACY", cell: (row) => row.privacy ? "YES" : "NO" },
    { id: "menu", header: "", cell: (row) => (
      <DashboardRowActionMenu items={[
        { id: "edit", label: "Edit case", onSelect: () => undefined },
        { id: "export", label: "Export entry", onSelect: () => window.print() },
        { id: "privacy", label: "Mark privacy case", onSelect: () => safetyRecordsApi.markPrivacy(row.id).then(() => load()).catch((error) => toastApiError(error)) },
      ]} />
    ) },
  ];

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div>
        <p className="font-sans text-[13px] uppercase text-[#71717B]">
          {tab === "300"
            ? `FORM 300 · LOG OF WORK-RELATED INJURIES AND ILLNESSES · ${summary.recordables} RECORDABLE CASES`
            : `FORM 300A · SUMMARY · ${log.year} · POST ${log.company.postWindow}`}
        </p>
        <div className="mt-2 flex gap-2">
          <button type="button" onClick={() => setTab("300")} className={`rounded-md px-3 py-1 text-[12px] uppercase ${tab === "300" ? "bg-white text-black" : "bg-[#18181B] text-white"}`}>300 log</button>
          <button type="button" onClick={() => setTab("300A")} className={`rounded-md px-3 py-1 text-[12px] uppercase ${tab === "300A" ? "bg-white text-black" : "bg-[#18181B] text-white"}`}>300A summary</button>
        </div>
      </div>
      {tab === "300" ? (
        <>
          <DashboardStatGrid>
            <DashboardStatRow columns={4}>
              <DashboardStatCell icon="document" title="TRIR" value={summary.trir.toFixed(1)} meta="ROLLING 12 MONTHS" />
              <DashboardStatCell icon="time" title="DART" value={summary.dart.toFixed(1)} meta={`${summary.daysAwayCases} DAYS-AWAY CASES`} />
              <DashboardStatCell icon="alert" title="RECORDABLES YTD" value={String(summary.recordables)} meta={String(log.year)} />
              <DashboardStatCell icon="folder" title="DAYS SINCE LAST" value={String(summary.daysSince ?? "—")} meta={summary.lastCase ? `RECORDABLE · ${summary.lastCase}` : "NONE"} />
            </DashboardStatRow>
          </DashboardStatGrid>
          <button type="button" onMouseEnter={() => setFormula(true)} onMouseLeave={() => setFormula(false)} onClick={() => setFormula((value) => !value)} className="text-left text-[12px] uppercase tracking-wide text-[#71717B]">TRIR = (recordables × 200,000) ÷ hours worked</button>
          {formula ? <div className="whitespace-pre-line rounded-lg border-[0.5px] border-[#18181B] bg-[#1C1C1C] p-4 text-xs uppercase text-[#E4E4E7]">{summary.formula}</div> : null}
          <div className="flex flex-wrap items-center gap-2">
            <DashboardSearchInput value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search case #, employee, location..." className="min-w-[240px] flex-1" />
            <DashboardToolbarButton onClick={() => { setDraft(applied); setOpen(true); }}>Filter</DashboardToolbarButton>
            <DashboardToolbarButton ref={yearRef} onClick={() => setYearOpen((value) => !value)}>Year: {year}</DashboardToolbarButton>
            <DashboardMenuPopover open={yearOpen} onClose={() => setYearOpen(false)} anchorRef={yearRef} items={log.years.map((item) => ({ id: String(item), label: String(item), onSelect: () => setYear(String(item)) }))} />
            <DashboardExportMenu items={[{ id: "csv", label: "Export current view • CSV", onSelect: () => exportCsv(log.items) }]} />
          </div>
          <div className="flex flex-wrap gap-2">
            {[
              { id: "days-away", label: `DAYS AWAY · ${summary.chips.daysAway}` },
              { id: "other", label: `OTHER RECORDABLE · ${summary.chips.other}` },
              { id: "restricted", label: `RESTRICTED / TRANSFER · ${summary.chips.restricted}` },
              { id: "privacy", label: `PRIVACY CASES · ${summary.chips.privacy}` },
            ].map((item) => (
              <button key={item.id} type="button" onClick={() => setChip(chip === item.id ? "" : item.id)} className={`rounded-md border-[0.5px] px-3 py-1 text-[12px] uppercase ${chip === item.id ? "border-white bg-white text-black" : "border-[#27272A] text-white"}`}>{item.label}</button>
            ))}
          </div>
          <DashboardDataTable columns={columns} rows={log.items} getRowId={(row) => row.id} emptyMessage="No cases for this year." />
          <p className="text-[12px] uppercase text-[#71717B]">Statutory columns (A)–(M) · cases added from incidents marked OSHA recordable · hours worked from payroll review</p>
        </>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-4">
            <DashboardPanel className="space-y-2 p-4">
              <h3 className="text-xs uppercase text-white">Totals by classification</h3>
              <Metric label="(G) DEATHS" value={log.form300a.deaths} />
              <Metric label="(H) DAYS AWAY FROM WORK" value={log.form300a.daysAwayCases.length} note={log.form300a.daysAwayCases.join(" · ")} />
              <Metric label="(I) JOB TRANSFER OR RESTRICTION" value={log.form300a.transferCases.length} />
              <Metric label="(J) OTHER RECORDABLE CASES" value={log.form300a.otherCases.length} note={log.form300a.otherCases.join(" · ")} />
              <Metric label="TOTAL RECORDABLE CASES" value={log.form300a.total} />
            </DashboardPanel>
            <DashboardPanel className="space-y-2 p-4">
              <h3 className="text-xs uppercase text-white">Number of days and injury types</h3>
              <Metric label="(K) DAYS AWAY FROM WORK" value={log.form300a.daysAway} />
              <Metric label="(L) DAYS OF JOB TRANSFER OR RESTRICTION" value={log.form300a.daysRestricted} />
              <Metric label="(M1) INJURIES" value={log.form300a.injuries} />
              <Metric label="(M2–M6) SKIN, RESPIRATORY, POISONING, HEARING LOSS, OTHER ILLNESS" value={log.form300a.otherIllness} />
            </DashboardPanel>
          </div>
          <div className="space-y-4">
            <DashboardPanel className="space-y-3 p-4">
              <h3 className="text-xs uppercase text-white">Company details · from company profile</h3>
              <Field label="ESTABLISHMENT NAME" value={log.company.name} />
              <Field label="ADDRESS" value={log.company.address} />
              <Field label="NAICS CODE" value={log.company.naics} />
              <Field label="AVERAGE EMPLOYEE COUNT" value={String(log.company.employees)} />
              <Field label="HOURS WORKED · 2026 YTD · FROM PAYROLL REVIEW" value={`${log.company.hoursYtd.toLocaleString("en-US")} H`} badge="READY" />
            </DashboardPanel>
            <DashboardPanel className="space-y-2 p-4">
              <h3 className="text-xs uppercase text-white">Certification and posting</h3>
              <p className="text-sm text-white">CERTIFY BY {log.company.certifyBy}</p>
              <DashboardBadge pill variant="operations">YEAR IN PROGRESS</DashboardBadge>
              <p className="text-xs text-[#71717B]">{log.company.certifier}</p>
              <p className="text-sm text-white">POST {log.company.postWindow}</p>
              <p className="text-xs text-[#71717B]">WHERE EMPLOYEES CAN SEE IT</p>
            </DashboardPanel>
          </div>
        </div>
      )}
      <DashboardDrawer open={open} onClose={() => setOpen(false)} title="FILTERS" footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={() => setOpen(false)}>Close</DashboardToolbarButton><DashboardToolbarButton onClick={() => setDraft({ classification: "", injury: "", location: "", privacy: "" })}>Clear all</DashboardToolbarButton><DashboardToolbarButton variant="primary" onClick={() => { setApplied(draft); setOpen(false); }}>Apply</DashboardToolbarButton></div>}>
        <div className="space-y-3">
          <DashboardSelectField label="CLASSIFICATION" placeholder="ALL" value={draft.classification} onChange={(event) => setDraft({ ...draft, classification: event.target.value })} hint="Days away · job transfer or restriction · other recordable · death." options={["DAYS AWAY", "OTHER RECORDABLE", "RESTRICTED / TRANSFER", "DEATH"].map((item) => ({ value: item, label: item }))} />
          <DashboardSelectField label="INJURY TYPE" placeholder="ALL" value={draft.injury} onChange={(event) => setDraft({ ...draft, injury: event.target.value })} hint="Injury · skin · respiratory · poisoning · hearing loss · other illness." options={["INJURY", "SKIN", "RESPIRATORY", "POISONING", "HEARING LOSS", "OTHER ILLNESS"].map((item) => ({ value: item, label: item }))} />
          <DashboardSelectField label="LOCATION" placeholder="ALL" value={draft.location} onChange={(event) => setDraft({ ...draft, location: event.target.value })} options={["BONE SPRING", "LEONARD", "AVALON", "WOLFCAMP"].map((item) => ({ value: item, label: item }))} />
          <DashboardSelectField label="PRIVACY CASE" placeholder="ALL" value={draft.privacy} onChange={(event) => setDraft({ ...draft, privacy: event.target.value })} hint="Yes · no." options={[{ value: "yes", label: "YES" }, { value: "no", label: "NO" }]} />
        </div>
      </DashboardDrawer>
    </div>
  );
}

function Metric({ label, value, note }: { label: string; value: number; note?: string }) {
  return (
    <div className="flex items-center justify-between border-b-[0.5px] border-[#18181B] py-2">
      <div>
        <p className="text-sm text-white">{label}</p>
        {note ? <p className="text-[12px] text-[#71717B]">{note}</p> : null}
      </div>
      <DashboardBadge pill variant={value > 0 ? "error" : "success"}>{value}</DashboardBadge>
    </div>
  );
}

function Field({ label, value, badge }: { label: string; value: string; badge?: string }) {
  return (
    <div>
      <p className="text-[12px] uppercase text-[#71717B]">{label}</p>
      <div className="mt-1 flex items-center justify-between gap-2">
        <p className="text-sm text-white">{value}</p>
        {badge ? <DashboardBadge pill variant="success">{badge}</DashboardBadge> : <DashboardBadge pill variant="success">FROM PROFILE</DashboardBadge>}
      </div>
    </div>
  );
}

function exportCsv(rows: OshaCase[]) {
  const lines = ["Case,Employee,Date,Where,Classification", ...rows.map((row) => [row.id, row.employee, row.date, row.where, row.classification].join(","))];
  const blob = new Blob([lines.join("\n")], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "osha-300.csv";
  link.click();
  URL.revokeObjectURL(url);
}
