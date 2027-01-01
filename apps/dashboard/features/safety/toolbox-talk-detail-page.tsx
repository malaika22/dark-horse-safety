"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ApiError } from "@dark-horse-safety/api-client";
import { DashboardBadge, DashboardDataTable, DashboardPanel, DashboardToolbarButton, type DashboardBadgeVariant, type DashboardDataTableColumn } from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { useSession } from "@/features/app-shell/session-context";
import { safetyRecordsApi, type ToolboxTalk } from "@/lib/safety-records-api";
import { formatYardDate } from "@/lib/yard-time";
import { listBackHref } from "@/lib/use-url-search";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";
import { RecordLink } from "@/features/records/record-parts";
import { toastApiError } from "@/lib/toast";
import { RecordSkeleton } from "@/features/loading/skeletons";
import { LoadPage, useLoadFailure } from "@/features/records/load-failed";

function roleTone(role: string): DashboardBadgeVariant {
  if (role === "MISSING") return "error";
  if (role === "FACILITATOR") return "success";
  return "operations";
}

function PanelTitle({ children }: { children: React.ReactNode }) {
  return <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>{children}</h3>;
}

const cell = (value: string) => (/[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

/** The attendance list as CSV (every row is already loaded). */
function exportSheet(talk: ToolboxTalk) {
  const lines = [
    ["Meeting", "Roster", "Date", "Topic", "Facilitator", "Attendee", "Company", "Signed", "Method"],
    ...talk.attendance.map((row) => [talk.id, talk.rosterNumber ?? "", talk.dateOn, talk.topic, talk.facilitator, row.name, row.company ?? "", row.signed ? "Yes" : "No", row.method]),
  ];
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([lines.map((line) => line.map(cell).join(",")).join("\n")], { type: "text/csv;charset=utf-8" }));
  link.download = `${talk.id}-sign-in.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
}

export function ToolboxTalkDetailPage() {
  const params = useParams<{ id: string }>();
  const { user } = useSession();
  // Attendance and completing are for admins and supervisors (the API refuses everyone else).
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [talk, setStored] = React.useState<ToolboxTalk | null>(null);
  // A change answers without the links; they stay as they were read.
  const setTalk = (next: ToolboxTalk) => setStored((prev) => ({ links: prev?.links, ...next }));
  const [notFound, setNotFound] = React.useState(false);
  const failure = useLoadFailure();
  const [name, setName] = React.useState("");
  const id = params.id ? decodeURIComponent(params.id) : "";

  React.useEffect(() => {
    if (!id) return;
    safetyRecordsApi
      .talk(encodeURIComponent(id))
      .then((res) => setTalk(res.data))
      .catch((error) => {
        if (error instanceof ApiError && error.status === 404) setNotFound(true);
        else failure.fail(error);
      });
  }, [id, failure.tries, failure.fail]);

  const locked = talk?.readOnlyReason ?? (talk?.status === "COMPLETE" ? "This meeting is complete." : undefined);
  const canEdit = canManage && !locked;

  useSetHeaderActions(
    talk ? (
      <div className="flex flex-wrap gap-2">
        <DashboardToolbarButton disabled={!talk.attendance.length} onClick={() => exportSheet(talk)}>Export sign-in sheet • CSV</DashboardToolbarButton>
        {canManage ? (
          <DashboardToolbarButton variant="primary" disabled={!canEdit || !talk.attendance.length} title={locked ?? (talk.attendance.length ? undefined : "Add an attendee first.")} onClick={() => safetyRecordsApi.completeTalk(encodeURIComponent(talk.id)).then((res) => setTalk(res.data)).catch((error) => toastApiError(error))}>Mark complete</DashboardToolbarButton>
        ) : null}
      </div>
    ) : null,
    [talk, canManage, canEdit, locked],
  );

  if (notFound) {
    return (
      <div className="space-y-3 overflow-x-hidden bg-[#09090B] p-5">
        <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">Toolbox talk {id} doesn&apos;t exist.</p>
        <Link href={listBackHref("/safety/toolbox-talks")} className="page-link text-[13px] uppercase text-[#C8C8C8]">Back to toolbox talks</Link>
      </div>
    );
  }
  if (!talk) {
    return <LoadPage what="toolbox talk" failure={failure} skeleton={<RecordSkeleton what="the toolbox talk" look="page" facts={0} left={[3, 6]} right={[3]} columns="lg:grid-cols-[minmax(0,1fr)_320px]" />} />;
  }
  const columns: DashboardDataTableColumn<(typeof talk.attendance)[number]>[] = [
    { id: "name", header: "Attendee", cell: (row) => <RecordLink href={row.employeeId && `/hr/employees/${row.employeeId}`}>{row.name}</RecordLink> },
    { id: "company", header: "Company", cell: (row) => row.company || "—" },
    { id: "signed", header: "Signed", cell: (row) => (row.signed ? "Yes" : "No") },
    { id: "method", header: "Method", cell: (row) => row.method },
    { id: "role", header: "Role", cell: (row) => <DashboardBadge variant={roleTone(row.role)}>{row.role}</DashboardBadge> },
  ];
  const before = [formatYardDate(talk.dateOn), talk.location !== "—" && talk.location].filter(Boolean).join(" · ");
  const after = [talk.rosterNumber && `roster ${talk.rosterNumber}`, talk.source].filter(Boolean).map((fact) => ` · ${fact}`).join("");

  function add(event: React.FormEvent) {
    event.preventDefault();
    if (!talk || !name.trim()) return;
    safetyRecordsApi.addAttendee(encodeURIComponent(talk.id), name.trim()).then((res) => { setTalk(res.data); setName(""); }).catch((error) => toastApiError(error));
  }

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div>
        <h1 className="font-sans text-[22px] uppercase leading-7 text-[#E4E4E7]">{talk.id} · {talk.topic}</h1>
        <p className="text-xs uppercase text-[#A1A1AA]">{before} · facilitator <RecordLink href={talk.links?.people[talk.instructor ?? talk.facilitator]}>{talk.facilitator}</RecordLink>{after}</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <DashboardBadge variant={talk.missing ? "warning" : talk.status === "COMPLETE" ? "success" : "operations"}>{talk.status}</DashboardBadge>
          <span className="text-[12px] uppercase text-[#A1A1AA]">{talk.attendance.length} attendees · expected {talk.expected || "not recorded"}</span>
          {talk.missing ? <DashboardBadge variant="error">{talk.absences} missing</DashboardBadge> : null}
        </div>
        {talk.readOnlyReason ? <p className="mt-2 text-[12px] uppercase text-[#E6D7A2]">{talk.readOnlyReason}</p> : null}
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">
          <DashboardPanel className="space-y-2 p-4">
            <PanelTitle>Topic and content</PanelTitle>
            <p className="text-[12px] uppercase text-[#E4E4E7]">{talk.topic}</p>
            {talk.agenda.map((line, index) => <p key={index} className="text-[12px] uppercase text-[#E4E4E7]">{index + 1}. {line}</p>)}
            {talk.notes ? <p className="text-xs uppercase text-[#E6D7A2]">{talk.notes}</p> : null}
          </DashboardPanel>
          <DashboardPanel className="space-y-3 p-4">
            <PanelTitle>Attendance · {talk.attendance.length}{talk.expected ? ` of ${talk.expected}` : ""}</PanelTitle>
            {canEdit ? (
              <form className="flex gap-2" onSubmit={add}>
                <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Attendee name" className="min-w-0 flex-1 rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 text-sm text-white" />
                <DashboardToolbarButton type="submit" disabled={!name.trim()}>Add attendee</DashboardToolbarButton>
              </form>
            ) : null}
            {talk.attendance.length ? <DashboardDataTable fixedLayout columns={columns} rows={talk.attendance} getRowId={(row) => row.id ?? row.name} /> : <p className="text-sm text-[#A1A1AA]">No attendees recorded yet.</p>}
          </DashboardPanel>
        </div>
        <DashboardPanel className="space-y-2 p-4">
          <PanelTitle>History</PanelTitle>
          {talk.history?.length ? talk.history.map((item, index) => (
            <div key={index}><p className="text-[12px] uppercase text-[#E4E4E7]">{item.text}</p><p className="text-[12px] uppercase text-[#A1A1AA]">{item.meta}</p></div>
          )) : <p className="text-sm text-[#A1A1AA]">{talk.readOnlyReason ? "Loaded from the client's training rosters; no changes in the app." : "No changes yet."}</p>}
        </DashboardPanel>
      </div>
    </div>
  );
}
