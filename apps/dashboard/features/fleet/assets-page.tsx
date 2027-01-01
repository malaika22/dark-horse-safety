"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardSelect,
  DashboardBadge,
  DashboardBulkSelectBar,
  DashboardDataTable,
  DashboardModal,
  DashboardRowActionMenu,
  DashboardSearchInput,
  DashboardToolbarButton,
  personCase,
  sentenceCase,
  useConfirm,
  type DashboardDataTableColumn,
} from "@dark-horse-safety/ui";
import { fleetApi, type FleetAsset } from "@/lib/fleet-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { FilterChip, useRecordData } from "@/features/records/record-list";
import { RecordTabs } from "@/features/records/record-tabs";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { useCanManage } from "@/features/app-shell/managers-only";
import { FigureRow, type Figure } from "@/features/records/figures";
import { downloadCsv, fleetBadgeTone } from "./fleet-ui";
import { AssetFiltersDrawer, EMPTY_ASSET_FILTERS } from "./asset-filters";
import { ANY_PROBLEM, assetFigures, matchesAsset, type AssetFilterState } from "./asset-list";
import { MissingEquipment } from "./missing-equipment";
import { PROBLEMS } from "./truck-tabs";
import { openListTab, pushUrl, useRememberListUrl, useUrlParams, useUrlReady, useUrlSearch, useUrlValue } from "@/lib/use-url-search";
import { HeadingBones, Skeleton, TabBones, TableBones, TileBones, ToolbarBones } from "@/features/loading/skeletons";

/** List state kept in the URL, so refresh and Back keep it. */
const LIST_DEFAULTS = {
  status: "",
  readinessBelow: "",
  issue: "",
  parent: "",
  location: "",
  type: "",
  group: "FLAT",
  sort: "LOW",
  page: "1",
  pageSize: "25",
};

const count = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, one: string) => `${count(n)} ${n === 1 ? one : `${one}s`}`;

function barColor(readiness: number) {
  if (readiness < 75) return "bg-[#E06A7A]";
  if (readiness < 90) return "bg-[#C9A227]";
  return "bg-[#3DDC97]";
}

const problemsOf = (row: FleetAsset) => PROBLEMS.filter(({ key }) => row.exceptions?.includes(key));
/** "Last seen Jun 2, 2026 by Ann Tester", or "Reported Jun 9, 2026, last seen by Ann Tester": where the search for it starts. */
function lastSeen(row: FleetAsset) {
  const day = sentenceCase(row.markedOn ?? "");
  const person = row.lastSeenBy ? personCase(row.lastSeenBy) : null;
  if (row.exceptions?.includes("MISSING")) return `Reported ${day}${person ? `, last seen by ${person}` : ""}`;
  return `Last seen ${day}${person ? ` by ${person}` : ""}`;
}

const download = (rows: FleetAsset[]) =>
  downloadCsv(
    "fleet-assets.csv",
    ["Asset", "Code", "Type", "Parent", "Location", "Readiness", "Calibration", "Repair", "Status", "Problems", "Can it go out?", "Value", "Missing or last seen", "Last seen by"],
    rows.map((row) => [
      row.assetLabel, row.assetCode, row.equipmentType, row.parentTruck, row.location, row.readiness, row.calibration, row.repair, row.statusLabel,
      problemsOf(row).map(({ label }) => label).join("; "), row.checkoutLabel, row.valueLabel, row.markedOn, row.lastSeenBy,
    ]),
  );

const AssetListBones = () => (
  <>
    <TileBones kind="list" count={5} />
    <ToolbarBones search={false} filters={6} />
    <ToolbarBones filters={5} />
    <TableBones cols={8} />
  </>
);

/** Fleet → Assets: every asset with what is wrong with it, and the items nobody could place. */
export function AssetsPage() {
  // The first render may still read the previous page's URL: wait for this page's tab and filters.
  return useUrlReady() ? <AssetTabs /> : (
    <Skeleton what="assets" look="records">
      <HeadingBones actions={1} />
      <TabBones count={2} />
      <AssetListBones />
    </Skeleton>
  );
}

function AssetTabs() {
  const router = useRouter();
  const canManage = useCanManage();
  const tab = useUrlValue("tab");
  // The whole lists, whatever the filters under the tabs.
  const assets = useRecordData("assets", fleetApi.listAssets);
  const cases = useRecordData("cases", () => fleetApi.listUnaccounted({ pageSize: 1 }));
  return (
    <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <h1 className="font-sans text-[18px] font-[590] text-[#E4E4E7] md:text-[22px]">Assets</h1>
        {canManage ? <DashboardToolbarButton variant="primary" onClick={() => router.push("/fleet/assets/new")}>Add asset</DashboardToolbarButton> : null}
      </div>
      <RecordTabs
        label="Assets"
        value={tab}
        onChange={openListTab}
        tabs={[
          {
            id: "assets",
            label: "All assets",
            count: assets.data?.items.length,
            render: () => (
              <OpsDetailStateGate loading={!assets.data && !assets.error} skeleton={<Skeleton what="assets"><AssetListBones /></Skeleton>} error={assets.error ?? undefined} onRetry={assets.reload}>
                {assets.data ? <AssetList items={assets.data.items} load={assets.reload} /> : null}
              </OpsDetailStateGate>
            ),
          },
          {
            id: "missing",
            label: "Missing or not confirmed",
            count: cases.data?.total,
            render: () => (
              <MissingEquipment
                onChanged={() => {
                  cases.reload();
                  assets.reload();
                }}
              />
            ),
          },
        ]}
      />
    </div>
  );
}

function AssetList({ items, load }: { items: FleetAsset[]; load: () => void }) {
  const router = useRouter();
  const [q, setQ] = useUrlSearch();
  const [params, setParams] = useUrlParams(LIST_DEFAULTS);
  useRememberListUrl();
  // Asset writes are admins and supervisors only (the API refuses others too).
  const canManage = useCanManage();
  const [confirm, confirmDialog] = useConfirm();
  const { status, group, sort } = params;
  const page = Number(params.page) || 1;
  const pageSize = Number(params.pageSize) || 25;
  const filters: AssetFilterState = {
    readinessBelow: params.readinessBelow,
    issue: params.issue,
    parent: params.parent,
    location: params.location,
    type: params.type,
  };
  const setPage = (next: number) => setParams({ page: String(next) });
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [bulk, setBulk] = React.useState<"MOVE" | "ASSIGN" | null>(null);
  const [destination, setDestination] = React.useState("");
  const [places, setPlaces] = React.useState<Array<{ id: string; name: string; kind: string }>>([]);

  const view = { ...filters, status, q };
  const figures = assetFigures(items, view);
  const filtered = items
    .filter((row) => matchesAsset(row, view))
    .sort((a, b) => {
      const left = a.readiness ?? (sort === "LOW" ? -1 : 101);
      const right = b.readiness ?? (sort === "LOW" ? -1 : 101);
      // Asset code breaks ties, so paging never repeats or skips rows.
      return (sort === "LOW" ? left - right : right - left) || a.assetCode.localeCompare(b.assetCode);
    });

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pages);
  const slice = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);
  const activeFilters = Object.values(filters).filter(Boolean).length;
  const narrowed = Boolean(activeFilters || q.trim());
  const clear = () => {
    setQ("");
    setParams({ ...EMPTY_ASSET_FILTERS, status: "", page: "1" });
  };
  // No asset sits at a yard or shop today; the column shows only once one does.
  const hasLocations = items.some((row) => row.location);
  // The client gave no replacement values either.
  const hasValues = items.some((row) => row.valueLabel);

  async function createRepair(row: FleetAsset) {
    const ok = await confirm(`Open a repair request for ${row.assetCode} from its failed inspection?`, { confirmLabel: "Create repair" });
    if (!ok) return;
    try {
      // The inspection's findings become the issue (server default).
      const res = await fleetApi.createRepairFromInspection(row.inspectionId!, {});
      toastSuccess(res.data.message || `${res.data.code} opened`);
      load();
    } catch (err) {
      toastApiError(err);
    }
  }

  const columns: DashboardDataTableColumn<FleetAsset>[] = [
      {
        id: "asset",
        header: "Asset and type",
        className: "min-w-[180px] max-w-[250px]",
        cell: (row) => (
          <div className="min-w-0">
            <div className="truncate text-[#E4E4E7]" title={sentenceCase(row.assetLabel)}>{sentenceCase(row.assetLabel)}</div>
            <div className="truncate text-[12px] text-[#A1A1AA]">
              <span className="text-[#E4E4E7] underline underline-offset-2">{row.assetCode}</span>
              {row.equipmentType ? ` · ${sentenceCase(row.equipmentType)}` : ""}
            </div>
          </div>
        ),
      },
      { id: "truck", header: "Parent truck", className: "min-w-[90px] max-w-[110px]", cell: (row) => <span className="block truncate" title={row.parentTruck ?? undefined}>{row.parentTruck ?? "—"}</span> },
      ...(hasLocations
        ? [{ id: "location", header: "Location", className: "min-w-[90px] max-w-[130px]", cell: (row: FleetAsset) => <span className="block truncate" title={row.location ?? undefined}>{row.location ?? "—"}</span> }]
        : []),
      {
        id: "readiness",
        header: "Readiness",
        className: "min-w-[90px]",
        cell: (row) =>
          row.readiness == null ? (
            <span className="text-[12px] text-[#A1A1AA]" title="Not part of its truck's score while nobody knows where it is">Not scored</span>
          ) : (
            <div className="flex flex-col gap-1">
              <span className="text-[#E4E4E7]">{row.readiness}%</span>
              <span className="h-1 w-16 overflow-hidden rounded-full bg-[#18181B]">
                <span className={`block h-full ${barColor(row.readiness)}`} style={{ width: `${row.readiness}%` }} />
              </span>
            </div>
          ),
      },
      {
        id: "cal",
        header: "Calibration",
        cell: (row) => <DashboardBadge variant={fleetBadgeTone(row.calibrationTone || "neutral")}>{sentenceCase(row.calibration)}</DashboardBadge>,
      },
      {
        id: "status",
        header: "Status",
        cell: (row) => <DashboardBadge variant={fleetBadgeTone(row.statusTone)}>{sentenceCase(row.statusLabel)}</DashboardBadge>,
      },
      {
        id: "problems",
        header: "Problem",
        className: "min-w-[190px]",
        wrap: true,
        cell: (row) => (
          <>
            {problemsOf(row).map(({ key, label, tone }) => (
              <span key={key} className={`block ${tone === "error" ? "text-[#FF6467]" : "text-[#FFB900]"}`}>{label}</span>
            ))}
            {row.unaccountedId ? <span className="block text-[12px] text-[#A1A1AA]">{lastSeen(row)}</span> : null}
          </>
        ),
      },
      ...(hasValues ? [{ id: "value", header: "Replacement value", cell: (row: FleetAsset) => row.valueLabel ?? "Not set" }] : []),
      { id: "out", header: "Can it go out?", className: "min-w-[150px]", wrap: true, cell: (row) => <span className="block">{row.checkoutLabel}</span> },
      {
        id: "actions",
        header: "",
        cell: (row) => (
          <DashboardRowActionMenu
            items={[
              // What puts it right comes first.
              ...(canManage && row.exceptions?.includes("UNCONFIRMED")
                ? [{ id: "found", label: "Confirm location", onSelect: () => router.push(`/fleet/assets/${encodeURIComponent(row.assetCode)}?action=found`) }]
                : []),
              ...(canManage && row.exceptions?.includes("FAILED_INSPECTION") && row.inspectionId && !row.repairId
                ? [{ id: "failed", label: "Create repair from the failed inspection", onSelect: () => void createRepair(row) }]
                : []),
              ...(row.unaccountedId
                ? [{ id: "case", label: "Open its case", onSelect: () => pushUrl({ ...Object.fromEntries(Object.keys(LIST_DEFAULTS).map((key) => [key, ""])), tab: "missing", q: row.assetCode }) }]
                : []),
              { id: "open", label: "Open asset", onSelect: () => router.push(`/fleet/assets/${encodeURIComponent(row.assetCode)}`) },
              ...(canManage
                ? [
                    { id: "edit", label: "Edit", onSelect: () => router.push(`/fleet/assets/${encodeURIComponent(row.assetCode)}/edit`) },
                    { id: "move", label: "Move", onSelect: () => router.push(`/fleet/assets/${encodeURIComponent(row.assetCode)}/move`) },
                  ]
                : []),
              ...(canManage && (row.status === "READY" || row.status === "NEEDS_REVIEW")
                ? [{ id: "out", label: "Check out", onSelect: () => router.push(`/fleet/assets/${encodeURIComponent(row.assetCode)}?action=checkout`) }]
                : []),
              ...(canManage
                ? [
                    { id: "cal", label: "Add calibration", onSelect: () => router.push(`/fleet/calibration/new?asset=${encodeURIComponent(row.assetCode)}`) },
                    { id: "insp", label: "Add inspection", onSelect: () => router.push(`/fleet/inspections/new?asset=${encodeURIComponent(row.assetCode)}`) },
                    { id: "repair", label: "Create repair request", onSelect: () => router.push(`/fleet/repair-requests/new?asset=${encodeURIComponent(row.assetCode)}`) },
                    { id: "missing", label: "Mark missing", destructive: true, onSelect: () => router.push(`/fleet/assets/${encodeURIComponent(row.assetCode)}?action=missing`) },
                  ]
                : []),
            ]}
          />
        ),
      },
  ];

  async function openBulk(action: "MOVE" | "ASSIGN") {
    setBulk(action);
    setDestination("");
    if (places.length) return;
    try {
      const res = await fleetApi.trucksOverview();
      setPlaces(res.data.cards.map((card) => ({ id: card.id, name: card.name, kind: card.kind })));
    } catch (err) {
      toastApiError(err);
    }
  }

  async function applyBulk() {
    if (!bulk || !destination) return;
    try {
      const res = await fleetApi.bulkAssets({ codes: selectedIds, action: bulk, to: destination });
      toastSuccess(res.data.message);
      setSelectedIds([]);
      setBulk(null);
      load();
    } catch (err) {
      toastApiError(err);
    }
  }

  async function markOut() {
    const ok = await confirm(`Mark ${selectedIds.length} asset${selectedIds.length === 1 ? "" : "s"} out of service? They stop counting as ready.`, {
      confirmLabel: "Mark out of service",
      destructive: true,
    });
    if (!ok) return;
    try {
      const res = await fleetApi.bulkAssets({ codes: selectedIds, action: "OUT_OF_SERVICE" });
      toastSuccess(res.data.message);
      setSelectedIds([]);
      load();
    } catch (err) {
      toastApiError(err);
    }
  }

  const groups = new Map<string, FleetAsset[]>();
  if (group === "TRUCK") {
    for (const row of filtered) {
      const key = row.parentTruck ?? (row.status === "CHECKED_OUT" ? "CHECKED OUT" : "NO TRUCK");
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
  }
  // Trucks in order; NO TRUCK and CHECKED OUT last.
  const groupRank = (name: string) => (name === "NO TRUCK" ? 2 : name === "CHECKED OUT" ? 1 : 0);
  const groupList = [...groups.entries()].sort(([a], [b]) => groupRank(a) - groupRank(b) || a.localeCompare(b));

  const statusFigure = (key: string, look: Pick<Figure, "kind" | "label" | "about" | "tone">) => ({
    ...look,
    value: count(figures.status(key)),
    on: status === key,
    onPick: () => setParams({ status: status === key ? "" : key, page: "1" }),
  });
  const pickIssue = (issue: string) => setParams({ issue: params.issue === issue ? "" : issue, page: "1" });
  const chips = [
    { key: ANY_PROBLEM, label: "Any problem" },
    // Only the dashboards and the filter panel ask for this one.
    ...(params.issue === "UNUSABLE" ? [{ key: "UNUSABLE", label: "Out of service or failed" }] : []),
    ...PROBLEMS,
  ];

  return (
    <div className="space-y-4">
      <FigureRow
        figures={[
          {
            label: narrowed ? "Assets found" : "All assets",
            value: count(figures.total),
            note: narrowed ? `Of all ${count(items.length)}` : null,
            on: !status,
            onPick: () => setParams({ status: "", page: "1" }),
          },
          statusFigure("READY", { kind: "done", label: "Ready", about: "No problem on record", tone: "good" }),
          statusFigure("NEEDS_REVIEW", { kind: "problem", label: "Needs review", about: "Something to look at", tone: "act" }),
          statusFigure("OUT_OF_SERVICE", { kind: "stopped", label: "Out of service", about: "Not to be used", tone: "bad" }),
          statusFigure("CHECKED_OUT", { kind: "person", label: "Checked out or missing", about: "With a person, or reported missing" }),
        ]}
      />
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          {chips.map(({ key, label }) => (
            <FilterChip key={key} on={params.issue === key} onClick={() => pickIssue(key)}>
              {label} ({count(figures.issue(key))})
            </FilterChip>
          ))}
        </div>
        {figures.problems ? (
          <p className="font-sans text-[13px] leading-5 text-[#A1A1AA]">
            {narrowed ? "Any problem: " : null}
            {plural(figures.issue(ANY_PROBLEM), "asset")} with {plural(figures.problems, "problem")}
            {figures.trucks ? (
              <>
                {", on "}
                <button type="button" className="text-[#E4E4E7] underline underline-offset-2" onClick={() => setParams({ issue: ANY_PROBLEM, group: "TRUCK", page: "1" })}>
                  {plural(figures.trucks, "truck")}
                </button>
              </>
            ) : null}
            . An asset with two problems counts under both.
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput value={q} onChange={(event) => { setQ(event.target.value); setPage(1); }} placeholder="Asset ID, serial, model, truck, location" containerClassName="min-w-[240px] flex-1" />
        <DashboardToolbarButton onClick={() => setFiltersOpen(true)}>Filter{activeFilters ? ` · ${activeFilters}` : ""}</DashboardToolbarButton>
        <DashboardToolbarButton variant={group === "FLAT" ? "primary" : "glass"} onClick={() => setParams({ group: "FLAT" })}>Flat</DashboardToolbarButton>
        <DashboardToolbarButton variant={group === "TRUCK" ? "primary" : "glass"} onClick={() => setParams({ group: "TRUCK" })}>By truck</DashboardToolbarButton>
        <DashboardToolbarButton onClick={() => setParams({ sort: sort === "LOW" ? "HIGH" : "LOW", page: "1" })}>
          Sort: readiness {sort === "LOW" ? "lowest first" : "highest first"}
        </DashboardToolbarButton>
        {narrowed || status ? <DashboardToolbarButton onClick={clear}>Clear filters</DashboardToolbarButton> : null}
        <DashboardToolbarButton onClick={() => download(filtered)}>Export</DashboardToolbarButton>
      </div>
      {selectedIds.length > 0 ? (
        <DashboardBulkSelectBar
          selectedCount={selectedIds.length}
          actions={
            <>
              <DashboardToolbarButton onClick={() => download(items.filter((row) => selectedIds.includes(row.assetCode)))}>Export</DashboardToolbarButton>
              {canManage ? (
                <>
                  <DashboardToolbarButton onClick={() => void openBulk("ASSIGN")}>Assign to truck</DashboardToolbarButton>
                  <DashboardToolbarButton onClick={() => void markOut()}>Mark out of service</DashboardToolbarButton>
                  <DashboardToolbarButton onClick={() => void openBulk("MOVE")}>Move to location</DashboardToolbarButton>
                </>
              ) : null}
            </>
          }
        />
      ) : null}
      {group === "FLAT" ? (
        <DashboardDataTable columns={columns} rows={slice} getRowId={(row) => row.assetCode} emptyMessage={params.issue === "LOW_STOCK" && !figures.issue("LOW_STOCK") ? "No stock item on file is below its minimum." : "No assets match these filters."} selectable selectedIds={selectedIds} onSelectedIdsChange={setSelectedIds} onRowClick={(row) => router.push(`/fleet/assets/${encodeURIComponent(row.assetCode)}`)} rowHref={(row) => `/fleet/assets/${encodeURIComponent(row.assetCode)}`} />
      ) : (
        <div className="space-y-4">
          {groupList.map(([name, rows]) => (
            <section key={name} className="overflow-hidden rounded-lg border-[0.5px] border-[#27272A]">
              <div className="bg-[#18181B] px-4 py-2 font-sans text-[12px] uppercase tracking-[0.08em] text-[#C8C8C8]">
                {name} · {rows.length}
              </div>
              <DashboardDataTable columns={columns} rows={rows} getRowId={(row) => row.assetCode} embedded emptyMessage="No assets" selectable selectedIds={selectedIds} onSelectedIdsChange={setSelectedIds} onRowClick={(row) => router.push(`/fleet/assets/${encodeURIComponent(row.assetCode)}`)} rowHref={(row) => `/fleet/assets/${encodeURIComponent(row.assetCode)}`} />
            </section>
          ))}
          {groups.size === 0 ? <p className="font-sans text-[13px] text-[#A1A1AA]">No assets match these filters.</p> : null}
        </div>
      )}
      {group === "FLAT" ? (
      <div className="flex flex-wrap items-center justify-between gap-3 font-sans text-[12px] uppercase text-[#A1A1AA]">
        <span>
          Showing {filtered.length === 0 ? 0 : (safePage - 1) * pageSize + 1}-{Math.min(safePage * pageSize, filtered.length)} of {filtered.length}
        </span>
        <div className="flex items-center gap-2">
          <label>
            Page size
            <DashboardSelect
              value={pageSize}
              onChange={(event) => setParams({ pageSize: event.target.value, page: "1" })}
              className="ml-2 rounded border-[0.5px] border-[#27272A] bg-[#18181B] px-2 py-1 text-[#E4E4E7]"
            >
              {[10, 25, 50].map((size) => (
                <option key={size} value={size}>{size}</option>
              ))}
            </DashboardSelect>
          </label>
          <button type="button" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)} className="rounded border-[0.5px] border-[#27272A] px-2 py-1 disabled:opacity-40">Prev</button>
          <span>{safePage} / {pages}</span>
          <button type="button" disabled={safePage >= pages} onClick={() => setPage(safePage + 1)} className="rounded border-[0.5px] border-[#27272A] px-2 py-1 disabled:opacity-40">Next</button>
        </div>
      </div>
      ) : (
        <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">{filtered.length} assets in {groups.size} groups</p>
      )}
      <DashboardModal
        open={Boolean(bulk)}
        onClose={() => setBulk(null)}
        title={bulk === "ASSIGN" ? "Assign to truck" : "Move to location"}
        footer={
          <button type="button" disabled={!destination} onClick={() => void applyBulk()} className="rounded-lg bg-[#E4E4E7] px-4 py-2 font-sans text-[12px] uppercase text-[#09090B] disabled:opacity-40">
            Apply
          </button>
        }
      >
        <DashboardSelect value={destination} onChange={(event) => setDestination(event.target.value)} className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[13px] uppercase text-[#E4E4E7]">
          <option value="">Select</option>
          {places.filter((place) => (bulk === "ASSIGN" ? place.kind === "TRUCK" : place.kind === "LOCATION")).map((place) => (
            <option key={place.id} value={place.name}>{place.name}</option>
          ))}
        </DashboardSelect>
      </DashboardModal>
      <AssetFiltersDrawer
        open={filtersOpen}
        value={filters}
        parents={[...new Set(items.map((row) => row.parentTruck).filter((name): name is string => Boolean(name)))].sort()}
        locations={[...new Set(items.map((row) => row.location).filter((name): name is string => Boolean(name)))].sort()}
        types={[...new Set(items.map((row) => row.equipmentType).filter(Boolean))].sort()}
        onClose={() => setFiltersOpen(false)}
        onApply={(next) => { setParams({ ...next, page: "1" }); setFiltersOpen(false); }}
      />
      {confirmDialog}
    </div>
  );
}
