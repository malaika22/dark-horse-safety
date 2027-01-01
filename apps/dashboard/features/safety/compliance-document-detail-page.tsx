"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ApiError } from "@dark-horse-safety/api-client";
import { DashboardBadge, DashboardMenuPopover, DashboardModal, DashboardPanel, DashboardToolbarButton, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { useSession } from "@/features/app-shell/session-context";
import { safetyRecordsApi, type ComplianceDoc } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
import { LoadPage, useLoadFailure } from "@/features/records/load-failed";
import { assetUrl } from "@/lib/api";
import { formatYardDate } from "@/lib/yard-time";
import { listBackHref } from "@/lib/use-url-search";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";
import { crmApi } from "@/lib/crm-api";
import { PointLink, RecordLink } from "@/features/records/record-parts";
import { RecordSkeleton } from "@/features/loading/skeletons";

function badgeTone(value: string): DashboardBadgeVariant {
  const text = value.toUpperCase();
  if (text.includes("CURRENT")) return "success";
  if (text.includes("HOLD") || text.includes("MISMATCH") || text.includes("BLOCK") || text.includes("ACTION")) return "error";
  return "operations";
}

const LIST = "/safety/filed-forms";

export function ComplianceDocumentDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params.id ? decodeURIComponent(params.id) : "";
  const { user } = useSession();
  const role = user?.role?.toUpperCase() ?? "";
  const canManage = ["ADMIN", "SUPERVISOR"].includes(role);
  const [doc, setStored] = React.useState<ComplianceDoc | null>(null);
  // A change answers without the links; they stay as they were read.
  const setDoc = (next: ComplianceDoc) => setStored((prev) => ({ links: prev?.links, ...next }));
  const [notFound, setNotFound] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [resolveOpen, setResolveOpen] = React.useState(false);
  const [waiveOpen, setWaiveOpen] = React.useState(false);
  const [more, setMore] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const failure = useLoadFailure();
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

  React.useEffect(() => {
    if (!id) return;
    safetyRecordsApi
      .document(id)
      .then((res) => setDoc(res.data))
      .catch((error) => {
        if (error instanceof ApiError && error.status === 404) setNotFound(true);
        else failure.fail(error);
      });
  }, [id, failure.tries, failure.fail]);

  function release() {
    if (!doc) return;
    setBusy(true);
    safetyRecordsApi.resolveDocumentWith(doc.id, {
      resolution: `CORRECT THE REFERENCE TO ${doc.woNumber} (WORK ORDER ON FILE)`,
      reason,
    }).then((res) => { setDoc(res.data); setResolveOpen(false); }).catch((error) => toastApiError(error)).finally(() => setBusy(false));
  }

  // The client's own forms are read-only; everyone but admins and supervisors only reads.
  const locked = doc?.readOnlyReason ?? (canManage ? undefined : "Only admins and supervisors can change compliance documents.");
  // Only uploaded replacements carry a file.
  const fileUrl = doc?.detail.versions.find((version) => version.state === "CURRENT")?.url;
  useSetHeaderActions(
    doc ? (
      <div className="flex flex-wrap gap-2">
        <DashboardToolbarButton ref={moreRef} onClick={() => setMore((value) => !value)}>More</DashboardToolbarButton>
        <DashboardMenuPopover open={more} onClose={() => setMore(false)} anchorRef={moreRef} items={[
          ...(locked ? [] : [
            { id: "request", label: "Mark as requested from technician", onSelect: () => safetyRecordsApi.requestDocument(doc.id).then((res) => setDoc(res.data)).catch((error) => toastApiError(error)) },
            ...(doc.blocksPayroll ? [{ id: "waive", label: "Waive with reason", onSelect: () => setWaiveOpen(true) }] : []),
          ]),
          { id: "audit", label: "View audit trail", onSelect: () => document.getElementById("audit-trail")?.scrollIntoView({ behavior: "smooth" }) },
        ]} />
        {fileUrl ? <DashboardToolbarButton onClick={() => window.open(assetUrl(fileUrl), "_blank", "noopener")}>Download</DashboardToolbarButton> : null}
        <DashboardToolbarButton disabled={busy || Boolean(locked)} title={locked} onClick={() => fileRef.current?.click()}>Replace</DashboardToolbarButton>
        <input ref={fileRef} type="file" accept=".pdf,image/*" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) void replace(file); }} />
        {doc.mismatch ? (
          <DashboardToolbarButton variant={locked ? "muted" : "primary"} disabled={busy || Boolean(locked)} title={locked} onClick={() => setResolveOpen(true)}>Resolve WO mismatch</DashboardToolbarButton>
        ) : null}
      </div>
    ) : null,
    [doc, busy, more, reason, locked, fileUrl],
  );

  if (notFound) {
    return (
      <div className="space-y-3 overflow-x-hidden bg-[#09090B] p-5">
        <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">Compliance document {id} doesn&apos;t exist.</p>
        <Link href={listBackHref(LIST)} className="text-[13px] uppercase text-[#C8C8C8] underline">Back to Safety Forms</Link>
      </div>
    );
  }

  if (!doc) {
    return <LoadPage what="document" failure={failure} skeleton={<RecordSkeleton what="the document" look="page" facts={0} left={[9]} right={[5, 3]} columns="lg:grid-cols-[minmax(0,1fr)_320px]" />} />;
  }
  const detail = doc.detail;
  const links = doc.links;
  const pages: Record<string, string | null | undefined> = { "WORK ORDER": links?.job, CUSTOMER: links?.customer, "CUSTOMER OF THE JOB": links?.jobCustomer?.href };
  const fields = detail.fields.flatMap((field) => (field.label === "CUSTOMER" && links?.jobCustomer ? [field, { label: "CUSTOMER OF THE JOB", value: links.jobCustomer.name, badge: undefined }] : [field]));

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div className="min-w-0">
        <h1 className="break-words font-sans text-[22px] uppercase leading-7 text-[#E4E4E7]">{doc.id}</h1>
        <p className="mt-1 break-words font-sans text-[14px] uppercase text-[#A1A1AA]">{detail.subtitle.replace(/_/g, " ")}</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {detail.badges.map((badge) => <DashboardBadge key={badge} variant={badgeTone(badge)}>{badge}</DashboardBadge>)}
          <span className="text-xs uppercase text-[#A1A1AA]">Submitted {[formatYardDate(doc.submittedAt), doc.submittedTime].filter(Boolean).join(", ")}{doc.technician ? <> · by <RecordLink href={links?.people[doc.technician]}>{doc.technician}</RecordLink></> : null} <PointLink point={doc.gps}>Where it was filled in</PointLink></span>
        </div>
        {locked ? <p className="mt-2 text-[12px] uppercase text-[#A1A1AA]">{locked}</p> : null}
      </div>
      {detail.payrollBanner ? <div className="rounded-lg border-[0.5px] border-[#6B5A2E] bg-[#3A3218] px-4 py-3 text-xs uppercase tracking-wide text-[#E6D7A2]">{detail.payrollBanner}</div> : null}
      {detail.mismatchBanner ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border-[0.5px] border-[#6B3030] bg-[#3A1C1C] px-4 py-3 text-xs uppercase tracking-wide text-[#F3C7C7]">
          <span>{detail.mismatchBanner}</span>
          {locked ? null : <DashboardToolbarButton variant="primary" disabled={busy} onClick={() => setResolveOpen(true)}>Resolve WO mismatch</DashboardToolbarButton>}
        </div>
      ) : null}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <DashboardPanel className="min-w-0 p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[12px] uppercase tracking-wide text-[#A1A1AA]">
            <span className="min-w-0 break-words">{detail.fileName.replace(/_/g, " ")}</span>
          </div>
          <div className="min-w-0 space-y-3 rounded-lg bg-[#141414] p-4 sm:p-6">
            <h2 className="text-center text-lg uppercase text-white">{doc.documentType.replace(/_/g, " ")}</h2>
            {detail.preview.map((row) => (
              <div key={row.label} className={`flex flex-wrap justify-between gap-x-4 gap-y-1 border-b-[0.5px] border-[#18181B] py-2 text-sm ${row.highlight ? "bg-[#3A3218] px-2" : ""}`}>
                <span className="text-[#A1A1AA]">{row.label}</span>
                <RecordLink href={pages[row.label]} className="min-w-0 break-words text-right text-white">{row.value}</RecordLink>
              </div>
            ))}
            {detail.table ? (
              <div className="min-w-0 pt-3">
                <h3 className="mb-2 text-xs uppercase tracking-wide text-white">{detail.table.title}</h3>
                <div className="max-h-[420px] max-w-full overflow-auto rounded-md border-[0.5px] border-[#27272A] [scrollbar-width:thin]">
                  <table className="clear-table w-full border-collapse text-left text-[12px] uppercase">
                    <thead className="sticky top-0 bg-[#18181B]">
                      <tr>
                        {detail.table.columns.map((column) => (
                          <th key={column} scope="col" className="whitespace-nowrap px-3 py-2">{column}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {detail.table.rows.map((cells, index) => (
                        <tr key={index}>
                          {cells.map((cell, cellIndex) => (
                            <td key={cellIndex} className="whitespace-nowrap px-3 py-2">{cell}</td>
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
        <div className="min-w-0 space-y-4">
          <DashboardPanel className="space-y-3 p-4">
            <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Fields</h3>
            {fields.map((field) => (
              <div key={field.label} className="flex items-center justify-between gap-2 border-b-[0.5px] border-[#27272A] pb-2.5 last:border-0">
                <div className="min-w-0">
                  <p className="break-words text-[12px] uppercase leading-4 text-[#E4E4E7]"><RecordLink href={pages[field.label]}>{String(field.value ?? "—").replace(/_/g, " ")}</RecordLink></p>
                  <p className="mt-1 text-[12px] uppercase leading-4 text-[#A1A1AA]">{field.label}</p>
                </div>
                {field.badge ? <DashboardBadge variant={badgeTone(field.badge)}>{field.badge}</DashboardBadge> : null}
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
                    <span className="block truncate px-2 py-1 text-[11px] uppercase text-[#A1A1AA]">{photo.name}</span>
                  </a>
                ))}
              </div>
            </DashboardPanel>
          ) : null}
          {detail.versions.length ? (
            <DashboardPanel className="space-y-3 p-4">
              <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Version history</h3>
              {detail.versions.map((version, index) => (
                <div key={`${version.name}-${index}`} className="flex items-start justify-between gap-2 border-b-[0.5px] border-[#18181B] pb-2">
                  <div className="min-w-0">
                    <p className="break-words text-sm text-white">{version.name}</p>
                    <p className="text-[12px] text-[#A1A1AA]">{version.meta}</p>
                  </div>
                  <DashboardBadge variant={badgeTone(version.state)}>{version.state}</DashboardBadge>
                </div>
              ))}
            </DashboardPanel>
          ) : null}
          <DashboardPanel id="audit-trail" className="space-y-3 p-4">
            <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Audit trail</h3>
            {detail.audit.map((entry, index) => (
              <div key={`${entry.title}-${index}`} className="flex items-start justify-between gap-2 border-b-[0.5px] border-[#18181B] pb-2">
                <div className="min-w-0">
                  <p className="text-sm text-white">{entry.title}</p>
                  <p className="break-words text-[12px] text-[#A1A1AA]">{entry.meta}</p>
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
        footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={() => setResolveOpen(false)}>Cancel</DashboardToolbarButton><DashboardToolbarButton variant="primary" disabled={busy || !reason.trim()} onClick={release}>Resolve</DashboardToolbarButton></div>}
      >
        {detail.mismatchBanner ? <p className="mb-3 rounded-md bg-[#18181B] px-3 py-2 text-sm uppercase text-white">{detail.mismatchBanner}</p> : null}
        <label className="block text-[12px] uppercase text-[#A1A1AA]">Resolution *</label>
        <p className="mb-3 rounded-md bg-[#18181B] px-3 py-2 text-sm text-white">CORRECT THE REFERENCE TO {doc.woNumber} (WORK ORDER ON FILE)</p>
        <label className="block text-[12px] uppercase text-[#A1A1AA]" htmlFor="resolve-reason">Reason *</label>
        <textarea id="resolve-reason" value={reason} onChange={(event) => setReason(event.target.value)} className="mb-2 w-full rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 text-sm text-white" />
        <p className="text-[12px] uppercase text-[#A1A1AA]">The audit trail records the reason, your name and the time.</p>
      </DashboardModal>
      <DashboardModal
        open={waiveOpen}
        onClose={() => setWaiveOpen(false)}
        title="WAIVE WITH REASON"
        footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={() => setWaiveOpen(false)}>Cancel</DashboardToolbarButton><DashboardToolbarButton variant="primary" disabled={!waiveReason.trim()} onClick={() => safetyRecordsApi.waiveDocument(doc.id, waiveReason).then((res) => { setDoc(res.data); setWaiveOpen(false); }).catch((error) => toastApiError(error))}>Waive</DashboardToolbarButton></div>}
      >
        <textarea value={waiveReason} onChange={(event) => setWaiveReason(event.target.value)} placeholder="Reason" aria-label="Reason" className="w-full rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 text-sm text-white" />
      </DashboardModal>
    </div>
  );
}
