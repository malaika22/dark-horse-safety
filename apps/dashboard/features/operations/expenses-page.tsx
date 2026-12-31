"use client";

import * as React from "react";
import { DashboardBadge, DashboardPagination, DashboardPanel, DashboardSortMenu, DashboardToolbarButton, cn, nameCase, personCase, sentenceCase } from "@dark-horse-safety/ui";
import { crmApi, downloadCsv, type CrmChoice, type CrmExpense, type CrmExpenseChoice, type CrmExpenseState, type CrmListParams } from "@/lib/crm-api";
import { toastApiError } from "@/lib/toast";
import { pushUrl, useRememberListUrl, useUrlParams, useUrlReady, useUrlValue } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { PeriodPicker, dayText, rangeText } from "@/features/dashboard/period-picker";
import { FilterChip, FilterChoice, RecordLoad, RecordSearch, useRecordData } from "@/features/records/record-list";
import { RecordEmpty, RecordLink, money } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { FigureRow, type Figure } from "@/features/records/figures";
import { ListSkeleton } from "@/features/loading/skeletons";
import { ExpenseForm } from "./expense-form";
import { EXPENSE_STATE, ExpensePanel, decisionWords } from "./expense-panel";

const DATES = { period: "", from: "", to: "" };
const FILTERS = { q: "", person: "", category: "", status: "", receipt: "", customer: "", job: "" };
const URL_DEFAULTS = { ...DATES, ...FILTERS, sort: "date", direction: "desc", page: "1", pageSize: "25" };
const SORTS = [
  { id: "date", label: "Date" },
  { id: "amount", label: "Amount" },
  { id: "vendor", label: "Vendor" },
  { id: "person", label: "Person" },
  { id: "category", label: "Category" },
];
const RECEIPT: Record<string, string> = { yes: "Attached", statement: "On the card statement", no: "None" };
const STATES = Object.keys(EXPENSE_STATE) as CrmExpenseState[];
const count = (n: number) => n.toLocaleString("en-US");
/** Rows with nothing in the field are not a choice. */
const choicesOf = (choices: CrmExpenseChoice[]): CrmChoice[] => choices.flatMap(({ value, label, n }) => (value ? [{ value, label: label ?? value, n }] : []));

const COLUMNS: RecordColumn<CrmExpense>[] = [
  {
    id: "vendor",
    header: "Vendor or reason",
    cell: (row) => {
      // Many card statement lines name no vendor: what it was for leads then.
      const reason = row.category && sentenceCase(row.category);
      const about = [row.workOrder?.code, row.customer && nameCase(row.customer.name)].filter(Boolean).join(" · ");
      return (
        <>
          {/* The whole row opens too; the button is for the keyboard and for screen readers. */}
          <button type="button" onClick={() => pushUrl({ open: row.id })} className="text-left font-[510] underline decoration-[#52525B] underline-offset-2 hover:decoration-current">
            {row.merchant ? nameCase(row.merchant) : (reason ?? "No vendor given")}
          </button>
          {reason && row.merchant && row.merchant.toLowerCase() !== reason.toLowerCase() ? <div className="text-[13px] text-[#A1A1AA]">{reason}</div> : null}
          {about ? <div className="text-[13px] text-[#A1A1AA]">{about}</div> : null}
          {row.notes ? (
            <div title={row.notes} className="line-clamp-2 text-[13px] text-[#A1A1AA]">
              {row.notes}
            </div>
          ) : null}
        </>
      );
    },
  },
  { id: "date", header: "Date", className: "w-[115px]", cell: (row) => formatYardDate(row.day) },
  { id: "person", header: "Who", className: "w-[170px]", cell: (row) => <RecordLink href={row.person.id && `/hr/employees/${row.person.id}`}>{personCase(row.person.name)}</RecordLink> },
  { id: "receipt", header: "Receipt", className: "w-[190px]", cell: (row) => RECEIPT[row.receipt] },
  {
    id: "status",
    header: "Status",
    className: "w-[170px]",
    cell: (row) => (
      <>
        <DashboardBadge variant={EXPENSE_STATE[row.state].variant}>{EXPENSE_STATE[row.state].label}</DashboardBadge>
        {row.decision ? <div className="mt-1 text-[13px] text-[#A1A1AA]">{decisionWords(row)}</div> : null}
      </>
    ),
  },
  { id: "amount", header: "Amount", align: "right", strong: true, className: "w-[110px]", cell: (row) => money(row.amount) },
];

/** Operations → Expenses: every company expense, the client's card history and what is added here, as one list. */
export function ExpensesPage() {
  // On a link from another page the first render still reads the old address.
  return useUrlReady() ? <Expenses /> : LOADING;
}

const LOADING = <ListSkeleton what="the expenses" look="records" heading tiles={6} filters={4} cols={6} />;

function Expenses() {
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  useRememberListUrl();
  const open = useUrlValue("open");
  const adding = useUrlValue("new") === "1";
  const activityId = useUrlValue("activityId");
  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 25;
  // An old or mistyped address shows the list without that filter, not an error.
  const status = url.status === "open" || STATES.some((state) => state === url.status) ? url.status : "";
  const asked: CrmListParams = {
    q: url.q || undefined,
    period: url.period || undefined,
    from: url.from || undefined,
    to: url.to || undefined,
    person: url.person || undefined,
    category: url.category || undefined,
    status: status || undefined,
    receipt: url.receipt in RECEIPT ? url.receipt : undefined,
    customer: url.customer || undefined,
    job: url.job || undefined,
    sort: url.sort,
    direction: url.direction === "asc" ? "asc" : "desc",
  };
  const key = JSON.stringify(asked);
  const { data, error, busy, reload } = useRecordData(JSON.stringify([asked, page, pageSize]), () => crmApi.listExpenses({ ...asked, page, pageSize }));
  /** Another filter starts at the first page. */
  const filter = (patch: Partial<typeof URL_DEFAULTS>) => setUrl({ ...patch, page: "1" });
  const total = data?.total ?? 0;

  useSetHeaderActions(
    <>
      <DashboardToolbarButton
        disabled={!total}
        onClick={() => {
          void crmApi
            .exportExpenses(JSON.parse(key) as CrmListParams)
            .then((res) => downloadCsv(res.data.csv, res.data.filename))
            .catch(toastApiError);
        }}
      >
        Export{total ? ` · ${count(total)}` : ""}
      </DashboardToolbarButton>
      <DashboardToolbarButton variant="primary" onClick={() => pushUrl({ new: "1" })}>
        Add expense
      </DashboardToolbarButton>
    </>,
    [key, total],
  );

  const dialogs = (
    <>
      {open ? <ExpensePanel key={open} id={open} onClose={() => pushUrl({ open: "" })} onChanged={reload} /> : null}
      {adding ? (
        <ExpenseForm
          start={{ customerId: url.customer || undefined, salesActivityId: activityId || undefined }}
          onClose={() => pushUrl({ new: "", activityId: "" })}
          onSaved={(saved, again) => {
            reload();
            if (!again) pushUrl({ new: "", activityId: "", open: saved.id });
          }}
        />
      ) : null}
    </>
  );

  if (!data && !error) return <>{LOADING}{dialogs}</>;
  if (!data) {
    return (
      <div data-readable className="bg-shell p-3 sm:p-5">
        <DashboardPanel className="p-4">
          <RecordLoad what="the expenses" error={error} onRetry={reload} />
        </DashboardPanel>
        {dialogs}
      </div>
    );
  }

  const { period, choices, totalAmount, customer, job } = data;
  const all = period.id === "all";
  const filtered = Object.keys(FILTERS).some((name) => asked[name]);
  const everything = choices.state.reduce((sum, one) => ({ n: sum.n + one.n, amount: sum.amount + one.amount }), { n: 0, amount: 0 });
  /** With the client's records alone, every figure would be a zero or the same total again. */
  const ownOnes = Boolean(status) || choices.state.some((one) => one.value !== "client");
  const figure = (state: CrmExpenseState, look: Pick<Figure, "kind" | "label" | "tone">) => {
    const one = choices.state.find((choice) => choice.value === state);
    return { ...look, value: count(one?.n ?? 0), note: one ? money(one.amount) : null, on: status === state, onPick: () => filter({ status: status === state ? "" : state }) };
  };

  return (
    <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 font-sans">
        <div>
          <h1 className="text-[18px] font-[590] text-[#E4E4E7] md:text-[22px]">Expenses</h1>
          <p className="mt-1 max-w-3xl text-[14px] leading-5 text-[#A1A1AA]">
            {period.id === "custom" ? "" : `${period.label}: `}
            {rangeText(period)}.{period.dataEnds && !all ? ` Regular expenses stop at ${dayText(period.dataEnds)}.` : ""} The client&apos;s card statements and what is added here.
          </p>
        </div>
        <PeriodPicker what="expenses" period={period} onPick={(pick) => filter(pick)} onAll={() => filter({ ...DATES, period: "all" })} />
      </div>

      {ownOnes ? <FigureRow
        figures={[
          { label: "All expenses", value: count(everything.n), note: money(everything.amount), on: !status, onPick: () => filter({ status: "" }) },
          figure("waiting", { kind: "waiting", label: "Waiting for approval", tone: "act" }),
          figure("returned", { kind: "stopped", label: "Sent back" }),
          figure("approved", { kind: "done", label: "Approved" }),
          figure("draft", { kind: "draft", label: "Drafts" }),
          figure("client", { kind: "archived", label: "Client records" }),
        ]}
      /> : null}

      <div className="flex flex-wrap items-center gap-2">
        <RecordSearch label="Search vendor, person, category, notes or job" value={url.q} onSearch={(q) => filter({ q })} />
        <FilterChoice label="Person" all="Everybody" value={url.person} choices={choicesOf(choices.person)} words={personCase} onChange={(person) => filter({ person })} />
        <FilterChoice label="Category" all="All categories" value={url.category.toLowerCase()} choices={choicesOf(choices.category)} words={sentenceCase} onChange={(category) => filter({ category })} />
        <FilterChoice label="Receipt" all="With and without receipt" value={asked.receipt ? url.receipt : ""} choices={choicesOf(choices.receipt)} words={(value) => `Receipt: ${RECEIPT[value]!.toLowerCase()}`} onChange={(receipt) => filter({ receipt })} />
        {status === "open" ? (
          <FilterChip on onClick={() => filter({ status: "" })}>
            Not approved yet ×
          </FilterChip>
        ) : null}
        {url.customer ? (
          <FilterChip on onClick={() => filter({ customer: "" })}>
            {customer ? nameCase(customer.name) : "Unknown customer"} ×
          </FilterChip>
        ) : null}
        {url.job ? (
          <FilterChip on onClick={() => filter({ job: "" })}>
            {job ? `Job ${job.code}` : "Unknown job"} ×
          </FilterChip>
        ) : null}
        <DashboardSortMenu
          options={SORTS}
          field={SORTS.some((one) => one.id === url.sort) ? url.sort : "date"}
          direction={asked.direction!}
          directionFormat="long"
          onFieldChange={(sort) => filter({ sort })}
          onDirectionChange={(direction) => filter({ direction })}
        />
        {filtered ? <DashboardToolbarButton onClick={() => filter(FILTERS)}>Clear filters</DashboardToolbarButton> : null}
      </div>

      {data.items.length ? (
        <div aria-busy={busy} className={cn("space-y-4", busy && "opacity-60")}>
          <DashboardPanel className="p-4">
            <p className="mb-4 font-sans text-[14px] text-[#E4E4E7]">
              {count(total)} {total === 1 ? "expense" : "expenses"} · {money(totalAmount)} in total
            </p>
            <RecordTable label="Expenses" columns={COLUMNS} rows={data.items} getKey={(row) => row.id} rowHref={(row) => `/operations/expenses?period=all&open=${row.id}`} onRow={(row) => pushUrl({ open: row.id })} />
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
        <RecordEmpty
          title="No expense matches these filters"
          why={all ? null : `In these dates: ${rangeText(period)}.`}
          action={all ? { label: "Clear filters", onClick: () => filter(FILTERS) } : { label: "Look in all dates", onClick: () => filter({ ...DATES, period: "all" }) }}
        />
      ) : period.months.length ? (
        <RecordEmpty title="No expense in these dates" why={period.dataEnds ? `Regular expenses stop at ${dayText(period.dataEnds)}.` : null} action={{ label: "Look in all dates", onClick: () => filter(DATES) }} />
      ) : (
        <RecordEmpty title="No expenses yet" later="Company expenses show here as soon as one is added." action={{ label: "Add expense", onClick: () => pushUrl({ new: "1" }) }} />
      )}
      {dialogs}
    </div>
  );
}
