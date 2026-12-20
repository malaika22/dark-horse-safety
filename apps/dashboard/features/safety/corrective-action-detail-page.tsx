"use client";

import * as React from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { DashboardBadge, DashboardModal, DashboardPanel, DashboardSelectField, DashboardToolbarButton } from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { safetyRecordsApi, type CorrectiveAction } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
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
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div>
        <h1 className="font-sans text-[18px] font-[590] uppercase leading-none text-[#E4E4E7] md:text-[22px]">{row.id} · {row.description}</h1>
        <p className="text-xs uppercase text-[#71717B]">{row.source} {row.sourceRef} · {row.equipment} · owner {row.owner}</p>
        <div className="mt-2 flex gap-2">
          <DashboardBadge pill variant={row.status === "CLOSED" ? "success" : "warning"}>{row.status}</DashboardBadge>
          {row.status !== "CLOSED" ? <DashboardBadge pill variant="operations">Awaiting verification</DashboardBadge> : null}
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">
          <DashboardPanel className="space-y-2 p-4">
            <h3 className="text-xs uppercase text-white">Summary</h3>
            <p className="text-sm text-[#E4E4E7]">{row.summary}</p>
            <p className="text-xs text-[#71717B]">{row.sourceRef} · source record</p>
            {row.source === "INCIDENT" ? <button type="button" className="text-xs uppercase text-[#E6D7A2]" onClick={() => router.push(`/safety/incidents/${encodeURIComponent(row.sourceRef)}`)}>View incident</button> : null}
            <p className="text-sm text-white">{row.equipment}</p>
            <p className="text-sm text-white">{row.owner} · owner</p>
            <p className="text-sm text-white">{row.dueOn} · due {row.due}</p>
          </DashboardPanel>
          <DashboardPanel className="space-y-2 p-4">
            <h3 className="text-xs uppercase text-white">Completion evidence · Jun 13</h3>
            <p className="text-sm text-[#E4E4E7]">{row.note || "No completion note yet."}</p>
            {row.evidence.map((file) => <div key={file.name}><p className="text-sm text-white">{file.name}</p><p className="text-[12px] text-[#71717B]">{file.meta}</p></div>)}
          </DashboardPanel>
          <DashboardPanel className="p-4">
            <h3 className="text-xs uppercase text-white">Effectiveness review · after closure</h3>
            <p className="mt-2 text-sm text-white">30 days after closure</p>
            <DashboardBadge pill variant="operations">Not started</DashboardBadge>
            <p className="mt-2 text-xs text-[#71717B]">No repeat sensor faults on {row.equipment.split("·")[0]} and no related incidents</p>
          </DashboardPanel>
        </div>
        <div className="space-y-4">
          <DashboardPanel className="space-y-2 p-4">
            <h3 className="text-xs uppercase text-white">Verification · second person</h3>
            <div className="rounded-md border-[0.5px] border-[#6B5520] bg-[#3A3018] px-3 py-2 text-[12px] uppercase text-[#E6D7A2]">A corrective action closed by its owner is not verified. {row.owner} can't verify {row.id}</div>
            <p className="text-[12px] uppercase text-[#71717B]">Eligible: S. Nguyen · D. Reed · R. Crowford</p>
            <DashboardSelectField label="Verifier" placeholder="CHOOSE VERIFIER" value={verifier} onChange={(event) => setVerifier(event.target.value)} options={staff.filter((value) => !value.startsWith(row.owner)).map((value) => ({ value, label: value }))} />
            <div className="flex gap-2">
              <DashboardToolbarButton onClick={() => safetyRecordsApi.rejectAction(row.id).then((res) => setRow(res.data)).catch((error) => toastApiError(error))}>Reject</DashboardToolbarButton>
              <DashboardToolbarButton variant="primary" disabled={!verifier || ownerBlocked} onClick={verify}>Verify closure</DashboardToolbarButton>
            </div>
          </DashboardPanel>
          <DashboardPanel className="p-4">
            <h3 className="text-xs uppercase text-white">Closure</h3>
            <p className="mt-2 text-sm text-[#71717B]">{row.status === "CLOSED" ? row.due : "— closure date · set when verified"}</p>
            <p className="text-sm text-[#71717B]">{row.status === "CLOSED" ? row.owner : "— closed by"}</p>
          </DashboardPanel>
          <DashboardPanel className="space-y-2 p-4">
            <h3 className="text-xs uppercase text-white">History</h3>
            {row.history.map((item) => <div key={item.text}><p className="text-sm text-white">{item.text}</p><p className="text-[12px] text-[#71717B]">{item.meta}</p></div>)}
            <p className="text-[12px] uppercase text-[#E0B15A]">Awaiting second-person verification</p>
          </DashboardPanel>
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
