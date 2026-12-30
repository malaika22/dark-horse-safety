"use client";

import * as React from "react";
import Link from "next/link";
import { DashboardSelect, cn, DashboardDataTable, DashboardMenuPopover, DashboardRowActionMenu, DashboardTablePrimaryCell, Dialog, DialogContent, SheetContent, type DashboardBadgeVariant, type DashboardDataTableColumn, type DashboardMenuItem, StatIcon, type StatIconName } from "@dark-horse-safety/ui";
import { toastApiError, toastSuccess } from "@/lib/toast";
import {
  settingsApi,
  type DeviceHistory,
  type FieldDevice,
  type MobileSyncPage,
} from "@/lib/settings-api";
import { AdminOnlyNote, fieldClass, SettingsPanel, SettingsStatusBadge, useIsAdmin } from "./settings-frame";
import { useRouter } from "next/navigation";
import { useUrlSearch } from "@/lib/use-url-search";

const STATUS_OPTIONS = [
  { value: "ALL", label: "All" },
  { value: "UP_TO_DATE", label: "Up to date" },
  { value: "SYNCING", label: "Syncing" },
  { value: "QUEUED", label: "Queued" },
  { value: "ITEM_FAILED", label: "Item failed" },
  // OFFLINE rows show "SIGNED OUT", "NO SYNC 24H" or "OFFLINE" in the Status column.
  { value: "OFFLINE", label: "Offline / signed out / no sync 24h" },
];

const SORTS = [
  { value: "ATTENTION", label: "Status (needs attention first)" },
  { value: "LAST_SYNC", label: "Last sync" },
  { value: "TECHNICIAN", label: "Technician" },
  { value: "DEVICE_ID", label: "Device ID" },
];

function deviceVariant(status: string): DashboardBadgeVariant {
  if (status === "UP_TO_DATE" || status === "SYNCED") return "success";
  if (status === "ITEM_FAILED" || status === "FAILED") return "error";
  if (status === "SYNCING") return "info";
  if (status === "OFFLINE") return "offline";
  return "warning";
}

const emptyFilters = { status: "ALL", crew: "ALL", version: "ALL" };

/** The Mobile sync tab of Integrations: every phone and tablet with the field app, its queue and its errors. */
export function MobileSync() {
  const isAdmin = useIsAdmin();
  const [query, setQuery] = useUrlSearch();
  const [filters, setFilters] = React.useState(emptyFilters);
  const [draft, setDraft] = React.useState(emptyFilters);
  const [sort, setSort] = React.useState("ATTENTION");
  const [page, setPage] = React.useState(1);
  const [data, setData] = React.useState<MobileSyncPage | null>(null);
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [banner, setBanner] = React.useState(true);
  const [sortOpen, setSortOpen] = React.useState(false);
  const sortRef = React.useRef<HTMLButtonElement>(null);
  const [filterOpen, setFilterOpen] = React.useState(false);
  const [selected, setSelected] = React.useState<Record<string, FieldDevice>>({});
  const [contact, setContact] = React.useState<FieldDevice | null>(null);
  const [resetting, setResetting] = React.useState<FieldDevice | null>(null);
  const [reason, setReason] = React.useState("");
  const [forcing, setForcing] = React.useState<FieldDevice | null>(null);
  const [history, setHistory] = React.useState<DeviceHistory | null>(null);

  const load = React.useCallback((nextPage = page) => {
    void settingsApi
      .mobileSync({
        q: query || undefined,
        status: filters.status === "ALL" ? undefined : filters.status,
        crew: filters.crew === "ALL" ? undefined : filters.crew,
        version: filters.version === "ALL" ? undefined : filters.version,
        page: String(nextPage),
        sort,
      })
      .then((res) => {
        setData(res.data);
        const open = new URLSearchParams(window.location.search).get("open");
        setOpenId((current) => open ?? current ?? res.data.items.find((item) => item.queueItems.length > 0)?.id ?? null);
      })
      .catch(toastApiError);
  }, [filters.crew, filters.status, filters.version, page, query, sort]);

  React.useEffect(() => {
    load(page);
  }, [load, page]);

  function refresh(message?: string) {
    if (message) toastSuccess(message);
    load(page);
  }

  const summary = data?.summary;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const from = data && data.total ? (data.page - 1) * data.pageSize + 1 : 0;
  const to = data ? Math.min(data.page * data.pageSize, data.total) : 0;
  const selectedRows = Object.values(selected);
  const filtersOn = filters.status !== "ALL" || filters.crew !== "ALL" || filters.version !== "ALL";
  const allClear = summary ? summary.attention === 0 && summary.failed === 0 && summary.queued === 0 : false;
  const openRow = data?.items.find((row) => row.id === openId) ?? null;

  function changeSelection(ids: string[]) {
    setSelected((current) => {
      const next: Record<string, FieldDevice> = {};
      for (const id of ids) {
        const row = data?.items.find((item) => item.id === id) ?? current[id];
        if (row) next[id] = row;
      }
      return next;
    });
  }

  async function exportRows(rows: FieldDevice[]) {
    const header = "Technician,Truck,Status,Failed,Queued,Last sync,App version,Device ID";
    const lines = rows.map((row) =>
      [row.technician, row.truck, row.statusLabel, row.failed, row.queued, row.lastSyncLabel, row.appVersion, row.deviceId].join(","),
    );
    const blob = new Blob([[header, ...lines].join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "mobile-device-sync.csv";
    link.click();
    URL.revokeObjectURL(url);
  }

  async function exportAll() {
    try {
      const res = await settingsApi.mobileSync({
        q: query || undefined,
        status: filters.status === "ALL" ? undefined : filters.status,
        crew: filters.crew === "ALL" ? undefined : filters.crew,
        version: filters.version === "ALL" ? undefined : filters.version,
        page: "1",
        sort,
        pageSize: "100",
      });
      await exportRows(res.data.items);
    } catch (error) {
      toastApiError(error);
    }
  }

  function askForce(row: FieldDevice) {
    if (row.status === "OFFLINE") {
      setForcing(row);
      return;
    }
    void settingsApi.forceSyncDevice(row.id).then((res) => {
      toastSuccess(`Sync started · ${res.data.technician} · ${res.data.deviceId}. Online devices sync right away.`);
      load(page);
    }).catch(toastApiError);
  }

  async function confirmForce() {
    if (!forcing) return;
    try {
      const res = await settingsApi.forceSyncDevice(forcing.id);
      toastSuccess(
        res.data.deferred
          ? `Force sync queued for ${res.data.technician}. Items upload when the device reconnects.`
          : `Sync started · ${res.data.technician} · ${res.data.deviceId}`,
      );
      setForcing(null);
      load(page);
    } catch (error) {
      toastApiError(error);
    }
  }

  async function confirmReset() {
    if (!resetting || !reason) return;
    try {
      await settingsApi.resetDevice(resetting.id, reason);
      toastSuccess(`${resetting.deviceId} reset · ${reason}`);
      setResetting(null);
      setReason("");
      load(page);
    } catch (error) {
      toastApiError(error);
    }
  }

  async function openHistory(row: FieldDevice) {
    try {
      const res = await settingsApi.deviceHistory(row.id);
      setHistory(res.data);
    } catch (error) {
      toastApiError(error);
    }
  }

  return (
    <div className="space-y-5">
      <AdminOnlyNote />
      {banner && summary && !allClear ? (
        <div className="flex items-start justify-between gap-3 rounded-lg border-[0.5px] border-[#6B5420] bg-[#2A2416] px-4 py-3">
          <div>
            <p className="font-sans text-[13px] font-[590] uppercase text-[#CAC897]">Live · {summary.attention} devices need attention</p>
            <p className="mt-1 font-sans text-[12px] uppercase tracking-[0.04em] text-[#C8B48A]">
              Only live data pipeline into the product
              {summary.offline ? ` · ${summary.offline} device offline > 6h` : ""}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {isAdmin ? (
              <button
                type="button"
                onClick={() => void settingsApi.forceSyncAll().then((res) => {
                  setData(res.data);
                  const held = res.data.deferred.length ? ` ${res.data.deferred.length} offline device${res.data.deferred.length === 1 ? "" : "s"} will sync on reconnect.` : "";
                  toastSuccess(`Sync requested.${held}`);
                }).catch(toastApiError)}
                className="rounded-lg border-[0.5px] border-[#27272A] px-3 py-2 text-[12px] font-[590] uppercase text-[#E4E4E7]"
              >
                Force sync all →
              </button>
            ) : null}
            <button type="button" onClick={() => setBanner(false)} className="px-2 text-[#E4E4E7]" aria-label="Dismiss">×</button>
          </div>
        </div>
      ) : null}

      {banner && summary && summary.devices > 0 && allClear ? (
        <div className="flex items-start justify-between gap-3 rounded-lg border-[0.5px] border-[#032E15] bg-[#102318] px-4 py-3">
          <div>
            <p className="font-sans text-[13px] font-[590] uppercase text-[#05DF72]">All devices synced · last sync just now</p>
            <p className="mt-1 font-sans text-[12px] uppercase tracking-[0.04em] text-[#05DF72]/80">
              {summary.upToDate} of {summary.devices} devices up to date · nothing queued
            </p>
          </div>
          <button type="button" onClick={() => setBanner(false)} className="px-2 text-[#05DF72]" aria-label="Dismiss">×</button>
        </div>
      ) : null}

      {summary ? (
        <div className="grid gap-3 sm:grid-cols-5">
          <Stat value={summary.devices} label="Registered field devices" tone="bg-[#18181B]" caption="Devices" icon="document" />
          <Stat value={summary.upToDate} label="Nothing pending" tone="bg-[#032E15]" caption="Up to date" icon="time" />
          <Stat value={summary.queued} label="Items waiting to upload" tone="bg-[#352E1B]" caption="Queued" icon="lightning" />
          <Stat value={summary.failed} label="Items need action" tone="bg-[#4C1D24]" caption="Failed" icon="document" />
          <Stat value={summary.offline} label={summary.offlineName || "Offline > 6h"} tone="bg-[#4C1D24]" caption="Offline > 6h" icon="document" />
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <input
          value={query}
          onChange={(event) => { setPage(1); setQuery(event.target.value); }}
          placeholder="Search technician, device or truck"
          className={`${fieldClass} max-w-sm`}
        />
        <button
          type="button"
          onClick={() => { setDraft(filters); setFilterOpen(true); }}
          className="rounded-lg border-[0.5px] border-[#27272A] px-3 py-2 text-[12px] font-[590] uppercase text-[#E4E4E7]"
        >
          Filter {filtersOn ? "✓" : ""}
        </button>
        <div className="relative ml-auto">
          <button ref={sortRef} type="button" onClick={() => setSortOpen((open) => !open)} className="rounded-lg border-[0.5px] border-[#27272A] px-3 py-2 text-[12px] font-[590] uppercase text-[#E4E4E7]">
            Sort: {SORTS.find((item) => item.value === sort)?.label}
          </button>
          <DashboardMenuPopover open={sortOpen} onClose={() => setSortOpen(false)} anchorRef={sortRef} items={[]} className="w-64 rounded-lg bg-[#18181B] px-0 py-1">
              {SORTS.map((item) => (
                <button role="menuitem"
                  key={item.value}
                  type="button"
                  onClick={() => { setSort(item.value); setSortOpen(false); }}
                  className="flex w-full items-center justify-between px-3 py-2 text-left font-sans text-[12px] uppercase text-[#E4E4E7] hover:bg-[#27272A]"
                >
                  {item.label}
                  {sort === item.value ? <span>✓</span> : null}
                </button>
              ))}
          </DashboardMenuPopover>
        </div>
        <button type="button" onClick={() => void exportAll()} className="rounded-lg border-[0.5px] border-[#27272A] px-3 py-2 text-[12px] font-[590] uppercase text-[#E4E4E7]">
          Export
        </button>
      </div>

      {selectedRows.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 py-3">
          <p className="font-sans text-[12px] uppercase text-[#E4E4E7]">
            {selectedRows.length} device{selectedRows.length === 1 ? "" : "s"} selected · {selectedRows.map((row) => row.technician).join(", ")}
          </p>
          <div className="flex gap-2">
            {isAdmin ? (
              <button
                type="button"
                onClick={() => void settingsApi.contactTechnicians(selectedRows.map((row) => row.id)).then((res) => toastSuccess(res.data.message)).catch(toastApiError)}
                className="inline-flex h-10 items-center rounded-lg border-[0.5px] border-[#27272A] px-3 text-[12px] uppercase text-[#E4E4E7]"
              >
                Contact all
              </button>
            ) : null}
            <button type="button" onClick={() => void exportRows(selectedRows)} className="inline-flex h-10 items-center rounded-lg border-[0.5px] border-[#27272A] px-3 text-[12px] uppercase text-[#E4E4E7]">
              Export selected
            </button>
            {isAdmin ? (
              <button
                type="button"
                onClick={() => void settingsApi.forceSyncAll(selectedRows.map((row) => row.id)).then((res) => {
                  setData(res.data);
                  setSelected({});
                  toastSuccess(res.data.deferred.length ? "Offline devices will sync when they reconnect" : "Sync started for the selected devices");
                }).catch(toastApiError)}
                className="rounded-lg bg-white px-3 py-2 text-[12px] font-[590] uppercase text-black"
              >
                Force sync all
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      <SettingsPanel>
        <DashboardDataTable
          embedded
          packed
          selectable
          selectedIds={Object.keys(selected)}
          onSelectedIdsChange={changeSelection}
          columns={deviceColumns({
            latest: data?.latestVersion ?? "",
            onViewQueue: (row) => setOpenId(row.id),
            onHistory: (row) => void openHistory(row),
            onForce: askForce,
            onReset: (row) => { setReason(""); setResetting(row); },
            onContact: setContact,
          })}
          rows={data?.items ?? []}
          getRowId={(row) => row.id}
          onRowClick={(row) => setOpenId((current) => current === row.id ? null : row.id)}
          emptyMessage={summary?.devices === 0 ? "No device yet. When a technician signs in to the field app, their phone or tablet shows here with its status, queue, errors and last sync." : "No devices match these filters."}
        />
        {openRow ? <DeviceQueue row={openRow} /> : null}
        <p className="px-4 py-3 font-sans text-[12px] uppercase tracking-[0.06em] text-[#71717B]">
          Showing {from}–{to} of {data?.total ?? 0} devices · page {data?.page ?? 1} of {pages} · offline threshold 6h
        </p>
        <div className="flex justify-end gap-2 px-4 pb-4">
          <button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)} className="rounded-lg border-[0.5px] border-[#27272A] px-3 py-1 text-[12px] uppercase text-[#E4E4E7] disabled:opacity-40">Previous</button>
          <button type="button" disabled={page >= pages} onClick={() => setPage((value) => value + 1)} className="rounded-lg border-[0.5px] border-[#27272A] px-3 py-1 text-[12px] uppercase text-[#E4E4E7] disabled:opacity-40">Next</button>
        </div>
      </SettingsPanel>

      {filterOpen ? (
        <Drawer title="Filters" onClose={() => setFilterOpen(false)}>
          <FilterSelect label="Status" hint="Up to date · syncing · queued · item failed · offline / signed out / no sync 24h." value={draft.status} options={STATUS_OPTIONS} onChange={(status) => setDraft({ ...draft, status })} />
          {data?.crews.length ? <FilterSelect label="Crew" value={draft.crew} options={[{ value: "ALL", label: "All" }, ...data.crews.map((crew) => ({ value: crew, label: crew }))]} onChange={(crew) => setDraft({ ...draft, crew })} /> : null}
          <FilterSelect label="App version" hint="Latest · outdated." value={draft.version} options={[{ value: "ALL", label: "All" }, { value: "LATEST", label: "Latest" }, { value: "OUTDATED", label: "Outdated" }]} onChange={(version) => setDraft({ ...draft, version })} />
          <div className="mt-auto flex justify-end gap-2 pt-8">
            <button type="button" onClick={() => setFilterOpen(false)} className="rounded-lg border-[0.5px] border-[#27272A] px-4 py-2 text-[12px] uppercase text-[#E4E4E7]">Close</button>
            <button type="button" onClick={() => setDraft(emptyFilters)} className="rounded-lg border-[0.5px] border-[#27272A] px-4 py-2 text-[12px] uppercase text-[#E4E4E7]">Clear all</button>
            <button type="button" onClick={() => { setFilters(draft); setPage(1); setFilterOpen(false); }} className="rounded-lg bg-white px-4 py-2 text-[12px] font-[590] uppercase text-black">Apply</button>
          </div>
        </Drawer>
      ) : null}

      {history ? (
        <Drawer title={`Device history · ${history.deviceId}`} subtitle={`${history.technician} · ${history.truck} · ${history.platform ?? "IPAD"} · APP ${history.appVersion}`} onClose={() => setHistory(null)}>
          <div className="flex flex-col gap-3">
            {history.events.map((event) => (
              <div key={event.id} className="flex items-start justify-between gap-3 border-b-[0.5px] border-[#27272A] pb-3">
                <div>
                  <p className="font-sans text-[12px] uppercase text-[#71717B]">{event.whenLabel}</p>
                  <p className="mt-1 font-sans text-[13px] uppercase text-[#E4E4E7]">{event.title}</p>
                  {event.detail ? <p className="font-sans text-[12px] uppercase text-[#71717B]">{event.detail}</p> : null}
                </div>
                <SettingsStatusBadge value={event.status} variant={deviceVariant(event.status)} />
              </div>
            ))}
            {history.events.length === 0 ? <p className="font-sans text-[12px] uppercase text-[#71717B]">No history for this device.</p> : null}
          </div>
        </Drawer>
      ) : null}

      {contact ? (
        <Dialog open onOpenChange={(open) => !open && setContact(null)}>
          <DialogContent label={`${contact.technician} · ${contact.truck}`} className="max-w-sm rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] p-4">
            <p className="font-sans text-[14px] font-[590] uppercase text-[#E4E4E7]">{contact.technician} · {contact.truck}</p>
            <ContactLine label="Call" value={contact.phone ?? "—"} action="Call" href={contact.phone ? `tel:${contact.phone}` : undefined} />
            {isAdmin ? (
              <ContactLine
                label="Message"
                value="Send in-app message"
                action="Message"
                onClick={() => void settingsApi.contactTechnician(contact.id).then((res) => { toastSuccess(res.data.message); setContact(null); }).catch(toastApiError)}
              />
            ) : null}
            <ContactLine label="Email" value={contact.email ?? "—"} action="Email" href={contact.email ? `mailto:${contact.email}` : undefined} />
            <p className="mt-3 font-sans text-[12px] uppercase text-[#71717B]">Current status</p>
            <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">{contact.statusLabel}{contact.lastSyncDetail ? ` · ${contact.lastSyncDetail}` : ""}</p>
            <p className="mt-3 font-sans text-[12px] uppercase text-[#71717B]">Last location</p>
            <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">{contact.lastLocation ?? "—"}</p>
          </DialogContent>
        </Dialog>
      ) : null}

      {forcing ? (
        <Modal title={`Force sync · ${forcing.technician} · ${forcing.deviceId}`} onClose={() => setForcing(null)}>
          <p className="font-sans text-[12px] uppercase text-[#CAC897]">Device is offline{forcing.lastSyncDetail ? ` · ${forcing.lastSyncDetail}` : ""}</p>
          <p className="mt-3 font-sans text-[13px] uppercase leading-relaxed text-[#E4E4E7]">
            This will push {forcing.queued} queued item{forcing.queued === 1 ? "" : "s"} immediately. Device is currently offline — items will sync when the device reconnects.
          </p>
          <p className="mt-3 font-sans text-[12px] uppercase text-[#71717B]">
            {forcing.queueItems.map((item) => item.itemType).join(" · ") || "No queued items"}
            {forcing.failed ? ` · the failed item still needs its error resolved` : ""}
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" onClick={() => setForcing(null)} className="rounded-lg border-[0.5px] border-[#27272A] px-4 py-2 text-[12px] uppercase text-[#E4E4E7]">Cancel</button>
            <button type="button" onClick={() => void confirmForce()} className="rounded-lg bg-white px-4 py-2 text-[12px] font-[590] uppercase text-black">Force sync</button>
          </div>
        </Modal>
      ) : null}

      {resetting ? (
        <Modal title={`Reset device · ${resetting.deviceId}`} onClose={() => setResetting(null)}>
          <p className="font-sans text-[12px] uppercase text-[#71717B]">{resetting.technician} · {resetting.truck} · destructive</p>
          <div className="mt-3 rounded-lg border-[0.5px] border-[#3B0A0D] bg-[#3A171C] px-3 py-3 font-sans text-[12px] uppercase leading-relaxed text-[#FB2C36]">
            This clears the local app cache. Queued items not yet uploaded will be lost.
            <span className="mt-1 block">{resetting.queued} queued items on this device · {resetting.failed} failed item{resetting.failed === 1 ? "" : "s"}</span>
          </div>
          <label className="mt-4 block font-sans text-[12px] uppercase tracking-[0.08em] text-[#71717B]">
            Reason (required)
            <DashboardSelect className={`${fieldClass} mt-2`} value={reason} onChange={(event) => setReason(event.target.value)}>
              <option value="">Choose a reason</option>
              {(data?.resetReasons ?? []).map((item) => <option key={item} value={item}>{item}</option>)}
            </DashboardSelect>
          </label>
          <p className="mt-2 font-sans text-[12px] uppercase text-[#71717B]">Logged with your name, the reason and the device ID</p>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" onClick={() => setResetting(null)} className="rounded-lg border-[0.5px] border-[#27272A] px-4 py-2 text-[12px] uppercase text-[#E4E4E7]">Cancel</button>
            <button type="button" disabled={!reason} onClick={() => void confirmReset()} className="rounded-lg bg-[#8F2D2D] px-4 py-2 text-[12px] font-[590] uppercase text-white disabled:opacity-40">Reset device</button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

function deviceColumns(actions: {
  latest: string;
  onViewQueue: (row: FieldDevice) => void;
  onHistory: (row: FieldDevice) => void;
  onForce: (row: FieldDevice) => void;
  onReset: (row: FieldDevice) => void;
  onContact: (row: FieldDevice) => void;
}): DashboardDataTableColumn<FieldDevice>[] {
  return [
    { id: "tech", header: "Technician", width: "200px", cell: (row) => <DashboardTablePrimaryCell title={row.technician} subtitle={row.truck} className="max-w-none" /> },
    { id: "status", header: "Status", width: "130px", cell: (row) => <SettingsStatusBadge value={row.statusLabel} variant={deviceVariant(row.status)} /> },
    { id: "failed", header: "Failed", width: "80px", cell: (row) => String(row.failed) },
    { id: "queued", header: "Queued", width: "88px", cell: (row) => String(row.queued) },
    {
      id: "sync",
      header: "Last sync",
      width: "160px",
      cell: (row) => (
        <DashboardTablePrimaryCell
          title={row.lastSyncLabel}
          subtitle={row.lastSyncDetail || undefined}
          className={row.status === "OFFLINE" ? "max-w-none [&_span:first-child]:text-[#FB2C36]" : "max-w-none"}
        />
      ),
    },
    {
      id: "version",
      header: "App version",
      width: "140px",
      cell: (row) => (
        <DashboardTablePrimaryCell
          title={row.appVersion}
          subtitle={row.versionNote && row.appVersion !== actions.latest ? "Update available" : undefined}
          className="max-w-none"
        />
      ),
    },
    { id: "device", header: "Device ID", width: "160px", cell: (row) => row.deviceId },
    {
      id: "actions",
      header: "",
      width: "56px",
      cell: (row) => (
        <DeviceActions
          row={row}
          onViewQueue={() => actions.onViewQueue(row)}
          onHistory={() => actions.onHistory(row)}
          onForce={() => actions.onForce(row)}
          onReset={() => actions.onReset(row)}
          onContact={() => actions.onContact(row)}
        />
      ),
    },
  ];
}

function DeviceActions({ row, onViewQueue, onHistory, onForce, onReset, onContact }: { row: FieldDevice; onViewQueue: () => void; onHistory: () => void; onForce: () => void; onReset: () => void; onContact: () => void }) {
  const router = useRouter();
  const isAdmin = useIsAdmin();
  const items: DashboardMenuItem[] = [
    { id: "queue", label: "View queue", onSelect: onViewQueue },
    { id: "history", label: "View device history", onSelect: onHistory },
    ...(row.incidents[0] ? [{ id: "error", label: "View sync error", onSelect: () => router.push(`/settings/mobile-sync/errors/${row.incidents[0].code}`) }] : []),
    ...(isAdmin ? [{ id: "force", label: "Force sync", onSelect: onForce }] : []),
    { id: "contact", label: "Contact technician", onSelect: onContact },
    ...(isAdmin ? [{ id: "reset", label: "Reset device", destructive: true, onSelect: onReset }] : []),
  ];
  return <DashboardRowActionMenu items={items} />;
}

function DeviceQueue({ row }: { row: FieldDevice }) {
  return (
    <div className="border-t-[0.5px] border-[#27272A] px-4 py-3">
      <p className="mb-2 font-sans text-[12px] uppercase tracking-[0.06em] text-[#71717B]">
        Device queue · {row.deviceId} · {row.queued} queued · {row.failed} failed · uploads when the device reconnects
      </p>
      {row.queueItems.length === 0 ? (
        <p className="font-sans text-[12px] uppercase text-[#71717B]">No items in the device queue.</p>
      ) : (
        <DashboardDataTable
          embedded
          packed
          columns={queueColumns}
          rows={row.queueItems}
          getRowId={(item) => item.id}
        />
      )}
    </div>
  );
}

const queueColumns: DashboardDataTableColumn<FieldDevice["queueItems"][number]>[] = [
  { id: "type", header: "Item type", width: "160px", cell: (item) => item.itemType },
  { id: "detail", header: "Detail", width: "280px", cell: (item) => item.detail },
  { id: "created", header: "Created at", width: "160px", cell: (item) => item.createdLabel },
  { id: "size", header: "Size", width: "100px", cell: (item) => item.sizeLabel },
  {
    id: "status",
    header: "Status",
    width: "180px",
    cell: (item) => item.errorCode ? (
      <Link href={`/settings/mobile-sync/errors/${item.errorCode}`} className="text-[#FB2C36] underline" onClick={(event) => event.stopPropagation()}>
        {item.status} · {item.errorCode}
      </Link>
    ) : (
      <SettingsStatusBadge value={item.status} variant={deviceVariant(item.status)} />
    ),
  },
];

function Stat({ value, label, tone, caption, icon }: { value: number; label: string; tone: string; caption?: string; icon?: StatIconName }) {
  return (
    <div className={cn("rounded-lg border-[0.5px] border-[#27272A] px-4 py-3", tone)}>
      <div className="flex items-center justify-between gap-2">
        {caption ? <p className="font-sans text-[12px] uppercase tracking-[0.08em] text-white/70">{caption}</p> : <span />}
        {icon ? <span className="flex size-6 items-center justify-center rounded-md bg-white/90 text-black"><StatIcon name={icon} className="size-3.5" /></span> : null}
      </div>
      <p className="font-sans text-[28px] font-[590] text-[#E4E4E7]">{value}</p>
      <p className="font-sans text-[12px] uppercase tracking-[0.06em] text-white/70">{label}</p>
    </div>
  );
}

function Drawer({ title, subtitle, onClose, children }: { title: string; subtitle?: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <SheetContent label={title} className="flex h-full w-full max-w-md flex-col border-l-[0.5px] border-[#27272A] bg-[#141416] p-5">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <p className="font-sans text-[14px] font-[590] uppercase text-[#E4E4E7]">{title}</p>
            {subtitle ? <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">{subtitle}</p> : null}
          </div>
          <button type="button" onClick={onClose} className="text-[#E4E4E7]" aria-label="Close">×</button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">{children}</div>
      </SheetContent>
    </Dialog>
  );
}

function FilterSelect({ label, hint, value, options, onChange }: { label: string; hint?: string; value: string; options: { value: string; label: string }[]; onChange: (value: string) => void }) {
  return (
    <label className="mb-4 block font-sans text-[12px] uppercase tracking-[0.08em] text-[#71717B]">
      {label}
      <DashboardSelect className={`${fieldClass} mt-2`} value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </DashboardSelect>
      {hint ? <span className="mt-1 block text-[#6E6E73]">{hint}</span> : null}
    </label>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent label={title} className="max-w-lg rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] p-5">
        <div className="mb-3 flex items-start justify-between gap-3">
          <p className="font-sans text-[14px] font-[590] uppercase text-[#E4E4E7]">{title}</p>
          <button type="button" onClick={onClose} className="text-[#E4E4E7]" aria-label="Close">×</button>
        </div>
        {children}
      </DialogContent>
    </Dialog>
  );
}

function ContactLine({ label, value, action, href, onClick }: { label: string; value: string; action: string; href?: string; onClick?: () => void }) {
  return (
    <div className="mt-3 flex items-center justify-between gap-3">
      <div>
        <p className="font-sans text-[12px] uppercase text-[#71717B]">{label}</p>
        <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">{value}</p>
      </div>
      {href ? (
        <a href={href} className="rounded-lg bg-white px-3 py-2 text-[12px] font-[590] uppercase text-black">{action}</a>
      ) : (
        <button type="button" onClick={onClick} className="rounded-lg bg-[#18181B] px-3 py-2 text-[12px] font-[590] uppercase text-[#E4E4E7]">{action}</button>
      )}
    </div>
  );
}
