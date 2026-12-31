"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardSelect,
  DashboardBadge,
  DashboardDataTable,
  DashboardExportMenu,
  DashboardFilterTabs,
  DashboardListToolbar,
  DashboardModal,
  DashboardPagination,
  DashboardRowActionMenu,
  DashboardSearchInput,
  DashboardToolbarButton,
  personCase,
  sentenceCase,
  useConfirm,
  type DashboardDataTableColumn,
  type DashboardMenuItem,
} from "@dark-horse-safety/ui";
import { fleetApi, type FleetKpiCell, type UnaccountedAsset } from "@/lib/fleet-api";
import { hrApi } from "@/lib/hr-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { downloadCsv, fleetBadgeTone } from "./fleet-ui";
import { assetHref } from "./truck-tabs";
import { RecordLink } from "@/features/records/record-parts";
import { OpsLoadFailedState } from "@/features/operations/operations-states";
import { useCanManage } from "@/features/app-shell/managers-only";
import { useDebouncedValue, useRememberListUrl, useUrlParams, useUrlSearch } from "@/lib/use-url-search";
import { formatYardDateTime } from "@/lib/yard-time";
import { FigureRow, onlyFilter, type Figure } from "@/features/records/figures";
import { ListSkeleton } from "@/features/loading/skeletons";

const fieldClass =
  "h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none";

const LIST_DEFAULTS = { status: "", page: "1", size: "25" };

const STATUS_TABS = [
  { id: "", label: "Not recovered" },
  { id: "UNCONFIRMED", label: "Not confirmed" },
  { id: "OPEN", label: "Reported missing" },
  { id: "CHARGE_PENDING", label: "Charge pending" },
  { id: "WRITTEN_OFF", label: "Written off" },
  { id: "RECOVERED", label: "Recovered" },
  { id: "ALL", label: "All" },
];

/** In the order the API gives them, with the tab that lists the same rows. */
const LOOKS: Array<Pick<Figure, "kind" | "tone"> & { status?: string }> = [
  { kind: "waiting", tone: "act", status: "UNCONFIRMED" },
  { kind: "problem", tone: "act", status: "OPEN" },
  { kind: "done" },
  { kind: "money", status: "CHARGE_PENDING" },
];

const EMPTY_REPORT = { assetCode: "", assetLabel: "", replacementValue: "", lastTruck: "", lastHolder: "" };

/** Reported missing and still being looked for. A row that is only not confirmed was reported by nobody. */
const isOpen = (row: UnaccountedAsset) => !row.unconfirmed && row.status === "LOCATING" || row.status === "OVERDUE";

/** Assets, "Missing or not confirmed": where each item was last seen, and what was done about it until it is found, charged or written off. */
export function MissingEquipment({ onChanged }: { onChanged: () => void }) {
  const router = useRouter();
  // Same as the API's ManagerGuard on report / extend / recover / write off / charge.
  const canManage = useCanManage();
  useRememberListUrl();
  const [confirm, confirmDialog] = useConfirm();
  const [loaded, setLoaded] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [rows, setRows] = React.useState<UnaccountedAsset[]>([]);
  const [total, setTotal] = React.useState(0);
  const [kpi, setKpi] = React.useState<FleetKpiCell[]>([]);
  const [quarter, setQuarter] = React.useState("");
  const [q, setQ] = useUrlSearch();
  const query = useDebouncedValue(q.trim());
  const [params, setParams] = useUrlParams(LIST_DEFAULTS);
  const page = Number(params.page) || 1;
  const pageSize = Number(params.size) || 25;
  const [busy, setBusy] = React.useState(false);
  const [chargeRow, setChargeRow] = React.useState<UnaccountedAsset | null>(null);
  const [method, setMethod] = React.useState<"BONUS" | "PAY">("BONUS");
  const [reason, setReason] = React.useState("");
  const [notify, setNotify] = React.useState(false);
  const [personQ, setPersonQ] = React.useState("");
  const personQuery = useDebouncedValue(personQ.trim());
  const [people, setPeople] = React.useState<Array<{ id: string; code: string; name: string }>>([]);
  const [employeeId, setEmployeeId] = React.useState("");
  const [historyRow, setHistoryRow] = React.useState<UnaccountedAsset | null>(null);
  const [reportOpen, setReportOpen] = React.useState(false);
  const [report, setReport] = React.useState(EMPTY_REPORT);

  // Bumped after every action so the list and the KPIs load again; the asset list and the tab counts follow.
  const [version, setVersion] = React.useState(0);
  const refresh = () => {
    setVersion((v) => v + 1);
    onChanged();
  };

  React.useEffect(() => {
    let alive = true;
    fleetApi
      .listUnaccounted({ q: query || undefined, status: params.status || undefined, page, pageSize })
      .then((res) => {
        if (!alive) return;
        setRows(res.data.items);
        setTotal(res.data.total);
        setError(null);
      })
      .catch((err) => {
        if (alive) setError(err instanceof Error ? err.message : "Could not load missing equipment");
      })
      .finally(() => {
        if (alive) setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, [query, params.status, page, pageSize, version]);

  // KPIs don't depend on the search, so typing doesn't reload them.
  React.useEffect(() => {
    let alive = true;
    fleetApi
      .unaccountedKpi()
      .then((res) => {
        if (!alive) return;
        setKpi(res.data.cells);
        setQuarter(res.data.quarter);
      })
      .catch(toastApiError);
    return () => {
      alive = false;
    };
  }, [version]);

  // Charge dialog: employees found by name or code; the API charges the picked id, never a name match.
  React.useEffect(() => {
    if (!chargeRow) return;
    let alive = true;
    void hrApi
      .listEmployees({ q: personQuery || undefined, pageSize: 20 })
      .then((res) => {
        if (alive) setPeople(res.data.items.map((e) => ({ id: e.id, code: e.code, name: e.name })));
      })
      .catch(toastApiError);
    return () => {
      alive = false;
    };
  }, [chargeRow, personQuery]);

  async function run(action: () => Promise<unknown>, message: string) {
    setBusy(true);
    try {
      await action();
      toastSuccess(message);
      refresh();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function submitCharge() {
    if (!chargeRow) return;
    if (!employeeId) {
      toastApiError(new Error("Pick the technician to charge"));
      return;
    }
    if (!reason.trim()) {
      toastApiError(new Error("Enter a reason for the charge"));
      return;
    }
    setBusy(true);
    try {
      const res = await fleetApi.chargeTechnician(chargeRow.id, { method, reason: reason.trim(), notify, employeeId });
      toastSuccess(res.data.message ?? "Charge recorded");
      setChargeRow(null);
      refresh();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function submitReport() {
    const rawValue = report.replacementValue.trim();
    const value = rawValue ? Number(rawValue) : null;
    if (!report.assetCode.trim()) {
      toastApiError(new Error("Asset ID is required"));
      return;
    }
    if (value !== null && (!Number.isFinite(value) || value < 0)) {
      toastApiError(new Error("Replacement value must be a number, or left blank when not known"));
      return;
    }
    setBusy(true);
    try {
      await fleetApi.reportMissing({
        assetCode: report.assetCode.trim(),
        assetLabel: report.assetLabel.trim() || undefined,
        replacementValue: value,
        lastTruck: report.lastTruck.trim() || undefined,
        lastHolder: report.lastHolder.trim() || undefined,
      });
      toastSuccess("Missing asset reported");
      setReportOpen(false);
      setReport(EMPTY_REPORT);
      refresh();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  function rowActions(row: UnaccountedAsset): DashboardMenuItem[] {
    const items: DashboardMenuItem[] = [
      { id: "open", label: "Open Asset", onSelect: () => router.push(`/fleet/assets/${encodeURIComponent(row.assetCode)}`) },
      { id: "history", label: "View Movement History", onSelect: () => setHistoryRow(row) },
    ];
    if (!canManage) return items;
    if (isOpen(row)) {
      items.push({
        id: "extend",
        label: "Extend Locate Window",
        onSelect: () => void run(() => fleetApi.extendLocateWindow(row.id, 7), "Locate window extended 7 days"),
      });
    }
    if (row.unconfirmed) {
      const asset = `/fleet/assets/${encodeURIComponent(row.assetCode)}`;
      items.push(
        { id: "confirm", label: "Confirm Location", onSelect: () => router.push(`${asset}?action=found`) },
        { id: "missing", label: "Report Missing", destructive: true, onSelect: () => router.push(`${asset}?action=missing`) },
      );
      return items;
    }
    if (row.status !== "RECOVERED") {
      items.push({
        id: "recover",
        label: "Mark Recovered",
        onSelect: () =>
          void (async () => {
            if (!(await confirm(`Mark ${row.assetCode} recovered? It leaves this list.`, { confirmLabel: "Mark recovered" }))) return;
            await run(() => fleetApi.markRecovered(row.id), `${row.assetCode} marked recovered`);
          })(),
      });
    }
    if (isOpen(row)) {
      items.push({
        id: "charge",
        label: row.replacementValue == null ? "Charge to Technician (no value on record)" : "Charge to Technician",
        onSelect: () => {
          if (row.replacementValue == null) {
            toastApiError(new Error(`${row.assetCode} has no replacement value on record, so there is nothing to charge`));
            return;
          }
          setMethod("BONUS");
          setNotify(false);
          setReason("");
          setPersonQ("");
          setEmployeeId("");
          setChargeRow(row);
        },
      });
    }
    if (isOpen(row) || row.status === "CHARGE_PENDING") {
      items.push({
        id: "write",
        label: "Write Off",
        destructive: true,
        onSelect: () =>
          void (async () => {
            if (!(await confirm(`Write off ${row.assetCode} ${row.assetLabel}? It stops being tracked as found or charged.`, { confirmLabel: "Write off", destructive: true }))) return;
            await run(() => fleetApi.writeOffUnaccounted(row.id), `${row.assetCode} written off`);
          })(),
      });
    }
    return items;
  }

  const cellText = "text-[13px] text-[#C8C8C8]";
  const columns: DashboardDataTableColumn<UnaccountedAsset>[] = [
    {
      id: "asset",
      header: "Asset",
      cell: (row) => (
        <div>
          <div>{sentenceCase(row.assetLabel)}</div>
          <div className="text-[12px] text-[#8EB4FF]"><RecordLink href={assetHref(row.assetCode)}>{row.assetCode}</RecordLink></div>
        </div>
      ),
    },
    // The client gave no values; the column is there once somebody enters one.
    ...(rows.some((row) => row.replacementValue != null)
      ? [{ id: "value", header: "Replacement Value", cell: (row: UnaccountedAsset) => <span className={cellText}>{row.replacementValue == null ? "Not set" : row.valueLabel}</span> }]
      : []),
    {
      id: "truck",
      header: "Last Known Truck",
      cell: (row) => (
        <div>
          <div className={cellText}>{row.lastTruck ?? "Not recorded"}</div>
          {row.lastSeenBy ? <div className="text-[12px] text-[#A1A1AA]">Seen by {personCase(row.lastSeenBy)}</div> : null}
        </div>
      ),
    },
    ...(rows.some((row) => row.lastHolder)
      ? [{ id: "holder", header: "Last Holder", cell: (row: UnaccountedAsset) => <span className={cellText}>{row.lastHolder ? personCase(row.lastHolder) : "Not recorded"}</span> }]
      : []),
    {
      id: "marked",
      header: "Since",
      cell: (row) => <span className={cellText}>{row.markedOn ? `${row.unconfirmed ? "Last seen" : "Reported"} ${sentenceCase(row.markedOn)}` : "No date"}</span>,
    },
    {
      id: "window",
      header: "Locate Window",
      cell: (row) => (
        <span className={`text-[13px] ${!isOpen(row) ? "text-[#A1A1AA]" : row.daysLeft < 0 ? "text-[#FF8A9A]" : "text-[#E8C547]"}`}>
          {row.unconfirmed || isOpen(row) ? sentenceCase(row.locateLabel) : "Closed"}
        </span>
      ),
    },
    {
      id: "status",
      header: "Status",
      cell: (row) => <DashboardBadge variant={fleetBadgeTone(row.statusTone)}>{sentenceCase(row.statusLabel)}</DashboardBadge>,
    },
    { id: "actions", header: "", cell: (row) => <DashboardRowActionMenu items={rowActions(row)} /> },
  ];

  if (!loaded) return <ListSkeleton what="the missing assets" look="bare" tiles={4} filters={1} filterTabs={STATUS_TABS.length} cols={columns.length} />;
  if (error && rows.length === 0 && !query && !params.status) return <OpsLoadFailedState description={error} onRetry={refresh} />;

  const statusLabel = STATUS_TABS.find((tab) => tab.id === params.status)?.label ?? "Not recovered";

  return (
    <div className="space-y-4">
      {confirmDialog}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-[80ch] font-sans text-[13px] leading-5 text-[#A1A1AA]">
          Not confirmed: the asset wasn&apos;t on its truck&apos;s last inventory, so nobody knows for sure where it is. Reported missing: a person said so.
        </p>
        {canManage ? (
          <DashboardToolbarButton variant="primary" onClick={() => setReportOpen(true)}>
            Report Missing
          </DashboardToolbarButton>
        ) : null}
      </div>

      <FigureRow
        figures={kpi.map(({ title, value, meta }, index) => {
          const { status, ...look } = LOOKS[index] ?? {};
          // What was recovered is counted by quarter, which the list can't do.
          const pick = status ? onlyFilter({ status: "" }, params, q, (next) => { setParams({ ...next, page: "1" }); setQ(""); })({ status }) : null;
          return { ...look, label: title, value, [index ? "note" : "about"]: meta && sentenceCase(meta), ...pick };
        })}
      />

      <DashboardFilterTabs tabs={STATUS_TABS} value={params.status} onChange={(status) => setParams({ status, page: "1" })} />

      <DashboardListToolbar
        search={
          <DashboardSearchInput
            placeholder="Search asset, code, truck or holder"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setParams({ page: "1" });
            }}
          />
        }
        actions={
          <DashboardExportMenu
            items={[
              {
                id: "csv",
                label: "Export current view · CSV",
                onSelect: () =>
                  downloadCsv(
                    "unaccounted.csv",
                    ["Asset", "Code", "Value", "Last truck", "Seen by", "Holder", "Since", "Locate window", "Status"],
                    rows.map((row) => [row.assetLabel, row.assetCode, row.valueLabel, row.lastTruck, row.lastSeenBy, row.lastHolder, row.markedOn, row.locateLabel, row.statusLabel]),
                  ),
              },
            ]}
          />
        }
      />

      {error ? <p className="font-sans text-[12px] uppercase text-[#FF8A9A]">{error}</p> : null}

      {rows.length ? (
        <DashboardDataTable columns={columns} rows={rows} getRowId={(row) => row.id} />
      ) : (
        <div className="rounded-lg border-[0.5px] border-[#18181B] bg-[#141414] px-6 py-10 text-center font-sans text-[13px] text-[#A1A1AA]">
          {query ? `No match for "${query}" in ${statusLabel}` : params.status ? `Nothing in ${statusLabel}` : "All equipment is accounted for"}
        </div>
      )}

      <DashboardPagination
        page={page}
        pageSize={pageSize}
        total={total}
        onPageChange={(next) => setParams({ page: String(next) })}
        onPageSizeChange={(size) => setParams({ size: String(size), page: "1" })}
      />

      <DashboardModal
        open={Boolean(historyRow)}
        onClose={() => setHistoryRow(null)}
        title="Movement History"
        widthClassName="max-w-lg"
      >
        {historyRow ? (
          <div className="space-y-3">
            <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
              {historyRow.assetCode} · {historyRow.assetLabel}
            </p>
            {historyRow.history.length ? (
              <ul className="space-y-2">
                {historyRow.history.map((item, index) => (
                  <li key={`${item.at}-${index}`} className="rounded-lg border-[0.5px] border-[#27272A] px-3 py-2">
                    <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">{formatYardDateTime(item.at)}</p>
                    <p className="font-sans text-[12px] uppercase text-[#E4E4E7]">{item.entry}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">No movement history yet</p>
            )}
          </div>
        ) : null}
      </DashboardModal>

      <DashboardModal
        open={Boolean(chargeRow)}
        onClose={() => setChargeRow(null)}
        title="Charge to Technician"
        widthClassName="max-w-lg"
        footer={
          <div className="flex items-center justify-between">
            <button type="button" className="font-sans text-[12px] uppercase text-[#A1A1AA]" onClick={() => setChargeRow(null)}>
              Cancel
            </button>
            <DashboardToolbarButton variant="primary" disabled={busy || !employeeId} onClick={() => void submitCharge()}>
              Charge to Technician
            </DashboardToolbarButton>
          </div>
        }
      >
        {chargeRow ? (
          <div className="space-y-4">
            <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
              {chargeRow.assetCode} · {chargeRow.assetLabel} · {chargeRow.valueLabel}
              {chargeRow.lastHolder ? ` · Last holder ${chargeRow.lastHolder}` : ""}
            </p>
            <label className="block">
              <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#A1A1AA]">Technician *</span>
              <input
                className={fieldClass}
                placeholder="Search name or employee code"
                value={personQ}
                onChange={(e) => setPersonQ(e.target.value)}
              />
              <DashboardSelect aria-label="Technician" className={`${fieldClass} mt-2`} value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
                <option value="">Select technician</option>
                {people.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name} · {person.code}
                  </option>
                ))}
              </DashboardSelect>
            </label>
            <fieldset>
              <legend className="mb-1.5 font-sans text-[12px] uppercase text-[#A1A1AA]">Deduction method</legend>
              {([
                ["BONUS", `Deduct from ${quarter || "this quarter's"} bonus`],
                ["PAY", "Deduct from pay (recorded here only, not sent to payroll)"],
              ] as const).map(([value, label]) => (
                <label key={value} className="mb-2 flex items-center gap-2 rounded-lg border-[0.5px] border-[#27272A] px-3 py-2 font-sans text-[12px] uppercase text-[#E4E4E7]">
                  <input type="radio" name="charge-method" checked={method === value} onChange={() => setMethod(value)} />
                  {label}
                </label>
              ))}
            </fieldset>
            <label className="block">
              <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#A1A1AA]">Reason *</span>
              <input
                className={fieldClass}
                placeholder="Enter reason for charge"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            <label className="flex items-center gap-2 font-sans text-[12px] uppercase text-[#E4E4E7]">
              <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
              Technician has been told (recorded only, no message is sent)
            </label>
            <p className="rounded-lg bg-[#3A3418] px-3 py-2 font-sans text-[12px] uppercase text-[#E8C547]">
              This records a {chargeRow.valueLabel} deduction against{" "}
              {people.find((person) => person.id === employeeId)?.name ?? "the technician you pick"}{" "}
              {method === "BONUS" ? `${quarter} bonus` : "pay"}.
            </p>
          </div>
        ) : null}
      </DashboardModal>

      <DashboardModal
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        title="Report Missing"
        footer={
          <div className="flex justify-end gap-2">
            <DashboardToolbarButton onClick={() => setReportOpen(false)}>Cancel</DashboardToolbarButton>
            <DashboardToolbarButton variant="primary" disabled={busy} onClick={() => void submitReport()}>
              Report Missing
            </DashboardToolbarButton>
          </div>
        }
      >
        <div className="space-y-3">
          {(
            [
              ["assetCode", "Asset ID *", "text", "E.G. DHS-2311"],
              ["assetLabel", "Asset", "text", "Blank: name from the asset register"],
              ["replacementValue", "Replacement value ($)", "number", "Blank when not known"],
              ["lastTruck", "Last known truck", "text", "Blank: truck from the asset register"],
              ["lastHolder", "Last holder", "text", ""],
            ] as const
          ).map(([key, label, type, placeholder]) => (
            <label key={key} className="block">
              <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#A1A1AA]">{label}</span>
              <input
                type={type}
                min={type === "number" ? 0 : undefined}
                className={fieldClass}
                placeholder={placeholder}
                value={report[key]}
                onChange={(e) => setReport((current) => ({ ...current, [key]: e.target.value }))}
              />
            </label>
          ))}
        </div>
      </DashboardModal>
    </div>
  );
}
