"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  DashboardExportMenu,
  DashboardMenuPopover,
  DashboardPagination,
  DashboardSearchInput,
  DashboardSortMenu,
  DashboardToolbarButton,
  nameCase,
  personCase,
  sentenceCase,
  type DashboardSortDirection,
} from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { safetyRecordsApi, type BbsRecord, type BbsSummary } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
import { formatYardDate } from "@/lib/yard-time";
import { CrmListLoadGate } from "@/features/crm/crm-list-skeleton";
import { EmptyLine } from "@/features/records/record-parts";
import { FigureRow, type Figure } from "@/features/records/figures";
import { ResultBadge, bbsSite } from "@/features/safety/bbs-detail-page";
import { SafetyFormModal, type SafetyFormField } from "@/features/safety/safety-form-modal";
import { useRememberListUrl, useUrlParams, useUrlSearch } from "@/lib/use-url-search";
import { CardBones, ListSkeleton } from "@/features/loading/skeletons";

const SORTS = [
  { id: "date", label: "Date" },
  { id: "at-risk", label: "At risk first" },
  { id: "observer", label: "By observer" },
  { id: "behavior", label: "By type" },
];

const VIEWS = [
  { id: "", label: "All observations" },
  { id: "follow-ups", label: "Open follow-ups" },
  { id: "at-risk", label: "At risk this month" },
  { id: "retrains", label: "Retraining outstanding" },
];

const URL_DEFAULTS = { sort: "date", dir: "desc", chip: "", view: "", page: "1", pageSize: "24" };

// The observer is the signed-in user; the card is dated today.
const OBSERVATION_FIELDS: SafetyFormField[] = [
  { name: "technician", label: "Technician observed", required: true },
  { name: "behavior", label: "Behavior observed", type: "textarea", required: true },
  { name: "atRisk", label: "At-risk behavior", type: "checkbox" },
  { name: "truck", label: "Truck" },
  { name: "well", label: "Well / site" },
  { name: "comment", label: "Comment", type: "textarea" },
];

const EMPTY_SUMMARY: BbsSummary = { thisWeek: 0, followUp: 0, safe: 0, atRisk: 0, retrains: 0, closed: 0, thisWeekMeta: "", safeMeta: "", atRiskMeta: "", retrainsMeta: "", closedMeta: "" };

export function BbsPage() {
  const router = useRouter();
  useRememberListUrl();
  const [query, setQuery] = useUrlSearch();
  const [url, update] = useUrlParams(URL_DEFAULTS);
  const page = Number(url.page) || 1;
  const pageSize = Number(url.pageSize) || 24;
  const [viewsOpen, setViewsOpen] = React.useState(false);
  const viewRef = React.useRef<HTMLButtonElement>(null);
  const [rows, setRows] = React.useState<BbsRecord[]>([]);
  const [total, setTotal] = React.useState(0);
  const [loaded, setLoaded] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [version, setVersion] = React.useState(0);
  const [summary, setSummary] = React.useState<BbsSummary>(EMPTY_SUMMARY);
  const latest = React.useRef(0);

  const [newOpen, setNewOpen] = React.useState(false);
  useSetHeaderActions(
    <>
      <DashboardToolbarButton variant="primary" onClick={() => setNewOpen(true)}>
        Log observation
      </DashboardToolbarButton>
      <SafetyFormModal
        open={newOpen}
        onClose={() => setNewOpen(false)}
        title="Log observation"
        submitLabel="Log observation"
        fields={OBSERVATION_FIELDS}
        onSubmit={(v) => safetyRecordsApi.createObservation({ technician: v.technician, behavior: v.behavior, truck: v.truck, well: v.well, atRisk: v.atRisk === "true", comment: v.comment }).then((res) => router.push(`/safety/bbs/${encodeURIComponent(res.data.id)}`))}
      />
    </>,
    [newOpen],
  );

  const params = { q: query || undefined, sort: url.sort, dir: url.dir, chip: url.chip || undefined, view: url.view || undefined };
  const paramsKey = JSON.stringify(params);

  React.useEffect(() => {
    const request = ++latest.current;
    safetyRecordsApi
      .bbs({ ...JSON.parse(paramsKey), page: String(page), pageSize: String(pageSize) })
      .then((res) => {
        if (request !== latest.current) return; // a newer search is on its way
        setRows(res.data.items);
        setTotal(res.data.total);
        setSummary(res.data.summary);
        setLoaded(true);
        setError(null);
      })
      .catch((err: unknown) => {
        if (request !== latest.current) return;
        toastApiError(err);
        setError(err instanceof Error ? err.message : "Couldn't load the cards");
      });
  }, [paramsKey, page, pageSize, version]);

  function exportCsv() {
    safetyRecordsApi
      .exportBbs(params)
      .then((res) => {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([res.data.csv], { type: "text/csv;charset=utf-8" }));
        link.download = res.data.filename;
        link.click();
        URL.revokeObjectURL(link.href);
      })
      .catch((error) => toastApiError(error));
  }

  const all = summary.safe + summary.atRisk;
  // Each figure filters the list. One that is 0 is left out, unless its filter is on.
  const figures = ([
    { chip: "", label: "All cards", n: all, note: summary.thisWeek ? `${summary.thisWeek} this week` : personCase(summary.thisWeekMeta) },
    { chip: "at-risk", kind: "problem", label: "At risk", n: summary.atRisk, note: all ? `${Math.round((summary.atRisk / all) * 100)}%` : "", about: "Share of all cards" },
    { chip: "safe", kind: "safety", label: "Safe", n: summary.safe, about: "Nothing at risk", tone: "good" },
    { chip: "follow-up", kind: "waiting", label: "Open follow-up", n: summary.followUp, about: "At risk, not closed", tone: "act" },
    { chip: "retrain", kind: "training", label: "Retraining", n: summary.retrains, about: "Assigned in the app" },
    { chip: "closed", kind: "done", label: "Closed", n: summary.closed, about: "No follow-up needed" },
  ] satisfies Array<{ chip: string; n: number } & Omit<Figure, "value">>).filter((item) => !item.chip || item.n || url.chip === item.chip);
  const activeView = VIEWS.find((item) => item.id && item.id === url.view);
  const filtered = Boolean(query || url.chip || url.view);

  return (
    <CrmListLoadGate
      loading={!loaded && !error}
      hasData={loaded}
      skeleton={
        <ListSkeleton what="observations" look="records" tiles={5} filters={3}>
          <CardBones className="gap-3" />
        </ListSkeleton>
      }
      error={error}
      onRetry={() => {
        setError(null);
        setVersion((v) => v + 1);
      }}
    >
      <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
        <FigureRow
          figures={figures.map(({ chip, n, ...figure }) => ({
            ...figure,
            value: n.toLocaleString("en-US"),
            on: url.chip === chip,
            onPick: () => update({ chip: url.chip === chip ? "" : chip, page: "1" }),
          }))}
        />
        <div className="flex flex-wrap items-center gap-2">
          <DashboardSearchInput value={query} onChange={(event) => { setQuery(event.target.value); update({ page: "1" }); }} aria-label="Search card number, observer, customer, site or type" placeholder="Search card number, observer, customer, site or type" className="min-w-0 basis-full sm:min-w-[240px] sm:flex-1 sm:basis-0" />
          <DashboardSortMenu options={SORTS} field={url.sort} direction={url.dir as DashboardSortDirection} onFieldChange={(sort) => update({ sort, page: "1" })} onDirectionChange={(dir) => update({ dir, page: "1" })} showDirectionInTrigger={false} />
          <DashboardToolbarButton ref={viewRef} onClick={() => setViewsOpen((value) => !value)}>{activeView ? `View: ${activeView.label}` : "Saved views"}</DashboardToolbarButton>
          <DashboardMenuPopover open={viewsOpen} onClose={() => setViewsOpen(false)} anchorRef={viewRef} items={VIEWS.map((item) => ({ id: item.id || "all", label: item.id === url.view ? `✓ ${item.label}` : item.label, onSelect: () => update({ view: item.id, page: "1" }) }))} />
          <DashboardExportMenu items={[{ id: "csv", label: `Export current view • CSV (${total})`, onSelect: exportCsv }]} />
        </div>
        {rows.length === 0 ? <EmptyLine>{filtered ? "No cards match this search or filter." : "No observations yet."}</EmptyLine> : null}
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {rows.map((row) => (
            <CardTile key={row.id} row={row} />
          ))}
        </div>
        {total > 0 ? (
          <DashboardPagination
            page={page}
            pageSize={pageSize}
            total={total}
            pageSizeOptions={[24, 48, 96]}
            onPageChange={(next) => update({ page: String(next) })}
            onPageSizeChange={(size) => update({ pageSize: String(size), page: "1" })}
          />
        ) : null}
      </div>
    </CrmListLoadGate>
  );
}

function CardTile({ row }: { row: BbsRecord }) {
  const site = bbsSite(row);
  const words = [
    sentenceCase(row.behavior),
    // Client cards have no follow-up on file.
    row.readOnlyReason || row.follow.type === "NONE" ? null : `Follow-up: ${sentenceCase(row.follow.type).toLowerCase()}`,
  ].filter(Boolean);
  return (
    <Link href={`/safety/bbs/${encodeURIComponent(row.id)}`} className="block min-w-0 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] p-4 font-sans text-[13px] leading-5 text-[#A1A1AA] hover:bg-white/[0.06]">
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 truncate text-[14px] font-[510] text-[#E4E4E7]">{row.id}</p>
        <ResultBadge atRisk={row.atRisk} />
      </div>
      <p className="truncate">{[personCase(row.observerName ?? row.observer), row.dateOn ? formatYardDate(row.dateOn) : null].filter(Boolean).join(" · ")}</p>
      {site ? <p className="mt-2 truncate text-[14px] text-[#E4E4E7]">{nameCase(site)}</p> : null}
      {row.customer ? <p className="truncate">{nameCase(row.customer)}</p> : null}
      <div className="mt-3 flex items-start justify-between gap-3">
        <p className="line-clamp-2 min-w-0 break-words">{words.join(" · ")}</p>
        {row.items ? <p className="shrink-0">{row.atRiskCount ? `${row.atRiskCount} of ${row.items} at risk` : `All ${row.items} safe`}</p> : null}
      </div>
    </Link>
  );
}
