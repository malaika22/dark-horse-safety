"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ApiError } from "@dark-horse-safety/api-client";
import { DashboardBadge, DashboardPanel, DashboardSelectField, DashboardToolbarButton, DashboardDateInput } from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { useSession } from "@/features/app-shell/session-context";
import { useStaffNames } from "@/lib/use-staff-names";
import { safetyRecordsApi, type BbsRecord } from "@/lib/safety-records-api";
import { addDaysYmd, formatYardDate, yardTodayYmd } from "@/lib/yard-time";
import { listBackHref } from "@/lib/use-url-search";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";
import { toastApiError } from "@/lib/toast";

function PanelTitle({ children }: { children: React.ReactNode }) {
  return <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>{children}</h3>;
}

const dueLabel = (value: string) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? formatYardDate(value) : value || "Not set");

export function BbsDetailPage() {
  const params = useParams<{ id: string }>();
  const staff = useStaffNames();
  const { user } = useSession();
  // Follow-ups and closing are for admins and supervisors (the API refuses everyone else).
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [row, setRow] = React.useState<BbsRecord | null>(null);
  const [notFound, setNotFound] = React.useState(false);
  const id = params.id ? decodeURIComponent(params.id) : "";

  React.useEffect(() => {
    if (!id) return;
    safetyRecordsApi
      .observation(id)
      .then((res) => setRow(res.data))
      .catch((error) => {
        if (error instanceof ApiError && error.status === 404) setNotFound(true);
        else toastApiError(error);
      });
  }, [id]);

  const locked = row?.readOnlyReason ?? (canManage ? undefined : "Only admins and supervisors can change observations.");
  const disabled = Boolean(locked) || Boolean(row?.closed);

  function follow(body: { type: BbsRecord["follow"]["type"]; assignedTo?: string; dueDate?: string }) {
    if (!row) return;
    safetyRecordsApi.followUp(row.id, body).then((res) => setRow(res.data)).catch((error) => toastApiError(error));
  }

  function assign(type: BbsRecord["follow"]["type"]) {
    if (!row) return;
    follow({ type, dueDate: type === "NONE" ? undefined : row.follow.dueDate || addDaysYmd(yardTodayYmd(), 7) });
  }

  function close() {
    if (!row || !window.confirm(`Close ${row.id}? A closed card takes no more follow-ups.`)) return;
    safetyRecordsApi.closeObservation(row.id).then((res) => setRow(res.data)).catch((error) => toastApiError(error));
  }

  useSetHeaderActions(
    row && canManage ? (
      <div className="flex flex-wrap gap-2">
        <DashboardToolbarButton disabled={disabled} title={locked} onClick={close}>{row.closed ? "Closed" : "Close observation"}</DashboardToolbarButton>
        <DashboardToolbarButton disabled={disabled} title={locked} onClick={() => assign("RETRAIN")}>Create training assignment</DashboardToolbarButton>
        <DashboardToolbarButton variant="primary" disabled={disabled} title={locked} onClick={() => assign("COACHING")}>Assign coaching</DashboardToolbarButton>
      </div>
    ) : null,
    [row, canManage, locked, disabled],
  );

  if (notFound) {
    return (
      <div className="space-y-3 overflow-x-hidden bg-[#09090B] p-5">
        <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">Observation {id} doesn&apos;t exist.</p>
        <Link href={listBackHref("/safety/bbs")} className="text-[13px] uppercase text-[#C8C8C8] underline">Back to BBS observations</Link>
      </div>
    );
  }

  if (!row) {
    return (
      <div className="overflow-x-hidden bg-[#09090B] p-5">
        <p className="font-sans text-[13px] uppercase text-[#71717B]">Loading observation...</p>
      </div>
    );
  }

  const facts = [`Observer ${row.observer}`, row.date, row.well, row.jobType && `Job ${row.jobType}`, row.truck && row.truck !== "—" && `Truck ${row.truck}`].filter(Boolean).join(" · ");

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="break-all font-sans text-[22px] uppercase leading-7 text-[#E4E4E7]">{row.id}</h1>
          <DashboardBadge pill variant={row.atRisk ? "warning" : "success"}>{row.status}</DashboardBadge>
          <DashboardBadge pill variant="operations">{row.behavior}</DashboardBadge>
        </div>
        <p className="text-xs uppercase tracking-wide text-[#71717B]">{facts}<br />Observed worker {row.technician || "not recorded on the card"}</p>
        {row.readOnlyReason ? <p className="mt-2 text-[12px] uppercase text-[#E6D7A2]">{row.readOnlyReason}</p> : null}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <DashboardPanel className="p-4"><p className="text-[12px] uppercase text-[#71717B]">Items</p><p className="text-2xl text-white">{row.items}</p><p className="text-[12px] uppercase text-[#71717B]">Safe and at-risk on the card</p></DashboardPanel>
        <DashboardPanel className="p-4"><p className="text-[12px] uppercase text-[#71717B]">Safe</p><p className="text-2xl text-white">{row.pass}</p><p className="text-[12px] uppercase text-[#71717B]">Observed safe</p></DashboardPanel>
        <DashboardPanel className="p-4"><p className="text-[12px] uppercase text-[#71717B]">At-risk</p><p className="text-2xl text-white">{row.atRiskCount}</p><p className="text-[12px] uppercase text-[#71717B]">Listed below</p></DashboardPanel>
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <DashboardPanel className="p-4">
          <div className="mb-3"><PanelTitle>Scorecard · {row.items} items</PanelTitle></div>
          {row.scorecard.map((group) => (
            <div key={group.group} className="mb-3">
              <p className="mb-1 text-[12px] uppercase text-[#C8C8C8]">{group.group}</p>
              {group.rows.map((item, index) => (
                <div key={`${item.label}-${index}`} className="flex items-center justify-between gap-2 border-b-[0.5px] border-[#18181B] py-2">
                  <span className="text-[12px] uppercase text-[#E4E4E7]">{item.label}</span>
                  <DashboardBadge pill variant={item.result === "PASS" ? "success" : item.result === "AT-RISK" ? "warning" : "operations"}>{item.result}</DashboardBadge>
                </div>
              ))}
            </div>
          ))}
          <p className="text-[12px] uppercase text-[#71717B]">{row.pass ? `${row.pass} safe items counted on the card; the card does not list them.` : row.scorecard.length ? "" : "No items on this card."}</p>
        </DashboardPanel>
        <div className="space-y-4">
          <DashboardPanel className="space-y-3 p-4">
            <PanelTitle>Follow-up</PanelTitle>
            {row.readOnlyReason ? <p className="text-[12px] uppercase text-[#71717B]">{row.atRisk ? "No follow-up is recorded on the card." : "Safe card: no follow-up needed."}</p> : null}
            <div className="flex flex-wrap gap-2">
              {(["COACHING", "RETRAIN", "WORK ORDER", "NONE"] as const).map((type) => (
                <button key={type} type="button" disabled={disabled} title={locked} onClick={() => assign(type)} className={`rounded-md px-2 py-1 text-[12px] uppercase disabled:opacity-50 ${row.follow.type === type ? "bg-white text-black" : "bg-[#18181B] text-white"}`}>{type}</button>
              ))}
            </div>
            <DashboardSelectField
              label="ASSIGNED TO"
              value={row.follow.assignedTo}
              disabled={disabled || row.follow.type === "NONE"}
              placeholder="Not assigned"
              onChange={(event) => follow({ type: row.follow.type, assignedTo: event.target.value })}
              options={[...new Set([row.follow.assignedTo, ...staff].filter(Boolean))].map((name) => ({ value: name, label: name }))}
            />
            <label className="block text-[12px] uppercase text-[#71717B]">
              Due date
              {disabled || row.follow.type === "NONE" ? (
                <span className="mt-1 block text-[#E4E4E7]">{dueLabel(row.follow.dueDate)}</span>
              ) : (
                <DashboardDateInput required min={yardTodayYmd()} value={/^\d{4}-/.test(row.follow.dueDate) ? row.follow.dueDate : ""} onChange={(event) => event.target.value && follow({ type: row.follow.type, dueDate: event.target.value })} className="mt-1 block w-full rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 text-sm text-white" />
              )}
            </label>
            {row.follow.note ? <div className="rounded-md border-[0.5px] border-[#2F5A38] bg-[#17301E] p-3 text-xs uppercase text-[#CDE8D2]">{row.follow.note}</div> : null}
          </DashboardPanel>
          <DashboardPanel className="space-y-2 p-4">
            <PanelTitle>Customer</PanelTitle>
            {row.linked.length === 0 ? <p className="text-sm text-[#71717B]">Not recorded</p> : row.linked.map((item) => (
              <div key={item.label}><p className="text-[12px] uppercase text-[#E4E4E7]">{item.label}</p><p className="text-[12px] uppercase text-[#71717B]">{item.meta}</p></div>
            ))}
          </DashboardPanel>
          <DashboardPanel className="space-y-2 p-4">
            <PanelTitle>Photos · GPS · comments</PanelTitle>
            {row.photos.map((item) => <div key={item.url || item.name}>{item.url ? <img src={item.url} alt={item.name} className="mb-2 h-32 w-full rounded-md object-cover" /> : null}<p className="text-[12px] uppercase text-[#E4E4E7]">{item.name}</p><p className="text-[12px] uppercase text-[#71717B]">{item.meta}</p></div>)}
            <p className="text-[12px] uppercase text-[#E4E4E7]">GPS {row.gps}</p>
            <p className="text-[12px] uppercase text-[#E4E4E7]">{row.comment || "No comments"}</p>
          </DashboardPanel>
          <DashboardPanel className="space-y-2 p-4">
            <PanelTitle>History</PanelTitle>
            {row.history?.length ? row.history.map((item, index) => (
              <div key={index}><p className="text-[12px] uppercase text-[#E4E4E7]">{item.text}</p><p className="text-[12px] uppercase text-[#71717B]">{item.meta}</p></div>
            )) : <p className="text-sm text-[#71717B]">{row.readOnlyReason ? "Loaded from the client's records; no changes in the app." : "No changes yet."}</p>}
          </DashboardPanel>
        </div>
      </div>
    </div>
  );
}
