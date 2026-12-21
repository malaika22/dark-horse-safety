"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardExportMenu,
  DashboardMenuPopover,
  DashboardSearchInput,
  DashboardSortMenu,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  type DashboardSortDirection,
} from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { safetyRecordsApi, type BbsRecord } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
import { SafetyFormModal, type SafetyFormField } from "@/features/safety/safety-form-modal";
import { useUrlSearch } from "@/lib/use-url-search";

const SORTS = [
  { id: "newest", label: "Date (newest first)" },
  { id: "oldest", label: "Date (oldest first)" },
  { id: "at-risk", label: "At-risk first" },
  { id: "observer", label: "By observer" },
  { id: "behavior", label: "By behaviour category" },
];

const VIEWS = [
  { id: "", label: "All observations" },
  { id: "follow-ups", label: "Open follow-ups" },
  { id: "at-risk", label: "At-risk this month" },
  { id: "retrains", label: "Retrains outstanding" },
  { id: "behavior", label: "By behaviour category" },
];

const OBSERVATION_FIELDS: SafetyFormField[] = [
  { name: "technician", label: "Technician observed", required: true },
  { name: "behavior", label: "Behavior observed", type: "textarea", required: true },
  { name: "atRisk", label: "At-risk behavior", type: "checkbox" },
  { name: "observer", label: "Observer" },
  { name: "truck", label: "Truck" },
  { name: "well", label: "Well / site" },
  { name: "comment", label: "Comment", type: "textarea" },
];

export function BbsPage() {
  const router = useRouter();
  const [query, setQuery] = useUrlSearch();
  const [sort, setSort] = React.useState("newest");
  const [direction, setDirection] = React.useState<DashboardSortDirection>("desc");
  const [chip, setChip] = React.useState("");
  const [view, setView] = React.useState("");
  const [viewsOpen, setViewsOpen] = React.useState(false);
  const viewRef = React.useRef<HTMLButtonElement>(null);
  const [rows, setRows] = React.useState<BbsRecord[]>([]);
  const [summary, setSummary] = React.useState({ thisWeek: 0, followUp: 0, safe: 0, atRisk: 0, retrains: 0, closed: 0, thisWeekMeta: "", safeMeta: "", atRiskMeta: "", retrainsMeta: "", closedMeta: "" });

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
        onSubmit={(v) => safetyRecordsApi.createObservation({ technician: v.technician, behavior: v.behavior, observer: v.observer, truck: v.truck, well: v.well, atRisk: v.atRisk === "true", comment: v.comment }).then((res) => router.push(`/safety/bbs/${encodeURIComponent(res.data.id)}`))}
      />
    </>,
    [newOpen],
  );

  React.useEffect(() => {
    safetyRecordsApi
      .bbs({ q: query || undefined, sort, chip: chip || undefined, view: view === "behavior" ? undefined : view || undefined })
      .then((res) => {
        const items = view === "behavior" ? [...res.data.items].sort((a, b) => a.behavior.localeCompare(b.behavior)) : res.data.items;
        setRows(items);
        setSummary(res.data.summary);
      })
      .catch((error) => toastApiError(error));
  }, [query, sort, chip, view]);

  const chips = [
    { id: "safe", label: `SAFE · ${summary.safe}` },
    { id: "at-risk", label: `AT-RISK · ${summary.atRisk}` },
    { id: "follow-up", label: `OPEN FOLLOW-UP · ${summary.followUp}` },
    { id: "retrain", label: `RETRAIN · ${summary.retrains}` },
    { id: "closed", label: `CLOSED · ${summary.closed}` },
  ];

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
        <DashboardSearchInput value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search BBS #, observer, technician, well..." className="min-w-[240px] flex-1" />
        <DashboardSortMenu options={SORTS} field={sort} direction={direction} onFieldChange={setSort} onDirectionChange={setDirection} showDirectionInTrigger={false} />
        <DashboardToolbarButton ref={viewRef} onClick={() => setViewsOpen((value) => !value)}>Saved views</DashboardToolbarButton>
        <DashboardMenuPopover open={viewsOpen} onClose={() => setViewsOpen(false)} anchorRef={viewRef} items={VIEWS.map((item) => ({ id: item.id || "all", label: item.label, onSelect: () => setView(item.id) }))} />
        <DashboardExportMenu items={[{ id: "csv", label: "Export current view • CSV", onSelect: () => exportCsv(rows) }]} />
      </div>
      <div className="flex flex-wrap gap-2">
        {chips.map((item) => (
          <button key={item.id} type="button" onClick={() => setChip(chip === item.id ? "" : item.id)} className={`rounded-md border-[0.5px] px-3 py-1 text-[12px] uppercase tracking-wide ${chip === item.id ? "border-white bg-white text-black" : "border-[#27272A] text-[#E4E4E7]"}`}>
            {item.label}
          </button>
        ))}
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {rows.map((row) => (
          <button key={row.id} type="button" onClick={() => router.push("/safety/bbs/" + encodeURIComponent(row.id))} className="rounded-lg border-[0.5px] border-[#18181B] bg-[#1C1C1C] p-4 text-left">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-sm font-semibold text-white">{row.id}</p>
                <p className="text-xs text-[#71717B]">{row.technician} · {row.date}</p>
                <p className="text-xs uppercase text-[#C8C8C8]">{row.well}</p>
              </div>
              <DashboardBadge pill variant={row.atRisk ? "warning" : "success"}>{row.status}</DashboardBadge>
            </div>
            <div className="mt-4 grid grid-cols-3 gap-2 text-[12px] uppercase">
              <div><p className="text-[#71717B]">Behavior</p><p className="text-white">{row.behavior}</p></div>
              <div><p className="text-[#71717B]">Follow-up</p><p className="text-white">{row.followUp}</p></div>
              <div><p className="text-[#71717B]">{row.followStatus}</p></div>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

function exportCsv(rows: BbsRecord[]) {
  const lines = ["ID,Technician,Well,Behavior,Follow-up,Status", ...rows.map((row) => [row.id, row.technician, row.well, row.behavior, row.followUp, row.status].join(","))];
  const blob = new Blob([lines.join("\n")], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "bbs.csv";
  link.click();
  URL.revokeObjectURL(url);
}
