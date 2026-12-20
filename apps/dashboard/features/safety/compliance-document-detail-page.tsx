"use client";

import * as React from "react";
import { useParams } from "next/navigation";
import { DashboardBadge, DashboardMenuPopover, DashboardModal, DashboardPanel, DashboardToolbarButton, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { safetyRecordsApi, type ComplianceDoc } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
import { assetUrl } from "@/lib/api";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";
import { crmApi } from "@/lib/crm-api";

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
  const fileRef = React.useRef<HTMLInputElement>(null);

  async function replace(file: File) {
    if (!doc) return;
    setBusy(true);
    try {
      const contentBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      const uploaded = await crmApi.uploadFile({ folder: "safety-documents", fileName: file.name, mimeType: file.type || undefined, contentBase64 });
      const res = await safetyRecordsApi.replaceDocument(doc.id, { fileName: uploaded.data.fileName, url: uploaded.data.url });
      setDoc(res.data);
    } catch (error) {
      toastApiError(error);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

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

  // Only uploaded replacements carry a file; older records print the page instead.
  const fileUrl = doc?.detail.versions.find((version) => version.state === "CURRENT")?.url;
  useSetHeaderActions(
    doc ? (
      <div className="flex flex-wrap gap-2">
        <DashboardToolbarButton ref={moreRef} onClick={() => setMore((value) => !value)}>More</DashboardToolbarButton>
        <DashboardMenuPopover open={more} onClose={() => setMore(false)} anchorRef={moreRef} items={[
          { id: "request", label: "Request from technician", onSelect: () => safetyRecordsApi.requestDocument(doc.id).then((res) => setDoc(res.data)).catch((error) => toastApiError(error)) },
          { id: "waive", label: "Waive with reason", onSelect: () => setWaiveOpen(true) },
          { id: "audit", label: "View audit trail", onSelect: () => document.getElementById("audit-trail")?.scrollIntoView({ behavior: "smooth" }) },
        ]} />
        <DashboardToolbarButton onClick={() => (fileUrl ? window.open(assetUrl(fileUrl), "_blank", "noopener") : window.print())}>Download</DashboardToolbarButton>
        <DashboardToolbarButton disabled={busy} onClick={() => fileRef.current?.click()}>Replace</DashboardToolbarButton>
        <input ref={fileRef} type="file" accept=".pdf,image/*" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) void replace(file); }} />
        <DashboardToolbarButton variant="primary" disabled={!doc.mismatch || busy} onClick={() => setResolveOpen(true)}>Resolve WO mismatch</DashboardToolbarButton>
      </div>
    ) : null,
    [doc, busy, more, reason],
  );

  if (!doc) {
    return (
      <div className="overflow-x-hidden bg-[#09090B] p-5">
        <p className="font-sans text-[13px] uppercase text-[#71717B]">Loading document...</p>
      </div>
    );
  }
  const detail = doc.detail;

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div>
        <h1 className="font-sans text-[22px] uppercase leading-7 text-[#E4E4E7]">{doc.id}</h1>
        <p className="mt-1 font-sans text-[14px] uppercase text-[#A1A1AA]">{detail.subtitle.replace(/_/g, " ")}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {detail.badges.map((badge) => <DashboardBadge pill key={badge} variant={badgeTone(badge)}>{badge}</DashboardBadge>)}
          <span className="text-xs text-[#71717B]">SUBMITTED BY {doc.submittedAt}</span>
        </div>
      </div>
      {detail.payrollBanner ? <div className="rounded-lg border-[0.5px] border-[#6B5A2E] bg-[#3A3218] px-4 py-3 text-xs uppercase tracking-wide text-[#E6D7A2]">{detail.payrollBanner}</div> : null}
      {detail.mismatchBanner ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border-[0.5px] border-[#6B3030] bg-[#3A1C1C] px-4 py-3 text-xs uppercase tracking-wide text-[#F3C7C7]">
          <span>{detail.mismatchBanner}</span>
          <DashboardToolbarButton variant="primary" disabled={busy} onClick={() => setResolveOpen(true)}>Resolve WO mismatch</DashboardToolbarButton>
        </div>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <DashboardPanel className="p-4">
          <div className="mb-3 flex justify-between text-[12px] uppercase tracking-wide text-[#71717B]">
            <span>{detail.fileName.replace(/_/g, " ")}</span><span>Page 1 of 1 · 100%</span>
          </div>
          <div className="space-y-3 rounded-lg bg-[#141414] p-6">
            <h2 className="text-center text-lg uppercase text-white">{doc.documentType.replace(/_/g, " ")}</h2>
            {detail.preview.map((row) => (
              <div key={row.label} className={`flex justify-between gap-4 border-b-[0.5px] border-[#18181B] py-2 text-sm ${row.highlight ? "bg-[#3A3218] px-2" : ""}`}>
                <span className="text-[#71717B]">{row.label}</span>
                <span className="text-right text-white">{row.value}</span>
              </div>
            ))}
            {detail.table ? (
              <div className="pt-3">
                <h3 className="mb-2 text-xs uppercase tracking-wide text-white">{detail.table.title}</h3>
                <div className="max-h-[420px] overflow-auto rounded-md border-[0.5px] border-[#27272A] [scrollbar-width:thin]">
                  <table className="w-full border-collapse text-left text-[12px] uppercase">
                    <thead className="sticky top-0 bg-[#18181B]">
                      <tr>
                        {detail.table.columns.map((column) => (
                          <th key={column} scope="col" className="whitespace-nowrap px-3 py-2 font-normal text-[#71717B]">{column}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {detail.table.rows.map((cells, index) => (
                        <tr key={index} className="border-t-[0.5px] border-[#27272A]">
                          {cells.map((cell, cellIndex) => (
                            <td key={cellIndex} className="whitespace-nowrap px-3 py-2 text-[#E4E4E7]">{cell}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}
          </div>
        </DashboardPanel>
        <div className="space-y-4">
          <DashboardPanel className="space-y-3 p-4">
            <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Fields</h3>
            {detail.fields.map((field) => (
              <div key={field.label} className="flex items-center justify-between gap-2 border-b-[0.5px] border-[#27272A] pb-2.5 last:border-0">
                <div className="min-w-0">
                  <p className="text-[12px] uppercase leading-4 text-[#E4E4E7]">{String(field.value ?? "—").replace(/_/g, " ")}</p>
                  <p className="mt-1 text-[12px] uppercase leading-4 text-[#71717B]">{field.label}</p>
                </div>
                {field.badge ? <DashboardBadge pill variant={badgeTone(field.badge)}>{field.badge}</DashboardBadge> : null}
              </div>
            ))}
          </DashboardPanel>
          {detail.photos?.length ? (
            <DashboardPanel className="space-y-3 p-4">
              <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Photos · {detail.photos.length}</h3>
              <div className="grid grid-cols-2 gap-2">
                {detail.photos.map((photo) => (
                  <a key={photo.url} href={photo.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border-[0.5px] border-[#27272A] bg-[#141414]">
                    {/* eslint-disable-next-line @next/next/no-img-element -- R2 photos, not optimised by next/image */}
                    <img src={photo.url} alt={photo.name} loading="lazy" className="h-24 w-full object-cover" />
                    <span className="block truncate px-2 py-1 text-[11px] uppercase text-[#71717B]">{photo.name}</span>
                  </a>
                ))}
              </div>
            </DashboardPanel>
          ) : null}
          <DashboardPanel className="space-y-3 p-4">
            <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Version history</h3>
            {detail.versions.map((version) => (
              <div key={version.name} className="flex items-start justify-between gap-2 border-b-[0.5px] border-[#18181B] pb-2">
                <div>
                  <p className="text-sm text-white">{version.name}</p>
                  <p className="text-[12px] text-[#71717B]">{version.meta}</p>
                </div>
                <DashboardBadge pill variant={badgeTone(version.state)}>{version.state}</DashboardBadge>
              </div>
            ))}
          </DashboardPanel>
          <DashboardPanel id="audit-trail" className="space-y-3 p-4">
            <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Audit trail</h3>
            {detail.audit.map((entry) => (
              <div key={entry.title} className="flex items-start justify-between gap-2 border-b-[0.5px] border-[#18181B] pb-2">
                <div>
                  <p className="text-sm text-white">{entry.title}</p>
                  <p className="text-[12px] text-[#71717B]">{entry.meta}</p>
                </div>
                {entry.badge ? <DashboardBadge pill variant={badgeTone(entry.badge)}>{entry.badge}</DashboardBadge> : null}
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
        <p className="mb-3 text-[12px] uppercase text-[#71717B]">Unlocks payroll for {doc.woNumber} once saved</p>
        <label className="block text-[12px] uppercase text-[#71717B]">Document references</label>
        <p className="mb-3 rounded-md bg-[#18181B] px-3 py-2 text-sm text-white">WO 46005949 · NOT A PERMIAN BASIN WO THIS CYCLE</p>
        <label className="block text-[12px] uppercase text-[#71717B]">Resolution *</label>
        <p className="mb-3 rounded-md bg-[#18181B] px-3 py-2 text-sm text-white">CORRECT THE REFERENCE TO {doc.woNumber} (WORK ORDER ON FILE)</p>
        <label className="block text-[12px] uppercase text-[#71717B]">Reason *</label>
        <textarea value={reason} onChange={(event) => setReason(event.target.value)} className="mb-2 w-full rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 text-sm text-white" />
        <p className="text-[12px] uppercase text-[#71717B]">Logged: who resolved · reason · timestamp. Payroll for {doc.woNumber} is released.</p>
      </DashboardModal>
      <DashboardModal
        open={waiveOpen}
        onClose={() => setWaiveOpen(false)}
        title="WAIVE WITH REASON"
        footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={() => setWaiveOpen(false)}>Cancel</DashboardToolbarButton><DashboardToolbarButton variant="primary" disabled={!waiveReason.trim()} onClick={() => safetyRecordsApi.waiveDocument(doc.id, waiveReason).then((res) => { setDoc(res.data); setWaiveOpen(false); }).catch((error) => toastApiError(error))}>Waive</DashboardToolbarButton></div>}
      >
        <textarea value={waiveReason} onChange={(event) => setWaiveReason(event.target.value)} placeholder="Reason" className="w-full rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 text-sm text-white" />
      </DashboardModal>
    </div>
  );
}
