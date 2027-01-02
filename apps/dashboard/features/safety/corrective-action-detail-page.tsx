"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ApiError } from "@dark-horse-safety/api-client";
import { DashboardBadge, DashboardPanel, DashboardToolbarButton } from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { useSession } from "@/features/app-shell/session-context";
import { safetyRecordsApi, type CorrectiveAction } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
import { LoadPage, useLoadFailure } from "@/features/records/load-failed";
import { SectionHead } from "@/features/dashboard/cockpit-ui";
import { SafetyFormModal } from "@/features/safety/safety-form-modal";
import { sourceHref, useStaffUsers } from "@/features/safety/corrective-actions-page";
import { listBackHref } from "@/lib/use-url-search";
import { RecordLink } from "@/features/records/record-parts";
import { formatYardDate, formatYardDateTime } from "@/lib/yard-time";
import { RecordSkeleton } from "@/features/loading/skeletons";

const CLIENT_REASON = "From the client's records · read-only";
type Modal = "" | "complete" | "verify" | "reject" | "extend" | "reassign";

export function CorrectiveActionDetailPage() {
  const params = useParams<{ id: string }>();
  const { user } = useSession();
  const role = user?.role?.toUpperCase() ?? "";
  // Changing actions is for admins and supervisors (the API refuses everyone else).
  const canManage = ["ADMIN", "SUPERVISOR"].includes(role);
  const staff = useStaffUsers();
  const id = decodeURIComponent(params.id ?? "");
  const [row, setRow] = React.useState<CorrectiveAction | null>(null);
  const [missing, setMissing] = React.useState(false);
  const failure = useLoadFailure();
  const [modal, setModal] = React.useState<Modal>("");

  React.useEffect(() => {
    if (!id) return;
    safetyRecordsApi.action(id).then((res) => setRow(res.data)).catch((error) => {
      if (error instanceof ApiError && error.status === 404) setMissing(true);
      else failure.fail(error);
    });
  }, [id, failure.tries, failure.fail]);

  const editable = Boolean(row && canManage && !row.client && row.open);
  const reason = row?.client ? CLIENT_REASON : row && !row.open ? `${row.status.toLowerCase()}` : "";
  const pending = row?.status === "PENDING CLOSURE";
  const done = (res: { data: CorrectiveAction }) => { setRow((prev) => ({ ownerHref: prev?.ownerHref, ...res.data })); setModal(""); };

  useSetHeaderActions(
    row && canManage ? (
      <div className="flex gap-2">
        <DashboardToolbarButton disabled={!editable} title={reason} onClick={() => setModal("reassign")}>Reassign</DashboardToolbarButton>
        <DashboardToolbarButton disabled={!editable} title={reason} onClick={() => setModal("extend")}>Extend due date</DashboardToolbarButton>
        {pending ? (
          <DashboardToolbarButton variant="primary" disabled={!editable} title={reason} onClick={() => setModal("verify")}>Verify closure</DashboardToolbarButton>
        ) : (
          <DashboardToolbarButton variant="primary" disabled={!editable} title={reason} onClick={() => setModal("complete")}>Mark complete</DashboardToolbarButton>
        )}
      </div>
    ) : null,
    [row, canManage, editable, reason, pending],
  );

  if (missing) {
    return (
      <div className="space-y-3 bg-[#09090B] p-5">
        <p className="text-sm uppercase text-white">Corrective action {id} doesn&apos;t exist</p>
        <Link href={listBackHref("/safety/corrective-actions")} className="page-link text-xs uppercase text-[#C8C8C8]">Back to corrective actions</Link>
      </div>
    );
  }
  if (!row) {
    return <LoadPage what="corrective action" failure={failure} skeleton={<RecordSkeleton what="the corrective action" look="page" facts={0} left={[7, 3]} right={[4, 3]} columns="lg:grid-cols-[minmax(0,1fr)_320px]" />} />;
  }

  const source = sourceHref(row);
  const closure = row.verifiedAt ? formatYardDateTime(row.verifiedAt) : row.status === "RECORDED" ? "Not recorded" : "— Set when verified";
  return (
    <div className="overflow-x-hidden bg-[#09090B] p-5">
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-5">
          <section>
            <SectionHead title={`${row.id} · ${row.summary || row.description}`} href={source ?? undefined} action="View source record" />
            <DashboardPanel className="divide-y-[0.5px] divide-transparent px-4 py-2">
              <KV label="Status" value={<span className="flex flex-wrap gap-2"><DashboardBadge variant={row.status === "CLOSED" ? "success" : "warning"}>{row.status}</DashboardBadge>{pending ? <DashboardBadge variant="warning">Awaiting verification</DashboardBadge> : null}</span>} />
              <KV label="Source record" value={source ? <Link href={source} className="page-link">{row.source} {row.sourceRef}</Link> : `${row.source} ${row.sourceRef}`} />
              <KV label="Description" value={row.description} />
              <KV label="Owner" value={<RecordLink href={row.ownerHref}>{row.owner}</RecordLink>} />
              <KV label="Source date" value={formatYardDate(row.assignedOn)} />
              <KV label="Due date" value={formatYardDate(row.dueOn)} />
              <KV label="Equipment" value={row.equipment || "—"} />
              {row.client ? <KV label="Record" value={CLIENT_REASON} /> : null}
            </DashboardPanel>
          </section>
          {row.note ? (
            <section>
              <SectionHead title="Source note" />
              <DashboardPanel className="p-4"><p className="text-[12px] uppercase text-[#E4E4E7]">{row.note}</p></DashboardPanel>
            </section>
          ) : null}
          <section>
            <SectionHead title="Completion evidence" />
            <DashboardPanel className="space-y-2 p-4">
              {row.evidence.length ? row.evidence.map((file, i) => (
                <div key={i} className="rounded-md bg-[#09090B] px-3 py-2 text-[12px]">
                  <p className="text-[#E4E4E7]">{file.name}</p>
                  <p className="uppercase text-[#A1A1AA]">{file.by ? `${file.by} · ${formatYardDateTime(file.at)}` : file.meta}</p>
                </div>
              )) : <p className="text-[12px] uppercase text-[#A1A1AA]">{row.client ? "Not recorded" : "None yet · added when the action is marked complete"}</p>}
            </DashboardPanel>
          </section>
        </div>
        <div className="space-y-5">
          <section>
            <SectionHead title="Verification · second person" />
            <DashboardPanel className="space-y-3 p-4">
              <p className="text-[12px] uppercase text-[#E4E4E7]">An admin or supervisor other than the person who marked it complete, and other than its owner, verifies it.</p>
              <KV label="Verification" value={row.verification === "NOT RECORDED" ? "Not recorded" : row.verification} />
              {row.completedBy ? <KV label="Completed by" value={`${row.completedBy} · ${formatYardDateTime(row.completedAt)}`} /> : null}
              {canManage && pending ? (
                <div className="grid grid-cols-2 gap-2">
                  <DashboardToolbarButton disabled={!editable} title={reason} onClick={() => setModal("reject")}>Reject</DashboardToolbarButton>
                  <DashboardToolbarButton variant="primary" disabled={!editable} title={reason} onClick={() => setModal("verify")}>Verify closure</DashboardToolbarButton>
                </div>
              ) : null}
            </DashboardPanel>
          </section>
          <section>
            <SectionHead title="Closure" />
            <DashboardPanel className="px-4 py-2">
              <KV label="Closure date" value={closure} />
              <KV label="Closed by" value={row.verifiedBy ?? (row.status === "RECORDED" ? "Not recorded" : "—")} />
            </DashboardPanel>
          </section>
          <section>
            <SectionHead title="History" />
            <DashboardPanel className="divide-y-[0.5px] divide-[#27272A] px-4">
              {row.history.map((item, i) => (
                <div key={i} className="py-2.5">
                  <p className="text-[12px] uppercase text-[#E4E4E7]">{item.text}</p>
                  <p className="text-[12px] uppercase text-[#A1A1AA]">{[item.by && `${item.by} · ${formatYardDateTime(item.at)}`, item.meta].filter(Boolean).join(" · ") || "—"}</p>
                </div>
              ))}
            </DashboardPanel>
          </section>
        </div>
      </div>
      <SafetyFormModal open={modal === "complete"} onClose={() => setModal("")} title={`Mark complete · ${row.id}`} submitLabel="Mark complete" fields={[{ name: "note", label: "What was done (completion evidence)", type: "textarea", required: true }]} onSubmit={(v) => safetyRecordsApi.completeAction(row.id, v.note).then(done)} />
      <SafetyFormModal open={modal === "verify"} onClose={() => setModal("")} title={`Verify closure · ${row.id} · you are recorded as the verifier`} submitLabel="Verify closure" fields={[{ name: "note", label: "Verification note", type: "textarea" }]} onSubmit={(v) => safetyRecordsApi.verifyAction(row.id, { note: v.note }).then(done)} />
      <SafetyFormModal open={modal === "reject"} onClose={() => setModal("")} title={`Reject completion · ${row.id}`} submitLabel="Reject" fields={[{ name: "reason", label: "Reason", type: "textarea", required: true }]} onSubmit={(v) => safetyRecordsApi.rejectAction(row.id, v.reason).then(done)} />
      <SafetyFormModal open={modal === "extend"} onClose={() => setModal("")} title={`Extend due date by 7 days · ${row.id}`} submitLabel="Extend" fields={[{ name: "reason", label: "Reason", type: "textarea", required: true }]} onSubmit={(v) => safetyRecordsApi.extendAction(row.id, v.reason).then(done)} />
      <SafetyFormModal open={modal === "reassign"} onClose={() => setModal("")} title={`Reassign · ${row.id}`} submitLabel="Reassign" fields={[{ name: "ownerId", label: "New owner", type: "select", required: true, options: staff.filter((person) => person.id !== row.ownerId).map((person) => ({ value: person.id, label: person.name })) }]} onSubmit={(v) => safetyRecordsApi.reassignAction(row.id, v.ownerId).then(done)} />
    </div>
  );
}

function KV({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[140px_minmax(0,1fr)] gap-3 py-2 font-sans text-[12px] uppercase leading-5">
      <span className="text-[#A1A1AA]">{label}</span>
      <span className="break-words text-[#E4E4E7]">{value}</span>
    </div>
  );
}
