"use client";

import * as React from "react";
import { DashboardBadge, DashboardDateRange, DashboardPagination, DashboardPanel, DashboardSortMenu, DashboardToolbarButton, cn, nameCase, personCase, plainText, sentenceCase, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import { downloadCsv } from "@/lib/crm-api";
import { filedFormsApi, type FiledFormsQuery, type FiledSafetyForm, type FormDue, type FormKind, type FormProblem } from "@/lib/filed-forms-api";
import { toastApiError } from "@/lib/toast";
import { useRememberListUrl, useUrlParams, useUrlReady } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { FilterChip, FilterChoice, RecordLoad, RecordSearch, useRecordData } from "@/features/records/record-list";
import { FigureRow } from "@/features/records/figures";
import { RecordEmpty, RecordLink } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { ListSkeleton } from "@/features/loading/skeletons";

const FILTERS = { q: "", kind: "", type: "", status: "", problem: "", due: "", customer: "", person: "", reviewer: "", wo: "", from: "", to: "" };
// `dir` is the direction's name in links from the old JSA and permit list.
const URL_DEFAULTS = { ...FILTERS, sort: "date", direction: "", dir: "", page: "1", pageSize: "25" };

const KINDS: Record<FormKind, string> = { jsa: "JSAs", permit: "Permits", air: "Air reports", site: "Equipment inspections", submittal: "Document submittals", calibration: "Calibration reports", rental: "Rental reports", "stop-card": "Stop cards", incident: "Incident reports", other: "Other forms from the phone" };
/** Only from the phone: a chip once there is one. */
const PHONE_KINDS: FormKind[] = ["calibration", "rental", "stop-card", "incident"];
const PROBLEMS: FormProblem[] = ["waiting", "action", "expiring", "mismatch", "not-completed"];
const DUE: Record<FormDue, string> = {
  expired: "Expired",
  "30": "Due within 30 days",
  "60": "Due within 60 days",
  "90": "Due within 90 days",
  active: "Permit running now",
  ending: "Permit ends within 24 hours",
};
const SORTS = [
  { id: "date", label: "Date" },
  { id: "expiry", label: "Expiry or due date" },
  { id: "customer", label: "Customer" },
  { id: "status", label: "Status" },
  { id: "type", label: "Form" },
  { id: "id", label: "Number" },
];
const STATUS: Record<string, { label?: string; variant: DashboardBadgeVariant }> = {
  "ACTION NEEDED": { variant: "error" },
  "NOT COMPLETED": { variant: "warning" },
  REJECTED: { variant: "error" },
  RETURNED: { label: "With the technician", variant: "operations" },
  PENDING: { label: "Waiting for review", variant: "warning" },
  "IN QUEUE": { label: "Started in the office", variant: "warning" },
  EXTEND: { label: "Extended", variant: "success" },
  APPROVED: { variant: "success" },
  COMPLETED: { variant: "success" },
};
const statusWords = (status: string) => STATUS[status]?.label ?? sentenceCase(status);
const WHERE_FROM: Record<string, string> = { "DEVON SUBMITTAL": "Devon submittal", "PAPER SUBMITTAL": "Paper submittal", "PHONE APP": "From the phone", "STARTED IN THE OFFICE": "Started in the office" };
const count = (n: number) => n.toLocaleString("en-US");

/** "Expired: 03/2026, expiration date", "Valid until Sep 25, 2026 · 8:30 PM". */
function expiryLine({ kind, expiry, expiresIn, due }: FiledSafetyForm) {
  if (!expiry) return null;
  if (kind === "permit") return expiresIn ? sentenceCase(expiresIn) : `Valid until ${plainText(expiry)}`;
  const [value, field] = expiry.split(" · ");
  return `${due.includes("expired") ? "Expired" : "Due"}: ${plainText(value!)}${field ? `, ${field.toLowerCase()}` : ""}`;
}
/** The client's forms name who approved the job; nobody reviewed those forms. */
const reviewerLine = ({ reviewer, reviewerMeta }: FiledSafetyForm) =>
  !reviewer ? null : reviewerMeta === "WO APPROVER" ? `Job approved by ${personCase(reviewer)}` : `Reviewed by ${[personCase(reviewer), plainText(reviewerMeta)].filter(Boolean).join(", ")}`;

const COLUMNS: RecordColumn<FiledSafetyForm>[] = [
  {
    id: "form",
    header: "Form",
    className: "w-[190px]",
    cell: (form) => (
      <>
        <RecordLink href={form.href} className="font-[510]">
          {plainText(form.type)}
        </RecordLink>
        <div className="text-[13px] text-[#A1A1AA]">{[form.number, WHERE_FROM[form.source]].filter(Boolean).join(" · ")}</div>
      </>
    ),
  },
  {
    id: "job",
    header: "Job",
    className: "w-[145px]",
    cell: ({ workOrder, problems, location }) => (
      <>
        {workOrder ? <RecordLink href={workOrder.id && `/operations/work-orders/${workOrder.id}`}>{workOrder.code}</RecordLink> : null}
        {problems.includes("mismatch") ? <div className="text-[13px] text-[#FF6467]">{workOrder ? "Not in the job list" : "No job on the form"}</div> : null}
        {location ? <div className="text-[13px] text-[#A1A1AA]">{nameCase(location)}</div> : null}
      </>
    ),
  },
  { id: "customer", header: "Customer", className: "w-[145px]", cell: ({ customer }) => customer && <RecordLink href={customer.id && `/crm/accounts/${customer.id}`}>{nameCase(customer.name)}</RecordLink> },
  { id: "person", header: "Technician", className: "w-[125px]", cell: ({ person }) => person && <RecordLink href={person.id && `/hr/employees/${person.id}`}>{personCase(person.name)}</RecordLink> },
  {
    id: "date",
    header: "Date",
    className: "w-[110px]",
    cell: (form) => (
      <>
        {formatYardDate(form.date)}
        {form.time ? <div className="text-[13px] text-[#A1A1AA]">{form.time.replace(/^AT /, "")}</div> : null}
      </>
    ),
  },
  {
    id: "about",
    header: "What it says",
    cell: (form) => {
      const lines = [form.job && plainText(form.job), form.hazards ? `${form.hazards} ${form.hazards === 1 ? "hazard" : "hazards"}` : null, expiryLine(form), reviewerLine(form)].filter((line): line is string => Boolean(line));
      return lines.length
        ? lines.map((line) => (
            <p key={line} title={line} className={cn("line-clamp-2 break-words", line.startsWith("Expire") && "text-[#FF6467]")}>
              {line}
            </p>
          ))
        : null;
    },
  },
  { id: "status", header: "Status", className: "w-[125px]", cell: (form) => <DashboardBadge variant={STATUS[form.status]?.variant ?? "neutral"}>{statusWords(form.status)}</DashboardBadge> },
];

/** Safety & Compliance → Safety Forms: every filed form as one list. Each row opens the form. */
export function FiledFormsPage() {
  // On a link from another page the first render still reads the old address.
  return useUrlReady() ? <FiledForms /> : <FiledFormsSkeleton />;
}

const FiledFormsSkeleton = () => <ListSkeleton what="the safety forms" look="records" heading tiles={6} filters={7} cols={COLUMNS.length} />;

function FiledForms() {
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  useRememberListUrl();
  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 25;
  // An old or mistyped address shows the list without that filter, not an error.
  const kinds = url.kind.split(",").filter((kind): kind is FormKind => kind in KINDS);
  const problem = PROBLEMS.find((one) => one === url.problem);
  const due = url.due in DUE ? (url.due as FormDue) : undefined;
  const direction = (url.direction || url.dir) === "asc" ? "asc" : "desc";
  const asked: FiledFormsQuery = {
    q: url.q || undefined,
    kind: kinds.join(",") || undefined,
    type: url.type || undefined,
    status: url.status || undefined,
    problem,
    due,
    customer: url.customer || undefined,
    person: url.person || undefined,
    reviewer: url.reviewer || undefined,
    wo: url.wo || undefined,
    from: url.from || undefined,
    to: url.to || undefined,
    sort: url.sort,
    direction,
  };
  const key = JSON.stringify(asked);
  const { data, error, busy, reload } = useRecordData(JSON.stringify([asked, page, pageSize]), () => filedFormsApi.list({ ...asked, page, pageSize }));
  /** Another filter starts at the first page. */
  const filter = (patch: Partial<typeof URL_DEFAULTS>) => setUrl({ ...patch, page: "1" });
  /** A figure opens the forms it counts, whatever was picked before. */
  const only = (next: FormProblem | "") => filter({ ...FILTERS, problem: problem === next ? "" : next });

  const total = data?.total ?? 0;
  useSetHeaderActions(
    <DashboardToolbarButton
      disabled={!total}
      onClick={() => {
        void filedFormsApi
          .export(JSON.parse(key) as FiledFormsQuery)
          .then((res) => downloadCsv(res.data.csv, res.data.filename))
          .catch(toastApiError);
      }}
    >
      Export{total ? ` · ${count(total)}` : ""}
    </DashboardToolbarButton>,
    [key, total],
  );

  if (!data && !error) return <FiledFormsSkeleton />;
  if (!data) {
    return (
      <div data-readable className="bg-shell p-3 sm:p-5">
        <DashboardPanel className="p-4">
          <RecordLoad what="the safety forms" error={error} onRetry={reload} />
        </DashboardPanel>
      </div>
    );
  }
  const { summary, choices } = data;
  const ofKind = (kind: FormKind) => choices.kind.find((one) => one.value === kind)?.n ?? 0;
  const everyKind = (Object.keys(KINDS) as FormKind[]).reduce((sum, kind) => sum + ofKind(kind), 0);
  const filtered = Object.entries(asked).some(([name, value]) => value && name !== "sort" && name !== "direction");
  return (
    <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
      <div className="font-sans">
        <h1 className="text-[18px] font-[590] text-[#E4E4E7] md:text-[22px]">Safety Forms · {count(summary.all)}</h1>
        <p className="mt-1 max-w-3xl text-[14px] leading-5 text-[#A1A1AA]">
          Every JSA, permit, air report, equipment inspection and document submittal, from the client&apos;s records and from the phone. The client&apos;s permits came without an approval, so they say Submitted.
        </p>
      </div>

      <FigureRow
        figures={[
          { label: "All forms", value: count(summary.all), about: "Client's records and phone", on: !filtered, onPick: () => only("") },
          { kind: "waiting", label: "Waiting for review", value: count(summary.waiting), about: "Sent from the phone", tone: "act", on: problem === "waiting", onPick: () => only("waiting") },
          { kind: "problem", label: "Action needed", value: count(summary.action), about: "Failed or needs work", tone: "bad", on: problem === "action", onPick: () => only("action") },
          { kind: "date", label: "Expired or due", value: count(summary.expired + summary.dueSoon), note: `${count(summary.expired)} expired, ${count(summary.dueSoon)} soon`, tone: "act", on: problem === "expiring", onPick: () => only("expiring") },
          { kind: "job", label: "No matching job", value: count(summary.noJob + summary.unknownJob), note: `${count(summary.noJob)} blank, ${count(summary.unknownJob)} unknown`, on: problem === "mismatch", onPick: () => only("mismatch") },
          { kind: "draft", label: "Not completed", value: count(summary.notCompleted), about: "JSAs marked so", on: problem === "not-completed", onPick: () => only("not-completed") },
        ]}
      />

      <div className="flex flex-wrap items-center gap-2">
        <FilterChip on={!kinds.length} onClick={() => filter({ kind: "" })}>
          Every kind · {count(everyKind)}
        </FilterChip>
        {(Object.keys(KINDS) as FormKind[]).filter((kind) => !PHONE_KINDS.includes(kind) || ofKind(kind) || kinds.includes(kind)).map((kind) => (
          <FilterChip key={kind} on={kinds.includes(kind)} onClick={() => filter({ kind: (kinds.includes(kind) ? kinds.filter((one) => one !== kind) : [...kinds, kind]).join(",") })}>
            {KINDS[kind]} · {count(ofKind(kind))}
          </FilterChip>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <RecordSearch label="Search number, job, customer, person, site or work" value={url.q} onSearch={(q) => filter({ q })} />
        <FilterChoice label="Form" all="All forms" value={url.type.replace(/_/g, " ").toUpperCase()} choices={choices.type} words={plainText} onChange={(type) => filter({ type })} />
        <FilterChoice label="Status" all="Any status" value={url.status} choices={choices.status} words={statusWords} onChange={(status) => filter({ status })} />
        <FilterChoice label="Date on the form" all="Any date on the form" value={due ?? ""} choices={choices.due} words={(value) => DUE[value as FormDue]} onChange={(next) => filter({ due: next })} />
        <FilterChoice label="Customer" all="All customers" value={url.customer} choices={choices.customer} words={(name) => (name === "—" ? "No customer" : nameCase(name))} onChange={(customer) => filter({ customer })} />
        <FilterChoice label="Technician" all="All technicians" value={url.person.toUpperCase()} choices={choices.person} words={(name) => (name === "—" ? "No name" : personCase(name))} onChange={(person) => filter({ person })} />
        <FilterChoice label="Reviewer" all="Any job approver or reviewer" value={url.reviewer} choices={choices.reviewer} words={personCase} onChange={(reviewer) => filter({ reviewer })} />
        <DashboardDateRange className="h-8" label="Dates" from={url.from} to={url.to} onChange={(range) => filter(range)} />
        {/* Only from an old link: the search finds a job number too. */}
        {url.wo ? (
          <FilterChip on onClick={() => filter({ wo: "" })}>
            {url.wo === "—" ? "No job on the form" : `Job ${url.wo}`} ×
          </FilterChip>
        ) : null}
        <DashboardSortMenu options={SORTS} field={SORTS.some((one) => one.id === url.sort) ? url.sort : "date"} direction={direction} directionFormat="long" onFieldChange={(sort) => filter({ sort })} onDirectionChange={(next) => filter({ direction: next, dir: "" })} />
        {filtered ? <DashboardToolbarButton onClick={() => filter(FILTERS)}>Clear filters</DashboardToolbarButton> : null}
      </div>

      {data.items.length ? (
        <div aria-busy={busy} className={cn("space-y-4", busy && "opacity-60")}>
          <DashboardPanel className="p-4">
            <RecordTable label="Safety forms" columns={COLUMNS} rows={data.items} getKey={(form) => `${form.kind}~${form.number}`} rowHref={(form) => form.href} />
          </DashboardPanel>
          <DashboardPagination
            page={page}
            pageSize={pageSize}
            total={total}
            pageSizeOptions={[25, 50, 100]}
            onPageChange={(next) => setUrl({ page: String(next) })}
            onPageSizeChange={(size) => setUrl({ pageSize: String(size), page: "1" })}
          />
        </div>
      ) : total ? (
        <RecordEmpty title="Nothing on this page" action={{ label: "First page", onClick: () => setUrl({ page: "1" }) }} />
      ) : filtered ? (
        <RecordEmpty title={problem === "waiting" ? "No form is waiting for review" : "No form matches these filters"} later={problem === "waiting" ? "A JSA, permit or other form shows here as soon as a technician sends it from the phone." : null} action={{ label: "Show every form", onClick: () => filter(FILTERS) }} />
      ) : (
        <RecordEmpty icon="clipboard" title="No safety form yet" later="A form shows here as soon as a technician sends it from the phone." />
      )}
    </div>
  );
}
