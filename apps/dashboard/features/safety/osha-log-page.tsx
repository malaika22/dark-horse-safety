"use client";

import * as React from "react";
import {
  DashboardBadge,
  DashboardDataTable,
  DashboardDrawer,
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
import { useSession } from "@/features/app-shell/session-context";
import { safetyRecordsApi, type OshaCase, type OshaLog } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
import { SafetyFormModal, type SafetyFormField } from "@/features/safety/safety-form-modal";
import { useDebouncedValue, useUrlParams, useUrlReady, useUrlSearch } from "@/lib/use-url-search";
import { yardTodayYmd } from "@/lib/yard-time";

function classTone(value: string): DashboardBadgeVariant {
  return value === "DAYS AWAY" ? "error" : "warning";
}

const CLASSES = ["DAYS AWAY", "RESTRICTED / TRANSFER", "OTHER RECORDABLE", "DEATH"];
const INJURY_TYPES = ["INJURY", "SKIN", "RESPIRATORY", "POISONING", "HEARING LOSS", "OTHER ILLNESS"];
const CERTIFY_FIELDS: SafetyFormField[] = [{ name: "title", label: "Your title (company executive)", required: true }];
/** Tab, year, chip and drawer filters live in the URL; an empty year is this yard year. */
const URL_DEFAULTS = { tab: "300", year: "", chip: "", classification: "", injury: "", location: "", privacy: "" };
const NO_FILTERS = { classification: "", injury: "", location: "", privacy: "" };

export function OshaLogPage() {
  const { user } = useSession();
  const role = user?.role?.toUpperCase() ?? "";
  const isAdmin = role === "ADMIN";
  const canManage = isAdmin || role === "SUPERVISOR";
  const urlReady = useUrlReady();
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const tab = url.tab === "300A" ? "300A" : "300";
  const year = url.year || yardTodayYmd().slice(0, 4);
  const [yearOpen, setYearOpen] = React.useState(false);
  const yearRef = React.useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useUrlSearch();
  const q = useDebouncedValue(query.trim());
  const [log, setLog] = React.useState<OshaLog | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [reveal, setReveal] = React.useState(false);
  const [formula, setFormula] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState(NO_FILTERS);
  const [privacyRow, setPrivacyRow] = React.useState<OshaCase | null>(null);

  // Only the latest request may fill the page (a slow earlier search must not overwrite it).
  const requestId = React.useRef(0);
  const load = React.useCallback(() => {
    if (!urlReady) return;
    const id = ++requestId.current;
    safetyRecordsApi
      .osha({
        year,
        q: q || undefined,
        chip: url.chip || undefined,
        classification: url.classification || undefined,
        injury: url.injury || undefined,
        location: url.location || undefined,
        privacy: url.privacy || undefined,
        reveal: reveal ? "1" : undefined,
      })
      .then((res) => {
        if (id !== requestId.current) return;
        setLog(res.data);
        setFailed(false);
      })
      .catch((error) => {
        if (id !== requestId.current) return;
        setFailed(true);
        toastApiError(error);
      });
  }, [urlReady, year, q, url.chip, url.classification, url.injury, url.location, url.privacy, reveal]);

  React.useEffect(() => { load(); }, [load]);

  const [caseOpen, setCaseOpen] = React.useState(false);
  const [certifyOpen, setCertifyOpen] = React.useState(false);
  const eligible = log?.eligibleIncidents;
  const caseFields = React.useMemo<SafetyFormField[]>(() => [
    { name: "incidentId", label: "Recordable incident", type: "select", required: true, options: (eligible ?? []).map((row) => ({ value: row.id, label: row.label })) },
    { name: "classification", label: "Classification", type: "select", required: true, initial: "OTHER RECORDABLE", options: CLASSES.map((value) => ({ value, label: value })) },
    { name: "injuryType", label: "Injury or illness type", type: "select", required: true, initial: "INJURY", options: INJURY_TYPES.map((value) => ({ value, label: value })) },
    { name: "daysAway", label: "Days away", type: "number" },
    { name: "daysRestricted", label: "Days restricted", type: "number" },
  ], [eligible]);
  const certification = log?.certification;
  const complete = Boolean(log?.company.complete);
  const certifyBlocked = certification
    ? `Certified by ${certification.name} · ${certification.date}`
    : !complete
      ? `The ${year} summary can be certified once the year has ended`
      : undefined;
  useSetHeaderActions(
    tab === "300" ? (
      <div className="flex gap-2">
        <DashboardToolbarButton disabled={!log} onClick={() => log && exportCsv(log.items, year)}>Export 300 log · CSV</DashboardToolbarButton>
        {canManage ? (
          <>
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
              onSubmit={(v) =>
                safetyRecordsApi
                  .addOshaCase({ incidentId: v.incidentId, classification: v.classification, injuryType: v.injuryType, daysAway: Number(v.daysAway) || 0, daysRestricted: Number(v.daysRestricted) || 0 })
                  .then(() => load())
              }
            />
          </>
        ) : null}
      </div>
    ) : isAdmin ? (
      <div className="flex gap-2">
        <DashboardToolbarButton variant="primary" disabled={Boolean(certifyBlocked)} title={certifyBlocked} onClick={() => setCertifyOpen(true)}>
          {certification ? `Certified · ${certification.name} · ${certification.date}` : "Certify"}
        </DashboardToolbarButton>
        <SafetyFormModal
          open={certifyOpen}
          onClose={() => setCertifyOpen(false)}
          title={`Certify ${year} Form 300A · you are recorded as the certifier`}
          submitLabel="Certify"
          fields={CERTIFY_FIELDS}
          onSubmit={(v) => safetyRecordsApi.certify300A(Number(year), { title: v.title }).then(() => load())}
        />
      </div>
    ) : null,
    [tab, caseOpen, certifyOpen, caseFields, certification, certifyBlocked, year, load, log, canManage, isAdmin],
  );

  if (!log) {
    return (
      <div className="space-y-2 overflow-x-hidden bg-[#09090B] p-5">
        <p className="font-sans text-[13px] uppercase text-[#71717B]">{failed ? "The OSHA log could not be loaded." : "Loading OSHA log..."}</p>
        {failed ? <DashboardToolbarButton onClick={() => setUrl({ year: "" })}>Show this year</DashboardToolbarButton> : null}
      </div>
    );
  }
  const summary = log.summary;
  const company = log.company;
  const filtered = Boolean(q || url.chip || url.classification || url.injury || url.location || url.privacy);
  const columns: DashboardDataTableColumn<OshaCase>[] = [
    { id: "case", header: "CASE #", cell: (row) => <div><p>{row.id}</p><p className="text-[12px] text-[#71717B]">{row.incidentId}</p>{row.history?.[0] ? <p className="text-[12px] text-[#71717B]">{row.history[0].text} · {row.history[0].meta}</p> : null}</div> },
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
    { id: "menu", header: "", cell: (row) => canManage ? (
      <DashboardRowActionMenu items={[{ id: "privacy", label: row.privacy ? "Remove privacy case" : "Mark privacy case", onSelect: () => setPrivacyRow(row) }]} />
    ) : null },
  ];

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div>
        <p className="font-sans text-[13px] uppercase text-[#71717B]">
          {tab === "300"
            ? `FORM 300 · LOG OF WORK-RELATED INJURIES AND ILLNESSES · ${log.year} · ${summary.recordables} RECORDABLE CASES`
            : `FORM 300A · SUMMARY · ${log.year} · POST ${company.postWindow}`}
        </p>
        <div className="mt-2 flex gap-2">
          <button type="button" onClick={() => setUrl({ tab: "300" })} className={`rounded-md px-3 py-1 text-[12px] uppercase ${tab === "300" ? "bg-white text-black" : "bg-[#18181B] text-white"}`}>300 log</button>
          <button type="button" onClick={() => setUrl({ tab: "300A" })} className={`rounded-md px-3 py-1 text-[12px] uppercase ${tab === "300A" ? "bg-white text-black" : "bg-[#18181B] text-white"}`}>300A summary</button>
        </div>
      </div>
      {tab === "300" ? (
        <>
          <DashboardStatGrid>
            <DashboardStatRow columns={4}>
              <DashboardStatCell icon="document" title="TRIR" value={summary.trir == null ? "—" : summary.trir.toFixed(1)} meta={summary.trir == null && summary.unclassified ? `${summary.unclassified} INCIDENTS NOT YET CLASSIFIED` : summary.hours == null ? `NO HOURS ON FILE FOR ${log.year}` : summary.period} />
              <DashboardStatCell icon="time" title="DART" value={summary.dart == null ? "—" : summary.dart.toFixed(1)} meta={`${summary.dartCases} DAYS-AWAY / RESTRICTED CASES`} />
              <DashboardStatCell icon="alert" title={company.complete ? "RECORDABLES" : "RECORDABLES YTD"} value={String(summary.recordables)} meta={String(log.year)} />
              <DashboardStatCell icon="folder" title="DAYS SINCE LAST" value={String(summary.daysSince ?? "—")} meta={summary.lastCase ? `RECORDABLE · ${summary.lastCase}` : "NO CASE ON THE LOG"} />
            </DashboardStatRow>
          </DashboardStatGrid>
          <button type="button" aria-expanded={formula} onClick={() => setFormula((value) => !value)} className="text-left text-[12px] uppercase tracking-wide text-[#71717B]">
            {formula ? "Hide" : "Show"} how TRIR and DART are worked out
          </button>
          {formula ? <div className="whitespace-pre-line rounded-lg border-[0.5px] border-[#18181B] bg-[#1C1C1C] p-4 text-xs uppercase text-[#E4E4E7]">{summary.formula}</div> : null}
          <div className="flex flex-wrap items-center gap-2">
            <DashboardSearchInput value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search case #, employee, location..." className="w-full min-w-0 sm:w-auto sm:min-w-[240px] sm:flex-1" />
            <DashboardToolbarButton onClick={() => { setDraft({ classification: url.classification, injury: url.injury, location: url.location, privacy: url.privacy }); setOpen(true); }}>Filter</DashboardToolbarButton>
            <DashboardToolbarButton ref={yearRef} onClick={() => setYearOpen((value) => !value)}>Year: {year}</DashboardToolbarButton>
            <DashboardMenuPopover open={yearOpen} onClose={() => setYearOpen(false)} anchorRef={yearRef} items={log.years.map((item) => ({ id: String(item), label: String(item), onSelect: () => setUrl({ year: String(item) }) }))} />
            {isAdmin ? (
              <DashboardToolbarButton onClick={() => setReveal((value) => !value)}>{reveal ? "Hide restricted" : "Show restricted"}</DashboardToolbarButton>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {[
              { id: "days-away", label: `DAYS AWAY · ${summary.chips.daysAway}` },
              { id: "other", label: `OTHER RECORDABLE · ${summary.chips.other}` },
              { id: "restricted", label: `RESTRICTED / TRANSFER · ${summary.chips.restricted}` },
              { id: "privacy", label: `PRIVACY CASES · ${summary.chips.privacy}` },
            ].map((item) => (
              <button key={item.id} type="button" onClick={() => setUrl({ chip: url.chip === item.id ? "" : item.id })} className={`rounded-md border-[0.5px] px-3 py-1 text-[12px] uppercase ${url.chip === item.id ? "border-white bg-white text-black" : "border-[#27272A] text-white"}`}>{item.label}</button>
            ))}
          </div>
          <DashboardDataTable columns={columns} rows={log.items} getRowId={(row) => row.id} emptyMessage={filtered ? "No cases match this search or filter." : `No cases on the ${log.year} log.`} />
          <p className="text-[12px] uppercase text-[#71717B]">
            Statutory columns (A)–(M) · cases added from incidents marked OSHA recordable · hours worked from time entries · injury descriptions restricted{isAdmin ? " (admins can show them)" : ""} · privacy cases hide the name
          </p>
        </>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-4">
            <DashboardPanel className="space-y-2 p-4">
              <h3 className="text-xs uppercase text-white">Totals by classification · from the {log.year} 300 log</h3>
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
              <h3 className="text-xs uppercase text-white">Establishment</h3>
              <Field label="ESTABLISHMENT NAME" value={company.name} />
              <Field label="ADDRESS" value={company.address} />
              <Field label="NAICS CODE" value={company.naics} />
              <Field label="COMPANY EXECUTIVE" value={company.executive} />
              <Field label="ANNUAL AVERAGE EMPLOYEES" value={company.employees} source={company.employeesSource} />
              <Field
                label={`HOURS WORKED · ${company.period}`}
                value={company.hours == null ? null : `${company.hours.toLocaleString("en-US")} H`}
                source={company.hours == null ? "NO TIME ENTRIES" : "FROM TIME ENTRIES"}
              />
            </DashboardPanel>
            <DashboardPanel className="space-y-2 p-4">
              <h3 className="text-xs uppercase text-white">Certification and posting</h3>
              <p className="text-sm text-white">CERTIFY BY {company.certifyBy}</p>
              <DashboardBadge pill variant={company.complete ? "neutral" : "operations"}>{company.complete ? "YEAR COMPLETE" : "YEAR IN PROGRESS"}</DashboardBadge>
              <p className="text-xs text-[#71717B]">
                {certification ? `CERTIFIED BY ${certification.name}, ${certification.title} · ${certification.date}` : "NOT CERTIFIED"}
              </p>
              <p className="text-sm text-white">POST {company.postWindow}</p>
              <p className="text-xs text-[#71717B]">WHERE EMPLOYEES CAN SEE IT</p>
            </DashboardPanel>
          </div>
        </div>
      )}
      <SafetyFormModal
        open={Boolean(privacyRow)}
        onClose={() => setPrivacyRow(null)}
        title={privacyRow?.privacy ? `Remove privacy case ${privacyRow.id}? The name shows on the log again.` : `Mark ${privacyRow?.id ?? ""} a privacy case? The log shows "PRIVACY CASE" in place of the name.`}
        submitLabel={privacyRow?.privacy ? "Remove privacy case" : "Mark privacy case"}
        fields={[]}
        onSubmit={() => (privacyRow ? safetyRecordsApi.markPrivacy(privacyRow.id, !privacyRow.privacy).then(() => load()) : Promise.resolve())}
      />
      <DashboardDrawer open={open} onClose={() => setOpen(false)} title="FILTERS" footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={() => setOpen(false)}>Close</DashboardToolbarButton><DashboardToolbarButton onClick={() => setDraft(NO_FILTERS)}>Clear all</DashboardToolbarButton><DashboardToolbarButton variant="primary" onClick={() => { setUrl(draft); setOpen(false); }}>Apply</DashboardToolbarButton></div>}>
        <div className="space-y-3">
          <DashboardSelectField label="CLASSIFICATION" placeholder="ALL" value={draft.classification} onChange={(event) => setDraft({ ...draft, classification: event.target.value })} hint="Days away · job transfer or restriction · other recordable · death." options={CLASSES.map((item) => ({ value: item, label: item }))} />
          <DashboardSelectField label="INJURY TYPE" placeholder="ALL" value={draft.injury} onChange={(event) => setDraft({ ...draft, injury: event.target.value })} hint="Injury · skin · respiratory · poisoning · hearing loss · other illness." options={INJURY_TYPES.map((item) => ({ value: item, label: item }))} />
          <DashboardSelectField label="LOCATION" placeholder="ALL" emptyMessage="ALL · NO LOCATIONS ON THE LOG YET" value={draft.location} onChange={(event) => setDraft({ ...draft, location: event.target.value })} options={(log?.locations ?? []).map((item) => ({ value: item, label: item }))} />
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
      {/* Neutral: a 0 only says the log is empty, not that the year was safe. */}
      <DashboardBadge pill variant="neutral">{value}</DashboardBadge>
    </div>
  );
}

/** A 300A field: the value, or "NOT SET" with where to set it. */
function Field({ label, value, source }: { label: string; value: string | null; source?: string }) {
  return (
    <div>
      <p className="text-[12px] uppercase text-[#71717B]">{label}</p>
      <div className="mt-1 flex items-center justify-between gap-2">
        <p className="text-sm text-white">{value ?? "NOT SET"}</p>
        <DashboardBadge pill variant={value ? "neutral" : "warning"}>{source ?? (value ? "FROM COMPANY PROFILE" : "SET IN SETTINGS · COMPANY PROFILE")}</DashboardBadge>
      </div>
    </div>
  );
}

const csvCell = (value: string | number) => (/[",\n\r]/.test(String(value)) ? `"${String(value).replace(/"/g, '""')}"` : String(value));

/** The rows as the log shows them (restricted text and privacy names stay hidden). */
function exportCsv(rows: OshaCase[], year: string) {
  const header = ["Case", "Incident", "Employee", "Job title", "Date", "Where", "Description", "Classification", "Days away", "Days restricted", "Injury type", "Privacy case"];
  const lines = [header, ...rows.map((row) => [row.id, row.incidentId, row.employee, row.title, row.date, row.where, row.description, row.classification, row.daysAway, row.daysRestricted, row.injuryType, row.privacy ? "YES" : "NO"])];
  const blob = new Blob([lines.map((line) => line.map(csvCell).join(",")).join("\n")], { type: "text/csv;charset=utf-8" });
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = `osha-300-${year}.csv`;
  link.click();
  URL.revokeObjectURL(href);
}
