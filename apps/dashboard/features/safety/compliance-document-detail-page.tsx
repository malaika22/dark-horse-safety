"use client";

import * as React from "react";
import { useParams } from "next/navigation";
import { DashboardBadge, DashboardMenuPopover, DashboardModal, DashboardPanel, DashboardToolbarButton, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { safetyRecordsApi, type ComplianceDoc } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";

function badgeTone(value: string): DashboardBadgeVariant {
  const text = value.toUpperCase();
  if (text.includes("CURRENT") || text.includes("COMPLETE")) return "success";
  if (text.includes("HOLD") || text.includes("MISMATCH") || text.includes("BLOCK")) return "error";
  if (text.includes("SUPERSED")) return "operations";
  return "warning";
}

export function ComplianceDocumentDetailPage() {
  const params = useParams<{ id: string }>();
  const [doc, setDoc] = React.useState<ComplianceDoc | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [resolveOpen, setResolveOpen] = React.useState(false);
  const [waiveOpen, setWaiveOpen] = React.useState(false);
  const [more, setMore] = React.useState(false);
  const [reason, setReason] = React.useState("TECHNICIAN PICKED THE PREVIOUS DAY'S WORK ORDER ON MOBILE");
  const [waiveReason, setWaiveReason] = React.useState("");
  const moreRef = React.useRef<HTMLButtonElement>(null);

  const load = React.useCallback(() => {
    if (!params.id) return;
    safetyRecordsApi.document(params.id).then((res) => setDoc(res.data)).catch((error) => toastApiError(error));
  }, [params.id]);

  React.useEffect(() => { load(); }, [load]);

  function release() {
    if (!doc) return;
    setBusy(true);
    safetyRecordsApi.resolveDocumentWith(doc.id, {
      resolution: `CORRECT THE REFERENCE TO ${doc.woNumber} (WORK ORDER ON FILE)`,
      reason,
    }).then((res) => { setDoc(res.data); setResolveOpen(false); }).catch((error) => toastApiError(error)).finally(() => setBusy(false));
  }

  useSetHeaderActions(
    doc ? (
      <div className="flex flex-wrap gap-2">
        <DashboardToolbarButton ref={moreRef} onClick={() => setMore((value) => !value)}>More</DashboardToolbarButton>
        <DashboardMenuPopover open={more} onClose={() => setMore(false)} anchorRef={moreRef} items={[
          { id: "request", label: "Request from technician", onSelect: () => safetyRecordsApi.requestDocument(doc.id).then((res) => setDoc(res.data)).catch((error) => toastApiError(error)) },
          { id: "waive", label: "Waive with reason", onSelect: () => setWaiveOpen(true) },
          { id: "audit", label: "View audit trail", onSelect: () => document.getElementById("audit-trail")?.scrollIntoView({ behavior: "smooth" }) },
        ]} />
        <DashboardToolbarButton onClick={() => window.print()}>Download</DashboardToolbarButton>
        <DashboardToolbarButton>Replace</DashboardToolbarButton>
        <DashboardToolbarButton variant="primary" disabled={!doc.mismatch || busy} onClick={() => setResolveOpen(true)}>Resolve WO mismatch</DashboardToolbarButton>
      </div>
    ) : null,
    [doc, busy, more, reason],
  );

  if (!doc) {
    return (
      <div className="overflow-x-hidden bg-shell p-3 sm:p-6">
        <p className="font-sans text-[12px] uppercase tracking-[-0.02em] text-[#959597]">Loading document...</p>
      </div>
    );
  }
  const detail = doc.detail;

  return (
    <div className="space-y-4 overflow-x-hidden bg-shell p-3 sm:space-y-5 sm:p-6">
      <div>
        <h1 className="font-sans text-[18px] font-[590] uppercase leading-none tracking-[-0.02em] text-[#FDFDFF] md:text-[22px]">{doc.id}</h1>
        <p className="text-xs uppercase tracking-wide text-[#959597]">{detail.subtitle}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {detail.badges.map((badge) => <DashboardBadge key={badge} variant={badgeTone(badge)}>{badge}</DashboardBadge>)}
          <span className="text-xs text-[#959597]">SUBMITTED BY {doc.submittedAt}</span>
        </div>
      </div>
      {detail.payrollBanner ? <div className="rounded-lg border border-[#6B5A2E] bg-[#3A3218] px-4 py-3 text-xs uppercase tracking-wide text-[#E6D7A2]">{detail.payrollBanner}</div> : null}
      {detail.mismatchBanner ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#6B3030] bg-[#3A1C1C] px-4 py-3 text-xs uppercase tracking-wide text-[#F3C7C7]">
          <span>{detail.mismatchBanner}</span>
          <DashboardToolbarButton variant="primary" disabled={busy} onClick={() => setResolveOpen(true)}>Resolve WO mismatch</DashboardToolbarButton>
        </div>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <DashboardPanel className="p-4">
          <div className="mb-3 flex justify-between text-[11px] uppercase tracking-wide text-[#959597]">
            <span>{detail.fileName}</span><span>Page 1 of 1 · 100%</span>
          </div>
          <div className="space-y-3 rounded-lg bg-[#141414] p-6">
            <p className="text-center text-sm text-[#C8C8C8]">Midland Gas Detection Services</p>
            <h2 className="text-center text-lg text-white">Calibration Certificate</h2>
            {detail.preview.map((row) => (
              <div key={row.label} className={`flex justify-between gap-4 border-b border-[#2A2A2A] py-2 text-sm ${row.highlight ? "bg-[#3A3218] px-2" : ""}`}>
                <span className="text-[#959597]">{row.label}</span>
                <span className="text-right text-white">{row.value}</span>
              </div>
            ))}
          </div>
        </DashboardPanel>
        <div className="space-y-4">
          <DashboardPanel className="space-y-3 p-4">
            <h3 className="text-xs uppercase tracking-wide text-white">Fields</h3>
            {detail.fields.map((field) => (
              <div key={field.label} className="border-b border-[#2A2A2A] pb-2">
                <p className="text-[10px] uppercase tracking-wide text-[#959597]">{field.label}</p>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <p className="text-sm text-white">{field.value}</p>
                  {field.badge ? <DashboardBadge variant={badgeTone(field.badge)}>{field.badge}</DashboardBadge> : null}
                </div>
              </div>
            ))}
          </DashboardPanel>
          <DashboardPanel className="space-y-3 p-4">
            <h3 className="text-xs uppercase tracking-wide text-white">Version history</h3>
            {detail.versions.map((version) => (
              <div key={version.name} className="flex items-start justify-between gap-2 border-b border-[#2A2A2A] pb-2">
                <div>
                  <p className="text-sm text-white">{version.name}</p>
                  <p className="text-[11px] text-[#959597]">{version.meta}</p>
                </div>
                <DashboardBadge variant={badgeTone(version.state)}>{version.state}</DashboardBadge>
              </div>
            ))}
          </DashboardPanel>
          <DashboardPanel id="audit-trail" className="space-y-3 p-4">
            <h3 className="text-xs uppercase tracking-wide text-white">Audit trail</h3>
            {detail.audit.map((entry) => (
              <div key={entry.title} className="flex items-start justify-between gap-2 border-b border-[#2A2A2A] pb-2">
                <div>
                  <p className="text-sm text-white">{entry.title}</p>
                  <p className="text-[11px] text-[#959597]">{entry.meta}</p>
                </div>
                {entry.badge ? <DashboardBadge variant={badgeTone(entry.badge)}>{entry.badge}</DashboardBadge> : null}
              </div>
            ))}
          </DashboardPanel>
        </div>
      </div>
      <DashboardModal
        open={resolveOpen}
        onClose={() => setResolveOpen(false)}
        title={`RESOLVE WO MISMATCH · ${doc.id}`}
        footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={() => setResolveOpen(false)}>Cancel</DashboardToolbarButton><DashboardToolbarButton variant="primary" disabled={busy || !reason.trim()} onClick={release}>Resolve and release payroll</DashboardToolbarButton></div>}
      >
        <p className="mb-3 text-[11px] uppercase text-[#959597]">Unlocks payroll for {doc.woNumber} once saved</p>
        <label className="block text-[11px] uppercase text-[#959597]">Document references</label>
        <p className="mb-3 rounded-md bg-[#2A2A2A] px-3 py-2 text-sm text-white">WO 46005949 · NOT A PERMIAN BASIN WO THIS CYCLE</p>
        <label className="block text-[11px] uppercase text-[#959597]">Resolution *</label>
        <p className="mb-3 rounded-md bg-[#2A2A2A] px-3 py-2 text-sm text-white">CORRECT THE REFERENCE TO {doc.woNumber} (WORK ORDER ON FILE)</p>
        <label className="block text-[11px] uppercase text-[#959597]">Reason *</label>
        <textarea value={reason} onChange={(event) => setReason(event.target.value)} className="mb-2 w-full rounded-md border border-[#3E3E3E] bg-[#1A1A1A] px-3 py-2 text-sm text-white" />
        <p className="text-[11px] uppercase text-[#959597]">Logged: who resolved · reason · timestamp. Payroll for {doc.woNumber} is released.</p>
      </DashboardModal>
      <DashboardModal
        open={waiveOpen}
        onClose={() => setWaiveOpen(false)}
        title="WAIVE WITH REASON"
        footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={() => setWaiveOpen(false)}>Cancel</DashboardToolbarButton><DashboardToolbarButton variant="primary" disabled={!waiveReason.trim()} onClick={() => safetyRecordsApi.waiveDocument(doc.id, waiveReason).then((res) => { setDoc(res.data); setWaiveOpen(false); }).catch((error) => toastApiError(error))}>Waive</DashboardToolbarButton></div>}
      >
        <textarea value={waiveReason} onChange={(event) => setWaiveReason(event.target.value)} placeholder="Reason" className="w-full rounded-md border border-[#3E3E3E] bg-[#1A1A1A] px-3 py-2 text-sm text-white" />
      </DashboardModal>
    </div>
  );
}
