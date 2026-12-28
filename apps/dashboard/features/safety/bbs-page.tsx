"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardExportMenu,
  DashboardMenuPopover,
  DashboardPagination,
  DashboardSearchInput,
  DashboardSortMenu,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  type DashboardSortDirection,
} from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { safetyRecordsApi, type BbsRecord, type BbsSummary } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
import { SafetyFormModal, type SafetyFormField } from "@/features/safety/safety-form-modal";
import { useRememberListUrl, useUrlParams, useUrlSearch } from "@/lib/use-url-search";

const SORTS = [
  { id: "date", label: "Date" },
  { id: "at-risk", label: "At-risk first" },
  { id: "observer", label: "By observer" },
  { id: "behavior", label: "By behaviour category" },
];

const VIEWS = [
  { id: "", label: "All observations" },
  { id: "follow-ups", label: "Open follow-ups" },
  { id: "at-risk", label: "At-risk this month" },
  { id: "retrains", label: "Retrains outstanding" },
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
      })
      .catch((error) => {
        if (request === latest.current) toastApiError(error);
      });
  }, [paramsKey, page, pageSize]);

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

  const chips = [
    { id: "safe", label: `SAFE · ${summary.safe}` },
    { id: "at-risk", label: `AT-RISK · ${summary.atRisk}` },
    { id: "follow-up", label: `OPEN FOLLOW-UP · ${summary.followUp}` },
    { id: "retrain", label: `RETRAIN · ${summary.retrains}` },
    { id: "closed", label: `CLOSED · ${summary.closed}` },
  ];
  const activeView = VIEWS.find((item) => item.id && item.id === url.view);
  const filtered = Boolean(query || url.chip || url.view);

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div>
        <p className="font-sans text-[13px] uppercase text-[#71717B]">BBS · safe {summary.safe} · at-risk {summary.atRisk} · {summary.retrains} retrains outstanding</p>
      </div>
      <DashboardStatGrid>
        <DashboardStatRow columns={5}>
          <DashboardStatCell icon="document" title="THIS WEEK" value={String(summary.thisWeek)} meta={summary.thisWeekMeta} />
          <DashboardStatCell icon="time" title="SAFE" value={String(summary.safe)} meta={summary.safeMeta} />
          <DashboardStatCell icon="alert" title="AT-RISK" value={String(summary.atRisk)} meta={summary.atRiskMeta} />
          <DashboardStatCell icon="folder" title="RETRAINS OPEN" value={String(summary.retrains)} meta={summary.retrainsMeta} />
          <DashboardStatCell icon="lightning" title="CLOSED" value={String(summary.closed)} meta={summary.closedMeta} />
        </DashboardStatRow>
      </DashboardStatGrid>
      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput value={query} onChange={(event) => { setQuery(event.target.value); update({ page: "1" }); }} placeholder="Search card #, observer, location, type..." className="min-w-0 flex-1 sm:min-w-[240px]" />
        <DashboardSortMenu options={SORTS} field={url.sort} direction={url.dir as DashboardSortDirection} onFieldChange={(sort) => update({ sort, page: "1" })} onDirectionChange={(dir) => update({ dir, page: "1" })} showDirectionInTrigger={false} />
        <DashboardToolbarButton ref={viewRef} onClick={() => setViewsOpen((value) => !value)}>{activeView ? `View · ${activeView.label}` : "Saved views"}</DashboardToolbarButton>
        <DashboardMenuPopover open={viewsOpen} onClose={() => setViewsOpen(false)} anchorRef={viewRef} items={VIEWS.map((item) => ({ id: item.id || "all", label: item.id === url.view ? `✓ ${item.label}` : item.label, onSelect: () => update({ view: item.id, page: "1" }) }))} />
        <DashboardExportMenu items={[{ id: "csv", label: `Export current view • CSV (${total})`, onSelect: exportCsv }]} />
      </div>
      <div className="flex flex-wrap gap-2">
        {chips.map((item) => (
          <button key={item.id} type="button" onClick={() => update({ chip: url.chip === item.id ? "" : item.id, page: "1" })} className={`rounded-md border-[0.5px] px-3 py-1 text-[12px] uppercase tracking-wide ${url.chip === item.id ? "border-white bg-white text-black" : "border-[#27272A] text-[#E4E4E7]"}`}>
            {item.label}
          </button>
        ))}
      </div>
      {loaded && rows.length === 0 ? (
        <p className="text-sm text-[#71717B]">{filtered ? "No cards match this search or filter." : "No observations yet."}</p>
      ) : null}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {rows.map((row) => (
          <button key={row.id} type="button" onClick={() => router.push("/safety/bbs/" + encodeURIComponent(row.id))} className="min-w-0 rounded-lg border-[0.5px] border-[#18181B] bg-[#1C1C1C] p-4 text-left">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-white">{row.id}</p>
                <p className="text-xs text-[#71717B]">Observer {row.observer} · {row.date}</p>
                <p className="truncate text-xs uppercase text-[#C8C8C8]">{row.well}</p>
              </div>
              <DashboardBadge pill variant={row.atRisk ? "warning" : "success"}>{row.status}</DashboardBadge>
            </div>
            <div className="mt-4 grid grid-cols-3 gap-2 text-[12px] uppercase">
              <div><p className="text-[#71717B]">Type</p><p className="text-white">{row.behavior}</p></div>
              <div><p className="text-[#71717B]">Follow-up</p><p className="text-white">{row.followUp}</p></div>
              <div><p className="text-[#71717B]">At-risk items</p><p className="text-white">{row.items ? `${row.atRiskCount} of ${row.items}` : row.atRiskCount}</p></div>
            </div>
          </button>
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
  );
}
