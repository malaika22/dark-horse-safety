"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ApiError } from "@dark-horse-safety/api-client";
import { DashboardBadge, DashboardDataTable, DashboardStatCell, DashboardStatGrid, DashboardStatRow, DashboardPanel, DashboardToolbarButton, type DashboardBadgeVariant, type DashboardDataTableColumn } from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { useSession } from "@/features/app-shell/session-context";
import { safetyRecordsApi, type AuditItem, type AuditRecord } from "@/lib/safety-records-api";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";
import { toastApiError } from "@/lib/toast";
import { LoadPage, useLoadFailure } from "@/features/records/load-failed";
import { SafetyFormModal } from "@/features/safety/safety-form-modal";
import { listBackHref } from "@/lib/use-url-search";
import { PointLink, RecordLink } from "@/features/records/record-parts";
import { formatYardDate, formatYardDateTime } from "@/lib/yard-time";
import { PanelBones, RecordSkeleton, TableBones } from "@/features/loading/skeletons";

type Photo = { url: string; columnName: string | null; kind: string | null };

function tone(value: string): DashboardBadgeVariant {
  if (value === "OPEN") return "error";
  if (value === "CLOSED" || value === "PASS") return "success";
  return "operations";
}

const CLIENT_REASON = "From the client's records · read-only";

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <DashboardPanel className="space-y-2 p-4">
      <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>{title}</h3>
      {children}
    </DashboardPanel>
  );
}

function KV({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[130px_minmax(0,1fr)] gap-3 py-1 text-[12px] uppercase leading-5">
      <span className="text-[#A1A1AA]">{label}</span>
      <span className="break-words text-[#E4E4E7]">{value || "—"}</span>
    </div>
  );
}

function AuditSkeleton() {
  return (
    <RecordSkeleton what="the audit" look="page" facts={0} tiles={4}>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">
          <TableBones cols={4} />
          <PanelBones lines={8} />
        </div>
        <div className="space-y-4">
          <PanelBones lines={4} />
        </div>
      </div>
    </RecordSkeleton>
  );
}

export function AuditDetailPage() {
  const params = useParams<{ id: string }>();
  const { user } = useSession();
  // Writing audits is for admins and supervisors (the API refuses everyone else).
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const id = decodeURIComponent(params.id ?? "");
  const [audit, setAudit] = React.useState<AuditRecord | null>(null);
  const [missing, setMissing] = React.useState(false);
  const failure = useLoadFailure();
  const [photos, setPhotos] = React.useState<Photo[]>([]);
  const [selected, setSelected] = React.useState(-1);
  const [modal, setModal] = React.useState<"" | "finding" | "evidence" | "closeFinding" | "closeAudit">("");
  React.useEffect(() => {
    if (!id) return;
    safetyRecordsApi.audit(id).then((res) => setAudit(res.data)).catch((error) => {
      if (error instanceof ApiError && error.status === 404) setMissing(true);
      else failure.fail(error);
    });
    // Photos and signatures through the media controller, not kept on the audit.
    safetyRecordsApi.auditPhotos(id).then((res) => setPhotos(res.data)).catch(() => setPhotos([]));
  }, [id, failure.tries, failure.fail]);
  const editable = Boolean(audit && canManage && !audit.client && audit.status !== "CLOSED");
  const reason = audit?.client ? CLIENT_REASON : audit?.status === "CLOSED" ? "Audit closed" : "";
  useSetHeaderActions(
    audit && canManage ? (
      <div className="flex gap-2">
        <DashboardToolbarButton disabled={!editable} title={reason} onClick={() => setModal("finding")}>Add finding</DashboardToolbarButton>
        <DashboardToolbarButton variant="primary" disabled={!editable || audit.open > 0} title={reason || (audit.open > 0 ? "Close every open finding first" : "")} onClick={() => setModal("closeAudit")}>Close audit</DashboardToolbarButton>
      </div>
    ) : null,
    [audit, canManage, editable, reason],
  );
  if (missing) {
    return (
      <div className="space-y-3 bg-[#09090B] p-5">
        <p className="text-sm uppercase text-white">Audit {id} doesn&apos;t exist</p>
        <Link href={listBackHref("/safety/audits")} className="text-xs uppercase text-[#E6D7A2]">Back to audits</Link>
      </div>
    );
  }
  if (!audit) {
    return <LoadPage what="audit" failure={failure} skeleton={<AuditSkeleton />} />;
  }
  const index = selected >= 0 ? selected : Math.max(0, audit.items.findIndex((item) => item.status === "OPEN"));
  const finding: AuditItem | undefined = audit.items[index];
  const detail = audit.detail;
  const links = audit.links;
  const person = (name?: string) => (name ? links?.people[name] : null);
  const passed = audit.items.filter((item) => item.status === "PASS").length;
  const na = audit.items.filter((item) => item.status === "N/A").length;
  const done = (res: { data: AuditRecord }) => { setAudit((prev) => ({ links: prev?.links, ...res.data })); setModal(""); };
  const columns: DashboardDataTableColumn<AuditItem>[] = [
    { id: "id", className: "w-[64px]", header: "#", cell: (row) => <span className="whitespace-nowrap">{row.id}</span> },
    { id: "text", className: "w-[55%]", header: "Question / finding", cell: (row) => <p className="whitespace-normal">{row.text}</p> },
    { id: "answer", className: "w-[130px]", header: "Answer", cell: (row) => row.answer || "Added in app" },
    { id: "status", className: "w-[100px]", header: "Status", cell: (row) => <DashboardBadge variant={tone(row.status)}>{row.status}</DashboardBadge> },
  ];
  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div>
        <h1 className="font-sans text-[22px] uppercase leading-7 text-[#E4E4E7]">{audit.id}</h1>
        <p className="text-xs uppercase text-[#A1A1AA]">{audit.name} · {audit.type} · auditor <RecordLink href={person(detail?.names?.auditor)}>{audit.auditor}</RecordLink> · {[formatYardDate(audit.dateOn), audit.sent?.time].filter(Boolean).join(", ")} · scope {audit.scope || "—"} <PointLink point={audit.sent?.gps}>Where it was filled in</PointLink></p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <DashboardBadge variant={tone(audit.status)}>{audit.status}</DashboardBadge>
          <span className="text-xs text-[#A1A1AA]">{audit.findings} finding{audit.findings === 1 ? "" : "s"} · {audit.open} open</span>
          {audit.client ? <span className="text-xs uppercase text-[#A1A1AA]">{CLIENT_REASON}</span> : null}
        </div>
      </div>
      <DashboardStatGrid>
        <DashboardStatRow columns={4}>
          <DashboardStatCell icon="document" title="Questions" value={String(audit.questions)} meta="Answered on the form" />
          <DashboardStatCell icon="alert" title="Failed" value={String(audit.findings)} meta={`${audit.open} open`} />
          <DashboardStatCell icon="folder" title="Passed" value={String(passed)} />
          <DashboardStatCell icon="time" title="Not applicable" value={String(na)} />
        </DashboardStatRow>
      </DashboardStatGrid>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">
          <DashboardDataTable fixedLayout columns={columns} rows={audit.items} getRowId={(row) => row.id} emptyMessage="No questions or findings on this audit" onRowClick={(row) => setSelected(audit.items.findIndex((item) => item.id === row.id))} />
          {!audit.client ? <p className="text-[12px] uppercase text-[#E6D7A2]">Closing the audit needs every finding closed with evidence</p> : null}
          <Panel title="Audit record">
            <KV label="Audit ID" value={audit.id} />
            <KV label="Form" value={audit.name} />
            <KV label="Date" value={formatYardDate(audit.dateOn)} />
            <KV label="Status on form" value={audit.client ? audit.formStatus || "Not recorded" : "—"} />
            <KV label="Company audited" value={detail?.company && <RecordLink href={links?.customer}>{detail.company}</RecordLink>} />
            <KV label="Employee audited" value={detail?.employeeAudited && <RecordLink href={person(detail.names?.employeeAudited)}>{detail.employeeAudited}</RecordLink>} />
            <KV label="Work order" value={detail?.wo && <RecordLink href={links?.job}>{detail.wo}</RecordLink>} />
            {links?.jobCustomer ? <KV label="Customer of the job" value={<RecordLink href={links.jobCustomer.href}>{links.jobCustomer.name}</RecordLink>} /> : null}
            <KV label="Asset on location" value={detail?.asset && <RecordLink href={links?.assets[detail.asset]}>{detail.asset}</RecordLink>} />
          </Panel>
          {detail?.comments || detail?.issues.length ? (
            <Panel title="Comments and issues · as written">
              {detail.issues.length ? <ul className="list-disc pl-4 text-[12px] uppercase text-[#E4E4E7]">{detail.issues.map((issue) => <li key={issue}>{issue}</li>)}</ul> : null}
              {detail.comments ? <p className="whitespace-pre-line text-sm text-white">{detail.comments.replace(/;\s*/g, "\n")}</p> : null}
            </Panel>
          ) : null}
          {detail?.fields.length ? (
            <Panel title="Form fields">
              {detail.fields.map((field) => <KV key={field.label} label={field.label} value={field.value} />)}
            </Panel>
          ) : null}
          {detail?.checks.length ? (
            <Panel title={`Equipment checks · ${detail.checks.length}`}>
              {detail.checks.map((check, i) => (
                <div key={`${check.check}-${check.serial}-${i}`} className="rounded-md bg-[#09090B] px-3 py-2 text-[12px] uppercase">
                  <p className="text-[#E4E4E7]">{check.check} · {check.serial || "No serial"} · {check.condition || "Condition not recorded"}</p>
                  <p className="text-[#A1A1AA]">{check.answers.map((answer) => `${answer.label}: ${answer.value}`).join(" · ")}</p>
                </div>
              ))}
            </Panel>
          ) : null}
        </div>
        <div className="space-y-4">
          {finding ? (
            <Panel title={`${finding.id} · ${finding.status}`}>
              <p className="text-sm text-white">{finding.text}</p>
              <p className="text-[12px] uppercase text-[#A1A1AA]">Answer · {finding.answer || "Added in app"}{finding.addedBy ? ` · ${finding.addedBy} · ${formatYardDateTime(finding.addedAt)}` : ""}</p>
              {finding.action ? <Link href={`/safety/corrective-actions/${encodeURIComponent(finding.action)}`} className="block text-xs uppercase text-[#E6D7A2]">{finding.action} · open</Link> : null}
              {finding.status === "OPEN" || finding.status === "CLOSED" ? (
                <>
                  <p className="text-[12px] uppercase text-[#A1A1AA]">Evidence of closure</p>
                  {finding.evidence?.length ? finding.evidence.map((item, i) => (
                    <div key={i} className="rounded-md bg-[#09090B] px-3 py-2 text-[12px]">
                      <p className="text-[#E4E4E7]">{item.note}</p>
                      <p className="uppercase text-[#A1A1AA]">{item.by} · {formatYardDateTime(item.at)}</p>
                    </div>
                  )) : <p className="text-[12px] uppercase text-[#A1A1AA]">{audit.client ? "Not recorded" : "None yet"}</p>}
                  {finding.closedBy ? <p className="text-[12px] uppercase text-[#A1A1AA]">Closed by {finding.closedBy} · {formatYardDateTime(finding.closedAt)}</p> : null}
                  {canManage && finding.status === "OPEN" ? (
                    <div className="flex gap-2">
                      <DashboardToolbarButton disabled={!editable} title={reason} onClick={() => setModal("evidence")}>Add evidence</DashboardToolbarButton>
                      <DashboardToolbarButton disabled={!editable || !finding.evidence?.length} title={reason || (!finding.evidence?.length ? "Add evidence first" : "")} onClick={() => setModal("closeFinding")}>Close finding</DashboardToolbarButton>
                    </div>
                  ) : null}
                </>
              ) : null}
            </Panel>
          ) : null}
          {detail?.signers.length ? (
            <Panel title="Signed by">
              {detail.signers.map((signer) => <KV key={signer.role} label={signer.role} value={signer.name} />)}
              <p className="text-[12px] uppercase text-[#A1A1AA]">The form records no signing time; the audit is dated {formatYardDate(audit.dateOn)}.</p>
            </Panel>
          ) : null}
          {photos.length ? (
            <Panel title={`Photos and signatures · ${photos.length}`}>
              {photos.map((photo) => (
                <a key={photo.url} href={photo.url} target="_blank" rel="noreferrer" className="block">
                  <img src={photo.url} alt={photo.columnName ?? "Audit photo"} className="h-28 w-full rounded-md object-cover" />
                  <p className="mt-1 text-[12px] uppercase text-[#A1A1AA]">{photo.columnName || photo.kind || "Photo"}</p>
                </a>
              ))}
            </Panel>
          ) : null}
          {audit.history?.length ? (
            <Panel title="History">
              {audit.history.map((item, i) => (
                <div key={i}>
                  <p className="text-sm text-white">{item.text}</p>
                  <p className="text-[12px] uppercase text-[#A1A1AA]">{item.by} · {formatYardDateTime(item.at)}</p>
                </div>
              ))}
            </Panel>
          ) : null}
        </div>
      </div>
      <SafetyFormModal open={modal === "finding"} onClose={() => setModal("")} title={`Add finding · ${audit.id}`} submitLabel="Add finding" fields={[{ name: "text", label: "Finding", type: "textarea", required: true }]} onSubmit={(v) => safetyRecordsApi.addFinding(audit.id, v.text).then(done)} />
      {finding ? (
        <>
          <SafetyFormModal open={modal === "evidence"} onClose={() => setModal("")} title={`Evidence · ${finding.id}`} submitLabel="Add evidence" fields={[{ name: "note", label: "What was done, and where the proof is kept", type: "textarea", required: true }]} onSubmit={(v) => safetyRecordsApi.addFindingEvidence(audit.id, finding.id, v.note).then(done)} />
          <SafetyFormModal open={modal === "closeFinding"} onClose={() => setModal("")} title={`Close ${finding.id}? You are recorded as closing it.`} submitLabel="Close finding" fields={[]} onSubmit={() => safetyRecordsApi.closeFinding(audit.id, finding.id).then(done)} />
        </>
      ) : null}
      <SafetyFormModal open={modal === "closeAudit"} onClose={() => setModal("")} title={`Close audit ${audit.id}? You are recorded as closing it.`} submitLabel="Close audit" fields={[]} onSubmit={() => safetyRecordsApi.closeAudit(audit.id).then(done)} />
    </div>
  );
}
