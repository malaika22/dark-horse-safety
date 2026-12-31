"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { ApiError } from "@dark-horse-safety/api-client";
import { DashboardBadge, DashboardModal, DashboardPanel, DashboardToolbarButton, type DashboardBadgeVariant, DashboardDateInput } from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { sessionDisplayName, useSession } from "@/features/app-shell/session-context";
import { safetyRecordsApi, type PermitDetail } from "@/lib/safety-records-api";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { PointLink, RecordLink } from "@/features/records/record-parts";
import { toastApiError } from "@/lib/toast";
import { RecordSkeleton } from "@/features/loading/skeletons";

function tone(status: string): DashboardBadgeVariant {
  if (["COMPLETE", "COMPLETED", "CONTROLLED", "SIGNED", "APPROVED", "RECORDED"].includes(status)) return "success";
  if (["HARD-GATE", "MISSING CONTROL", "REJECTED", "NON-COMPLIANT", "OUT OF LIMIT"].includes(status)) return "error";
  // The client's form answers and statuses are facts, not a pass or fail.
  if (["NOT APPLICABLE", "NOT REQUIRED", "YES", "NO", "TRUE", "N/A", "NA", "NONE", "SUBMITTED", "LOCKED"].includes(status)) return "review";
  if (status === "OVERRIDE" || status === "EXTENDED" || status === "RETURNED") return "operations";
  return "warning";
}

const field = "w-full rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 text-sm uppercase text-white";
const panelTitle = (title: string) => (
  <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>{title}</h3>
);

export function PermitDetailPage() {
  const params = useParams<{ id: string }>();
  const search = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const { user } = useSession();
  // Reviewing is for admins and supervisors (the API refuses everyone else).
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [row, setRow] = React.useState<PermitDetail | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [rejectOpen, setRejectOpen] = React.useState(false);
  const [extendOpen, setExtendOpen] = React.useState(false);
  const [overrideOpen, setOverrideOpen] = React.useState(false);
  const [returnOpen, setReturnOpen] = React.useState(false);
  const [denied, setDenied] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [expiry, setExpiry] = React.useState("");
  const [more, setMore] = React.useState(false);

  const load = React.useCallback(() => {
    safetyRecordsApi.permit(params.id).then((res) => setRow(res.data)).catch((err) => {
      if (err instanceof ApiError && err.status === 404) setError("This JSA or PTW doesn't exist.");
      else { setError("The review couldn't be loaded."); toastApiError(err); }
    });
  }, [params.id]);

  React.useEffect(() => { load(); }, [load]);
  // ?reject=1 / ?return=1 / ?extend=1 / ?override=1 from the list open a dialog, once the record allows it.
  React.useEffect(() => {
    if (!row || !canManage) return;
    if (search.get("reject") === "1" && row.canReview && !row.submissionId) setRejectOpen(true);
    if (search.get("return") === "1" && row.canReview && !row.submissionId) setReturnOpen(true);
    if (search.get("extend") === "1" && row.canExtend) setExtendOpen(true);
    if (search.get("override") === "1" && row.canOverride) setOverrideOpen(true);
  }, [search, row, canManage]);

  // Closing a dialog drops its ?param so a refresh doesn't open it again.
  const close = (set: (open: boolean) => void) => () => {
    set(false);
    setDenied(false);
    if (search.toString()) router.replace(pathname);
  };
  const done = (next: PermitDetail, set: (open: boolean) => void) => {
    setRow(next);
    setReason("");
    close(set)();
  };
  // A form from the app is read and decided in the form viewer; this page still extends a permit and shows its older history.
  const form = row?.submissionId;
  const approve = () => safetyRecordsApi.approvePermit(params.id).then((res) => setRow(res.data)).catch((err) => toastApiError(err));
  const reject = () => {
    if (!reason.trim()) return;
    safetyRecordsApi.rejectPermit(params.id, reason).then((res) => done(res.data, setRejectOpen)).catch((err) => toastApiError(err));
  };
  const extend = () => {
    if (!reason.trim() || !expiry) return;
    safetyRecordsApi.extendPermit(params.id, expiry, reason).then((res) => done(res.data, setExtendOpen)).catch((err) => toastApiError(err));
  };
  const override = () => {
    if (!reason.trim()) return;
    safetyRecordsApi.overridePermit(params.id, reason).then((res) => {
      if (res.data.denied) { setDenied(true); return; }
      done(res.data, setOverrideOpen);
    }).catch((err) => toastApiError(err));
  };
  const sendBack = () => {
    if (!reason.trim()) return;
    safetyRecordsApi.returnPermit(params.id, reason).then((res) => done(res.data, setReturnOpen)).catch((err) => toastApiError(err));
  };
  const hasWo = Boolean(row?.wo && row.wo !== "—");
  // A number that is no job of ours still opens the list, searched for it.
  const jobHref = row?.links?.job ?? `/operations/work-orders?q=${encodeURIComponent(row?.wo ?? "")}`;

  useSetHeaderActions(
    row && canManage ? (
      <div className="relative flex flex-wrap justify-end gap-2">
        {row.canOverride || hasWo ? <DashboardToolbarButton onClick={() => setMore((open) => !open)}>More</DashboardToolbarButton> : null}
        {row.canExtend ? <DashboardToolbarButton onClick={() => { setReason(""); setExpiry(""); setExtendOpen(true); }}>Extend permit</DashboardToolbarButton> : null}
        {form ? null : row.canReview || row.readOnly ? (
          <>
            <DashboardToolbarButton disabled={!row.canReview} title={row.readOnly || undefined} onClick={() => { setReason(""); setReturnOpen(true); }}>Return for correction</DashboardToolbarButton>
            <DashboardToolbarButton disabled={!row.canReview} title={row.readOnly || undefined} onClick={() => { setReason(""); setRejectOpen(true); }}>Reject</DashboardToolbarButton>
            <DashboardToolbarButton variant="primary" disabled={!row.canReview} title={row.readOnly || undefined} onClick={approve}>Approve</DashboardToolbarButton>
          </>
        ) : null}
        {more ? (
          <div className="absolute right-0 top-11 z-30 w-52 rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] p-1">
            {row.canOverride ? <button type="button" className="block w-full rounded px-3 py-2 text-left text-xs uppercase text-white hover:bg-[#27272A]" onClick={() => { setMore(false); setReason(""); setOverrideOpen(true); setDenied(false); }}>Override hard gate</button> : null}
            {hasWo ? <button type="button" className="block w-full rounded px-3 py-2 text-left text-xs uppercase text-white hover:bg-[#27272A]" onClick={() => router.push(jobHref)}>View work order</button> : null}
          </div>
        ) : null}
      </div>
    ) : null,
    [row, more, canManage, hasWo],
  );

  if (!row) {
    return <OpsDetailStateGate loading={!error} skeleton={<RecordSkeleton what="the form" look="page" facts={0} left={[9]} right={[4, 3]} columns="lg:grid-cols-[minmax(0,1fr)_320px]" />} error={error} errorTitle="Not found" backHref="/safety/filed-forms" onRetry={() => { setError(null); load(); }}>{null}</OpsDetailStateGate>;
  }

  const overrideEntry = row.history.find((item) => item.badge === "OVERRIDE");
  const timing = row.type === "PTW"
    ? row.active ? `Active permit · until ${row.expiry}` : row.expiry ? `Expired · ${row.expiry}` : "No expiry on the form"
    : "";

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="break-words font-sans text-[22px] uppercase leading-7 text-[#E4E4E7]">{row.id}</h1>
          <p className="break-words text-xs uppercase text-[#A1A1AA]">{[row.type, row.job, hasWo ? `WO ${row.wo}` : "", row.customer, row.location].filter((part) => part && part !== "—").join(" · ")}</p>
        </div>
      </div>
      {form ? <p className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 py-3 text-[14px] text-[#E4E4E7]">This form was filed in the app. <Link href={`/forms/${form}`} className="underline underline-offset-2">Open the form</Link> to read its answers, approve it or return it.</p> : null}
      {row.readOnly ? <p className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 py-3 text-[12px] uppercase text-[#A1A1AA]">{row.readOnly}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <DashboardBadge variant="operations">{row.type}</DashboardBadge>
        <DashboardBadge variant={tone(row.status)}>{row.status}</DashboardBadge>
        {row.hardGate && !row.overridden ? <DashboardBadge variant="error">Hard gate</DashboardBadge> : null}
        {row.overridden ? <DashboardBadge variant="warning">Overridden</DashboardBadge> : null}
        {row.nonCompliant ? <DashboardBadge variant="error">Non-compliant</DashboardBadge> : null}
        {row.expiring ? <DashboardBadge variant="error">{row.expiresIn}</DashboardBadge> : null}
        <span className="text-[12px] uppercase text-[#A1A1AA]">{[`Technician ${row.person || row.technician}`, row.truck && row.truck !== "—" ? row.truck : "", row.submittedWhen ? `submitted ${row.submittedWhen}` : ""].filter(Boolean).join(" · ")} <PointLink point={row.gps}>Where it was filled in</PointLink></span>
        <span className="ml-auto text-[12px] uppercase text-[#A1A1AA]">{row.queueIndex ? `${row.queueIndex} of ${row.queueTotal} in review · oldest first${row.nextId ? ` · next ${row.nextId} · ${row.nextTechnician}` : ""}` : timing}</span>
        {row.nextId ? <DashboardToolbarButton onClick={() => { if (row.nextId) router.push(row.nextFormId ? `/forms/${row.nextFormId}` : "/safety/permits/" + encodeURIComponent(row.nextId)); }}>Next</DashboardToolbarButton> : null}
      </div>
      {row.overridden && overrideEntry ? (
        <div className="rounded-lg border-[0.5px] border-[#6B5520] bg-[#3A3018] px-4 py-3 text-[12px] uppercase text-[#E6D7A2]">
          <p>Gate overridden · {overrideEntry.meta}</p>
          <p className="text-[#C7B27A]">Marked non-compliant on this permit · {row.id} still needs review</p>
        </div>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-4">
          <DashboardPanel className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {panelTitle(row.type === "PTW" ? "Submitted permit · read-only" : "Submitted form · read-only")}
            </div>
            {row.fields.map((item) => (
              <div key={item.label} className="border-b-[0.5px] border-[#18181B] py-2">
                {item.label === "JSA DOCUMENT #" ? (
                  <Link href={`/safety/filed-forms?q=${encodeURIComponent(item.value)}`} className="break-words text-sm text-white underline">{item.value}</Link>
                ) : <p className="break-words text-sm text-white">{item.value}</p>}
                <p className="text-[12px] uppercase text-[#A1A1AA]">{item.label}</p>
              </div>
            ))}
          </DashboardPanel>
          {row.photos?.length ? (
            <DashboardPanel className="space-y-3 p-4">
              {panelTitle(`Photos and signatures · ${row.photos.length}`)}
              <div className="grid grid-cols-2 gap-2">
                {row.photos.map((photo) => (
                  <a key={photo.url} href={photo.url} target="_blank" rel="noreferrer" className="block min-w-0">
                    <img src={photo.url} alt={photo.name || photo.columnName} className="h-32 w-full rounded-md object-cover" />
                    <p className="mt-1 break-words text-[12px] uppercase text-[#A1A1AA]">{photo.name || photo.columnName}</p>
                  </a>
                ))}
              </div>
            </DashboardPanel>
          ) : null}
          {row.sections.map((section) => (
            <DashboardPanel key={section.title} className="space-y-3 p-4">
              {panelTitle(section.title)}
              {section.items.map((item, index) => (
                <div key={`${item.title}-${index}`} className="flex items-start justify-between gap-3 border-b-[0.5px] border-[#18181B] py-2">
                  <div className="min-w-0">
                    <p className="break-words text-sm text-white">{item.title}</p>
                    {item.note ? <p className="break-words text-[12px] uppercase text-[#A1A1AA]">{item.note}</p> : null}
                  </div>
                  <DashboardBadge variant={tone(item.status)}>{item.status}</DashboardBadge>
                </div>
              ))}
            </DashboardPanel>
          ))}
        </div>
        <div className="min-w-0 space-y-4">
          <DashboardPanel className="space-y-3 p-4">
            {panelTitle("Sign-offs")}
            {row.signoffs.length ? row.signoffs.map((person, index) => (
              <div key={`${person.name}-${index}`} className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="break-words text-sm text-white">{person.name} · {person.role}</p>
                  <p className="break-words text-[12px] uppercase text-[#A1A1AA]">{person.meta}</p>
                </div>
                <DashboardBadge variant={tone(person.status)}>{person.status}</DashboardBadge>
              </div>
            )) : <p className="text-[12px] uppercase text-[#A1A1AA]">None on the form</p>}
          </DashboardPanel>
          {hasWo ? (
            <DashboardPanel className="space-y-2 p-4">
              {panelTitle("Linked work order")}
              <p className="text-sm text-white">WO <RecordLink href={row.links?.job}>{row.wo}</RecordLink> · {row.job}</p>
              <p className="text-[12px] uppercase text-[#A1A1AA]">{row.customer && row.customer !== "—" ? <><RecordLink href={row.links?.customer ?? row.links?.jobCustomer?.href}>{row.customer}</RecordLink> · </> : null}{[row.location, row.date].filter((part) => part && part !== "—").join(" · ")}</p>
              <DashboardToolbarButton onClick={() => router.push(jobHref)}>View work order</DashboardToolbarButton>
            </DashboardPanel>
          ) : null}
          <DashboardPanel className="space-y-3 p-4">
            {panelTitle("Review history")}
            {row.history.map((item, index) => (
              <div key={`${item.title}-${index}`} className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="break-words text-sm text-white">{item.title}</p>
                  <p className="break-words text-[12px] uppercase text-[#A1A1AA]">{item.meta}</p>
                </div>
                {item.badge ? <DashboardBadge variant={tone(item.badge)}>{item.badge}</DashboardBadge> : null}
              </div>
            ))}
          </DashboardPanel>
          {row.priorOverrides.length ? (
            <DashboardPanel className="space-y-2 p-4">
              {panelTitle("Gate overrides · last 30 days")}
              {row.priorOverrides.map((item) => (
                <div key={item.title}>
                  <p className="text-sm text-white">{item.title}</p>
                  <p className="text-[12px] uppercase text-[#A1A1AA]">{item.meta}</p>
                </div>
              ))}
            </DashboardPanel>
          ) : null}
        </div>
      </div>

      <DashboardModal open={rejectOpen} onClose={close(setRejectOpen)} title={`Reject ${row.id}`} footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={close(setRejectOpen)}>Cancel</DashboardToolbarButton><DashboardToolbarButton variant="primary" disabled={!reason.trim()} onClick={reject}>Reject</DashboardToolbarButton></div>}>
        <p className="text-[12px] uppercase text-[#A1A1AA]">Marks the form rejected here, with your name and the time. Nothing is sent to the technician.</p>
        <p className="mt-3 text-[12px] uppercase text-[#A1A1AA]">Form</p>
        <p className="rounded-md bg-[#18181B] px-3 py-2 text-sm text-white">{row.id} · {row.technician}{hasWo ? ` · WO ${row.wo}` : ""}</p>
        <label className="mt-3 block text-[12px] uppercase text-[#A1A1AA]">Reason *<textarea value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Required · kept in the review history" className={`${field} mt-1`} /></label>
      </DashboardModal>

      <DashboardModal open={extendOpen} onClose={close(setExtendOpen)} title={`Extend ${row.id}`} footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={close(setExtendOpen)}>Cancel</DashboardToolbarButton><DashboardToolbarButton variant="primary" disabled={!reason.trim() || !expiry} onClick={extend}>Extend permit</DashboardToolbarButton></div>}>
        <p className="text-[12px] uppercase text-[#A1A1AA]">PTW only · new expiry and reason required</p>
        <p className="mt-3 text-[12px] uppercase text-[#A1A1AA]">Current expiry</p>
        <p className="rounded-md bg-[#18181B] px-3 py-2 text-sm text-white">{row.expiry || "Not on the form"}</p>
        <label className="mt-3 block text-[12px] uppercase text-[#A1A1AA]">New expiry * · yard (Texas) time<DashboardDateInput required type="datetime-local" value={expiry} onChange={(event) => setExpiry(event.target.value)} className={`${field} mt-1`} /></label>
        <label className="mt-3 block text-[12px] uppercase text-[#A1A1AA]">Reason *<textarea value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Required · why the permit runs longer" className={`${field} mt-1`} /></label>
        <p className="mt-2 text-[12px] uppercase text-[#A1A1AA]">The extension is logged on the permit with your name and the time. Nothing is sent to anyone.</p>
      </DashboardModal>

      <DashboardModal open={overrideOpen} onClose={close(setOverrideOpen)} title="Override hard gate" footer={denied ? <div className="flex justify-end"><DashboardToolbarButton onClick={close(setOverrideOpen)}>Close</DashboardToolbarButton></div> : <div className="flex justify-end gap-2"><DashboardToolbarButton onClick={close(setOverrideOpen)}>Cancel</DashboardToolbarButton><DashboardToolbarButton variant="primary" disabled={!reason.trim()} onClick={override}>Override — I understand</DashboardToolbarButton></div>}>
        {denied ? (
          <div className="rounded-md border-[0.5px] border-[#6B3030] bg-[#3A1C1C] px-3 py-2 text-[12px] uppercase text-[#F3C7C7]">
            <p>You don&apos;t have permission to override a hard gate</p>
            <p className="mt-1">Ask a supervisor or an admin.</p>
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            <p className="text-white">Permit · {row.id} · {row.technician}</p>
            {hasWo ? <p className="text-white">Work order · WO {row.wo} · {row.customer}</p> : null}
            <div className="rounded-md border-[0.5px] border-[#6B3030] bg-[#3A1C1C] px-3 py-2 text-[12px] uppercase text-[#F3C7C7]">Overriding lifts this permit&apos;s gate here and marks the permit non-compliant. It is recorded in the history with your name and the time. Nothing is sent to anyone.</div>
            <label className="block text-[12px] uppercase text-[#A1A1AA]">Reason for override (required)<textarea value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Required · kept in the review history" className={`${field} mt-1`} /></label>
            <p className="text-[12px] uppercase text-[#A1A1AA]">Recorded as · {sessionDisplayName(user)} (you)</p>
          </div>
        )}
      </DashboardModal>

      <DashboardModal open={returnOpen} onClose={close(setReturnOpen)} title={`Return ${row.id}`} footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={close(setReturnOpen)}>Cancel</DashboardToolbarButton><DashboardToolbarButton variant="primary" disabled={!reason.trim()} onClick={sendBack}>Return for correction</DashboardToolbarButton></div>}>
        <p className="text-[12px] uppercase text-[#A1A1AA]">Marks the form returned for correction here, with your name and the time. Nothing is sent to the technician.</p>
        <textarea value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Required · what needs to be corrected" className={`${field} mt-3`} />
      </DashboardModal>
    </div>
  );
}
