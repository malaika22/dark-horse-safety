"use client";

import * as React from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { DashboardBadge, DashboardModal, DashboardPanel, DashboardToolbarButton, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { safetyRecordsApi, type PermitDetail } from "@/lib/safety-records-api";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";
import { toastApiError } from "@/lib/toast";

function tone(status: string): DashboardBadgeVariant {
  if (["COMPLETE", "COMPLETED", "CONTROLLED", "SIGNED", "APPROVED", "SENT", "RECORDED"].includes(status)) return "success";
  if (["HARD-GATE", "MISSING CONTROL", "REJECTED", "NON-COMPLIANT"].includes(status)) return "error";
  // Pre-job check answers from the client's JSA form are facts, not a pass or fail.
  if (["NOT APPLICABLE", "YES", "NO", "N/A", "NA", "NONE"].includes(status)) return "review";
  if (status === "OVERRIDE" || status === "NOTIFIED" || status === "EXTENDED") return "operations";
  return "warning";
}

const field = "w-full rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 text-sm uppercase text-white";

export function PermitDetailPage() {
  const params = useParams<{ id: string }>();
  const search = useSearchParams();
  const router = useRouter();
  const [row, setRow] = React.useState<PermitDetail | null>(null);
  const [rejectOpen, setRejectOpen] = React.useState(false);
  const [extendOpen, setExtendOpen] = React.useState(false);
  const [overrideOpen, setOverrideOpen] = React.useState(false);
  const [returnOpen, setReturnOpen] = React.useState(false);
  const [denied, setDenied] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [expiry, setExpiry] = React.useState("TODAY · 6:00 PM");
  const [more, setMore] = React.useState(false);

  const load = React.useCallback(() => {
    safetyRecordsApi.permit(params.id).then((res) => setRow(res.data)).catch((error) => toastApiError(error));
  }, [params.id]);

  React.useEffect(() => { load(); }, [load]);
  React.useEffect(() => {
    if (search.get("reject") === "1") setRejectOpen(true);
    if (search.get("extend") === "1") setExtendOpen(true);
    if (search.get("override") === "1") setOverrideOpen(true);
  }, [search]);

  const approve = () => safetyRecordsApi.approvePermit(params.id).then((res) => setRow(res.data)).catch((error) => toastApiError(error));
  const reject = () => {
    if (!reason.trim()) return;
    safetyRecordsApi.rejectPermit(params.id, reason).then((res) => { setRow(res.data); setRejectOpen(false); setReason(""); }).catch((error) => toastApiError(error));
  };
  const extend = () => {
    if (!reason.trim() || !expiry.trim()) return;
    safetyRecordsApi.extendPermit(params.id, expiry, reason).then((res) => { setRow(res.data); setExtendOpen(false); setReason(""); }).catch((error) => toastApiError(error));
  };
  const override = () => {
    if (!reason.trim()) return;
    safetyRecordsApi.overridePermit(params.id, reason).then((res) => {
      if (res.data.denied) { setDenied(true); return; }
      setRow(res.data);
      setOverrideOpen(false);
      setDenied(false);
      setReason("");
    }).catch((error) => toastApiError(error));
  };
  const sendBack = () => {
    safetyRecordsApi.returnPermit(params.id, reason).then((res) => { setRow(res.data); setReturnOpen(false); setReason(""); }).catch((error) => toastApiError(error));
  };

  useSetHeaderActions(
    row ? (
      <div className="relative flex gap-2">
        <DashboardToolbarButton onClick={() => setMore((open) => !open)}>More</DashboardToolbarButton>
        <DashboardToolbarButton onClick={() => { setReason(""); setReturnOpen(true); }}>Return for correction</DashboardToolbarButton>
        {row.canExtend ? <DashboardToolbarButton onClick={() => { setReason(""); setExtendOpen(true); }}>Extend permit</DashboardToolbarButton> : null}
        <DashboardToolbarButton onClick={() => { setReason(""); setRejectOpen(true); }}>Reject</DashboardToolbarButton>
        <DashboardToolbarButton variant="primary" onClick={approve}>Approve</DashboardToolbarButton>
        {more ? (
          <div className="absolute right-0 top-11 z-30 w-52 rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] p-1">
            <button type="button" className="block w-full rounded px-3 py-2 text-left text-xs uppercase text-white hover:bg-[#27272A]" onClick={() => { setMore(false); setReason(""); setOverrideOpen(true); setDenied(false); }}>Override hard gate</button>
            <button type="button" className="block w-full rounded px-3 py-2 text-left text-xs uppercase text-white hover:bg-[#27272A]" onClick={() => router.push(`/operations/work-orders?q=${row.wo}`)}>View work order</button>
          </div>
        ) : null}
      </div>
    ) : null,
    [row, more],
  );

  if (!row) {
    return (
      <div className="overflow-x-hidden bg-[#09090B] p-5">
        <p className="font-sans text-[13px] uppercase text-[#71717B]">Loading review...</p>
      </div>
    );
  }

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-sans text-[22px] uppercase leading-7 text-[#E4E4E7]">{row.id}</h1>
          <p className="text-xs uppercase text-[#71717B]">{row.type} · {row.job} · WO {row.wo} · {row.customer} · {row.location}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <DashboardBadge pill variant="operations">{row.type}</DashboardBadge>
        <DashboardBadge pill variant={tone(row.status)}>{row.status}</DashboardBadge>
        {row.hardGate && !row.overridden ? <DashboardBadge pill variant="error">Hard-gate · can't clock in</DashboardBadge> : null}
        {row.overridden ? <DashboardBadge pill variant="warning">Overridden</DashboardBadge> : null}
        {row.nonCompliant ? <DashboardBadge pill variant="error">Non-compliant</DashboardBadge> : null}
        {row.expiring ? <DashboardBadge pill variant="error">{row.expiry}</DashboardBadge> : null}
        <span className="text-[12px] uppercase text-[#71717B]">Technician {row.technician} · {row.truck} · submitted {row.submittedWhen}</span>
        {row.queueIndex ? <span className="ml-auto text-[12px] uppercase text-[#71717B]">{row.queueIndex} of {row.queueTotal} pending{row.nextId ? ` · next ${row.nextId} · ${row.nextTechnician}` : ""}</span> : <span className="ml-auto text-[12px] uppercase text-[#71717B]">{row.status === "APPROVED" || row.status === "EXTEND" ? "Active permit · not in the review queue" : ""}</span>}
        {row.nextId ? <DashboardToolbarButton onClick={() => { if (row.nextId) router.push("/safety/permits/" + encodeURIComponent(row.nextId)); }}>Next</DashboardToolbarButton> : null}
      </div>
      {row.overridden ? (
        <div className="rounded-lg border-[0.5px] border-[#6B5520] bg-[#3A3018] px-4 py-3 text-[12px] uppercase text-[#E6D7A2]">
          <p>Overridden Jun 13 · R. Crowford · reason: {row.overrideReason}</p>
          <p className="text-[#C7B27A]">{row.technician} can clock in · WO {row.wo} flagged non-compliant · safety admin and leadership notified · {row.id} still needs review</p>
        </div>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">
          <DashboardPanel className="space-y-3 p-4">
            <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>{row.type === "PTW" ? "Submitted permit · read-only" : "Submitted form · read-only"}</h3>
            {row.fields.map((item) => (
              <div key={item.label} className="border-b-[0.5px] border-[#18181B] py-2">
                <p className="text-sm text-white">{item.value}</p>
                <p className="text-[12px] uppercase text-[#71717B]">{item.label}</p>
              </div>
            ))}
          </DashboardPanel>
          {row.photos?.length ? (
            <DashboardPanel className="space-y-3 p-4">
              <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Photos and signatures · {row.photos.length}</h3>
              <div className="grid grid-cols-2 gap-2">
                {row.photos.map((photo) => (
                  <a key={photo.url} href={photo.url} target="_blank" rel="noreferrer" className="block">
                    <img src={photo.url} alt={photo.name || photo.columnName} className="h-32 w-full rounded-md object-cover" />
                    <p className="mt-1 text-[12px] uppercase text-[#71717B]">{photo.name || photo.columnName}</p>
                  </a>
                ))}
              </div>
            </DashboardPanel>
          ) : null}
          {row.sections.map((section) => (
            <DashboardPanel key={section.title} className="space-y-3 p-4">
              <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>{section.title}</h3>
              {section.items.map((item, index) => (
                <div key={`${item.title}-${index}`} className="flex items-start justify-between gap-3 border-b-[0.5px] border-[#18181B] py-2">
                  <div>
                    <p className="text-sm text-white">{item.title}</p>
                    {item.note ? <p className="text-[12px] uppercase text-[#71717B]">{item.note}</p> : null}
                  </div>
                  <DashboardBadge pill variant={tone(item.status)}>{item.status}</DashboardBadge>
                </div>
              ))}
            </DashboardPanel>
          ))}
        </div>
        <div className="space-y-4">
          <DashboardPanel className="space-y-3 p-4">
            <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Sign-offs</h3>
            {row.signoffs.map((person, index) => (
              <div key={`${person.name}-${index}`} className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-sm text-white">{person.name} · {person.role}</p>
                  <p className="text-[12px] uppercase text-[#71717B]">{person.meta}</p>
                </div>
                <DashboardBadge pill variant={tone(person.status)}>{person.status}</DashboardBadge>
              </div>
            ))}
          </DashboardPanel>
          <DashboardPanel className="space-y-2 p-4">
            <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Linked work order</h3>
            <p className="text-sm text-white">WO {row.wo} · {row.job}</p>
            <p className="text-[12px] uppercase text-[#71717B]">{row.customer} · {row.location} · {row.date}</p>
            <DashboardToolbarButton onClick={() => router.push(`/operations/work-orders?q=${row.wo}`)}>View work order</DashboardToolbarButton>
          </DashboardPanel>
          <DashboardPanel className="space-y-3 p-4">
            <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Review history</h3>
            {row.history.map((item, index) => (
              <div key={`${item.title}-${index}`} className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-sm text-white">{item.title}</p>
                  <p className="text-[12px] uppercase text-[#71717B]">{item.meta}</p>
                </div>
                {item.badge ? <DashboardBadge pill variant={tone(item.badge)}>{item.badge}</DashboardBadge> : null}
              </div>
            ))}
          </DashboardPanel>
          {row.priorOverrides.length ? (
            <DashboardPanel className="space-y-2 p-4">
              <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Gate overrides · last 30 days</h3>
              {row.priorOverrides.map((item) => (
                <div key={item.title}>
                  <p className="text-sm text-white">{item.title}</p>
                  <p className="text-[12px] uppercase text-[#71717B]">{item.meta}</p>
                </div>
              ))}
            </DashboardPanel>
          ) : null}
        </div>
      </div>

      <DashboardModal open={rejectOpen} onClose={() => setRejectOpen(false)} title={`Reject ${row.id}`} footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={() => setRejectOpen(false)}>Cancel</DashboardToolbarButton><DashboardToolbarButton variant="primary" disabled={!reason.trim()} onClick={reject}>Reject</DashboardToolbarButton></div>}>
        <p className="text-[12px] uppercase text-[#71717B]">Sends the form back as rejected. {row.technician} stays blocked.</p>
        <p className="mt-3 text-[12px] uppercase text-[#71717B]">Form</p>
        <p className="rounded-md bg-[#18181B] px-3 py-2 text-sm text-white">{row.id} · {row.technician} · WO {row.wo}</p>
        <label className="mt-3 block text-[12px] uppercase text-[#71717B]">Reason *<textarea value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Required · sent to the technician with the rejection" className={`${field} mt-1`} /></label>
        <p className="mt-2 text-[12px] uppercase text-[#71717B]">Reject stays disabled until a reason is entered. {row.technician} stays blocked at the gate.</p>
      </DashboardModal>

      <DashboardModal open={extendOpen} onClose={() => setExtendOpen(false)} title={`Extend ${row.id}`} footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={() => setExtendOpen(false)}>Cancel</DashboardToolbarButton><DashboardToolbarButton variant="primary" disabled={!reason.trim() || !expiry.trim()} onClick={extend}>Extend permit</DashboardToolbarButton></div>}>
        <p className="text-[12px] uppercase text-[#71717B]">PTW only · new expiry and reason required</p>
        <p className="mt-3 text-[12px] uppercase text-[#71717B]">Current expiry</p>
        <p className="rounded-md bg-[#18181B] px-3 py-2 text-sm text-white">{row.expiry || "TODAY · 3:55 PM · IN 1H 42M"}</p>
        <label className="mt-3 block text-[12px] uppercase text-[#71717B]">New expiry *<input value={expiry} onChange={(event) => setExpiry(event.target.value)} className={`${field} mt-1`} /></label>
        <label className="mt-3 block text-[12px] uppercase text-[#71717B]">Reason *<textarea value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Bracket weld running long. Gas re-test passed." className={`${field} mt-1`} /></label>
        <p className="mt-2 text-[12px] uppercase text-[#71717B]">Extensions are logged on the permit and sent to {row.technician} and the supervisor.</p>
      </DashboardModal>

      <DashboardModal open={overrideOpen} onClose={() => { setOverrideOpen(false); setDenied(false); }} title={denied ? "Override hard gate" : `Override hard gate · ${row.technician}`} footer={denied ? <div className="flex justify-end"><DashboardToolbarButton onClick={() => { setOverrideOpen(false); setDenied(false); }}>Close</DashboardToolbarButton></div> : <div className="flex justify-end gap-2"><DashboardToolbarButton onClick={() => setOverrideOpen(false)}>Cancel</DashboardToolbarButton><DashboardToolbarButton variant="primary" disabled={!reason.trim()} onClick={override}>Override — I understand</DashboardToolbarButton></div>}>
        {denied ? (
          <div className="rounded-md border-[0.5px] border-[#6B3030] bg-[#3A1C1C] px-3 py-2 text-[12px] uppercase text-[#F3C7C7]">
            <p>You don't have permission to override a hard gate</p>
            <p className="mt-1">Contact your supervisor or safety admin. {row.technician} stays blocked until {row.id} is approved.</p>
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            <p className="text-[12px] uppercase text-[#71717B]">Admin only · recorded against your name</p>
            <p className="text-white">Technician · {row.technician} · {row.truck}</p>
            <p className="text-white">Blocked by · {row.id} — not yet approved</p>
            <p className="text-white">Work order · WO {row.wo} · {row.customer} · {row.location}</p>
            <p className="text-white">Submitted · {row.submittedWhen}</p>
            <div className="rounded-md border-[0.5px] border-[#6B3030] bg-[#3A1C1C] px-3 py-2 text-[12px] uppercase text-[#F3C7C7]">Overriding lets {row.technician} clock in without an approved JSA. The job will be flagged non-compliant and this override will be recorded against your name.</div>
            <label className="block text-[12px] uppercase text-[#71717B]">Reason for override (required)<textarea value={reason} onChange={(event) => setReason(event.target.value)} placeholder={`Required · why ${row.technician} must start before ${row.id} is approved`} className={`${field} mt-1`} /></label>
            <p className="text-[12px] uppercase text-[#71717B]">Authorised by · R. Crowford · auto, current user</p>
            <p className="text-[12px] uppercase text-[#71717B]">Logged on {row.id} and WO {row.wo} · notifies safety admin and leadership immediately · WO flagged non-compliant</p>
          </div>
        )}
      </DashboardModal>

      <DashboardModal open={returnOpen} onClose={() => setReturnOpen(false)} title={`Return ${row.id}`} footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={() => setReturnOpen(false)}>Cancel</DashboardToolbarButton><DashboardToolbarButton variant="primary" onClick={sendBack}>Return for correction</DashboardToolbarButton></div>}>
        <p className="text-[12px] uppercase text-[#71717B]">Sends the form back to {row.technician}. The hard gate stays until it is approved.</p>
        <textarea value={reason} onChange={(event) => setReason(event.target.value)} placeholder="What needs to be corrected" className={`${field} mt-3`} />
      </DashboardModal>
    </div>
  );
}
