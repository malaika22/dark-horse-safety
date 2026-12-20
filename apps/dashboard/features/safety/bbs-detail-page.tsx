"use client";

import * as React from "react";
import { useParams } from "next/navigation";
import { DashboardBadge, DashboardMenuPopover, DashboardPanel, DashboardSelectField, DashboardToolbarButton, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { useStaffNames } from "@/lib/use-staff-names";
import { safetyRecordsApi, type BbsRecord } from "@/lib/safety-records-api";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";
import { toastApiError } from "@/lib/toast";

function resultTone(result: string): DashboardBadgeVariant {
  if (result === "PASS") return "success";
  if (result === "AT-RISK") return "warning";
  return "operations";
}

export function BbsDetailPage() {
  const params = useParams<{ id: string }>();
  const staff = useStaffNames();
  const [row, setRow] = React.useState<BbsRecord | null>(null);
  const [more, setMore] = React.useState(false);
  const moreRef = React.useRef<HTMLButtonElement>(null);

  const load = React.useCallback(() => {
    if (!params.id) return;
    safetyRecordsApi.observation(params.id).then((res) => setRow(res.data)).catch((error) => toastApiError(error));
  }, [params.id]);

  React.useEffect(() => { load(); }, [load]);

  function follow(type: BbsRecord["follow"]["type"]) {
    if (!row) return;
    safetyRecordsApi.followUp(row.id, { type, assignedTo: row.follow.assignedTo || "", dueDate: row.follow.dueDate || new Date(Date.now() + 7 * 86400000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }).toUpperCase() }).then((res) => setRow(res.data)).catch((error) => toastApiError(error));
  }

  useSetHeaderActions(
    row ? (
      <div className="flex flex-wrap gap-2">
        <DashboardToolbarButton ref={moreRef} onClick={() => setMore((value) => !value)}>More</DashboardToolbarButton>
        <DashboardMenuPopover
          open={more}
          onClose={() => setMore(false)}
          anchorRef={moreRef}
          items={[
            { id: "wo", label: "View linked work order", onSelect: () => undefined },
            { id: "observer", label: "Contact observer", onSelect: () => undefined },
            { id: "pdf", label: "Export PDF", onSelect: () => window.print() },
          ]}
        />
        <DashboardToolbarButton disabled={row.closed} onClick={() => safetyRecordsApi.closeObservation(row.id).then((res) => setRow(res.data)).catch((error) => toastApiError(error))}>{row.closed ? "Closed" : "Close observation"}</DashboardToolbarButton>
        <DashboardToolbarButton onClick={() => follow("RETRAIN")}>Create training assignment</DashboardToolbarButton>
        <DashboardToolbarButton variant="primary" onClick={() => follow("COACHING")}>Assign coaching</DashboardToolbarButton>
      </div>
    ) : null,
    [row, more],
  );

  if (!row) {
    return (
      <div className="overflow-x-hidden bg-[#09090B] p-5">
        <p className="font-sans text-[13px] uppercase text-[#71717B]">Loading observation...</p>
      </div>
    );
  }

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div>
        <div className="flex items-center gap-2">
          <h1 className="font-sans text-[22px] uppercase leading-7 text-[#E4E4E7]">{row.id}</h1>
          <DashboardBadge pill variant={row.atRisk ? "warning" : "success"}>{row.status}</DashboardBadge>
        </div>
        <p className="text-xs uppercase tracking-wide text-[#71717B]">Observed technician {row.technician} · {row.truck}<br />Observer {row.observer} · {row.date} · {row.well}</p>
      </div>
      <div className="grid gap-3 md:grid-cols-4">
        <DashboardPanel className="p-4"><p className="text-[12px] uppercase text-[#71717B]">Items</p><p className="text-2xl text-white">{row.items}</p><p className="text-[12px] uppercase text-[#71717B]">Full mobile scorecard</p></DashboardPanel>
        <DashboardPanel className="p-4"><p className="text-[12px] uppercase text-[#71717B]">Pass</p><p className="text-2xl text-white">{row.pass}</p><p className="text-[12px] uppercase text-[#71717B]">Observed safe</p></DashboardPanel>
        <DashboardPanel className="p-4"><p className="text-[12px] uppercase text-[#71717B]">At-risk</p><p className="text-2xl text-white">{row.atRiskCount}</p><p className="text-[12px] uppercase text-[#71717B]">Both line of fire</p></DashboardPanel>
        <DashboardPanel className="p-4"><p className="text-[12px] uppercase text-[#71717B]">N/A</p><p className="text-2xl text-white">{row.na}</p><p className="text-[12px] uppercase text-[#71717B]">Not part of this task</p></DashboardPanel>
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <DashboardPanel className="p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Scorecard · {row.items} items</h3>
            <DashboardBadge pill variant="warning">{row.behavior}</DashboardBadge>
          </div>
          <p className="mb-3 text-[12px] uppercase text-[#71717B]">Behaviour category · {row.behavior}. Derived automatically from the at-risk items.</p>
          {row.scorecard.map((group) => (
            <div key={group.group} className="mb-3">
              <p className="mb-1 text-[12px] uppercase text-[#C8C8C8]">{group.group}</p>
              {group.rows.map((item) => (
                <div key={item.label} className="flex items-center justify-between border-b-[0.5px] border-[#18181B] py-2">
                  <span className="text-[12px] uppercase text-[#E4E4E7]">{item.label}</span>
                  <DashboardBadge pill variant={resultTone(item.result)}>{item.result}</DashboardBadge>
                </div>
              ))}
            </div>
          ))}
        </DashboardPanel>
        <div className="space-y-4">
          <DashboardPanel className="space-y-3 p-4">
            <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Follow-up</h3>
            <div className="flex flex-wrap gap-2">
              {(["COACHING", "RETRAIN", "WORK ORDER", "NONE"] as const).map((type) => (
                <button key={type} type="button" onClick={() => follow(type)} className={`rounded-md px-2 py-1 text-[12px] uppercase ${row.follow.type === type ? "bg-white text-black" : "bg-[#18181B] text-white"}`}>{type}</button>
              ))}
            </div>
            <DashboardSelectField label="ASSIGNED TO" value={row.follow.assignedTo} onChange={(event) => setRow({ ...row, follow: { ...row.follow, assignedTo: event.target.value } })} options={[...new Set([row.follow.assignedTo, ...staff].filter(Boolean))].map((name) => ({ value: name, label: name }))} />
            <p className="text-[12px] uppercase text-[#71717B]">Due date</p>
            <p className="text-[12px] uppercase text-[#E4E4E7]">{row.follow.dueDate}</p>
            <div className="rounded-md border-[0.5px] border-[#2F5A38] bg-[#17301E] p-3 text-xs uppercase text-[#CDE8D2]">{row.follow.note}</div>
          </DashboardPanel>
          <DashboardPanel className="space-y-2 p-4">
            <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Linked records</h3>
            {row.linked.length === 0 ? <p className="text-sm text-[#71717B]">None yet</p> : row.linked.map((item) => (
              <div key={item.label} className="flex justify-between gap-2"><div><p className="text-[12px] uppercase text-[#E4E4E7]">{item.label}</p><p className="text-[12px] uppercase text-[#71717B]">{item.meta}</p></div><DashboardBadge pill variant={item.badge === "OPEN" ? "warning" : "operations"}>{item.badge}</DashboardBadge></div>
            ))}
          </DashboardPanel>
          <DashboardPanel className="space-y-2 p-4">
            <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Photos · GPS · comments</h3>
            {row.photos.map((item) => <div key={item.url || item.name}>{item.url ? <img src={item.url} alt={item.name} className="mb-2 h-32 w-full rounded-md object-cover" /> : null}<p className="text-[12px] uppercase text-[#E4E4E7]">{item.name}</p><p className="text-[12px] uppercase text-[#71717B]">{item.meta}</p></div>)}
            <p className="text-[12px] uppercase text-[#E4E4E7]">{row.gps}</p>
            <p className="text-[12px] uppercase text-[#E4E4E7]">{row.comment}</p>
          </DashboardPanel>
        </div>
      </div>
    </div>
  );
}
