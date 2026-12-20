"use client";

import * as React from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { DashboardBadge, DashboardModal, DashboardPanel, DashboardSelectField, DashboardToolbarButton } from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { safetyRecordsApi, type CorrectiveAction } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
import { SectionHead } from "@/features/dashboard/cockpit-ui";
import { useStaffNames } from "@/lib/use-staff-names";


export function CorrectiveActionDetailPage() {
  const params = useParams<{ id: string }>();
  const staff = useStaffNames();
  const search = useSearchParams();
  const router = useRouter();
  const [row, setRow] = React.useState<CorrectiveAction | null>(null);
  const [verifyOpen, setVerifyOpen] = React.useState(search.get("verify") === "1");
  const [verifier, setVerifier] = React.useState("");
  const [note, setNote] = React.useState("");
  const [warning, setWarning] = React.useState("");

  const load = React.useCallback(() => {
    if (!params.id) return;
    safetyRecordsApi.action(params.id).then((res) => setRow(res.data)).catch((error) => toastApiError(error));
  }, [params.id]);
  React.useEffect(() => { load(); }, [load]);

  const [reassignOpen, setReassignOpen] = React.useState(search.get("reassign") === "1");
  const [newOwner, setNewOwner] = React.useState("");
  const ownerBlocked = Boolean(verifier) && Boolean(row?.owner) && verifier.startsWith(row?.owner ?? "");
  const reassign = () => {
    if (!row || !newOwner) return;
    safetyRecordsApi.reassignAction(row.id, newOwner).then((res) => { setRow(res.data); setReassignOpen(false); }).catch((error) => toastApiError(error));
  };
  const verify = () => {
    if (!row || !verifier || ownerBlocked) return;
    safetyRecordsApi.verifyAction(row.id, { verifier, note }).then((res) => {
      if (res.data.blocked) { setWarning(res.data.message ?? "Owner cannot verify"); return; }
      setRow(res.data);
      setVerifyOpen(false);
    }).catch((error) => toastApiError(error));
  };

  useSetHeaderActions(
    row ? (
      <div className="flex gap-2">
        <DashboardToolbarButton onClick={() => setReassignOpen(true)}>Reassign</DashboardToolbarButton>
        <DashboardToolbarButton variant="primary" disabled={!verifier || ownerBlocked} onClick={verify}>Verify closure</DashboardToolbarButton>
      </div>
    ) : null,
    [row, verifier],
  );

  if (!row) {
    return (
      <div className="overflow-x-hidden bg-[#09090B] p-5">
        <p className="font-sans text-[13px] uppercase text-[#71717B]">Loading corrective action...</p>
      </div>
    );
  }

  return (
    <div className="overflow-x-hidden bg-[#09090B] p-5">
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-5">
          <section>
            <SectionHead title={`${row.id} · ${row.summary || row.description}`} href={row.source === "INCIDENT" ? `/safety/incidents/${encodeURIComponent(row.sourceRef)}` : undefined} action="View source record" />
            <DashboardPanel className="divide-y-[0.5px] divide-transparent px-4 py-2">
              <KV label="Status" value={<span className="flex flex-wrap gap-2"><DashboardBadge pill variant={row.status === "CLOSED" ? "success" : "warning"}>{row.status}</DashboardBadge>{row.status !== "CLOSED" ? <DashboardBadge pill variant="warning">Awaiting verification</DashboardBadge> : null}</span>} />
              <KV label="Source record" value={`${row.source} ${row.sourceRef}`} />
              <KV label="Description" value={row.description} />
              <KV label="Assigned owner" value={row.owner} />
              <KV label="Due date" value={`${row.dueOn} · ${row.due}`} />
              <KV label="Equipment" value={row.equipment || "—"} />
            </DashboardPanel>
          </section>
          <section>
            <SectionHead title="Completion evidence" />
            <DashboardPanel className="space-y-2 p-4">
              <p className="text-[12px] uppercase text-[#E4E4E7]">{row.note || "No completion note yet."}</p>
              {row.evidence.map((file) => (
                <div key={file.name} className="flex items-center justify-between rounded-md bg-[#09090B] px-3 py-2 text-[12px] uppercase">
                  <span className="text-[#E4E4E7]">{file.name}</span>
                  <span className="text-[#71717B]">{file.meta}</span>
                </div>
              ))}
            </DashboardPanel>
          </section>
          <section>
            <SectionHead title="Effectiveness review · after closure" />
            <DashboardPanel className="px-4 py-2">
              <KV label="Status" value={<DashboardBadge pill variant="operations">Not started</DashboardBadge>} />
              <KV label="Review due" value="30 days after closure" />
              <KV label="What it checks" value={`No repeat faults on ${(row.equipment || "the equipment").split("·")[0]} and no related incidents`} />
              <KV label="Reviewer" value="Assigned when the action is verified" />
            </DashboardPanel>
          </section>
        </div>
        <div className="space-y-5">
          <section>
            <SectionHead title="Verification · second person" />
            <DashboardPanel className="space-y-3 p-4">
              <p className="text-[12px] uppercase text-[#E4E4E7]">A corrective action closed by its owner is not verified. {row.owner} can&apos;t verify {row.id}.</p>
              <DashboardSelectField label="Verifier" placeholder="CHOOSE VERIFIER" value={verifier} onChange={(event) => setVerifier(event.target.value)} options={staff.filter((value) => !value.startsWith(row.owner)).map((value) => ({ value, label: value }))} />
              <p className="text-[12px] uppercase text-[#71717B]">Eligible: S. Nguyen · D. Reed · R. Crowford</p>
              <div className="grid grid-cols-2 gap-2">
                <DashboardToolbarButton onClick={() => safetyRecordsApi.rejectAction(row.id).then((res) => setRow(res.data)).catch((error) => toastApiError(error))}>Reject</DashboardToolbarButton>
                <DashboardToolbarButton variant="primary" disabled={!verifier || ownerBlocked} onClick={verify}>Verify closure</DashboardToolbarButton>
              </div>
            </DashboardPanel>
          </section>
          <section>
            <SectionHead title="Closure" />
            <DashboardPanel className="px-4 py-2">
              <KV label="Closure date" value={row.status === "CLOSED" ? row.due : "— Set when verified"} />
              <KV label="Closed by" value={row.status === "CLOSED" ? row.owner : "—"} />
            </DashboardPanel>
          </section>
          <section>
            <SectionHead title="History" />
            <DashboardPanel className="divide-y-[0.5px] divide-[#27272A] px-4">
              {row.history.map((item) => (
                <div key={item.text} className="py-2.5">
                  <p className="text-[12px] uppercase text-[#E4E4E7]">{item.text}</p>
                  <p className="text-[12px] uppercase text-[#71717B]">{item.meta}</p>
                </div>
              ))}
              {row.status !== "CLOSED" ? <p className="py-2.5 text-[12px] uppercase text-[#E4E4E7]">Awaiting second-person verification</p> : null}
            </DashboardPanel>
          </section>
        </div>
      </div>
      <DashboardModal
        open={verifyOpen}
        onClose={() => setVerifyOpen(false)}
        title={`VERIFY CLOSURE · ${row.id}`}
        footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={() => setVerifyOpen(false)}>Cancel</DashboardToolbarButton><DashboardToolbarButton variant="primary" disabled={!verifier || ownerBlocked} onClick={verify}>Verify closure</DashboardToolbarButton></div>}
      >
        <p className="mb-3 text-[12px] uppercase text-[#71717B]">Verification needs a second person</p>
        <label className="text-[12px] uppercase text-[#71717B]">Owner</label>
        <p className="mb-3 rounded-md bg-[#18181B] px-3 py-2 text-sm text-white">{row.owner}</p>
        <DashboardSelectField label="Verifier" value={verifier} onChange={(event) => setVerifier(event.target.value)} options={staff.map((value) => ({ value, label: value }))} />
        {ownerBlocked || warning ? <div className="my-3 rounded-md border-[0.5px] border-[#6B3030] bg-[#3A1C1C] px-3 py-2 text-[12px] uppercase text-[#F3C7C7]">You own {row.id} · this wouldn't be verified. A corrective action closed by the person who owns it is not verified. Ask S. Nguyen, D. Reed or R. Crowford to verify.</div> : null}
        <label className="text-[12px] uppercase text-[#71717B]">Verification note</label>
        <textarea value={note} onChange={(event) => setNote(event.target.value)} className="mt-1 w-full rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 text-sm text-white" />
        <p className="mt-2 text-[12px] uppercase text-[#71717B]">On verification the closure date is set automatically and the effectiveness review is scheduled for 30 days later.</p>
      </DashboardModal>
      <DashboardModal
        open={reassignOpen}
        onClose={() => setReassignOpen(false)}
        title={`REASSIGN · ${row.id}`}
        footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={() => setReassignOpen(false)}>Cancel</DashboardToolbarButton><DashboardToolbarButton variant="primary" disabled={!newOwner} onClick={reassign}>Reassign</DashboardToolbarButton></div>}
      >
        <DashboardSelectField label="New owner" placeholder="CHOOSE OWNER" value={newOwner} onChange={(event) => setNewOwner(event.target.value)} options={staff.filter((value) => value !== row.owner).map((value) => ({ value, label: value }))} />
      </DashboardModal>
    </div>
  );
}

function KV({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[140px_minmax(0,1fr)] gap-3 py-2 font-sans text-[12px] uppercase leading-5">
      <span className="text-[#71717B]">{label}</span>
      <span className="text-[#E4E4E7]">{value}</span>
    </div>
  );
}
