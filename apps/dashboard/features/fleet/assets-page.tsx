"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardBulkSelectBar,
  DashboardDataTable,
  DashboardExportMenu,
  DashboardModal,
  DashboardPagination,
  DashboardRowActionMenu,
  DashboardSearchInput,
  DashboardSelectField,
  DashboardTextField,
  DashboardToolbarButton,
  cn,
  personCase,
  sentenceCase,
  useConfirm,
  type DashboardDataTableColumn,
} from "@dark-horse-safety/ui";
import { fleetApi, type FleetAsset } from "@/lib/fleet-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { dueWords, formatYardDate } from "@/lib/yard-time";
import { openListTab, pushUrl, useDebouncedValue, useRememberListUrl, useUrlParams, useUrlReady, useUrlSearch, useUrlValue } from "@/lib/use-url-search";
import { FilterChip, FilterChoice, RecordSelect, useRecordData } from "@/features/records/record-list";
import { RecordEmpty, RecordLink } from "@/features/records/record-parts";
import { RecordTabs } from "@/features/records/record-tabs";
import { FigureRow, type Figure } from "@/features/records/figures";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { useCanManage } from "@/features/app-shell/managers-only";
import { HeadingBones, ListSkeleton, Skeleton, TabBones, TableBones, TileBones, ToolbarBones } from "@/features/loading/skeletons";
import { downloadCsv, everyPage, fleetBadgeTone } from "./fleet-ui";
import { MissingEquipment } from "./missing-equipment";
import { PROBLEMS, assetHref } from "./truck-tabs";

// The server filters, sorts and counts (`asset-list.ts` in the API); the address holds what is picked.
const FILTERS = { status: "", issue: "", type: "", truck: "", condition: "" };
const URL_DEFAULTS = { ...FILTERS, sort: "attention", page: "1", pageSize: "25" };
const SORTS = [
  { value: "attention", label: "Needs attention first" },
  { value: "name", label: "Name" },
  { value: "truck", label: "Truck" },
  { value: "inspected", label: "Longest since an inspection" },
  { value: "calibration", label: "Calibration due first" },
];

const quiet = "text-[#A1A1AA]";
const count = (n: number) => n.toLocaleString("en-US");
const titleOf = (row: FleetAsset) => sentenceCase(row.name || row.assetLabel);
const problemsOf = (row: FleetAsset) => PROBLEMS.filter(({ key }) => row.exceptions?.includes(key));
/** A truck or yard; a checked-out asset's place names who has it. */
const placeOf = (row: FleetAsset) => row.parentTruck ?? row.location ?? null;

/** The record that says so. A missing case is a tab of this page: the row's menu opens it. */
const proofOf = (row: FleetAsset, problem: string) =>
  problem.startsWith("CALIBRATION") && row.calibrationId ? `/fleet/calibration/${encodeURIComponent(row.calibrationId)}`
  : problem === "FAILED_INSPECTION" && row.inspectionId ? `/fleet/inspections/${row.inspectionId}`
  : problem === "OPEN_REPAIR" && row.repairId ? `/fleet/repair-requests/${row.repairId}`
  : null;

/** "Last seen Jun 2, 2026 by Ann Tester", or "Reported Jun 9, 2026, last seen by Ann Tester": where the search for it starts. */
function lastSeen(row: FleetAsset) {
  const day = sentenceCase(row.markedOn ?? "");
  const person = row.lastSeenBy ? personCase(row.lastSeenBy) : null;
  if (row.exceptions?.includes("MISSING")) return `Reported ${day}${person ? `, last seen by ${person}` : ""}`;
  return `Last seen ${day}${person ? ` by ${person}` : ""}`;
}

const download = (rows: FleetAsset[]) =>
  downloadCsv(
    "assets.csv",
    ["Asset", "Code", "Model", "Serial", "Type", "Truck", "Status", "Problems", "Can it go out?", "Condition", "Calibration due", "Last inspected", "Missing or last seen", "Last seen by"],
    rows.map((row) => [
      titleOf(row), row.assetCode, row.model, row.serial, sentenceCase(row.equipmentType), placeOf(row), sentenceCase(row.statusLabel), problemsOf(row).map(({ label }) => label).join("; "),
      row.checkoutLabel, sentenceCase(row.condition ?? ""), row.calibrationDueOn, row.lastInspectedOn, row.markedOn, row.lastSeenBy && personCase(row.lastSeenBy),
    ]),
  );

const COLUMNS: DashboardDataTableColumn<FleetAsset>[] = [
  {
    id: "asset",
    header: "Asset",
    className: "min-w-[190px]",
    wrap: true,
    cell: (row) => (
      <>
        {titleOf(row)}
        <span className={cn("block font-normal", quiet)}>{[row.assetCode, row.model && row.model.toUpperCase() !== row.name?.toUpperCase() ? row.model : "", row.serial && `Serial ${row.serial}`].filter(Boolean).join(" · ")}</span>
      </>
    ),
  },
  { id: "type", header: "Type", wrap: true, className: "min-w-[110px]", cell: (row) => (row.equipmentType ? sentenceCase(row.equipmentType) : <span className={quiet}>No type</span>) },
  { id: "truck", header: "Truck", cell: (row) => placeOf(row) ?? <span className={quiet}>No truck</span> },
  {
    id: "status",
    header: "Status and why",
    className: "min-w-[210px]",
    wrap: true,
    cell: (row) => (
      <>
        <DashboardBadge variant={fleetBadgeTone(row.statusTone)}>{sentenceCase(row.statusLabel)}</DashboardBadge>
        {/* The label above already says "Not confirmed"; its case opens from the row menu. */}
        {problemsOf(row).filter(({ key }) => key !== "UNCONFIRMED").map(({ key, label, tone }) => (
          <span key={key} className={cn("mt-1 block", tone === "error" ? "text-[#FF6467]" : "text-[#FFB900]")}>
            <RecordLink href={proofOf(row, key)}>{label}</RecordLink>
          </span>
        ))}
        {row.unaccountedId ? <span className={cn("block", quiet)}>{lastSeen(row)}</span> : null}
        {row.blockingDispatch ? <span className={cn("block", quiet)}>Can&apos;t go out</span> : null}
      </>
    ),
  },
  {
    id: "due",
    header: "Calibration due",
    className: "min-w-[130px]",
    wrap: true,
    cell: (row) =>
      row.calibrationDueOn ? (
        <>
          {formatYardDate(row.calibrationDueOn)}
          <span className={cn("block", dueWords(row.calibrationDueOn).endsWith("overdue") ? "text-[#FFB900]" : quiet)}>{dueWords(row.calibrationDueOn)}</span>
        </>
      ) : (
        <span className={quiet}>No date on file</span>
      ),
  },
  { id: "inspected", header: "Last inspected", cell: (row) => (row.lastInspectedOn ? formatYardDate(row.lastInspectedOn) : <span className={quiet}>Never</span>) },
];

const LIST_LOADING = <ListSkeleton what="assets" look="bare" tiles={4} filters={4} cols={COLUMNS.length + 2} />;

/** Fleet, Assets: every asset with what is wrong with it, and the items nobody could place. */
export function AssetsPage() {
  // The first render may still read the previous page's URL: wait for this page's tab and filters.
  return useUrlReady() ? <AssetTabs /> : (
    <Skeleton what="assets" look="records">
      <HeadingBones actions={1} />
      <TabBones count={2} />
      <TileBones kind="list" count={4} />
      <ToolbarBones filters={4} />
      <TableBones cols={COLUMNS.length + 2} />
    </Skeleton>
  );
}

function AssetTabs() {
  useRememberListUrl();
  const router = useRouter();
  const canManage = useCanManage();
  const tab = useUrlValue("tab");
  // The whole lists, whatever the filters under the tabs.
  const assets = useRecordData("assets", () => fleetApi.assetPage({ pageSize: 1 }));
  const cases = useRecordData("cases", () => fleetApi.listUnaccounted({ pageSize: 1 }));
  const recount = () => {
    cases.reload();
    assets.reload();
  };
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
          { id: "assets", label: "All assets", count: assets.data?.all, render: () => <AssetList onChanged={recount} /> },
          { id: "missing", label: "Missing or not confirmed", count: cases.data?.total, render: () => <MissingEquipment onChanged={recount} /> },
        ]}
      />
    </div>
  );
}

function AssetList({ onChanged }: { onChanged: () => void }) {
  const router = useRouter();
  // Asset writes are for admins and supervisors (the API refuses others too).
  const canManage = useCanManage();
  const [confirm, confirmDialog] = useConfirm();
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const [typed, setTyped] = useUrlSearch();
  const q = useDebouncedValue(typed.trim());
  const [selected, setSelected] = React.useState<string[]>([]);
  const [bulk, setBulk] = React.useState<"MOVE" | "OUT_OF_SERVICE" | null>(null);

  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 25;
  const asked = { q, status: url.status, issue: url.issue, type: url.type, truck: url.truck, condition: url.condition };
  const narrowed = Object.values(asked).some(Boolean);
  const sort = SORTS.some(({ value }) => value === url.sort) ? url.sort : URL_DEFAULTS.sort;
  const list = useRecordData(JSON.stringify([asked, sort, page, pageSize]), () => fleetApi.assetPage({ ...asked, sort, page, pageSize }));
  const refresh = () => {
    list.reload();
    onChanged();
  };
  /** Another filter starts at the first page. */
  const filter = (patch: Partial<typeof FILTERS>) => setUrl({ ...patch, page: "1" });
  const clear = () => {
    setTyped("");
    filter(FILTERS);
  };

  if (!list.data) {
    return (
      <OpsDetailStateGate loading={!list.error} skeleton={LIST_LOADING} error={list.error ?? undefined} onRetry={list.reload}>
        {null}
      </OpsDetailStateGate>
    );
  }
  const { items, total, all, choices } = list.data;
  const withIssue = (key: string) => choices.issue.find(({ value }) => value === key)?.n ?? 0;
  const everyAsset = () => everyPage((next) => fleetApi.assetPage({ ...asked, sort, page: next, pageSize: 100 }));

  const status = (value: string, look: Pick<Figure, "kind" | "label" | "about" | "tone">) => {
    const n = choices.status.find((choice) => choice.value === value)?.n ?? 0;
    const on = url.status === value;
    return n || on ? { ...look, value: count(n), on, onPick: () => filter({ status: on ? "" : value }) } : null;
  };
  // Each number is what the list shows once it is pressed, with the other filters as they are.
  const everyStatus = choices.status.reduce((sum, { n }) => sum + n, 0);
  const issues = [
    { key: "ANY", label: "Any problem" },
    { key: "BLOCKED", label: "Can't go out" },
    // Only the dashboards ask for this one.
    ...(url.issue === "UNUSABLE" ? [{ key: "UNUSABLE", label: "Out of service or failed" }] : []),
    ...PROBLEMS,
  ].filter(({ key }) => withIssue(key) || url.issue === key);

  async function createRepair(row: FleetAsset) {
    if (!(await confirm(`Open a repair request for ${row.assetCode} from its failed inspection?`, { confirmLabel: "Create repair" }))) return;
    try {
      // The inspection's findings become the issue (server default).
      const res = await fleetApi.createRepairFromInspection(row.inspectionId!, {});
      toastSuccess(res.data.message || `${res.data.code} opened`);
      refresh();
    } catch (err) {
      toastApiError(err);
    }
  }

  const actions: DashboardDataTableColumn<FleetAsset> = {
    id: "actions",
    header: "",
    cell: (row) => {
      const go = (id: string, label: string, to: string, destructive = false) => ({ id, label, destructive, onSelect: () => router.push(to) });
      const page = assetHref(row.assetCode);
      const code = encodeURIComponent(row.assetCode);
      const has = (problem: string) => row.exceptions?.includes(problem);
      return (
        <DashboardRowActionMenu
          items={[
            // What puts it right comes first.
            ...(canManage && has("UNCONFIRMED") ? [go("found", "Confirm where it is", `${page}?action=found`)] : []),
            ...(canManage && has("FAILED_INSPECTION") && row.inspectionId && !row.repairId
              ? [{ id: "failed", label: "Create repair from the failed inspection", onSelect: () => void createRepair(row) }]
              : []),
            ...(row.unaccountedId
              ? [{ id: "case", label: "Open its case", onSelect: () => pushUrl({ ...Object.fromEntries(Object.keys(URL_DEFAULTS).map((key) => [key, ""])), tab: "missing", q: row.assetCode }) }]
              : []),
            go("open", "Open asset", page),
            ...(canManage ? [go("edit", "Edit", `${page}/edit`), go("move", "Move", `${page}/move`)] : []),
            ...(canManage && (row.status === "READY" || row.status === "NEEDS_REVIEW") && !row.blockingDispatch ? [go("out", "Check out", `${page}?action=checkout`)] : []),
            ...(canManage
              ? [
                  go("cal", "Add calibration", `/fleet/calibration/new?asset=${code}`),
                  go("insp", "Add inspection", `/fleet/inspections/new?asset=${code}`),
                  go("repair", "Create repair request", `/fleet/repair-requests/new?asset=${code}`),
                ]
              : []),
            ...(canManage && row.status !== "OUT_OF_SERVICE" ? [go("oos", "Take out of service", `${page}?action=oos`, true)] : []),
            ...(canManage && !has("MISSING") ? [go("missing", "Report missing", `${page}?action=missing`, true)] : []),
          ]}
        />
      );
    },
  };

  return (
    <div className="space-y-4">
      <FigureRow
        figures={[
          {
            label: everyStatus === all ? "All assets" : "Assets found",
            value: count(everyStatus),
            note: everyStatus === all ? null : `Of all ${count(all)}`,
            on: !url.status,
            onPick: () => filter({ status: "" }),
          },
          status("READY", { kind: "done", label: "Ready", about: "No problem on record", tone: "good" }),
          status("NEEDS_REVIEW", { kind: "problem", label: "Needs review", about: "Something to look at", tone: "act" }),
          status("OUT_OF_SERVICE", { kind: "stopped", label: "Out of service", about: "Not to be used", tone: "bad" }),
          status("CHECKED_OUT", { kind: "person", label: "Checked out or missing", about: "With a person, or reported missing" }),
        ]}
      />
      {issues.length ? (
        <div role="group" aria-label="Problems" className="flex flex-wrap items-center gap-2">
          {issues.map(({ key, label }) => (
            <FilterChip key={key} on={url.issue === key} onClick={() => filter({ issue: url.issue === key ? "" : key })}>
              {label} ({count(withIssue(key))})
            </FilterChip>
          ))}
          <span className={cn("font-sans text-[13px] leading-5", quiet)}>An asset with two problems counts under both.</span>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput
          containerClassName="w-full flex-none sm:w-[280px]"
          aria-label="Search name, code, serial, model or truck"
          placeholder="Search name, code, serial, model or truck"
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
            if (page !== 1) setUrl({ page: "1" });
          }}
        />
        <FilterChoice label="Type" all="All types" value={url.type} choices={choices.type} words={(name) => (name === "NONE" ? "No type" : sentenceCase(name))} onChange={(type) => filter({ type })} />
        <FilterChoice label="Truck" all="Any truck" value={url.truck} choices={choices.truck} words={(name) => (name === "NONE" ? "No truck" : name)} onChange={(truck) => filter({ truck })} />
        <FilterChoice label="Condition" all="Any condition" value={url.condition} choices={choices.condition} words={(name) => (name === "NONE" ? "Not written down" : sentenceCase(name))} onChange={(condition) => filter({ condition })} />
        <RecordSelect label="Sort" value={sort} onChange={(next) => setUrl({ sort: next, page: "1" })} options={SORTS} />
        {narrowed ? <DashboardToolbarButton onClick={clear}>Clear all filters</DashboardToolbarButton> : null}
        <DashboardExportMenu items={[{ id: "csv", label: `Export these ${count(total)} assets (CSV)`, onSelect: () => void everyAsset().then(download, toastApiError) }]} />
      </div>

      {selected.length ? (
        <DashboardBulkSelectBar
          selectedCount={selected.length}
          actions={
            <>
              {canManage ? (
                <>
                  <DashboardToolbarButton onClick={() => setBulk("MOVE")}>Move</DashboardToolbarButton>
                  <DashboardToolbarButton onClick={() => setBulk("OUT_OF_SERVICE")}>Take out of service</DashboardToolbarButton>
                </>
              ) : null}
              <DashboardToolbarButton
                onClick={() => void everyPage((next) => fleetApi.assetPage({ page: next, pageSize: 100 })).then((rows) => download(rows.filter((row) => selected.includes(row.assetCode))), toastApiError)}
              >
                Export
              </DashboardToolbarButton>
              <DashboardToolbarButton onClick={() => setSelected([])}>Clear selection</DashboardToolbarButton>
            </>
          }
        />
      ) : null}

      {total && !items.length ? (
        <RecordEmpty title="Nothing on this page" action={{ label: "First page", onClick: () => setUrl({ page: "1" }) }} />
      ) : items.length ? (
        <>
          {/* Old rows stay readable but dimmed while the next page loads. */}
          <div aria-busy={list.busy} className={cn("transition-opacity", list.busy && "pointer-events-none opacity-50")}>
            <DashboardDataTable
              columns={[...COLUMNS, actions]}
              rows={items}
              getRowId={(row) => row.assetCode}
              selectable
              selectedIds={selected}
              onSelectedIdsChange={setSelected}
              onRowClick={(row) => router.push(assetHref(row.assetCode))}
              rowHref={(row) => assetHref(row.assetCode)}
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
      ) : narrowed ? (
        <RecordEmpty title="No asset matches" why={q ? `Nothing found for “${q}” with these filters.` : "No asset matches these filters together."} action={{ label: "Clear all filters", onClick: clear }} />
      ) : (
        <RecordEmpty title="No assets yet" action={canManage ? { label: "Add asset", href: "/fleet/assets/new" } : undefined} />
      )}

      {bulk ? (
        <BulkDialog
          action={bulk}
          codes={selected}
          onClose={() => setBulk(null)}
          onDone={() => {
            setBulk(null);
            setSelected([]);
            refresh();
          }}
        />
      ) : null}
      {confirmDialog}
    </div>
  );
}

/** Moves the chosen assets, or takes them out of service. Both keep the reason on each asset. */
function BulkDialog({ action, codes, onClose, onDone }: { action: "MOVE" | "OUT_OF_SERVICE"; codes: string[]; onClose: () => void; onDone: () => void }) {
  const moves = action === "MOVE";
  const places = useRecordData("places", fleetApi.trucksOverview);
  const [to, setTo] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const what = `${count(codes.length)} ${codes.length === 1 ? "asset" : "assets"}`;

  async function save() {
    setBusy(true);
    setError(null);
    try {
      toastSuccess(sentenceCase((await fleetApi.bulkAssets({ codes, action, to: to || undefined, reason: reason.trim() })).data.message));
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work");
      setBusy(false);
    }
  }

  return (
    <DashboardModal
      open
      onClose={onClose}
      title={moves ? `Move ${what}` : `Take ${what} out of service`}
      footer={
        <>
          <DashboardToolbarButton onClick={onClose}>Cancel</DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" disabled={busy || !reason.trim() || (moves && !to)} onClick={() => void save()}>
            {moves ? "Move" : "Take out of service"}
          </DashboardToolbarButton>
        </>
      }
    >
      <div className="space-y-4">
        {moves ? (
          <DashboardSelectField
            label="To which truck or yard?"
            value={to}
            loading={!places.data && !places.error}
            error={places.error}
            placeholder="Pick one"
            options={(places.data?.cards ?? []).map(({ name }) => ({ value: name, label: name }))}
            onChange={(event) => setTo(event.target.value)}
          />
        ) : (
          <p className="font-sans text-[13px] leading-5 text-[#A1A1AA]">They stop counting as ready and can&apos;t be checked out until somebody puts them back.</p>
        )}
        <DashboardTextField label="Why?" value={reason} maxLength={moves ? 80 : 400} onChange={(event) => setReason(event.target.value)} />
        {error ? <p role="alert" className="font-sans text-[13px] leading-5 text-[#FF6467]">{error}</p> : null}
      </div>
    </DashboardModal>
  );
}
