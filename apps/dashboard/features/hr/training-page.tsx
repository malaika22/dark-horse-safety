"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardExportMenu,
  DashboardPagination,
  DashboardSearchInput,
  DashboardSortMenu,
  DashboardToolbarButton,
  cn,
  personCase,
  sentenceCase,
  type DashboardBadgeVariant,
} from "@dark-horse-safety/ui";
import { assetUrl } from "@/lib/api";
import { downloadCsv, hrApi, type HrTrainingDashboard, type HrTrainingRecord } from "@/lib/hr-api";
import { toastApiError } from "@/lib/toast";
import { openListTab, useDebouncedValue, useRememberListUrl, useUrlParams, useUrlReady, useUrlSearch, useUrlValue } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { useSession } from "@/features/app-shell/session-context";
import { FilterChoice, RecordLoad, useRecordData } from "@/features/records/record-list";
import { EmptyLine, RecordEmpty, RecordLink, RecordPanel } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { RecordTabs } from "@/features/records/record-tabs";
import { FigureRow, type Figure } from "@/features/records/figures";
import { AssignTrainingModal, CertificateRecordModal } from "@/features/hr/training-modals";
import { HeadingBones, Skeleton, TabBones, TableBones, TableSkeleton, TileBones, ToolbarBones } from "@/features/loading/skeletons";
import { SseForms, SsePairs } from "./training-sse";

// Filters, sort and page live in the URL, so refresh, Back and shared links keep them. `people` empty: our own people.
const FILTERS = { people: "", result: "", kind: "" };
const URL_DEFAULTS = { ...FILTERS, sort: "date", dir: "desc", page: "1", pageSize: "25" };
const SORTS = [
  { id: "date", label: "Date" },
  { id: "employee", label: "Person" },
  { id: "topic", label: "Course" },
  { id: "type", label: "Kind" },
  { id: "score", label: "Score" },
  { id: "status", label: "Result" },
  { id: "verification", label: "Verification" },
  { id: "expiry", label: "Expiry" },
];
const RESULT_WORDS: Record<string, string> = { certified: "Completed or current", rostered: "Rostered, not completed", failed: "Failed", not_current: "Not current", expired: "Expired" };
const KIND_WORDS: Record<string, string> = { GENERAL: "General", FIT_TEST: "Fit test", SSE: "SSE", BBS: "BBS" };
/** Imported PENDING records are the client's ROSTERED: signed up, not completed. */
const STATUS: Record<string, { label: string; variant: DashboardBadgeVariant }> = {
  COMPLETE: { label: "Completed", variant: "success" },
  CURRENT: { label: "Current at check", variant: "success" },
  PENDING: { label: "Rostered", variant: "offline" },
  NEEDS_REVIEW: { label: "Not current at check", variant: "warning" },
  BBS_MISSING: { label: "BBS missing", variant: "warning" },
  FAILED: { label: "Failed", variant: "error" },
  EXPIRED: { label: "Expired", variant: "error" },
};

const count = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
const words = (text: string) => sentenceCase(text.replace(/_/g, " ").toUpperCase());
const quiet = "text-[#A1A1AA]";
const act = "text-[#FFB900]";
const table = "overflow-x-auto rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 pt-3 sm:px-2 sm:pt-2";

type Assigned = HrTrainingDashboard["widgets"]["assignments"]["rows"][number];
type Certificate = HrTrainingDashboard["widgets"]["certificates"]["added"][number];

const RecordBones = () => (
  <>
    <TileBones kind="list" count={3} />
    <ToolbarBones filters={3} />
    <TableBones cols={6} records />
  </>
);

/** HR → Training: every training record, the SSE rating forms with their pairs, what is assigned, and certificates added here. */
export function TrainingPage() {
  // The first render may still read the previous page's URL: wait for this page's filters.
  return useUrlReady() ? (
    <Training />
  ) : (
    <Skeleton what="training" look="records">
      <HeadingBones actions={3} />
      <TabBones count={5} />
      <RecordBones />
    </Skeleton>
  );
}

function Training() {
  const { user } = useSession();
  const router = useRouter();
  // The API takes training writes, and sends ratings of a person, to admins and supervisors only.
  const manager = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const tab = useUrlValue("tab");
  const [open, setOpen] = React.useState<"assign" | "certificate" | null>(null);
  const totals = useRecordData("totals", () =>
    hrApi.trainingDashboard().then((res) => {
      // The dashboard and the server are updated one after the other.
      if (!res.data.widgets.certificates.added) throw new Error("The app is being updated. Try again in a few minutes.");
      return res;
    }),
  );
  const sse = useRecordData("sse", () =>
    hrApi.sseDashboard().then((res) => {
      if (!res.data.forms) throw new Error("The app is being updated. Try again in a few minutes.");
      return res;
    }),
  );
  const { assignments, certificates } = totals.data?.widgets ?? {};
  const totalsLoad = <RecordLoad skeleton={<TableSkeleton what="training" cols={6} />} what="training" error={totals.error} onRetry={totals.reload} />;
  const sseLoad = <RecordLoad skeleton={<TableSkeleton what="the SSE forms" cols={7} />} what="the SSE forms" error={sse.error} onRetry={sse.reload} />;

  return (
    <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-sans text-[18px] font-[590] text-[#E4E4E7] md:text-[22px]">Training</h1>
        {manager ? (
          <div className="flex flex-wrap items-center gap-2">
            <DashboardToolbarButton onClick={() => setOpen("assign")}>Assign training</DashboardToolbarButton>
            <DashboardToolbarButton onClick={() => setOpen("certificate")}>Add certificate</DashboardToolbarButton>
            <DashboardToolbarButton variant="primary" onClick={() => router.push("/hr/training/new")}>
              New record
            </DashboardToolbarButton>
          </div>
        ) : null}
      </div>
      <RecordTabs
        label="Training"
        value={tab}
        onChange={openListTab}
        tabs={[
          { id: "records", label: "Training records", count: totals.data?.kpis.recordsOnFile, render: () => <Records totals={totals.data} manager={manager} /> },
          { id: "sse", label: "SSE forms", count: sse.data?.forms.length, render: () => (sse.data ? <SseForms sse={sse.data} manager={manager} /> : sseLoad) },
          { id: "pairs", label: "SSE pairs", count: sse.data?.pairs.length, render: () => (sse.data ? <SsePairs sse={sse.data} manager={manager} onChanged={sse.reload} /> : sseLoad) },
          {
            id: "assigned",
            label: "Assigned",
            count: assignments ? assignments.total - assignments.completed : undefined,
            render: () => (assignments ? <AssignedList {...assignments} onAssign={manager ? () => setOpen("assign") : undefined} /> : totalsLoad),
          },
          {
            id: "certificates",
            label: "Certificates added here",
            count: certificates?.added.length,
            render: () => (certificates ? <CertificateList {...certificates} onAdd={manager ? () => setOpen("certificate") : undefined} /> : totalsLoad),
          },
        ]}
      />
      <AssignTrainingModal open={open === "assign"} onClose={() => setOpen(null)} onSaved={totals.reload} defaultReason={tab === "sse" || tab === "pairs" ? "SSE" : undefined} />
      <CertificateRecordModal open={open === "certificate"} onClose={() => setOpen(null)} onSaved={totals.reload} />
    </div>
  );
}

function Records({ totals, manager }: { totals: HrTrainingDashboard | null; manager: boolean }) {
  const [raw, setUrl] = useUrlParams(URL_DEFAULTS);
  const [typed, setTyped] = useUrlSearch();
  useRememberListUrl();
  const [exporting, setExporting] = React.useState(false);
  const q = useDebouncedValue(typed.trim());
  // Links to the old pages say ALL or "all" for no filter; "all" people is a choice of its own here.
  const people = ["all", "outside"].includes(raw.people) ? raw.people : "";
  const result = RESULT_WORDS[raw.result] ? raw.result : "";
  const kind = KIND_WORDS[raw.kind] ? raw.kind : "";
  const page = Math.max(1, Number(raw.page) || 1);
  const pageSize = Number(raw.pageSize) || 25;
  const direction = raw.dir === "asc" ? ("asc" as const) : ("desc" as const);
  const filters = { q: q || undefined, people: people === "all" ? undefined : people || "employees", result: result || undefined, kind: kind || undefined };
  const query = { ...filters, sort: raw.sort, direction };
  const list = useRecordData(JSON.stringify([query, page, pageSize]), () => hrApi.listTrainingRecords({ ...query, page, pageSize }));
  const choices = useRecordData(JSON.stringify(filters), () => hrApi.trainingRecordFilters(filters));

  /** Another filter starts at the first page. */
  const filter = (patch: Partial<typeof URL_DEFAULTS>) => setUrl({ ...patch, page: "1" });
  const clear = () => {
    setTyped("");
    filter(FILTERS);
  };
  const exportAll = async () => {
    setExporting(true);
    try {
      const { data } = await hrApi.exportTrainingRecords(query);
      downloadCsv(data.csv, data.filename);
    } catch (err) {
      toastApiError(err);
    } finally {
      setExporting(false);
    }
  };

  if (!list.data || !choices.data) {
    const error = list.error ?? choices.error;
    const retry = () => {
      list.reload();
      choices.reload();
    };
    return <RecordLoad skeleton={<Skeleton what="the training records"><RecordBones /></Skeleton>} what="the training records" error={error} onRetry={retry} />;
  }
  const { items, total } = list.data;
  const groups = choices.data.people;
  const figure = (id: string, n: number, words: Omit<Figure, "value">): Figure => ({ ...words, value: count(n), on: people === id, onPick: () => filter({ people: people === id ? "" : id }) });

  return (
    <div className="space-y-4">
      {totals ? (
        <p className={cn("max-w-[100ch] font-sans text-[14px] leading-5", quiet)}>
          {plural(totals.kpis.activeEmployees, "active employee")}, {totals.kpis.enrolledLabel}.{" "}
          {totals.kpis.withExpiry === 0
            ? "No record has an expiry date, so how long a certificate stays valid is not known."
            : `${plural(totals.kpis.expiringSoon, "record")} ${totals.kpis.expiringSoon === 1 ? "expires" : "expire"} in the next 30 days. ${totals.kpis.dueLabel}.`}
        </p>
      ) : null}
      <FigureRow
        figures={[
          figure("all", groups.everyone, { label: "Everyone", about: "Our people and outside trainees" }),
          figure("", groups.employees, { kind: "person", label: "Our people", note: plural(groups.employeePeople, "person", "people") }),
          figure("outside", groups.outside, { kind: "customer", label: "Outside trainees", note: plural(groups.outsidePeople, "person", "people"), about: "Not on our payroll" }),
        ]}
      />

      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput
          containerClassName="w-full flex-none sm:w-[340px]"
          aria-label="Search name, code, course, instructor or form number"
          placeholder="Search name, course, instructor or form no."
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
            if (page !== 1) setUrl({ page: "1" });
          }}
        />
        <FilterChoice label="Result" all="Any result" value={result} choices={choices.data.results} words={(value) => RESULT_WORDS[value] ?? value} onChange={(next) => filter({ result: next })} />
        <FilterChoice label="Kind" all="Any kind" value={kind} choices={choices.data.kinds} words={(value) => KIND_WORDS[value] ?? value} onChange={(next) => filter({ kind: next })} />
        <DashboardSortMenu
          options={manager ? SORTS : SORTS.filter(({ id }) => id !== "score")}
          field={raw.sort}
          direction={direction}
          onFieldChange={(sort) => filter({ sort })}
          onDirectionChange={(dir) => filter({ dir })}
          directionFormat="long"
        />
        {q || result || kind ? <DashboardToolbarButton onClick={clear}>Clear filters</DashboardToolbarButton> : null}
        <div className="sm:ml-auto">
          <DashboardExportMenu triggerLabel={exporting ? "Exporting…" : "Export"} items={[{ id: "csv", label: `Export ${plural(total, "record")} (CSV)`, onSelect: () => void exportAll() }]} />
        </div>
      </div>

      {items.length ? (
        <>
          {/* Old rows stay readable but dimmed while the next page loads. */}
          <div aria-busy={list.busy} className={cn(table, "transition-opacity", list.busy && "pointer-events-none opacity-50")}>
            <RecordTable
              label="Training records"
              className="sm:min-w-[1060px]"
              columns={recordColumns((code) => {
                setTyped(code);
                filter({ ...FILTERS, people: "outside" });
              })}
              rows={items}
              getKey={(row) => row.id}
            />
          </div>
          <DashboardPagination page={page} pageSize={pageSize} total={total} onPageChange={(next) => setUrl({ page: String(next) })} onPageSizeChange={(size) => filter({ pageSize: String(size) })} />
        </>
      ) : total ? (
        <RecordEmpty title="Nothing on this page" action={{ label: "First page", onClick: () => setUrl({ page: "1" }) }} />
      ) : people !== "all" && groups.everyone ? (
        <RecordEmpty title={people ? "No outside trainee matches" : "None of our people match"} why={`Among everyone, ${plural(groups.everyone, "record")} ${groups.everyone === 1 ? "matches" : "match"}.`} action={{ label: "Show everyone", onClick: () => filter({ people: "all" }) }} />
      ) : q || result || kind ? (
        <RecordEmpty title="No training record matches" why={q ? `Nothing found for “${q}” with these filters.` : "No record matches these filters together."} action={{ label: "Clear filters", onClick: clear }} />
      ) : (
        <RecordEmpty title="No training on file" later="Records added here or loaded from the client's training file show in this list." />
      )}

      {totals ? (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
          <CourseSummary title={`Most-taken of ${totals.kpis.topicsLabel.replace(/^Across /, "")}`} rows={totals.widgets.completion} empty="No training records" />
          <CourseSummary title="Courses with the most scores" rows={totals.widgets.quizzes} empty="No scores on file" />
        </div>
      ) : null}
    </div>
  );
}

function CourseSummary({ title, rows, empty }: { title: string; rows: HrTrainingDashboard["widgets"]["quizzes"]; empty: string }) {
  return (
    <RecordPanel title={title} icon="document">
      {rows.length ? (
        <ul className="divide-y-[0.5px] divide-[#27272A] font-sans text-[14px] leading-5 text-[#E4E4E7]">
          {rows.map((row) => (
            <li key={row.id} className="py-2">
              {row.title.split(" · ").map(sentenceCase).join(" · ")}
              <span className={cn("block text-[13px]", quiet)}>{row.subtitle}</span>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyLine>{empty}</EmptyLine>
      )}
    </RecordPanel>
  );
}

const recordColumns = (showPerson: (code: string) => void): RecordColumn<HrTrainingRecord>[] => [
  { id: "date", header: "Date", className: "w-[115px]", cell: (row) => (row.dateRaw ? formatYardDate(row.dateRaw) : <span className={quiet}>No date</span>) },
  {
    id: "person",
    header: "Person",
    className: "w-[210px]",
    cell: (row) => (
      <>
        {row.outside ? (
          // Not an employee, so no employee page: all their training is in this list.
          <button type="button" className="page-link text-left font-[510]" title="Show all training of this person" onClick={() => showPerson(row.employeeCode)}>
            {personCase(row.employee)}
          </button>
        ) : (
          <RecordLink href={`/hr/employees/${row.employeeId}`} className="font-[510]">
            {personCase(row.employee)}
          </RecordLink>
        )}
        <span className={cn("block text-[13px]", quiet)}>
          {row.employeeCode}
          {row.outside ? " · Outside trainee" : null}
        </span>
        {row.outside && row.company ? (
          <span className={cn("line-clamp-2 text-[13px]", quiet)} title={row.company}>
            {row.company}
          </span>
        ) : null}
      </>
    ),
  },
  {
    id: "course",
    header: "Course",
    cell: (row) => (
      <>
        {sentenceCase(row.topic)}
        {row.certificateUrl ? (
          <a href={assetUrl(row.certificateUrl)} target="_blank" rel="noreferrer" className="page-link block">
            {row.certificateName || "Certificate"}
          </a>
        ) : null}
        {row.notes ? <span className={cn("block whitespace-pre-line text-[13px]", quiet)}>{row.notes}</span> : null}
      </>
    ),
  },
  {
    id: "kind",
    header: "Kind",
    className: "w-[150px]",
    cell: (row) => (
      <>
        {row.type}
        {row.certType ? <span className={cn("block text-[13px]", quiet)}>{words(row.certType)}</span> : null}
      </>
    ),
  },
  { id: "instructor", header: "Instructor", className: "w-[150px]", cell: (row) => (row.mentor ? personCase(row.mentor) : null) },
  {
    id: "result",
    header: "Result",
    className: "w-[170px]",
    cell: (row) => (
      <>
        <DashboardBadge variant={STATUS[row.status]?.variant ?? "offline"}>{STATUS[row.status]?.label ?? words(row.status)}</DashboardBadge>
        <span className={cn("mt-1 block text-[13px]", quiet)}>{[row.score ? `Score ${row.score}` : null, words(row.verification)].filter(Boolean).join(" · ")}</span>
        {row.expiry ? <span className={cn("block text-[13px]", quiet)}>Valid until {formatYardDate(row.expiry)}</span> : null}
      </>
    ),
  },
  {
    id: "source",
    header: "Source form",
    className: "w-[190px]",
    cell: (row) =>
      row.source || row.reference ? (
        <>
          {row.source ? sentenceCase(row.source) : null}
          {row.reference ? <span className={cn("block text-[13px]", quiet)}>No. {row.reference}</span> : null}
        </>
      ) : null,
  },
];

function AssignedList({ completed, total, overdueLabel, rows, onAssign }: HrTrainingDashboard["widgets"]["assignments"] & { onAssign?: () => void }) {
  if (!rows.length) {
    return (
      <RecordEmpty
        title={total ? "All assigned training is completed" : "No training assigned yet"}
        why={total ? `${count(completed)} of ${plural(total, "assignment")} completed.` : null}
        later="Training a manager assigns shows here until it is completed."
        action={onAssign && { label: "Assign training", onClick: onAssign }}
      />
    );
  }
  const columns: RecordColumn<Assigned>[] = [
    { id: "person", header: "Person", cell: (row) => <RecordLink href={`/hr/employees/${row.employeeId}`} className="font-[510]">{personCase(row.employee)}</RecordLink> },
    { id: "course", header: "Course", cell: (row) => sentenceCase(row.course) },
    {
      id: "due",
      header: "Due",
      cell: (row) => (row.dueDate ? <span className={row.overdue ? act : undefined}>{formatYardDate(row.dueDate)}{row.overdue ? " · Overdue" : ""}</span> : <span className={quiet}>No due date</span>),
    },
    { id: "reason", header: "Reason", cell: (row) => (/^(SSE|BBS)/.test(row.reason) ? row.reason.replace("BBS_RETRAIN", "BBS retrain") : words(row.reason)) },
    { id: "source", header: "Linked record", cell: (row) => row.linkedSource },
    { id: "status", header: "Status", cell: (row) => words(row.status) },
  ];
  return (
    <>
      <p className={cn("font-sans text-[14px] leading-5", quiet)}>
        {count(completed)} of {plural(total, "assignment")} completed. {overdueLabel}.
        {rows.length < total - completed ? ` The ${count(rows.length)} due first are listed.` : null}
      </p>
      <div className={table}>
        <RecordTable label="Assigned training" className="sm:min-w-[820px]" columns={columns} rows={rows} getKey={(row) => row.id} />
      </div>
    </>
  );
}

function CertificateList({ total, added, onAdd }: HrTrainingDashboard["widgets"]["certificates"] & { onAdd?: () => void }) {
  const repeated = total - added.length;
  const why = repeated ? `The client's ${plural(repeated, "certificate")} ${repeated === 1 ? "is" : "are"} not repeated here: ${repeated === 1 ? "it is" : "each one is"} for a course in Training records.` : null;
  if (!added.length) {
    return <RecordEmpty title="No certificate added here yet" why={why} later="A certificate you add shows here with its file and expiry date." action={onAdd && { label: "Add certificate", onClick: onAdd }} />;
  }
  const columns: RecordColumn<Certificate>[] = [
    { id: "person", header: "Person", cell: (row) => <RecordLink href={`/hr/employees/${row.employeeId}`} className="font-[510]">{personCase(row.employee)}</RecordLink> },
    { id: "label", header: "Certificate", cell: (row) => sentenceCase(row.label) },
    { id: "issuer", header: "Issued by", cell: (row) => row.issuer },
    { id: "expiry", header: "Valid until", cell: (row) => (row.expiry ? formatYardDate(row.expiry) : <span className={quiet}>No expiry date</span>) },
    { id: "verification", header: "Verification", cell: (row) => words(row.verification) },
    {
      id: "file",
      header: "File",
      cell: (row) =>
        row.fileUrl ? (
          <a href={assetUrl(row.fileUrl)} target="_blank" rel="noreferrer" className="page-link">
            {row.fileName || "Open"}
          </a>
        ) : (
          <span className={quiet}>No file</span>
        ),
    },
    { id: "added", header: "Added", cell: (row) => formatYardDate(row.addedOn) },
  ];
  return (
    <>
      {why ? <p className={cn("max-w-[100ch] font-sans text-[14px] leading-5", quiet)}>{why}</p> : null}
      <div className={table}>
        <RecordTable label="Certificates added here" className="sm:min-w-[900px]" columns={columns} rows={added} getKey={(row) => row.id} />
      </div>
    </>
  );
}
