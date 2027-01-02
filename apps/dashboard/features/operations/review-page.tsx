"use client";

import * as React from "react";
import { DashboardBadge, DashboardPagination, DashboardPanel, DashboardToolbarButton, cn, nameCase, personCase, plainText, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import { downloadCsv } from "@/lib/crm-api";
import { reviewApi, type ReviewItem, type ReviewKind, type ReviewState } from "@/lib/review-api";
import { setReviewCount } from "@/lib/review-count";
import { toastApiError } from "@/lib/toast";
import { useRememberListUrl, useUrlParams, useUrlReady } from "@/lib/use-url-search";
import { formatYardDateTime } from "@/lib/yard-time";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { FilterChip, RecordLoad, RecordSearch, RecordSelect, useRecordData } from "@/features/records/record-list";
import { RecordEmpty, RecordLink } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { ListSkeleton, TableSkeleton } from "@/features/loading/skeletons";

export const REVIEW_PATH = "/operations/review";
const FILTERS = { q: "", type: "", state: "waiting" };
const URL_DEFAULTS = { ...FILTERS, page: "1", pageSize: "25" };

/** `one`: on the row. `many`: on the filter. */
const KINDS: Record<ReviewKind, { one: string; many: string; href: (id: string) => string }> = {
  form: { one: "Filed form", many: "Filed forms", href: (id) => `/forms/${id}` },
  correction: { one: "Corrected form", many: "Corrected forms", href: (id) => `/forms/${id}` },
  closeout: { one: "Closeout", many: "Closeouts", href: (id) => `${REVIEW_PATH}/closeouts/${id}` },
  ticket: { one: "Sales ticket", many: "Sales tickets", href: (id) => `/operations/sales-tickets/${id}` },
  request: { one: "Extra form request", many: "Extra form requests", href: (id) => `${REVIEW_PATH}/requests/${id}` },
};
const REVIEW_STATES: Record<ReviewState, { label: string; variant: DashboardBadgeVariant; none: string }> = {
  waiting: { label: "Waiting for the office", variant: "warning", none: "Nothing is waiting for the office" },
  held: { label: "On hold", variant: "neutral", none: "Nothing is on hold" },
  returned: { label: "With the technician", variant: "operations", none: "Nothing is with a technician" },
  approved: { label: "Approved", variant: "success", none: "Nothing is approved yet" },
  denied: { label: "Denied", variant: "neutral", none: "Nothing is denied" },
};

/** "2 hours", "3 days": how long something is in the state it is in. */
function ageOf(since: string) {
  const hours = Math.max(0, Math.floor((Date.now() - Date.parse(since)) / 3_600_000));
  const [n, unit] = hours < 24 ? [hours, "hour"] : [Math.floor(hours / 24), "day"];
  return n ? `${n} ${unit}${n === 1 ? "" : "s"}` : "Less than an hour";
}

/** A returned form is a correction only once it came back. */
const kindWords = (item: ReviewItem) => (item.kind === "correction" && item.state === "returned" ? "Returned form" : KINDS[item.kind].one);
const REASON_WORDS: Record<ReviewState, string> = { waiting: "It was returned", held: "On hold", returned: "Asked", approved: "Note", denied: "Reason" };

const COLUMNS: RecordColumn<ReviewItem>[] = [
  {
    id: "what",
    header: "What",
    className: "w-[230px]",
    cell: (item) => (
      <>
        <RecordLink href={KINDS[item.kind].href(item.id)} className="font-[510]">
          {kindWords(item)}
        </RecordLink>
        {item.workStopped ? <span className="ml-2 text-[#FF6467]">Work stopped</span> : null}
        {item.what ? <div>{nameCase(plainText(item.what))}</div> : null}
        <div className="text-[13px] text-[#A1A1AA]">
          {[item.code, item.round && item.round > 1 ? `Round ${item.round}` : null, item.urgency && !item.workStopped ? `${{ LOW: "Low", MEDIUM: "Medium", HIGH: "High" }[item.urgency]} urgency` : null].filter(Boolean).join(" · ")}
        </div>
      </>
    ),
  },
  { id: "who", header: "Technician", className: "w-[150px]", cell: (item) => item.person && <RecordLink href={item.person.id && `/hr/employees/${item.person.id}`}>{personCase(item.person.name)}</RecordLink> },
  { id: "job", header: "Job", className: "w-[130px]", cell: (item) => item.job && <RecordLink href={`/operations/work-orders/${item.job.id}`}>{item.job.code}</RecordLink> },
  { id: "customer", header: "Customer", className: "w-[170px]", cell: (item) => item.customer && <RecordLink href={item.customer.id && `/crm/accounts/${item.customer.id}`}>{nameCase(item.customer.name)}</RecordLink> },
  {
    id: "about",
    header: "What it says",
    cell: (item) => {
      const lines = [
        item.flags.length ? `${item.flags.length} to check: ${item.flags.join("; ")}` : null,
        item.note,
        item.reason ? `${REASON_WORDS[item.state]}: ${item.reason}` : null,
      ].filter((line): line is string => !!line);
      return lines.length
        ? lines.map((line, index) => (
            <p key={index} title={line} className="line-clamp-2 break-words">
              {line}
            </p>
          ))
        : null;
    },
  },
  {
    id: "since",
    header: "Since",
    className: "w-[190px]",
    cell: (item) => (
      <>
        {item.state === "waiting" ? <div>{ageOf(item.since)}</div> : <DashboardBadge variant={REVIEW_STATES[item.state].variant}>{REVIEW_STATES[item.state].label}</DashboardBadge>}
        <div className="mt-0.5 text-[13px] text-[#A1A1AA]">{[item.decidedBy && personCase(item.decidedBy), formatYardDateTime(item.since)].filter(Boolean).join(", ")}</div>
      </>
    ),
  },
];

/** Operations → Review: everything from the phone that the office decides on. Each row opens the page where that is done. */
export function ReviewPage() {
  // On a link from another page the first render still reads the old address.
  return useUrlReady() ? <Review /> : <ListSkeleton what="what is waiting" look="records" heading filterTabs={5} filters={1} cols={6} />;
}

function Review() {
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  useRememberListUrl();
  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 25;
  // An old or mistyped address shows the plain list, not an error.
  const type = url.type in KINDS ? (url.type as ReviewKind) : "";
  const state = url.state === "all" || url.state in REVIEW_STATES ? (url.state as ReviewState | "all") : "waiting";
  const asked = { q: url.q || undefined, type: type || undefined, state };
  const { data, error, busy, reload } = useRecordData(JSON.stringify([asked, page, pageSize]), () => reviewApi.list({ ...asked, page, pageSize }));
  React.useEffect(() => {
    if (data) setReviewCount(data.waiting);
  }, [data]);
  /** Another filter starts at the first page. */
  const filter = (patch: Partial<typeof FILTERS>) => setUrl({ ...patch, page: "1" });

  const total = data?.total ?? 0;
  const { q } = asked;
  useSetHeaderActions(
    <DashboardToolbarButton
      disabled={!total}
      onClick={() => {
        void reviewApi
          .export({ q, type: type || undefined, state })
          .then((res) => downloadCsv(res.data.csv, res.data.filename))
          .catch(toastApiError);
      }}
    >
      Export
    </DashboardToolbarButton>,
    [q, type, state, total],
  );

  const words = state === "all" ? "Nothing from the phone yet" : REVIEW_STATES[state].none;
  const everyKind = data?.types.reduce((sum, one) => sum + one.n, 0) ?? 0;
  return (
    <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
      <div className="font-sans">
        <h1 className="text-[18px] font-[590] text-[#E4E4E7] md:text-[22px]">Review{data?.waiting ? ` · ${data.waiting.toLocaleString("en-US")} waiting` : ""}</h1>
        <p className="mt-1 max-w-3xl text-[14px] leading-5 text-[#A1A1AA]">What technicians sent from the phone and the office has to decide on. The oldest is first; jobs where work stopped come before everything else.</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <FilterChip on={!type} onClick={() => filter({ type: "" })}>
          Everything{data ? ` · ${everyKind.toLocaleString("en-US")}` : ""}
        </FilterChip>
        {(Object.keys(KINDS) as ReviewKind[]).map((kind) => (
          <FilterChip key={kind} on={type === kind} onClick={() => filter({ type: type === kind ? "" : kind })}>
            {KINDS[kind].many}
            {data ? ` · ${(data.types.find((one) => one.value === kind)?.n ?? 0).toLocaleString("en-US")}` : ""}
          </FilterChip>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <RecordSearch label="Search form, person, job or customer" value={url.q} onSearch={(next) => filter({ q: next })} />
        <RecordSelect
          label="State"
          value={state}
          onChange={(next) => filter({ state: next })}
          options={[...(Object.keys(REVIEW_STATES) as ReviewState[]), "all" as const].map((value) => ({
            value,
            label: `${value === "all" ? "Waiting and decided" : REVIEW_STATES[value].label}${data ? ` (${(data.states.find((one) => one.value === value)?.n ?? 0).toLocaleString("en-US")})` : ""}`,
          }))}
        />
      </div>

      {!data ? (
        <DashboardPanel className="p-4">
          <RecordLoad what="what is waiting" error={error} onRetry={reload} skeleton={<TableSkeleton what="what is waiting" cols={6} bare />} />
        </DashboardPanel>
      ) : data.items.length ? (
        <div aria-busy={busy} className={cn("space-y-4", busy && "opacity-60")}>
          {data.closeouts ? (
            <p className="font-sans text-[14px] text-[#A1A1AA]">
              {data.closeouts.flags ? `${data.closeouts.flags.toLocaleString("en-US")} to check on these closeouts.` : "The checks found nothing on these closeouts."}
              {data.closeouts.clockInMiles === null ? "" : ` People clocked in ${data.closeouts.clockInMiles.toLocaleString("en-US")} mi from the job on average.`}
            </p>
          ) : null}
          <DashboardPanel className="p-4">
            <RecordTable label="What came in from the phone" columns={COLUMNS} rows={data.items} getKey={(item) => item.id} rowHref={(item) => KINDS[item.kind].href(item.id)} />
          </DashboardPanel>
          <DashboardPagination
            page={page}
            pageSize={pageSize}
            total={data.total}
            onPageChange={(next) => setUrl({ page: String(next) })}
            onPageSizeChange={(size) => setUrl({ pageSize: String(size), page: "1" })}
          />
        </div>
      ) : data.total ? (
        <RecordEmpty title="Nothing on this page" action={{ label: "First page", onClick: () => setUrl({ page: "1" }) }} />
      ) : url.q || type ? (
        <RecordEmpty title={url.q ? "Nothing matches these filters" : `${words}: ${KINDS[type as ReviewKind].many.toLowerCase()}`} action={{ label: "Clear filters", onClick: () => filter(FILTERS) }} />
      ) : (
        <RecordEmpty
          icon="clipboard"
          title={words}
          why={state === "waiting" && data.held ? `${data.held.toLocaleString("en-US")} ${data.held === 1 ? "closeout is" : "closeouts are"} on hold.` : null}
          later={
            state === "waiting" || state === "all"
              ? "Filed forms, corrected forms, closeouts, sales tickets and requests for an extra form show here as soon as a technician sends one from the phone. What was decided before stays under State."
              : null
          }
          action={state !== "waiting" ? { label: "Show what is waiting", onClick: () => filter(FILTERS) } : data.held ? { label: "Show what is on hold", onClick: () => filter({ state: "held" }) } : null}
        />
      )}
    </div>
  );
}
