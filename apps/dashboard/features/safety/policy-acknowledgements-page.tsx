"use client";

import * as React from "react";
import { useParams } from "next/navigation";
import { DashboardBadge, DashboardDataTable, DashboardDrawer, DashboardExportMenu, DashboardPanel, DashboardSearchInput, DashboardSelectField, DashboardSortMenu, DashboardStatCell, DashboardStatGrid, DashboardStatRow, DashboardToolbarButton, type DashboardDataTableColumn, type DashboardSortDirection } from "@dark-horse-safety/ui";
import { useSetHeaderActions, useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { safetyRecordsApi, type AckLog } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";
import { useUrlSearch } from "@/lib/use-url-search";

const SORTS = [
  { id: "outstanding", label: "Outstanding first" },
  { id: "employee", label: "Employee" },
  { id: "sent", label: "Sent" },
  { id: "acked", label: "Acknowledged" },
];

export function PolicyAcknowledgementsPage() {
  const params = useParams<{ id: string }>();
  const [log, setLog] = React.useState<AckLog | null>(null);
  const [q, setQ] = useUrlSearch();
  const [sort, setSort] = React.useState("outstanding");
  const [direction, setDirection] = React.useState<DashboardSortDirection>("asc");
  const [chip, setChip] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const [status, setStatus] = React.useState("");
  const [sent, setSent] = React.useState<string[]>([]);

  const load = React.useCallback(() => {
    if (!params.id) return;
    safetyRecordsApi.acknowledgements(params.id, { q, sort, chip, status }).then((res) => setLog(res.data)).catch((error) => toastApiError(error));
  }, [params.id, q, sort, chip, status]);
  React.useEffect(() => { load(); }, [load]);
  useSetHeaderBreadcrumb(log ? `Safety & Compliance / Safety Policies / ${log.policy}` : null);
  useSetHeaderActions(
    <div className="flex gap-2">
      <DashboardExportMenu />
      <DashboardToolbarButton variant="primary" onClick={() => params.id && safetyRecordsApi.remind(params.id).then((res) => setSent(res.data.sent)).catch((error) => toastApiError(error))}>Send reminder to all outstanding · {log?.summary.outstanding ?? 2}</DashboardToolbarButton>
    </div>,
    [log, params.id],
  );
  if (!log) {
    return (
      <div className="overflow-x-hidden bg-[#09090B] p-5">
        <p className="font-sans text-[13px] uppercase text-[#71717B]">Loading acknowledgements...</p>
      </div>
    );
  }
  const columns: DashboardDataTableColumn<(typeof log.items)[number]>[] = [
    { id: "name", header: "Employee", cell: (row) => row.name },
    { id: "sent", header: "Sent", cell: (row) => row.sent },
    { id: "viewed", header: "Viewed", cell: (row) => row.viewed },
    { id: "acked", header: "Acknowledged", cell: (row) => row.acknowledged },
    { id: "days", header: "Outstanding days", cell: (row) => row.outstandingDays ? <DashboardBadge pill variant="error">{row.outstandingDays} days outstanding</DashboardBadge> : "—" },
  ];
  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div>
        <h1 className="font-sans text-[18px] font-[590] uppercase leading-none text-[#E4E4E7] md:text-[22px]">{log.policy}</h1>
        <p className="text-xs uppercase text-[#71717B]">Published {log.published} · deadline {log.deadline}</p>
      </div>
      <DashboardStatGrid>
        <DashboardStatRow columns={4}>
          <DashboardStatCell icon="document" title="Sent" value={String(log.summary.sent)} meta="Jun 1 · all employees" />
          <DashboardStatCell icon="time" title="Viewed" value={String(log.summary.viewed)} meta="K. Osei hasn't opened it" />
          <DashboardStatCell icon="alert" title="Acknowledged" value={String(log.summary.acknowledged)} meta="82%" />
          <DashboardStatCell icon="folder" title="Outstanding" value={String(log.summary.outstanding)} meta="5 days past deadline" />
        </DashboardStatRow>
      </DashboardStatGrid>
      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search employee..." />
        <DashboardToolbarButton onClick={() => setOpen(true)}>Filter</DashboardToolbarButton>
        <div className="ml-auto"><DashboardSortMenu options={SORTS} field={sort} direction={direction} onFieldChange={setSort} onDirectionChange={setDirection} showDirectionInTrigger={false} /></div>
      </div>
      <div className="flex flex-wrap gap-2">
        {[["", "All"], ["outstanding", "Outstanding · 2"], ["viewed", "Viewed, not signed · 1"], ["unopened", "Not viewed · 1"], ["acked", "Acknowledged · 9"]].map(([id, label]) => (
          <button key={label} type="button" onClick={() => setChip(id)} className={`rounded-full px-3 py-1 text-[12px] uppercase ${chip === id ? "bg-white text-black" : "bg-[#18181B] text-[#E4E4E7]"}`}>{label}</button>
        ))}
      </div>
      <DashboardDataTable columns={columns} rows={log.items} getRowId={(row) => row.name} />
      <p className="text-[12px] uppercase text-[#71717B]">Each acknowledgement stores the employee, version, signed name, timestamp and GPS</p>
      {sent.length ? <p className="text-xs uppercase text-[#3DDC97]">Reminder sent to {sent.join(", ")}</p> : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <DashboardPanel className="space-y-2 p-4">
          <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Mobile flow · technician</h3>
          <p className="text-sm text-[#E4E4E7]">1. Push notification — new version of H2S emergency response plan · sign by Jun 8</p>
          <p className="text-sm text-[#E4E4E7]">2. Open the policy — must scroll to the end before the sign button unlocks</p>
          <p className="text-sm text-[#E4E4E7]">3. Sign with name and timestamp — typed name, time stamped on the device</p>
          <p className="text-sm text-[#E4E4E7]">4. Submit — GPS recorded at the moment of acknowledgement</p>
        </DashboardPanel>
        <DashboardPanel className="space-y-2 p-4">
          <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Reminders</h3>
          <p className="text-sm text-white">Deadline reminder · 2 employees <DashboardBadge pill variant="success">Sent</DashboardBadge></p>
          <p className="text-sm text-white">Overdue reminder · T. Whitlock, K. Osei <DashboardBadge pill variant="success">Sent</DashboardBadge></p>
          <p className="text-sm text-[#E6D7A2]">Both are also blocked at the gate today · JSA-6611 · JSA-6612 <DashboardBadge pill variant="error">Hard-gate</DashboardBadge></p>
        </DashboardPanel>
      </div>
      <DashboardDrawer open={open} onClose={() => setOpen(false)} title="FILTERS" footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={() => setOpen(false)}>Close</DashboardToolbarButton><DashboardToolbarButton onClick={() => setStatus("")}>Clear all</DashboardToolbarButton><DashboardToolbarButton variant="primary" onClick={() => setOpen(false)}>Apply</DashboardToolbarButton></div>}>
        <DashboardSelectField label="Status" value={status} onChange={(event) => setStatus(event.target.value)} placeholder="ALL" hint="Acknowledged · viewed, not signed · not viewed." options={["ACKNOWLEDGED", "VIEWED", "NOT VIEWED", "OUTSTANDING"].map((value) => ({ value, label: value }))} />
        <DashboardSelectField label="Crew" value="" onChange={() => undefined} placeholder="ALL" options={[{ value: "permian", label: "PERMIAN NORTH" }]} />
      </DashboardDrawer>
    </div>
  );
}
