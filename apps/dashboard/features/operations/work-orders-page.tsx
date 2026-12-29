"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardExportMenu,
  DashboardPagination,
  DashboardRowActionMenu,
  DashboardSearchInput,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  cn,
  nameCase,
  personCase,
  sentenceCase,
} from "@dark-horse-safety/ui";
import { crmApi, type CrmOpsWorkOrderRow, type CrmWorkOrderChoice, type CrmWorkOrderFilters } from "@/lib/crm-api";
import { jobStatusBadge } from "@/lib/job-label";
import { toastApiError } from "@/lib/toast";
import { useDebouncedValue, useRememberListUrl, useUrlParams, useUrlReady, useUrlSearch } from "@/lib/use-url-search";
import { useCanManage } from "@/features/app-shell/managers-only";
import { PeriodPicker } from "@/features/dashboard/period-picker";
import { downloadCsv } from "@/features/fleet/fleet-ui";
import { RecordSelect, useRecordData } from "@/features/records/record-list";
import { RecordEmpty, RecordLink, money } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { OpsDetailStateGate, OpsWorkOrdersEmptyState } from "./operations-states";
import { CancelWorkOrderModal, CloseRuleModal } from "./work-order-modals";

// Filters, sort and page live in the URL (refresh, Back and shared links keep them). `dates` and `exceptions` hold the
// words other pages link with (?exceptions=MISSING ST,MISSING FORMS).
// Job date by default: imported jobs were all created on the import day.
const FILTERS = {
  status: "", billing: "", forms: "", dates: "", exceptions: "", customerId: "", locationId: "", jobType: "", tech: "", truck: "", rep: "",
  period: "", from: "", to: "",
};
const URL_DEFAULTS = { ...FILTERS, sort: "serviceDate", dir: "desc", page: "1", pageSize: "25" };
/** The filters the figures on top set; pressing one replaces the others. */
const NO_FIGURE = { status: "", billing: "", forms: "" };

const SORTS = [
  { value: "serviceDate.desc", label: "Newest first" },
  { value: "serviceDate.asc", label: "Oldest first" },
  { value: "billed.desc", label: "Highest amount first" },
  { value: "customer.asc", label: "Customer, A to Z" },
  { value: "code.asc", label: "Job number" },
];

const LINKED: Record<string, string> = {
  "MISSING ST": "no sales ticket",
  "MISSING FORMS": "no forms",
  UNASSIGNED: "nobody assigned",
  UNDERBILLED: "ticket under review",
  "TIME PENDING": "close-out not reviewed",
  "WO MISMATCH": "form corrections asked for",
  TODAY: "today",
  "THIS WEEK": "the next 7 days",
  FUTURE: "after today",
  "ROLLED OVER": "past their date and still open",
};

const count = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;

/** The same words as the job's own page (lib/job-label). */
const statusWord = (state: string) => jobStatusBadge({ status: state, jobLabel: state === "NO_PAPERWORK" ? state : null }).label;
/** The client's label, else the step the job is at (Scheduled and Waiting for review are worked out by the API). */
const stateOf = (row: CrmOpsWorkOrderRow) => row.jobLabel ?? row.shownStatus ?? row.status;
/** The office has to do something before these go on. */
const WAITS = ["ON_HOLD", "PENDING", "NEEDS_REVIEW", "WAITING_REVIEW"];
const isOpen = (state: string) => !["COMPLETE", "ARCHIVED", "NO_PAPERWORK", "SCHEDULED"].includes(state);

const typeWords = (types: string) => sentenceCase(types.split(";").map((type) => type.trim()).filter(Boolean).join(", "));
/** "SEP 28 - OCT 30" */
const dateWords = (row: CrmOpsWorkOrderRow) => personCase(row.jobDateLabel);

function formsWord(row: CrmOpsWorkOrderRow) {
  const list = row.closeoutForms;
  if (list && list.done < list.total) return { text: `${list.done} of ${list.total}`, act: true };
  if (row.formsFiled) return { text: plural(row.formsFiled, "form"), act: false };
  return { text: isOpen(stateOf(row)) || row.jobLabel === "SCHEDULED" ? "Not yet" : "None", act: false };
}

function billedWord(row: CrmOpsWorkOrderRow) {
  if (row.billing === "BILLED") return { text: money(row.billed ?? 0), act: false };
  if (row.billing === "WAITING") return { text: "Waiting for approval", act: true };
  if (row.billing === "NOT_BILLED") return { text: "Not billed", act: true };
  return { text: row.jobLabel === "NO_PAPERWORK" ? "No ticket" : row.status === "ARCHIVED" ? "Not billed" : "Not yet", act: false };
}

const quiet = "text-[#A1A1AA]";
/** The only colour in the table: somebody in the office has to act. */
const act = "text-[#FFB900]";
const plainLink = "no-underline hover:underline focus-visible:underline";

const COLUMNS: RecordColumn<CrmOpsWorkOrderRow>[] = [
  {
    id: "job",
    header: "Job",
    className: "w-[150px]",
    cell: (row) => {
      const state = stateOf(row);
      return (
        <>
          <RecordLink href={`/operations/work-orders/${row.id}`} className="font-[510]">{row.code}</RecordLink>
          <span className={cn("block", WAITS.includes(state) ? act : quiet)}>{statusWord(state)}</span>
        </>
      );
    },
  },
  {
    id: "customer",
    header: "Customer and site",
    cell: (row) => (
      <>
        <RecordLink href={`/crm/accounts/${row.customerId}`} className={plainLink}>{nameCase(row.customerName)}</RecordLink>
        {row.locationName === "—" ? (
          <span className={cn("block", quiet)}>No site given</span>
        ) : (
          <span className={cn("block", quiet)} title={row.location ? undefined : "As the client typed it; not in the site list"}>
            <RecordLink href={row.location ? `/crm/locations/${row.location.id}` : null} className={row.location ? plainLink : undefined}>
              {nameCase(row.locationName)}
            </RecordLink>
          </span>
        )}
      </>
    ),
  },
  {
    id: "type",
    header: "Job type",
    className: "w-[140px]",
    cell: (row) => (row.jobType === "—" ? <span className={quiet}>Not given</span> : typeWords(row.jobType)),
  },
  {
    id: "date",
    header: "Date",
    className: "w-[125px]",
    cell: (row) => (
      <>
        {row.jobDateLabel === "—" ? <span className={quiet}>No date</span> : dateWords(row)}
        {row.jobDateMeta ? (
          <span className={cn("block", quiet)} title={row.crossesCycle ? "Its days fall in more than one pay cycle" : undefined}>
            {row.jobDateMeta.toLowerCase()}
          </span>
        ) : null}
      </>
    ),
  },
  {
    id: "crew",
    header: "Crew",
    className: "w-[125px]",
    cell: (row) => {
      const crew = row.technicians ?? [];
      if (!crew.length) return <span className={isOpen(stateOf(row)) ? act : quiet}>No crew</span>;
      const [shown, rest] = [crew.slice(0, 3), crew.slice(3)];
      return (
        <>
          {shown.map((person) => (
            <span key={person.id ?? person.name} className="block">
              <RecordLink href={person.id ? `/hr/employees/${person.id}` : null} className={person.id ? plainLink : undefined}>
                {personCase(person.name)}
              </RecordLink>
            </span>
          ))}
          {rest.length ? <span className={cn("block", quiet)} title={rest.map((person) => personCase(person.name)).join(", ")}>and {rest.length} more</span> : null}
          {row.techUnconfirmed ? <span className={cn("block", quiet)}>Not in the staff list</span> : null}
        </>
      );
    },
  },
  {
    id: "forms",
    header: "Forms",
    className: "w-[75px]",
    cell: (row) => {
      const { text, act: waits } = formsWord(row);
      const some = Boolean(row.formsFiled || row.closeoutForms);
      return (
        <RecordLink href={some ? `/operations/work-orders/${row.id}?tab=forms` : null} className={cn(waits ? act : !some && quiet, some && plainLink)}>
          {text}
        </RecordLink>
      );
    },
  },
  {
    id: "billed",
    header: "Billed",
    align: "right",
    className: "w-[130px]",
    cell: (row) => {
      const { text, act: waits } = billedWord(row);
      return (
        <>
          <span className={waits ? act : row.billing ? undefined : quiet}>{text}</span>
          {row.salesTicketId ? (
            <span className={cn("block", quiet)}>
              {row.billing === "WAITING" && row.ticketValue ? `${money(row.ticketValue)}, ` : ""}
              <RecordLink href={`/operations/sales-tickets/${row.salesTicketId}`} className={plainLink}>
                {row.billing === "WAITING" ? "ticket" : "Ticket"} {row.salesTicketNumber ?? row.salesTicketCode}
              </RecordLink>
            </span>
          ) : null}
        </>
      );
    },
  },
];

export function WorkOrdersPage() {
  useRememberListUrl();
  // The first render may still read the previous page's URL: wait for this page's filters.
  return useUrlReady() ? <JobList /> : <OpsDetailStateGate loading>{null}</OpsDetailStateGate>;
}

function JobList() {
  const router = useRouter();
  const canManage = useCanManage();
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const [typed, setTyped] = useUrlSearch();
  const q = useDebouncedValue(typed.trim());
  const [closeId, setCloseId] = React.useState<string | null>(null);
  const [cancelId, setCancelId] = React.useState<string | null>(null);

  const filters = Object.fromEntries(Object.keys(FILTERS).flatMap((key) => (url[key as keyof typeof FILTERS] ? [[key, url[key as keyof typeof FILTERS]]] : [])));
  const asked = { ...filters, ...(q ? { q } : {}) };
  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 25;
  const paging = { page, pageSize, sort: url.sort, direction: url.dir === "asc" ? ("asc" as const) : ("desc" as const) };
  const jobs = useRecordData(JSON.stringify([asked, paging]), () => crmApi.listWorkOrders({ ...asked, ...paging }));
  const summary = useRecordData(JSON.stringify(asked), () => crmApi.workOrderFilters(asked));
  const refresh = () => {
    jobs.reload();
    summary.reload();
  };
  /** Another filter starts at the first page. */
  const filter = (patch: Partial<typeof FILTERS>) => setUrl({ ...patch, page: "1" });
  const clear = () => {
    setTyped("");
    filter(FILTERS);
  };

  if (!jobs.data || !summary.data) {
    const error = jobs.error ?? summary.error;
    return (
      <OpsDetailStateGate loading={!error} error={error ?? undefined} onRetry={refresh}>
        {null}
      </OpsDetailStateGate>
    );
  }
  const { items, total } = jobs.data;
  const { choices, period } = summary.data;
  const linked = [url.exceptions, url.dates === "MULTI-DAY" ? "" : url.dates]
    .flatMap((words) => {
      const known = words.split(",").map((word) => LINKED[word.trim()]).filter(Boolean);
      return known.length ? [known.join(" or ")] : [];
    });
  const several = choices.days[0]?.n ?? 0;

  return (
    <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-sans text-[18px] font-[590] text-[#E4E4E7] md:text-[22px]">Work orders</h1>
        <div className="flex flex-wrap items-center gap-2">
        <DashboardExportMenu
          items={[
            {
              id: "csv",
              label: "Export this page (CSV)",
              onSelect: () =>
                downloadCsv(
                  "work-orders.csv",
                  ["Job", "Status", "Customer", "Site", "Job type", "Date", "Crew", "Forms", "Billed", "Sales ticket"],
                  items.map((row) => [
                    row.code, statusWord(stateOf(row)), nameCase(row.customerName), row.locationName === "—" ? "" : nameCase(row.locationName), row.jobType === "—" ? "" : typeWords(row.jobType),
                    row.jobDateLabel === "—" ? "" : dateWords(row), (row.technicians ?? []).map((person) => personCase(person.name)).join("; "), formsWord(row).text, billedWord(row).text, row.salesTicketNumber ?? row.salesTicketCode,
                  ]),
                ),
            },
          ]}
        />
        {canManage ? (
          <DashboardToolbarButton variant="primary" onClick={() => router.push("/operations/work-orders/new")}>
            Create work order
          </DashboardToolbarButton>
        ) : null}
        </div>
      </div>

      <Figures data={summary.data} url={url} onPick={(patch) => filter({ ...NO_FIGURE, ...patch })} />

      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput
          containerClassName="w-full flex-none sm:w-[280px]"
          aria-label="Search job, customer, site or person"
          placeholder="Search job, customer, site or person"
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
            if (page !== 1) setUrl({ page: "1" });
          }}
        />
        <PeriodPicker period={period} onPick={(pick) => filter(pick)} onAll={() => filter({ period: "", from: "", to: "" })} />
        <Choose label="Customer" all="All customers" value={url.customerId} choices={choices.customerId} words={nameCase} onChange={(customerId) => filter({ customerId, locationId: "" })} />
        {url.customerId || url.locationId ? (
          <Choose label="Site" all="All sites" value={url.locationId} choices={choices.locationId} words={nameCase} onChange={(locationId) => filter({ locationId })} />
        ) : null}
        <Choose label="Job type" all="All job types" value={url.jobType} choices={choices.jobType} words={sentenceCase} onChange={(jobType) => filter({ jobType })} />
        <Choose
          label="Crew"
          all="Any crew"
          value={url.tech}
          choices={[...choices.tech].sort((a, b) => Number(b.value === "NONE") - Number(a.value === "NONE"))}
          words={(name) => (name === "NONE" ? "No crew" : personCase(name))}
          onChange={(tech) => filter({ tech })}
        />
        <Choose label="Truck" all="Any truck" value={url.truck} choices={choices.truck} words={(name) => name} onChange={(truck) => filter({ truck })} />
        <RecordSelect
          label="Sort"
          value={SORTS.some(({ value }) => value === `${url.sort}.${url.dir}`) ? `${url.sort}.${url.dir}` : "serviceDate.desc"}
          onChange={(next) => {
            const [sort, dir] = next.split(".");
            setUrl({ sort, dir, page: "1" });
          }}
          options={SORTS}
        />
      </div>

      {several || url.dates || linked.length || url.rep || Object.keys(asked).length ? (
        <div role="group" aria-label="More filters" className="flex flex-wrap items-center gap-2">
          {several || url.dates === "MULTI-DAY" ? (
            <Chip on={url.dates === "MULTI-DAY"} onClick={() => filter({ dates: url.dates === "MULTI-DAY" ? "" : "MULTI-DAY" })}>
              Jobs of several days ({count(several)})
            </Chip>
          ) : null}
          {linked.map((words) => (
            <Chip key={words} on onClick={() => filter({ exceptions: "", dates: "" })}>
              Only: {words} ×
            </Chip>
          ))}
          {url.rep ? (
            <Chip on onClick={() => filter({ rep: "" })}>
              Customers of {/^[0-9a-f-]{36}$/.test(url.rep) ? "one sales rep" : personCase(url.rep)} ×
            </Chip>
          ) : null}
          {Object.keys(asked).length ? <DashboardToolbarButton onClick={clear}>Clear all filters</DashboardToolbarButton> : null}
        </div>
      ) : null}

      {total && !items.length ? (
        <RecordEmpty title="Nothing on this page" action={{ label: "First page", onClick: () => setUrl({ page: "1" }) }} />
      ) : items.length ? (
        <>
          {/* Old rows stay readable but dimmed while the next page loads. */}
          <div aria-busy={jobs.busy} className={cn("overflow-x-auto rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 pt-3 transition-opacity", jobs.busy && "pointer-events-none opacity-50")}>
            <RecordTable
              label="Work orders"
              className="sm:min-w-[960px]"
              columns={COLUMNS}
              rows={items}
              getKey={(row) => row.id}
              rowHref={(row) => `/operations/work-orders/${row.id}`}
              menu={(row) => (
                <DashboardRowActionMenu
                  items={[
                    { id: "open", label: "Open job", onSelect: () => router.push(`/operations/work-orders/${row.id}`) },
                    // Finished and cancelled jobs (all client history) are read-only; changes are for managers.
                    ...(canManage && row.status !== "COMPLETE" && row.status !== "ARCHIVED"
                      ? [
                          row.status === "ON_HOLD"
                            ? { id: "release", label: "Release from hold", onSelect: () => void crmApi.releaseWorkOrder(row.id, { expectedStatus: row.status }).then(refresh, toastApiError) }
                            : { id: "hold", label: "Put on hold…", onSelect: () => setCloseId(row.id) },
                          { id: "cancel", label: "Cancel job…", onSelect: () => setCancelId(row.id) },
                        ]
                      : []),
                  ]}
                />
              )}
            />
          </div>
          <DashboardPagination
            page={page}
            pageSize={pageSize}
            total={total}
            onPageChange={(next) => setUrl({ page: String(next) })}
            onPageSizeChange={(size) => setUrl({ pageSize: String(size), page: "1" })}
          />
        </>
      ) : Object.keys(asked).length ? (
        <RecordEmpty icon="clipboard" title="No job matches" why={q ? `Nothing found for “${q}” with these filters.` : "No job matches these filters together."} action={{ label: "Clear all filters", onClick: clear }} />
      ) : (
        <OpsWorkOrdersEmptyState onCreate={canManage ? () => router.push("/operations/work-orders/new") : undefined} />
      )}

      <CloseRuleModal open={Boolean(closeId)} workOrderId={closeId} onClose={() => setCloseId(null)} onDone={refresh} />
      <CancelWorkOrderModal open={Boolean(cancelId)} workOrderId={cancelId} onClose={() => setCancelId(null)} onDone={refresh} />
    </div>
  );
}

/** Every figure is a filter, and shows the number of jobs it gives. One with no jobs is left out. */
function Figures({ data, url, onPick }: { data: CrmWorkOrderFilters; url: typeof URL_DEFAULTS; onPick: (patch: Partial<typeof NO_FIGURE>) => void }) {
  const n = (choices: CrmWorkOrderChoice[], value: string) => choices.find((choice) => choice.value === value)?.n ?? 0;
  const { status, billing, forms } = data.choices;
  const open = status.filter((choice) => isOpen(choice.value));
  const figures: Array<{ title: string; n: number; value?: string; meta: string; patch: Partial<typeof NO_FIGURE> }> = [
    { title: "All jobs", n: data.all, meta: data.period.label, patch: {} },
    { title: "Open", n: open.reduce((sum, choice) => sum + choice.n, 0), meta: "Not finished yet", patch: { status: url.status && open.some(({ value }) => value === url.status) ? url.status : open.map(({ value }) => value).join(",") } },
    { title: "Billed", n: n(billing, "BILLED"), value: `$${Math.round(data.billed).toLocaleString("en-US")}`, meta: `On ${plural(n(billing, "BILLED"), "job")}`, patch: { billing: "BILLED" } },
    { title: "Waiting for approval", n: n(billing, "WAITING"), meta: "Tickets to approve", patch: { billing: "WAITING" } },
    { title: "Not billed", n: n(billing, "NOT_BILLED"), meta: "Work on file, no bill", patch: { billing: "NOT_BILLED" } },
    { title: "No forms", n: n(forms, "NONE"), meta: "Finished without a form", patch: { forms: "NONE" } },
    ...(["NO_PAPERWORK", "SCHEDULED", "ARCHIVED"] as const).map((state) => ({
      title: statusWord(state),
      n: n(status, state),
      meta: { NO_PAPERWORK: "Only the work order", SCHEDULED: "Planned, not started yet", ARCHIVED: "Called off" }[state],
      patch: { status: state },
    })),
  ];
  const isOn = (patch: Partial<typeof NO_FIGURE>) => Object.entries({ ...NO_FIGURE, ...patch }).every(([key, value]) => url[key as keyof typeof NO_FIGURE] === value);
  const shown = figures.filter((figure, index) => !index || figure.n || (Object.values(figure.patch).some(Boolean) && isOn(figure.patch)));
  return (
    <DashboardStatGrid>
      <DashboardStatRow className={cn("grid-cols-2", shown.length >= 7 ? "xl:grid-cols-7" : shown.length === 6 && "xl:grid-cols-6")}>
        {shown.map((figure, index) => {
          const on = isOn(figure.patch);
          return (
            <button
              key={figure.title}
              type="button"
              aria-pressed={on}
              className={cn("text-left hover:bg-white/[0.03]", on && index > 0 && "bg-white/[0.06]")}
              onClick={() => onPick(on ? {} : figure.patch)}
            >
              <DashboardStatCell title={figure.title} value={figure.value ?? count(figure.n)} meta={figure.meta} />
            </button>
          );
        })}
      </DashboardStatRow>
    </DashboardStatGrid>
  );
}

function Choose({ label, all, value, choices, words, onChange }: { label: string; all: string; value: string; choices: CrmWorkOrderChoice[]; words: (label: string) => string; onChange: (next: string) => void }) {
  if (!choices.length && !value) return null;
  return (
    <RecordSelect
      label={label}
      value={value}
      onChange={onChange}
      options={[
        { value: "", label: all },
        ...choices.map((choice) => ({ value: choice.value, label: `${words(choice.label)} (${count(choice.n)})` })),
        // Picked, but no job is left with the other filters.
        ...(value && !choices.some((choice) => choice.value === value) ? [{ value, label: `This ${label.toLowerCase()} (0)` }] : []),
      ]}
    />
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn("rounded-full border-[0.5px] px-3 py-1 font-sans text-[13px] leading-5", on ? "border-[#E4E4E7] bg-[#27272A] text-[#E4E4E7]" : "border-[#3F3F46] text-[#A1A1AA] hover:text-[#E4E4E7]")}
    >
      {children}
    </button>
  );
}
