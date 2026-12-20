"use client";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import { DashboardBadge, DashboardDataTable, DashboardStatCell, DashboardStatGrid, DashboardStatRow, DashboardPanel, DashboardToolbarButton, type DashboardBadgeVariant, type DashboardDataTableColumn } from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { safetyRecordsApi, type AuditRecord } from "@/lib/safety-records-api";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";
import { toastApiError } from "@/lib/toast";
import { PageLoader } from "@/features/loading/brand-loader";

function tone(value: string): DashboardBadgeVariant {
  if (value === "MAJOR" || value === "OPEN") return "error";
  if (value === "MINOR") return "warning";
  if (value === "CLOSED") return "success";
  return "operations";
}

export function AuditDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [audit, setAudit] = React.useState<AuditRecord | null>(null);
  const [selected, setSelected] = React.useState(0);
  React.useEffect(() => {
    if (!params.id) return;
    safetyRecordsApi.audit(params.id).then((res) => setAudit(res.data)).catch((error) => toastApiError(error));
  }, [params.id]);
  useSetHeaderActions(
    <div className="flex gap-2">
      <DashboardToolbarButton onClick={() => audit && safetyRecordsApi.addFinding(audit.id).then((res) => setAudit(res.data)).catch((error) => toastApiError(error))}>Add finding</DashboardToolbarButton>
      <DashboardToolbarButton variant="primary" disabled={Boolean(audit && audit.open > 0)} onClick={() => audit && safetyRecordsApi.closeAudit(audit.id).then((res) => setAudit(res.data)).catch((error) => toastApiError(error))}>Close audit</DashboardToolbarButton>
    </div>,
    [audit],
  );
  if (!audit) {
    return <PageLoader label="Loading audit" />;
  }
  const finding = audit.items[selected];
  const columns: DashboardDataTableColumn<(typeof audit.items)[number]>[] = [
    { id: "id", className: "w-[48px]", header: "#", cell: (row) => row.id },
    { id: "text", className: "w-[40%]", header: "Finding", cell: (row) => <div className="whitespace-normal"><p>{row.text}</p>{row.clause ? <p className="text-[12px] text-[#71717B]">{row.clause}</p> : null}</div> },
    { id: "severity", className: "w-[100px]", header: "Severity", cell: (row) => <DashboardBadge pill variant={tone(row.severity)}>{row.severity}</DashboardBadge> },
    { id: "owner", className: "w-[130px]", header: "Owner", cell: (row) => <span className="whitespace-nowrap">{row.owner}</span> },
    { id: "due", className: "w-[80px]", header: "Due", cell: (row) => <span className="whitespace-nowrap">{row.due}</span> },
    { id: "status", className: "w-[100px]", header: "Status", cell: (row) => <DashboardBadge pill variant={tone(row.status)}>{row.status}</DashboardBadge> },
  ];
  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div>
        <h1 className="font-sans text-[22px] uppercase leading-7 text-[#E4E4E7]">{audit.name}</h1>
        <p className="text-xs uppercase text-[#71717B]">{audit.type} · auditor {audit.auditor} · {audit.date} · scope {audit.scope}</p>
        <div className="mt-2 flex gap-2">
          <DashboardBadge pill variant={tone(audit.status)}>{audit.status}</DashboardBadge>
          <span className="text-xs text-[#71717B]">{audit.findings} findings · {audit.open} open</span>
        </div>
      </div>
      <DashboardStatGrid>
        <DashboardStatRow columns={4}>
          <DashboardStatCell icon="document" title="Findings" value={String(audit.items.length)} meta={`${audit.open} open`} />
          <DashboardStatCell icon="alert" title="Major" value={String(audit.items.filter((i) => /major|critical|high/i.test(i.severity)).length)} meta="Fix before next job" />
          <DashboardStatCell icon="time" title="Minor" value={String(audit.items.filter((i) => /minor|medium|low/i.test(i.severity)).length)} meta="Within 30 days" />
          <DashboardStatCell icon="folder" title="Observation" value={String(audit.items.filter((i) => /observ/i.test(i.severity)).length)} meta="No corrective action required" />
        </DashboardStatRow>
      </DashboardStatGrid>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-3">
          <DashboardDataTable fixedLayout columns={columns} rows={audit.items} getRowId={(row) => row.id} onRowClick={(row) => setSelected(audit.items.findIndex((item) => item.id === row.id))} />
          <p className="text-[12px] uppercase text-[#E6D7A2]">Closing the audit needs every finding closed with evidence</p>
        </div>
        {finding ? (
          <div className="space-y-4">
            <DashboardPanel className="space-y-2 p-4">
              <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Finding {finding.id}</h3>
              <p className="text-sm text-white">{finding.text}</p>
              {finding.clause ? <p className="text-[12px] text-[#71717B]">{finding.clause}</p> : null}
              <DashboardBadge pill variant={tone(finding.severity)}>{finding.severity}</DashboardBadge>
              <p className="text-sm text-white">{finding.owner} · due {finding.due}</p>
              {finding.action ? <button type="button" className="text-xs uppercase text-[#E6D7A2]" onClick={() => router.push(`/safety/corrective-actions/${finding.action}`)}>{finding.action} · open</button> : <p className="text-xs text-[#71717B]">None yet · required to close</p>}
              <p className="text-[12px] uppercase text-[#71717B]">Evidence of closure · {finding.evidence ?? "None yet"}</p>
              <div className="flex gap-2">
                <DashboardToolbarButton onClick={() => safetyRecordsApi.addFindingEvidence(audit.id, finding.id).then((res) => setAudit(res.data)).catch((error) => toastApiError(error))}>Add evidence</DashboardToolbarButton>
                <DashboardToolbarButton disabled={finding.status === "CLOSED"} onClick={() => safetyRecordsApi.closeFinding(audit.id, finding.id).then((res) => setAudit(res.data)).catch((error) => toastApiError(error))}>Close finding</DashboardToolbarButton>
              </div>
            </DashboardPanel>
            {audit.photos?.length ? (
              <DashboardPanel className="space-y-2 p-4">
                <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Photos · {audit.photos.length}</h3>
                {audit.photos.map((photo) => (
                  <a key={photo.url} href={photo.url} target="_blank" rel="noreferrer" className="block">
                    <img src={photo.url} alt={photo.name} className="h-28 w-full rounded-md object-cover" />
                    <p className="mt-1 text-[12px] uppercase text-[#71717B]">{photo.name}</p>
                  </a>
                ))}
              </DashboardPanel>
            ) : null}
            <DashboardPanel className="space-y-2 p-4">
              <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Finding history</h3>
              <p className="text-sm text-white">Finding logged</p>
              <p className="text-[12px] text-[#71717B]">{audit.auditor} · {audit.date}</p>
              <p className="text-sm text-white">Assigned to {finding.owner} · due {finding.due}</p>
              {finding.action ? <p className="text-sm text-white">Linked to {finding.action}</p> : null}
            </DashboardPanel>
          </div>
        ) : <p className="text-sm text-[#71717B]">This audit has no open finding detail.</p>}
      </div>
    </div>
  );
}
