"use client";

import * as React from "react";
import { useParams } from "next/navigation";
import { DashboardBadge, DashboardDataTable, DashboardPanel, DashboardToolbarButton, type DashboardBadgeVariant, type DashboardDataTableColumn } from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { safetyRecordsApi, type ToolboxTalk } from "@/lib/safety-records-api";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";
import { toastApiError } from "@/lib/toast";

function roleTone(role: string): DashboardBadgeVariant {
  if (role === "MISSING") return "error";
  if (role === "FACILITATOR") return "success";
  return "operations";
}

export function ToolboxTalkDetailPage() {
  const params = useParams<{ id: string }>();
  const [talk, setTalk] = React.useState<ToolboxTalk | null>(null);
  const [name, setName] = React.useState("");
  const load = React.useCallback(() => {
    if (!params.id) return;
    safetyRecordsApi.talk(params.id).then((res) => setTalk(res.data)).catch((error) => toastApiError(error));
  }, [params.id]);
  React.useEffect(() => { load(); }, [load]);
  useSetHeaderActions(
    talk ? (
      <div className="flex gap-2">
        <DashboardToolbarButton onClick={() => window.print()}>More</DashboardToolbarButton>
        <DashboardToolbarButton onClick={() => window.print()}>Export sign-in sheet</DashboardToolbarButton>
        <DashboardToolbarButton onClick={() => safetyRecordsApi.addAttendee(talk.id, name || "P. GRANT").then((res) => setTalk(res.data)).catch((error) => toastApiError(error))}>Add attendee</DashboardToolbarButton>
        <DashboardToolbarButton variant="primary" onClick={() => safetyRecordsApi.completeTalk(talk.id).then((res) => setTalk(res.data)).catch((error) => toastApiError(error))}>Mark complete</DashboardToolbarButton>
      </div>
    ) : null,
    [talk, name],
  );
  if (!talk) {
    return (
      <div className="overflow-x-hidden bg-[#09090B] p-5">
        <p className="font-sans text-[13px] uppercase text-[#71717B]">Loading toolbox talk...</p>
      </div>
    );
  }
  const columns: DashboardDataTableColumn<(typeof talk.attendance)[number]>[] = [
    { id: "name", header: "Employee", cell: (row) => row.name },
    { id: "signed", header: "Signed in", cell: (row) => row.signed ? "Yes" : "No" },
    { id: "time", header: "Time", cell: (row) => row.time },
    { id: "gps", header: "GPS", cell: (row) => row.gps },
    { id: "method", header: "Method", cell: (row) => row.method },
    { id: "role", header: "Role", cell: (row) => <DashboardBadge pill variant={roleTone(row.role)}>{row.role}</DashboardBadge> },
  ];
  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div>
        <h1 className="font-sans text-[22px] uppercase leading-7 text-[#E4E4E7]">{talk.id} · {talk.topic}</h1>
        <p className="text-xs uppercase text-[#71717B]">{talk.date}, 2026 · 07:30 · {talk.location} · facilitator {talk.facilitator}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <DashboardBadge pill variant={talk.missing ? "warning" : "success"}>{talk.status}</DashboardBadge>
          <span className="text-[12px] uppercase text-[#71717B]">{talk.signed} / {talk.expected} signed</span>
          {talk.missing ? <DashboardBadge pill variant="error">Missing 1 · T. Whitlock</DashboardBadge> : null}
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">
          <DashboardPanel className="space-y-2 p-4">
            <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Topic and content</h3>
            <p className="text-[12px] uppercase text-[#E4E4E7]">{talk.topic}</p>
            {talk.agenda.map((line, index) => <p key={line} className="text-[12px] uppercase text-[#E4E4E7]">{index + 1}. {line}</p>)}
            {talk.notes ? <p className="text-xs uppercase text-[#E6D7A2]">{talk.notes}</p> : null}
          </DashboardPanel>
          <DashboardPanel className="space-y-3 p-4">
            <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Attendance sign-in · {talk.signed} of {talk.expected}</h3>
            <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); safetyRecordsApi.addAttendee(talk.id, name).then((res) => { setTalk(res.data); setName(""); }).catch((error) => toastApiError(error)); }}>
              <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Add attendee name" className="flex-1 rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 text-sm text-white" />
              <DashboardToolbarButton type="submit">Add attendance</DashboardToolbarButton>
            </form>
            {talk.attendance.length ? <DashboardDataTable fixedLayout columns={columns} rows={talk.attendance} getRowId={(row) => row.name} /> : <p className="text-sm text-[#71717B]">Sign-in sheet is stored with this meeting.</p>}
          </DashboardPanel>
        </div>
        <div className="space-y-4">
          <DashboardPanel className="space-y-2 p-4">
            <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Mobile flow · facilitator in the field</h3>
            {["Open the meeting on mobile", "Share the QR code or tap each attendee", "Attendee signs on the facilitator device or their own after a push", "GPS and time recorded with every signature", "Meeting completes when the facilitator submits"].map((step, index) => (
              <p key={step} className="text-[12px] uppercase text-[#E4E4E7]">{index + 1}. {step}</p>
            ))}
            {talk.missing ? <p className="text-[12px] uppercase text-[#E0B15A]">Waiting · 1 signature missing</p> : <DashboardBadge pill variant="success">Done</DashboardBadge>}
          </DashboardPanel>
          <DashboardPanel className="space-y-2 p-4">
            <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Linked</h3>
            <p className="text-[12px] uppercase text-[#E4E4E7]">WO 46006011 · tank washout</p>
            <p className="text-[12px] text-[#71717B]">Permian Basin · {talk.location}</p>
            <p className="text-[12px] uppercase text-[#E4E4E7]">JSA-6611 · T. Whitlock</p>
            <DashboardBadge pill variant="error">Hard-gate</DashboardBadge>
            <p className="text-[12px] uppercase text-[#E4E4E7]">H2S emergency response plan V3.2 covered in this talk</p>
            <DashboardBadge pill variant="operations">In packet</DashboardBadge>
          </DashboardPanel>
        </div>
      </div>
    </div>
  );
}
