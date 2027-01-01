"use client";

import {
  DashboardDateRange,
  DashboardExportMenu,
  DashboardPagination,
  DashboardSearchInput,
  DashboardToolbarButton,
  cn,
  nameCase,
  personCase,
  sentenceCase,
} from "@dark-horse-safety/ui";
import { formText } from "@/features/forms/form-text";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { FilterChoice, RecordSelect, useRecordData } from "@/features/records/record-list";
import { RecordEmpty, RecordLink } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { downloadCsv } from "@/lib/hr-api";
import { safetyApi, type FiledListItem } from "@/lib/safety-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { useDebouncedValue, useRememberListUrl, useUrlParams, useUrlSearch } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { ListSkeleton } from "@/features/loading/skeletons";
import { clientFormName } from "./filed-form-words";

const FILTERS = { kind: "", form: "", result: "", from: "", to: "" };
const DEFAULTS = { ...FILTERS, dir: "desc", page: "1", size: "25" };
const quiet = "text-[#A1A1AA]";
const plainLink = "no-underline hover:underline focus-visible:underline";
/** The words on a form that mean somebody has to look at it. */
const BAD = ["FAIL", "DAMAGED", "NOT COMPLETED", "AT-RISK", "RETURNED"];
const resultWords = (value: string) => (value === "NONE" ? "No result on the form" : sentenceCase(value));

const COLUMNS: RecordColumn<FiledListItem>[] = [
  {
    id: "number",
    header: "Form number",
    className: "w-[170px]",
    cell: (form) => (
      <RecordLink href={form.href} className="break-words font-[510]">
        {form.number}
      </RecordLink>
    ),
  },
  { id: "day", header: "Date", className: "w-[120px]", cell: (form) => (form.day ? formatYardDate(form.day) : <span className={quiet}>No date</span>) },
  {
    id: "form",
    header: "Form",
    cell: (form) => {
      const [title, name] = [formText(form.title), clientFormName(form.name)];
      return (
        <>
          {title}
          {name.toLowerCase() === title.toLowerCase() ? null : <span className={cn("block", quiet)}>{name}</span>}
        </>
      );
    },
  },
  {
    id: "job",
    header: "Work order",
    className: "w-[130px]",
    cell: ({ workOrder }) => (workOrder ? <RecordLink href={workOrder.id ? `/operations/work-orders/${workOrder.id}` : null} className={workOrder.id ? plainLink : undefined}>{workOrder.code}</RecordLink> : null),
  },
  {
    id: "customer",
    header: "Customer and place",
    cell: ({ customer, place }) =>
      customer || place ? (
        <>
          {customer ? nameCase(customer) : null}
          {place ? <span className={cn(customer && "block", quiet)}>{nameCase(place)}</span> : null}
        </>
      ) : null,
  },
  { id: "person", header: "Filled in by", className: "w-[160px]", cell: ({ person }) => (person ? personCase(person) : null) },
  {
    id: "result",
    header: "Result",
    className: "w-[150px]",
    cell: ({ result, client }) => (
      <>
        {result ? <span className={BAD.includes(result) ? "text-[#FFB900]" : undefined}>{sentenceCase(result)}</span> : null}
        <span className={cn(result && "block", quiet)}>{client ? "Client history" : "From the phone"}</span>
      </>
    ),
  },
];

/** Every filed form, the client's history and what comes from the phones, newest first. */
export function FiledFormList() {
  const [url, setUrl] = useUrlParams(DEFAULTS);
  const [typed, setTyped] = useUrlSearch();
  useRememberListUrl();
  const q = useDebouncedValue(typed.trim());
  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.size) || 25;
  const asked = { q, kind: url.kind, form: url.form, result: url.result, from: url.from, to: url.to, dir: url.dir };
  const { data, error, busy, reload } = useRecordData(JSON.stringify([asked, page, pageSize]), () => safetyApi.filedForms({ ...asked, page, pageSize }));
  if (!data) {
    return (
      <OpsDetailStateGate loading={!error} skeleton={<ListSkeleton what="filed forms" look="bare" filters={5} cols={7} records />} error={error ?? undefined} onRetry={reload}>
        {null}
      </OpsDetailStateGate>
    );
  }
  const { items, total, choices } = data;
  const filter = (patch: Partial<typeof DEFAULTS>) => setUrl({ ...patch, page: "1" });
  const filtered = Boolean(q || Object.keys(FILTERS).some((key) => url[key as keyof typeof FILTERS]));
  const clear = () => {
    setTyped("");
    filter(FILTERS);
  };
  const exportAll = async () => {
    try {
      const { data: file } = await safetyApi.exportFiledForms(asked);
      downloadCsv(file.csv, file.filename);
      toastSuccess(`${file.count.toLocaleString("en-US")} ${file.count === 1 ? "form" : "forms"} exported`);
    } catch (err) {
      toastApiError(err);
    }
  };
  return (
    <>
      <p className="max-w-3xl font-sans text-[14px] leading-5 text-[#A1A1AA]">
        Every form that was filled in: the client&apos;s history and what technicians send from their phones. New forms are approved or returned in <RecordLink href="/operations/review">Operations, Review</RecordLink>.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput
          containerClassName="w-full flex-none sm:w-[300px]"
          aria-label="Search number, job, customer or person"
          placeholder="Search number, job, customer or person"
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
            if (page !== 1) setUrl({ page: "1" });
          }}
        />
        <DashboardDateRange className="h-8" label="Dates" from={url.from} to={url.to} onChange={(range) => filter(range)} />
        <FilterChoice label="Kind of form" all="All kinds" value={url.kind} choices={choices.kinds} words={formText} onChange={(kind) => filter({ kind, form: "" })} />
        {/* Only where the client had more than one form of the kind. */}
        {choices.names.length > 1 || url.form ? (
          <FilterChoice label="Form name" all="All form names" value={url.form} choices={choices.names} words={clientFormName} onChange={(form) => filter({ form })} />
        ) : null}
        <FilterChoice label="Result" all="Any result" value={url.result} choices={choices.results} words={resultWords} onChange={(result) => filter({ result })} />
        <RecordSelect
          label="Order"
          value={url.dir}
          onChange={(dir) => filter({ dir })}
          options={[
            { value: "desc", label: "Newest first" },
            { value: "asc", label: "Oldest first" },
          ]}
        />
        {filtered ? <DashboardToolbarButton onClick={clear}>Clear filters</DashboardToolbarButton> : null}
        <div className="ml-auto flex items-center gap-3">
          <span className="font-sans text-[13px] text-[#A1A1AA]">{total.toLocaleString("en-US")} {total === 1 ? "form" : "forms"}</span>
          {total ? <DashboardExportMenu items={[{ id: "csv", label: `Export ${total.toLocaleString("en-US")} ${total === 1 ? "form" : "forms"} (CSV)`, onSelect: () => void exportAll() }]} /> : null}
        </div>
      </div>
      {items.length ? (
        <>
          <div aria-busy={busy} className={cn("overflow-x-auto rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 pt-3 sm:px-2 sm:pt-2 transition-opacity", busy && "pointer-events-none opacity-50")}>
            <RecordTable label="Filed forms" className="sm:min-w-[1060px]" columns={COLUMNS} rows={items} getKey={(form) => form.id} rowHref={(form) => form.href} />
          </div>
          <DashboardPagination page={page} pageSize={pageSize} total={total} onPageChange={(next) => setUrl({ page: String(next) })} onPageSizeChange={(size) => filter({ size: String(size) })} />
        </>
      ) : total ? (
        <RecordEmpty title="Nothing on this page" action={{ label: "First page", onClick: () => setUrl({ page: "1" }) }} />
      ) : filtered ? (
        <RecordEmpty title="No form matches" why={q ? `Nothing found for “${q}” with these filters.` : "No form matches these filters together."} action={{ label: "Clear filters", onClick: clear }} />
      ) : (
        <RecordEmpty title="No forms filed yet" later="Each form a technician sends shows here, newest first." />
      )}
    </>
  );
}
