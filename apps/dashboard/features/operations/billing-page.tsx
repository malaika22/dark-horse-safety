"use client";

import * as React from "react";
import { DashboardBadge, DashboardPagination, DashboardSearchInput, DashboardToolbarButton, cn, nameCase, personCase } from "@dark-horse-safety/ui";
import { fetchAllPages } from "@/lib/crm-api";
import { operationsApi, type BillingItem, type BillingPage as BillingData, type BillingViewId, type OpsCycleOption } from "@/lib/operations-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { pushUrl, useDebouncedValue, useRememberListUrl, useUrlParams, useUrlReady, useUrlSearch, useUrlValue } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { useCanManage } from "@/features/app-shell/managers-only";
import { cycleDates } from "@/features/dashboard/cycle-heading";
import { CyclePicker, cycleState, cycleYear } from "@/features/dashboard/cycle-picker";
import { downloadCsv } from "@/features/fleet/fleet-ui";
import { FilterChoice, RecordSelect, useRecordData } from "@/features/records/record-list";
import { RecordEmpty, RecordLink, money } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { FigureRow, type Figure } from "@/features/records/figures";
import { HeadingBones, SectionBones, Skeleton, TableBones, TileBones, ToolbarBones } from "@/features/loading/skeletons";
import { HOURS_WORDS, OF_PERIOD, TO_DO, VIEWS, billingListWords, ticketHref, type BillingList } from "./billing-list";
import { CreateInvoice, exportLines, InvoiceList } from "./invoices";
import { OpsDetailStateGate } from "./operations-states";

// `status` only comes from links made before the page had views; the API says which view it means.
const FILTERS = { view: "", hours: "", customerId: "", status: "" };
/** cycle "": the current pay cycle, or the latest with data. "all": every date. */
const URL_DEFAULTS = { ...FILTERS, cycle: "", sort: "date", dir: "desc", page: "1", pageSize: "25" };

const SORTS = [
  { value: "date.desc", label: "Newest first" },
  { value: "date.asc", label: "Oldest first" },
  { value: "amount.desc", label: "Highest amount first" },
  { value: "difference.desc", label: "Most hours apart first" },
  { value: "customer.asc", label: "Customer, A to Z" },
  { value: "code.asc", label: "Ticket number" },
];

const count = (n: number) => n.toLocaleString("en-US");
const hours = (n: number) => `${n.toLocaleString("en-US", { maximumFractionDigits: 1 })} h`;
const quiet = "text-[#A1A1AA]";
const plainLink = "no-underline hover:underline focus-visible:underline";

/** The tickets ticked for one invoice: they are all of one customer. */
type Picked = { rows: BillingItem[]; onPick: (row: BillingItem) => void };

function columnsFor(view: BillingViewId, byHours: boolean, open: (row: BillingItem) => string, picked: Picked | null): RecordColumn<BillingItem>[] {
  const jobs = view === "noticket";
  const columns: Array<RecordColumn<BillingItem> | false> = [
    !jobs && {
      id: "ticket",
      header: "Ticket",
      className: picked ? "w-[180px]" : "w-[150px]",
      cell: (row) => {
        const other = picked?.rows[0] && picked.rows[0].customer.id !== row.customer.id;
        return (
          <div className="flex items-start gap-3">
            {picked ? (
              <input
                type="checkbox"
                className="mt-1"
                aria-label={`Put ticket ${row.code} on an invoice`}
                title={other ? "One invoice is for one customer" : undefined}
                disabled={other}
                checked={picked.rows.some(({ id }) => id === row.id)}
                onChange={() => picked.onPick(row)}
              />
            ) : null}
            <div className="min-w-0">
              <RecordLink href={open(row)} className="font-[510]">{row.code}</RecordLink>
              {row.technician ? <span className={cn("block", quiet)}>{personCase(row.technician)}</span> : null}
            </div>
          </div>
        );
      },
    },
    {
      id: "job",
      header: "Job",
      className: "w-[100px]",
      cell: (row) => (row.job ? <RecordLink href={`/operations/work-orders/${row.job.id}`} className={plainLink}>{row.job.code}</RecordLink> : <span className={quiet}>No job on record</span>),
    },
    {
      id: "customer",
      header: "Customer and site",
      cell: (row) => (
        <>
          <RecordLink href={`/crm/accounts/${row.customer.id}`} className={plainLink}>{nameCase(row.customer.name)}</RecordLink>
          <span className={cn("block", quiet)}>{row.site ? nameCase(row.site) : "No site given"}</span>
        </>
      ),
    },
    { id: "day", header: "Day", className: "w-[115px]", cell: (row) => (row.day ? formatYardDate(row.day) : <span className={quiet}>No date</span>) },
    !jobs && { id: "charged", header: "Charged as", className: "w-[120px]", cell: (row) => row.charged },
    byHours && {
      id: "hours",
      header: "Hours",
      className: "w-[115px]",
      cell: (row) =>
        row.billed == null && row.worked == null ? null : (
          <>
            {row.billed == null ? null : <span className="block">{hours(row.billed)} billed</span>}
            {row.worked == null ? null : <span className={cn("block", quiet)}>{hours(row.worked)} worked</span>}
          </>
        ),
    },
    !jobs && { id: "total", header: "Total", align: "right", strong: true, className: "w-[115px]", cell: (row) => money(row.amount ?? 0) },
    {
      id: "stands",
      header: "Where it stands",
      className: byHours ? "w-[210px]" : "w-[270px]",
      cell: (row) => (
        <>
          <DashboardBadge variant={["approval", "po", "ready", "prepared"].includes(row.state ?? "") || jobs ? "warning" : row.state === "sent" ? "success" : "neutral"}>{row.label}</DashboardBadge>
          {row.checks.map((check) => (
            <span key={check} className="mt-1 block">{check}</span>
          ))}
        </>
      ),
    },
  ];
  return columns.filter((column) => column !== false);
}

const LOOKS: Partial<Record<BillingViewId, Pick<Figure, "kind" | "tone">>> = {
  ready: { kind: "done" },
  po: { kind: "paused", tone: "act" },
  approval: { kind: "waiting", tone: "act" },
  noticket: { kind: "job" },
  invoiced: { kind: "bill" },
  lines: { kind: "problem" },
  hours: { kind: "hours" },
  discount: { kind: "price" },
  noinvoice: { kind: "stopped" },
};

export function BillingPage() {
  useRememberListUrl();
  // The first render may still read the previous page's URL: wait for this page's filters.
  const ready = useUrlReady();
  const view = useUrlValue("view");
  if (!ready) return LOADING;
  return view === "invoices" ? <InvoiceList /> : <Billing />;
}

const LOADING = (
  <Skeleton what="billing" look="records">
    <HeadingBones actions={2} />
    <SectionBones>
      <TileBones kind="list" count={5} />
    </SectionBones>
    <SectionBones>
      <TileBones kind="list" count={6} />
    </SectionBones>
    <ToolbarBones filters={3} />
    <TableBones records cols={8} />
  </Skeleton>
);

function Billing() {
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const [typed, setTyped] = useUrlSearch();
  const q = useDebouncedValue(typed.trim());
  const [cycles, setCycles] = React.useState<OpsCycleOption[]>([]);
  const [exporting, setExporting] = React.useState(false);
  const canManage = useCanManage();
  const [picked, setPicked] = React.useState<BillingItem[]>([]);
  const [invoicing, setInvoicing] = React.useState(false);
  React.useEffect(() => {
    operationsApi.dashboardCycles().then((res) => setCycles(res.data)).catch(toastApiError);
  }, []);

  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 25;
  const { customerId, sort, dir } = url;
  const asked = { q, view: url.view, hours: url.hours, customerId, status: url.status, cycleId: url.cycle, sort, direction: dir };
  const load = (at: number, size: number) => operationsApi.billingOverview({ ...asked, page: at, pageSize: size });
  const list = useRecordData<BillingData>(JSON.stringify([asked, page, pageSize]), () => load(page, pageSize));

  /** Another filter starts at the first page, with nothing ticked. */
  const filter = (patch: Partial<typeof URL_DEFAULTS>) => {
    setPicked([]);
    setUrl({ ...patch, page: "1" });
  };
  const clear = () => {
    setTyped("");
    filter({ ...FILTERS, cycle: "" });
  };

  const { data } = list;
  if (!data) {
    return (
      <OpsDetailStateGate loading={!list.error} skeleton={LOADING} error={list.error ?? undefined} onRetry={list.reload}>
        {null}
      </OpsDetailStateGate>
    );
  }
  const { view, items, total, period, invoicesToSend: toSend } = data;
  const words = VIEWS[view];
  const todo = TO_DO.includes(view);
  // What the API opened: an old link's status is a view here.
  const settings: BillingList = {
    q, view, hours: data.hours ?? "", customerId, sort, dir, cycle: period ? url.cycle || "current" : "all", pageSize: String(pageSize),
  };
  const href = (row: BillingItem) => (view === "noticket" ? `/operations/work-orders/${row.id}` : ticketHref(row.id, settings));
  /** Pressing a view that is on goes back to all tickets. */
  const pick = (next: BillingViewId) => filter({ view: next === view ? "all" : next, hours: "", status: "" });
  const figure = (id: BillingViewId, note: (n: { amount: number; n: number }) => string = ({ amount }) => money(amount)): Figure => {
    const found = data.views.find((one) => one.id === id) ?? { n: 0, amount: 0 };
    return { ...LOOKS[id], label: VIEWS[id].title, value: count(found.n), note: found.n ? note(found) : null, on: id === view, onPick: () => pick(id) };
  };
  const filtered = Boolean(q || customerId || data.hours);
  const which = !period
    ? "every date"
    : `the pay cycle of ${cycleDates(period)}${url.cycle || period.isCurrent ? "" : ", the latest one with work in it"}`;

  const exportCsv = async () => {
    setExporting(true);
    try {
      const rows = await fetchAllPages(load);
      downloadCsv(
        `billing-${view}.csv`,
        ["Ticket", "Client ticket numbers", "Job", "Day", "Customer", "Site", "Technician", "Charged as", "Billed hours", "Worked hours", "Hours apart", "Total", "Where it stands", "To check"],
        rows.map((row) => [
          view === "noticket" ? "" : row.code, row.numbers, row.job?.code, row.day, nameCase(row.customer.name), row.site && nameCase(row.site), row.technician && personCase(row.technician),
          row.charged, row.billed, row.worked, row.difference, row.amount?.toFixed(2), row.label, row.checks.join("; "),
        ]),
      );
      toastSuccess(`Exported ${count(rows.length)} ${words.many}`);
    } catch (err) {
      toastApiError(err);
    } finally {
      setExporting(false);
    }
  };

  /** Approved and not on an invoice: these can be ticked, and typed into NetSuite. */
  const toInvoice = view === "ready" || view === "po";
  const exportWithLines = async () => {
    setExporting(true);
    try {
      const rows = await fetchAllPages((at, size) => operationsApi.billingOverview({ ...asked, lines: "1", page: at, pageSize: size }));
      exportLines(`billing-${view}-lines.csv`, rows.flatMap((row) => row.bill ?? []));
      toastSuccess(`Exported the lines of ${count(rows.length)} ${words.many}`);
    } catch (err) {
      toastApiError(err);
    } finally {
      setExporting(false);
    }
  };
  const showInvoices = (state: string) => pushUrl({ ...Object.fromEntries(Object.keys(URL_DEFAULTS).map((key) => [key, ""])), q: "", view: "invoices", state });

  return (
    <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h1 className="font-sans text-[18px] font-[590] text-[#E4E4E7] md:text-[22px]">Billing</h1>
          <p className={cn("font-sans text-[13px] leading-5", quiet)}>NetSuite is not connected: invoices are sent outside this app and marked as sent here.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DashboardToolbarButton onClick={() => showInvoices("")}>All invoices</DashboardToolbarButton>
          {toInvoice ? (
            <DashboardToolbarButton disabled={exporting || !total} onClick={() => void exportWithLines()}>
              Lines for NetSuite (CSV)
            </DashboardToolbarButton>
          ) : null}
          <DashboardToolbarButton disabled={exporting || !total} onClick={() => void exportCsv()}>
            {exporting ? "Exporting…" : `Export ${count(total)} (CSV)`}
          </DashboardToolbarButton>
        </div>
      </div>

      <section className="space-y-2">
        <h2 className="font-sans text-[16px] font-[590] leading-6 text-[#E4E4E7]">To do, on every date</h2>
        <FigureRow
          figures={[
            figure("ready"),
            figure("po"),
            figure("approval", ({ amount }) => `${money(amount)}${data.returned ? `, ${count(data.returned)} with the technician` : ""}`),
            figure("noticket", () => "No amount yet"),
            { kind: "email", label: "Invoices to send", value: count(toSend.n ?? 0), note: toSend.n ? money(toSend.amount) : null, tone: "act", onPick: () => showInvoices("prepared") },
          ]}
        />
      </section>

      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-sans text-[16px] font-[590] leading-6 text-[#E4E4E7]">Tickets of {which}</h2>
          <CyclePicker
            label="Change dates"
            value={period?.id ?? "all"}
            pinned={[{ id: "all", label: "Every date" }]}
            cycles={cycles.map((cycle) => ({ id: cycle.id, dates: cycleDates(cycle), year: cycleYear(cycle.code), state: cycleState(cycle.status) }))}
            onPick={(cycle) => filter({ cycle })}
          />
        </div>
        <FigureRow figures={OF_PERIOD.map((id) => figure(id))} />
      </section>

      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput
          containerClassName="w-full flex-none sm:w-[280px]"
          aria-label="Search ticket, job, customer, site or technician"
          placeholder="Search ticket, job, customer, site or technician"
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
            if (page !== 1) setUrl({ page: "1" });
          }}
        />
        <FilterChoice label="Customer" all="All customers" value={customerId} choices={data.customers} words={nameCase} onChange={(next) => filter({ customerId: next })} />
        {view === "noticket" ? null : (
          <FilterChoice
            label="Hours"
            all="Any hours"
            value={data.hours ?? ""}
            choices={data.hoursCounts.map(({ value, n }) => ({ value, label: HOURS_WORDS[value], n }))}
            words={(label) => label}
            onChange={(next) => filter({ view, hours: next, status: "" })}
          />
        )}
        {view === "noticket" ? null : (
          <RecordSelect
            label="Sort"
            value={SORTS.some(({ value }) => value === `${sort}.${dir}`) ? `${sort}.${dir}` : "date.desc"}
            onChange={(next) => {
              const [by, way] = next.split(".");
              setUrl({ sort: by, dir: way, page: "1" });
            }}
            options={SORTS}
          />
        )}
        {filtered || view !== "all" || url.cycle ? <DashboardToolbarButton onClick={clear}>Clear all filters</DashboardToolbarButton> : null}
      </div>

      <div className="font-sans text-[14px] leading-5">
        <h2 className="font-[590] text-[#E4E4E7]">
          {count(total)} {total === 1 ? billingListWords(data, q).replace(/(ticket|job)s/, "$1") : billingListWords(data, q)}
          {view === "noticket" || !total ? "" : `, ${money(data.amount)} in total`}
        </h2>
        <p className={quiet}>
          {words.what} {todo ? "On every date." : `On ${which}.`}
        </p>
        {view === "noticket" && data.clientJobsNotBilled ? (
          <p className={quiet}>
            {count(data.clientJobsNotBilled)} finished jobs from the client&apos;s records have no bill either.{" "}
            <RecordLink href="/operations/work-orders?billing=NOT_BILLED" className="text-[#D4D4D8]">See them in Work orders</RecordLink>
          </p>
        ) : null}
      </div>

      {toInvoice && canManage && picked.length ? (
        <div className="sticky top-2 z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg border-[0.5px] border-[#3F3F46] bg-[#27272A] px-4 py-3 font-sans text-[14px] leading-5 text-[#E4E4E7]">
          <p role="status">
            {count(picked.length)} {picked.length === 1 ? "ticket" : "tickets"} of {nameCase(picked[0]!.customer.name)}, <span className="tabular-nums">{money(picked.reduce((sum, row) => sum + (row.amount ?? 0), 0))}</span>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <DashboardToolbarButton onClick={() => setPicked([])}>Untick all</DashboardToolbarButton>
            <DashboardToolbarButton variant="primary" onClick={() => setInvoicing(true)}>Create invoice</DashboardToolbarButton>
          </div>
        </div>
      ) : null}
      {invoicing ? <CreateInvoice ticketIds={picked.map((row) => row.id)} onClose={() => setInvoicing(false)} /> : null}

      {total && !items.length ? (
        <RecordEmpty title="Nothing on this page" action={{ label: "First page", onClick: () => setUrl({ page: "1" }) }} />
      ) : items.length ? (
        <>
          {/* Old rows stay readable but dimmed while the next page loads. */}
          <div aria-busy={list.busy} className={cn("overflow-x-auto rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 pt-3 sm:px-2 sm:pt-2 transition-opacity", list.busy && "pointer-events-none opacity-50")}>
            <RecordTable label={words.title} className="sm:min-w-[980px]" columns={columnsFor(view, view === "hours" || Boolean(data.hours), href, toInvoice && canManage ? { rows: picked, onPick: (row) => setPicked((rows) => (rows.some(({ id }) => id === row.id) ? rows.filter(({ id }) => id !== row.id) : [...rows, row])) } : null)} rows={items} getKey={(row) => row.id} rowHref={href} />
          </div>
          {view === "noticket" ? null : <p className={cn("font-sans text-[13px] leading-5", quiet)}>“Charged as” is read from the names of the items on the ticket. Worked hours come from the time entries on that ticket.</p>}
          <DashboardPagination
            page={page}
            pageSize={pageSize}
            total={total}
            onPageChange={(next) => setUrl({ page: String(next) })}
            onPageSizeChange={(size) => setUrl({ pageSize: String(size), page: "1" })}
          />
        </>
      ) : filtered ? (
        <RecordEmpty icon="document" title="No ticket matches" why={q ? `Nothing found for “${q}” with these filters.` : "Nothing matches these filters together."} action={{ label: "Clear all filters", onClick: clear }} />
      ) : (
        <RecordEmpty
          icon="document"
          title={`No ${words.many}`}
          why={todo || !period ? words.none : `${words.none} That is true for ${which}.`}
          action={todo || !period ? null : { label: "Look at every date", onClick: () => filter({ cycle: "all" }) }}
        />
      )}
    </div>
  );
}
