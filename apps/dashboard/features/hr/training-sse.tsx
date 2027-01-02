"use client";

import * as React from "react";
import { DashboardExportMenu, DashboardModal, DashboardPagination, DashboardSearchInput, DashboardSelect, DashboardToolbarButton, cn, personCase, sentenceCase } from "@dark-horse-safety/ui";
import { hrApi, type HrEmployee, type HrSseDashboard, type HrSseForm, type HrSseMentor, type HrSsePair } from "@/lib/hr-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { useRememberListUrl, useUrlParams, useUrlSearch } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { downloadCsv } from "@/features/fleet/fleet-ui";
import { RecordPager } from "@/features/records/record-list";
import { RecordEmpty, RecordLink, RecordPanel } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { FigureRow, type Figure } from "@/features/records/figures";
import { PayrollPrimaryButton } from "@/features/hr/payroll-resolve-modals";
import { listAllEmployees } from "@/features/hr/training-modals";

// The short-service (SSE) tabs of Training: the client's rating forms, and who mentors whom.

const FORM_DEFAULTS = { by: "", page: "1", pageSize: "25" };
const PAIR_DEFAULTS = { page: "1", mentorsPage: "1" };
const PAIRS_SHOWN = 25;
const MENTOR_MAX = 140;
const SSE_MAX = 130;
const BY_WORDS: Record<HrSseForm["by"], string> = { MENTOR: "Mentor", SSE: "SSE", ONBOARDING: "Onboarding form" };

const quiet = "text-[#A1A1AA]";
const table = "overflow-x-auto rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 pt-3 sm:px-2 sm:pt-2";
const plural = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
const under = (text: React.ReactNode) => <span className={cn("block text-[13px]", quiet)}>{text}</span>;
/** "—" is a form that names nobody. */
const person = (name: string, id: string | null) => (name === "—" ? <span className={quiet}>Not named</span> : <RecordLink href={id ? `/hr/employees/${id}` : null}>{personCase(name)}</RecordLink>);
/** Search in the names, the date as it is stored and as it is shown, and what else the row says. */
const has = (needle: string, date: string | null, ...texts: Array<string | null | undefined>) =>
  !needle || [...texts, date, date && formatYardDate(date)].some((text) => text?.toLowerCase().includes(needle));

/** Every rating form: the mentor's of the SSE, the SSE's of the mentor, and the older onboarding forms. */
export function SseForms({ sse, manager }: { sse: HrSseDashboard; manager: boolean }) {
  const [url, setUrl] = useUrlParams(FORM_DEFAULTS);
  const [typed, setTyped] = useUrlSearch();
  useRememberListUrl();
  const needle = typed.trim().toLowerCase();
  const found = sse.forms.filter((form) => has(needle, form.date, form.sse, form.mentor, form.number, form.comments));
  const by = BY_WORDS[url.by as HrSseForm["by"]] ? url.by : "";
  const rows = by ? found.filter((form) => form.by === by) : found;
  const pageSize = Number(url.pageSize) || 25;
  const page = Math.min(Math.max(1, Number(url.page) || 1), Math.max(1, Math.ceil(rows.length / pageSize)));
  const clear = () => {
    setTyped("");
    setUrl(FORM_DEFAULTS);
  };
  const dates = sse.forms.length ? `${formatYardDate(sse.forms[sse.forms.length - 1]!.date)} to ${formatYardDate(sse.forms[0]!.date)}` : "";
  const figure = (id: string, words: Omit<Figure, "value">): Figure => ({
    ...words,
    value: String(id ? found.filter((form) => form.by === id).length : found.length),
    on: by === id,
    onPick: () => setUrl({ by: by === id ? "" : id, page: "1" }),
  });
  const exportAll = () =>
    downloadCsv(
      "sse-forms.csv",
      ["Date", "Form number", "SSE", "Mentor", "Filled in by", ...(manager ? ["Rating", "Out of", "Comments"] : []), "Hire date", "Oilfield experience"],
      rows.map((form) => [form.date, form.number, form.sse, form.mentor, BY_WORDS[form.by], ...(manager ? [form.rating, form.rating == null ? null : form.ratingMax, form.comments] : []), form.hireDate, form.years]),
    );

  if (!sse.forms.length) return <RecordEmpty icon="clipboard" title="No SSE rating forms on file" later="Rating forms from the client's records show here." />;
  const columns: RecordColumn<HrSseForm>[] = [
    { id: "date", header: "Date", className: "w-[145px]", cell: (form) => <><RecordLink href={manager && form.number ? `/forms/${encodeURIComponent(`sse~${form.number}`)}` : null}>{formatYardDate(form.date)}</RecordLink>{form.number ? under(`No. ${form.number}`) : null}</> },
    { id: "sse", header: "New employee (SSE)", className: "w-[135px]", cell: (form) => person(form.sse, form.sseId) },
    { id: "mentor", header: "Mentor", className: "w-[135px]", cell: (form) => person(form.mentor, form.mentorId) },
    { id: "by", header: "Filled in by", className: "w-[100px]", cell: (form) => BY_WORDS[form.by] },
    // Ratings and comments about a person: the API sends them to admins and supervisors only.
    ...(manager ? [{ id: "rating", header: "Overall rating", className: "w-[115px]", cell: (form: HrSseForm) => (form.rating == null ? <span className={quiet}>Not rated</span> : <>{form.rating} of {form.ratingMax}{under(form.by === "SSE" ? "Of the mentor" : "Of the SSE")}</>) }] : []),
    {
      id: "details",
      header: manager ? "Comments and details" : "Details",
      cell: (form) =>
        form.comments || form.hireDate || form.years ? (
          <>
            {form.comments ? <span className="whitespace-pre-line">{form.comments}</span> : null}
            {form.hireDate || form.years ? under([form.hireDate ? `Hired ${formatYardDate(form.hireDate)}` : null, form.years ? `Oilfield experience: ${form.years}` : null].filter(Boolean).join(" · ")) : null}
          </>
        ) : null,
    },
  ];
  return (
    <>
      <p className={cn("max-w-[100ch] font-sans text-[14px] leading-5", quiet)}>
        A new employee (SSE) and their mentor rate each other on these forms. A form that is also in the training file shows under Training records too, with only its score.{manager ? " Open one by its date to read every rating on it." : ""}
      </p>
      <FigureRow
        figures={[
          figure("", { label: "All rating forms", note: `${dates} · ${sse.thisWeek || "none"} this week` }),
          figure("MENTOR", { kind: "training", label: "By mentors", about: "Rate the SSE" }),
          figure("SSE", { kind: "person", label: "By SSEs", about: "Rate the mentor" }),
          figure("ONBOARDING", { kind: "form", label: "Onboarding", about: "Older forms with no rating" }),
        ]}
      />
      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput
          containerClassName="w-full flex-none sm:w-[340px]"
          aria-label="Search the SSE forms"
          placeholder={manager ? "Search name, date, form no. or comment" : "Search name, date or form no."}
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
            if (url.page !== "1") setUrl({ page: "1" });
          }}
        />
        {needle || by ? <DashboardToolbarButton onClick={clear}>Clear filters</DashboardToolbarButton> : null}
        <div className="sm:ml-auto">
          <DashboardExportMenu items={[{ id: "csv", label: `Export ${plural(rows.length, "form")} (CSV)`, onSelect: exportAll }]} />
        </div>
      </div>
      {rows.length ? (
        <>
          <div className={table}>
            <RecordTable label="SSE rating forms" className="sm:min-w-[1060px]" columns={columns} rows={rows.slice((page - 1) * pageSize, page * pageSize)} getKey={(form) => form.id} />
          </div>
          <DashboardPagination page={page} pageSize={pageSize} total={rows.length} onPageChange={(next) => setUrl({ page: String(next) })} onPageSizeChange={(size) => setUrl({ pageSize: String(size), page: "1" })} />
        </>
      ) : (
        <RecordEmpty icon="clipboard" title="No SSE form matches" action={{ label: "Clear filters", onClick: clear }} />
      )}
    </>
  );
}

/** Who mentors whom, from the rating forms and from the pairings set up here, and how each mentor's ratings average. */
export function SsePairs({ sse, manager, onChanged }: { sse: HrSseDashboard; manager: boolean; onChanged: () => void }) {
  const [url, setUrl] = useUrlParams(PAIR_DEFAULTS);
  const [typed, setTyped] = useUrlSearch();
  const [adding, setAdding] = React.useState(false);
  const needle = typed.trim().toLowerCase();
  const pairs = sse.pairs.filter((pair) => has(needle, pair.latest, pair.sse, pair.mentor));
  const mentors = sse.mentors.filter((mentor) => has(needle, null, mentor.name));
  const pageOf = (key: "page" | "mentorsPage", rows: unknown[]) => Math.min(Math.max(1, Number(url[key]) || 1), Math.max(1, Math.ceil(rows.length / PAIRS_SHOWN)));
  const cut = <T,>(rows: T[], page: number) => rows.slice((page - 1) * PAIRS_SHOWN, page * PAIRS_SHOWN);
  const [page, mentorsPage] = [pageOf("page", pairs), pageOf("mentorsPage", mentors)];
  const inApp = sse.pairs.filter((pair) => pair.app).length;

  const exportPairs = () =>
    downloadCsv(
      "sse-pairs.csv",
      ["Mentor", "SSE", "Forms", "Latest form", "Set up in the app", "Status", "Evaluation due", "Graduation", ...(manager ? ["Decision"] : [])],
      pairs.map(({ mentor, sse: name, forms, latest, app }) => [mentor, name, forms, latest, app?.since, app?.status, app?.evaluation, app?.graduation, ...(manager ? [app?.decision] : [])]),
    );
  const exportMentors = () =>
    downloadCsv(
      "sse-mentors.csv",
      ["Mentor", "Forms", ...(manager ? [`Average rating by SSEs (of ${MENTOR_MAX})`, `Average rating of SSEs (of ${SSE_MAX})`] : [])],
      mentors.map((mentor) => [mentor.name, mentor.forms, ...(manager ? [mentor.rated, mentor.rates] : [])]),
    );

  const pairColumns: RecordColumn<HrSsePair>[] = [
    { id: "sse", header: "New employee (SSE)", cell: (pair) => person(pair.sse, pair.sseId) },
    { id: "mentor", header: "Mentor", cell: (pair) => person(pair.mentor, pair.mentorId) },
    { id: "forms", header: "Rating forms", cell: (pair) => (pair.forms ? <>{plural(pair.forms, "form")}{under(`Latest ${formatYardDate(pair.latest)}`)}</> : <span className={quiet}>None yet</span>) },
    // Only pairings set up here have progress; a column of blanks says nothing.
    ...(inApp
      ? [
          {
            id: "progress",
            header: "Progress",
            cell: ({ app }: HrSsePair) =>
              app ? (
                <>
                  {app.graduation}
                  {app.evaluation ? under(`${app.evaluation} · Due`) : null}
                  {app.decision ? under(`Decision: ${app.decision} · ${formatYardDate(app.updated)}`) : null}
                  {under(`${sentenceCase(app.status.replace(/_/g, " "))} · Set up here ${formatYardDate(app.since)}`)}
                </>
              ) : null,
          },
        ]
      : []),
  ];
  const average = (value: number | null, max: number) => (value == null ? null : `${value} of ${max}`);
  const mentorColumns: RecordColumn<HrSseMentor>[] = [
    { id: "name", header: "Mentor", cell: (mentor) => person(mentor.name, mentor.employeeId) },
    { id: "forms", header: "Forms", cell: (mentor) => mentor.forms },
    ...(manager
      ? [
          { id: "rated", header: "SSEs rate them", cell: (mentor: HrSseMentor) => average(mentor.rated, MENTOR_MAX) ?? (mentor.rates == null ? <span className={quiet}>Onboarding forms only</span> : null) },
          { id: "rates", header: "They rate SSEs", cell: (mentor: HrSseMentor) => average(mentor.rates, SSE_MAX) },
        ]
      : []),
  ];

  return (
    <>
      <p className={cn("max-w-[100ch] font-sans text-[14px] leading-5", quiet)}>
        {plural(sse.pairs.length - inApp, "pair")} named on the rating forms{inApp ? `, ${inApp} set up here` : ""}.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput
          containerClassName="w-full flex-none sm:w-[300px]"
          aria-label="Search a name"
          placeholder="Search a name"
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
            setUrl(PAIR_DEFAULTS);
          }}
        />
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          {manager ? <DashboardToolbarButton onClick={() => setAdding(true)}>New SSE pair</DashboardToolbarButton> : null}
          <DashboardExportMenu
            items={[
              { id: "pairs", label: `Export ${plural(pairs.length, "pair")} (CSV)`, onSelect: exportPairs },
              { id: "mentors", label: `Export ${plural(mentors.length, "mentor")} (CSV)`, onSelect: exportMentors },
            ]}
          />
        </div>
      </div>
      {!pairs.length && !mentors.length ? (
        needle ? (
          <RecordEmpty icon="clipboard" title="No pair matches" action={{ label: "Clear search", onClick: () => setTyped("") }} />
        ) : (
          <RecordEmpty icon="clipboard" title="No SSE pairs yet" later="A new employee and their mentor show here once a rating form names them." />
        )
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
          <RecordPanel title={`Pairs · ${pairs.length}`} icon="document">
            <RecordTable label="SSE pairs" columns={pairColumns} rows={cut(pairs, page)} getKey={(pair) => pair.id} />
            <RecordPager page={page} pageSize={PAIRS_SHOWN} total={pairs.length} onPage={(next) => setUrl({ page: String(next) })} />
          </RecordPanel>
          <RecordPanel title={manager ? `Average ratings by mentor · ${mentors.length}` : `Mentors · ${mentors.length}`} icon="document">
            <RecordTable label="Mentors" columns={mentorColumns} rows={cut(mentors, mentorsPage)} getKey={(mentor) => mentor.id} />
            <RecordPager page={mentorsPage} pageSize={PAIRS_SHOWN} total={mentors.length} onPage={(next) => setUrl({ mentorsPage: String(next) })} />
          </RecordPanel>
        </div>
      )}
      {/* Mounted when opened, so it always starts empty. */}
      {adding ? <NewPair onClose={() => setAdding(false)} onSaved={onChanged} /> : null}
    </>
  );
}

function NewPair({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [employees, setEmployees] = React.useState<HrEmployee[]>([]);
  const [mentorId, setMentorId] = React.useState("");
  const [menteeId, setMenteeId] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    listAllEmployees().then(setEmployees, toastApiError);
  }, []);

  const save = async () => {
    if (!mentorId || !menteeId) {
      toastApiError(new Error("Choose the mentor and the new employee"));
      return;
    }
    setBusy(true);
    try {
      await hrApi.createSsePairing({ mentorId, menteeId });
      toastSuccess("SSE pair added");
      onSaved();
      onClose();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  };
  const choice = (label: string, value: string, onChange: (id: string) => void) => (
    <label className="block">
      <span className={cn("mb-1.5 block font-sans text-[13px]", quiet)}>{label}</span>
      <DashboardSelect value={value} onChange={(event) => onChange(event.target.value)} className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[14px] text-[#E4E4E7] outline-none">
        <option value="">Choose</option>
        {employees.map((employee) => (
          <option key={employee.id} value={employee.id}>
            {employee.name}
          </option>
        ))}
      </DashboardSelect>
    </label>
  );
  return (
    <DashboardModal
      open
      onClose={onClose}
      title="New SSE pair"
      widthClassName="max-w-lg"
      footer={
        <div className="flex justify-end gap-2">
          <DashboardToolbarButton onClick={onClose}>Cancel</DashboardToolbarButton>
          <PayrollPrimaryButton disabled={busy} onClick={() => void save()}>
            Add pair
          </PayrollPrimaryButton>
        </div>
      }
    >
      <div className="space-y-4">
        {choice("Mentor", mentorId, setMentorId)}
        {choice("New employee (SSE)", menteeId, setMenteeId)}
      </div>
    </DashboardModal>
  );
}
