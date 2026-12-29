"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { DashboardBadge, DashboardPanel, DashboardToolbarButton, cn, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import {
  operationsApi,
  type SalesTicketCorrectionField,
  type SalesTicketDetail,
} from "@/lib/operations-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import {
  useSetHeaderActions,
  useSetHeaderBreadcrumb,
} from "@/features/app-shell/header-actions-context";
import { OpsDetailStateGate, OpsStatePanel } from "@/features/operations/operations-states";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";
import {
  AdjustRateModal,
  ReturnTicketForCorrectionModal,
} from "@/features/operations/sales-ticket-modals";
import { useSession } from "@/features/app-shell/session-context";
import { PinsMap } from "@/features/maps/site-maps";
import { formatYardDate, formatYardDateTime } from "@/lib/yard-time";
import { listBackHref } from "@/lib/use-url-search";
import { ApiError } from "@dark-horse-safety/api-client";
import { EmailLink, PhoneLink } from "@/features/records/contact-links";
import { Facts, RecordHeader, RecordLink, RecordPanel, RecordRows, RelatedRow, money } from "@/features/records/record-parts";
import { RecordTabs, useRecordTab } from "@/features/records/record-tabs";
import { TicketLines } from "@/features/records/ticket-lines";

type Packet = SalesTicketDetail["detail"];

/** Our own codes in words: "NEEDS_REVIEW" to "Needs review". */
const words = (code: string) => code.charAt(0).toUpperCase() + code.slice(1).toLowerCase().replace(/_/g, " ").replace(/netsuite/g, "NetSuite");
const hours = (n: number) => `${n.toLocaleString("en-US", { maximumFractionDigits: 2 })} h`;
/** "2026-09-19" or an ISO time, in yard time; any other stored text as it is. */
const whenLabel = (value: string) => {
  const shown = formatYardDateTime(value);
  return shown === "—" ? value : shown;
};
/** The API sends a dash where it knows no name. */
const known = (value?: string | null) => (value && !/^[-–—\s]*$/.test(value) ? value : null);

/** Reconciliation tone, the same meaning as in the list. */
function reconTone(label: string): DashboardBadgeVariant {
  if (/OVER|MISSING|NOT BILL/i.test(label)) return "error";
  if (/UNDER/i.test(label)) return "warning";
  return /MATCHED|BILLED/i.test(label) ? "success" : "neutral";
}

/** Where the ticket stands with billing. Nothing is sent to NetSuite yet. */
function billingState(ticket: SalesTicketDetail) {
  if (ticket.billingFlag) return words(ticket.billingFlag);
  const label = ticket.netsuiteLabel ?? "NOT SENT";
  return label === "PRE-PLATFORM" ? "Client history" : `NetSuite: ${label.toLowerCase().replace(/_/g, " ")}`;
}

/** A tab with nothing in it, said so that it reads as finished. */
function RecordEmpty({ title, why, later }: { title: string; why?: string; later?: string }) {
  return (
    <DashboardPanel>
      <div className="flex flex-col items-center px-4 py-10 text-center font-sans">
        <h2 className="text-[16px] font-[510] leading-6 text-[#E4E4E7]">{title}</h2>
        {why ? <p className="mt-1 max-w-[52ch] text-[14px] leading-5 text-[#A1A1AA]">{why}</p> : null}
        {later ? <p className="mt-1 max-w-[52ch] text-[14px] leading-5 text-[#A1A1AA]">{later}</p> : null}
      </div>
    </DashboardPanel>
  );
}

/** The steps of a ticket that is still being worked on. */
function Stepper({ steps, current }: { steps: string[]; current?: string | null }) {
  // An unknown step highlights nothing rather than the first one.
  const at = steps.indexOf((current ?? "").toUpperCase());
  return (
    <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 font-sans text-[13px] leading-5">
      {steps.map((step, i) => (
        <li key={step} aria-current={i === at ? "step" : undefined} className={cn(i === at ? "font-[590] text-[#E4E4E7]" : "text-[#A1A1AA]")}>
          {words(step)}
          {i < steps.length - 1 ? <span aria-hidden className="pl-2 font-normal">›</span> : null}
        </li>
      ))}
    </ol>
  );
}

function LinesTab({ ticket, correction }: { ticket: SalesTicketDetail; correction: React.ReactNode }) {
  const { documents, total, notes } = ticket.detail;
  return (
    <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-4">
        {documents.length ? null : <RecordEmpty title="No lines on this ticket" why={ticket.readOnly ? "The client's records name no item or amount for it." : undefined} />}
        {documents.map((doc, index) => (
          // On its own page the ticket does not link to itself.
          <TicketLines key={`${doc.number}-${index}`} doc={{ ...doc, ticketId: null }} />
        ))}
        {documents.length > 1 ? (
          <DashboardPanel className="flex items-baseline justify-between gap-6 p-4 font-sans text-[16px] font-[590] text-white">
            <span>Total of {documents.length} documents</span>
            <span className="tabular-nums">{money(total)}</span>
          </DashboardPanel>
        ) : null}
        {notes?.trim() ? (
          <RecordPanel title="Technician's notes" icon="document">
            <p className="whitespace-pre-line break-words font-sans text-[14px] leading-6 text-[#E4E4E7]">{notes}</p>
          </RecordPanel>
        ) : null}
        {correction}
      </div>
      <Contacts ticket={ticket} />
    </div>
  );
}

function Contacts({ ticket }: { ticket: SalesTicketDetail }) {
  const { company, site, approvedBy, poNumber, clientNumbers, documents } = ticket.detail;
  const shownNumbers = new Set(documents.map((doc) => doc.number));
  return (
    <div className="min-w-0 space-y-4">
      <RecordPanel title="Customer" icon="activity">
        <Facts
          items={[
            { label: "Name", value: <RecordLink href={`/crm/accounts/${ticket.customerId}`}>{company.name ?? ticket.customerName}</RecordLink> },
            { label: "Phone", value: company.phone ? <PhoneLink phone={company.phone} /> : null },
            { label: "Email", value: company.email ? <EmailLink email={company.email} /> : null },
            { label: "Billing address", value: company.billingAddress },
            { label: "Payment terms", value: company.paymentTerms },
            { label: "Account owner", value: company.accountOwner },
            { label: "Industry", value: company.industry },
            { label: "Customer since", value: company.customerSince ? formatYardDate(company.customerSince) : null },
          ]}
        />
      </RecordPanel>
      <RecordPanel title="Site and job" icon="cycle">
        <Facts
          items={[
            { label: "Site", value: site.name ? <RecordLink href={site.id ? `/crm/locations/${site.id}` : null}>{site.name}</RecordLink> : null },
            { label: "Area", value: site.area },
            { label: "Site contact", value: site.contact },
            { label: "Contact phone", value: site.contactPhone ? <PhoneLink phone={site.contactPhone} /> : null },
            { label: "Rig number", value: site.rigNumber },
            { label: "Service", value: known(ticket.serviceItem) },
            { label: "PO number", value: poNumber },
            { label: "Approved by", value: approvedBy },
            // Only a number the lines above don't show already.
            { label: "Client's number", value: clientNumbers.filter((n) => !shownNumbers.has(n)).join(", ") },
          ]}
        />
        {site.gps ? (
          <div className="mt-4 space-y-2">
            <PinsMap
              pins={[{ id: ticket.id, lat: site.gps.lat, lng: site.gps.lng, label: site.name ?? ticket.code, color: "#6EA8FE" }]}
              className="h-44 w-full rounded-lg"
            />
            <a
              href={`https://www.google.com/maps?q=${site.gps.lat},${site.gps.lng}`}
              target="_blank"
              rel="noreferrer"
              className="inline-block font-sans text-[13px] text-[#D4D4D8] underline underline-offset-2"
            >
              {site.gps.from === "form" ? "Where the form was filled in" : "Where the site is"}: open map
            </a>
          </div>
        ) : null}
      </RecordPanel>
    </div>
  );
}

/** A signature is black ink on a see-through picture, so it gets white paper behind it. */
function Picture({ photo }: { photo: Packet["photos"][number] }) {
  const [missing, setMissing] = React.useState(false);
  const signature = /sign/i.test(photo.kind ?? "") || /signature/i.test(photo.columnName ?? "");
  const what = photo.columnName ? words(photo.columnName.trim()) : signature ? "Signature" : "Picture";
  const caption = (
    <span className="mt-2 block font-sans text-[13px] leading-5 text-[#E4E4E7]">
      {what}
      {photo.formName ? <span className="block text-[#A1A1AA]">From the form: {words(photo.formName)}</span> : null}
    </span>
  );
  if (missing) {
    return (
      <div>
        <div className="flex h-44 items-center justify-center rounded-lg border-[0.5px] border-dashed border-[#3F3F46] px-3 text-center font-sans text-[13px] text-[#A1A1AA]">Picture not on file</div>
        {caption}
      </div>
    );
  }
  return (
    <a href={photo.url} target="_blank" rel="noreferrer" className="block">
      {/* eslint-disable-next-line @next/next/no-img-element -- R2 photos, not optimised by next/image */}
      <img
        src={photo.url}
        alt={what}
        loading="lazy"
        onError={() => setMissing(true)}
        className={cn("h-44 w-full rounded-lg border-[0.5px] border-[#27272A]", signature ? "bg-white object-contain p-2" : "bg-[#09090B] object-cover")}
      />
      {caption}
    </a>
  );
}

function PicturesTab({ photos }: { photos: Packet["photos"] }) {
  return (
    <DashboardPanel className="p-4">
      <ul className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {photos.map((photo) => (
          <li key={photo.url} className="min-w-0">
            <Picture photo={photo} />
          </li>
        ))}
      </ul>
    </DashboardPanel>
  );
}

/** "HH:MM" compares as text; an earlier clock-out is the next morning. */
const clock = (from: string | null, to: string | null) => {
  if (!from || !to) return from ? `In ${from}` : to ? `Out ${to}` : null;
  const next = [from, to].every((t) => /^\d{1,2}:\d{2}/.test(t)) && to.padStart(5, "0") < from.padStart(5, "0");
  return `${from} to ${to}${next ? " (+1 day)" : ""}`;
};

function TimeTab({ ticket }: { ticket: SalesTicketDetail }) {
  const { techTime } = ticket.detail;
  const worked = ticket.hours;
  const billed = ticket.billedHours;
  const delta = ticket.deltaHours;
  return (
    <>
      {worked != null ? (
        <RecordPanel
          title="Hours worked and billed"
          icon="chart"
          trailing={ticket.reconciliationLabel ? <DashboardBadge variant={reconTone(ticket.reconciliationLabel)}>{words(ticket.reconciliationLabel)}</DashboardBadge> : undefined}
        >
          <Facts
            className="sm:grid-cols-3"
            items={[
              { label: "Worked", value: hours(worked) },
              { label: "Billed", value: billed == null ? null : hours(billed) },
              { label: "Difference", value: delta == null ? null : delta === 0 ? "None" : `${hours(Math.abs(delta))} ${delta > 0 ? "over" : "under"}` },
            ]}
          />
        </RecordPanel>
      ) : null}
      {techTime.length ? (
        <RecordPanel title="Technician time" icon="activity">
          <RecordRows
            items={techTime}
            getKey={(entry) => entry.id}
            render={(entry) => (
              <RelatedRow
                title={<RecordLink href={`/hr/employees/${entry.employeeId}`}>{entry.name}</RecordLink>}
                meta={[formatYardDate(entry.date), clock(entry.clockIn, entry.clockOut), words(entry.status)]}
                trailing={hours(entry.hours)}
              />
            )}
          />
        </RecordPanel>
      ) : (
        <RecordEmpty
          title="No technician time linked to this ticket"
          why={billed ? `${hours(billed)} billed, but no worked hours to compare them with.` : undefined}
          later="Worked hours show here once a time entry is linked to the ticket."
        />
      )}
    </>
  );
}

function VendorTab({ vendorPos }: { vendorPos: Packet["vendorPos"] }) {
  return (
    <RecordPanel title="Vendor POs to bill back" icon="document">
      {vendorPos.items.length ? (
        <RecordRows items={vendorPos.items} getKey={(po, index) => `${po.code}-${index}`} render={(po) => <RelatedRow title={po.code} meta={[known(po.status)]} />} />
      ) : null}
      {vendorPos.alert ? <p className="mt-3 rounded-lg bg-[#FFB900]/10 px-3 py-2 font-sans text-[14px] leading-5 text-[#FFB900]">{vendorPos.alert}</p> : null}
    </RecordPanel>
  );
}

function HistoryTab({ notes }: { notes: NonNullable<Packet["auditNotes"]> }) {
  return (
    <RecordPanel title="Changes in this app" icon="activity">
      <RecordRows
        items={notes}
        getKey={(note, index) => `${note.title}-${index}`}
        render={(note) => <RelatedRow title={note.title} meta={[known(note.when) ? whenLabel(note.when) : null, known(note.detail)]} />}
      />
    </RecordPanel>
  );
}

export function SalesTicketDetailPage({ ticketId }: { ticketId: string }) {
  const router = useRouter();
  const { user } = useSession();
  // Same roles as the API's ManagerGuard on every sales ticket write.
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [detail, setDetail] = React.useState<SalesTicketDetail | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [notFound, setNotFound] = React.useState(false);
  const [tab, setTab] = useRecordTab();
  const [busy, setBusy] = React.useState(false);
  const [nsReason, setNsReason] = React.useState("");
  const [nsRef, setNsRef] = React.useState("");
  const [fields, setFields] = React.useState<SalesTicketCorrectionField[]>([]);
  const [adjustOpen, setAdjustOpen] = React.useState(false);
  const [returnOpen, setReturnOpen] = React.useState(false);

  useSetHeaderBreadcrumb(
    detail
      ? `Sales Tickets / ${detail.code.replace(/^ST-/, "")}`
      : "Sales Tickets",
  );

  const reload = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    setNotFound(false);
    try {
      const [res, fieldsRes] = await Promise.all([
        operationsApi.getSalesTicket(ticketId),
        operationsApi.salesTicketCorrectionFields(),
      ]);
      setDetail(res.data);
      setFields(fieldsRes.data);
      setNsReason(res.data.detail?.netsuiteCorrection?.reason ?? "");
      setNsRef(res.data.detail?.netsuiteCorrection?.reference ?? "");
    } catch (err) {
      setDetail(null);
      if (err instanceof ApiError && err.status === 404) {
        setNotFound(true);
        return;
      }
      setError(err instanceof Error ? err.message : "Failed to load ticket");
      toastApiError(err);
    } finally {
      setLoading(false);
    }
  }, [ticketId]);

  React.useEffect(() => {
    void reload();
  }, [reload]);

  const locked = detail?.readOnly ?? false;
  // Why a write button is off: the ticket's state first, then the user's role.
  const lockReason = detail?.readOnlyReason ?? (canManage ? undefined : "Only admins and supervisors can change sales tickets.");
  const noHours = !(detail?.submittedHours && detail.submittedHours > 0);

  useSetHeaderActions(
    detail ? (
      <div className="flex flex-wrap gap-2">
        <DashboardToolbarButton
          onClick={() =>
            router.push(`/operations/invoices/${detail.id}`)
          }
        >
          Invoice Preview
        </DashboardToolbarButton>
        {canManage ? (
          <>
            <DashboardToolbarButton
              disabled={busy || locked}
              title={lockReason}
              onClick={() => {
                void (async () => {
                  setBusy(true);
                  try {
                    await operationsApi.saveSalesTicket(detail.id, {
                      netsuiteReason: nsReason,
                      netsuiteReference: nsRef,
                    });
                    toastSuccess("Saved");
                    await reload();
                  } catch (err) {
                    toastApiError(err);
                  } finally {
                    setBusy(false);
                  }
                })();
              }}
            >
              Save
            </DashboardToolbarButton>
            <DashboardToolbarButton
              disabled={locked || noHours}
              title={lockReason}
              disabledReason={lockReason ? undefined : "No hourly line to adjust"}
              onClick={() => setAdjustOpen(true)}
            >
              Adjust Rate
            </DashboardToolbarButton>
            <DashboardToolbarButton
              disabled={locked || !detail.employeeId}
              title={lockReason}
              disabledReason={lockReason ? undefined : "No technician to return it to"}
              onClick={() => setReturnOpen(true)}
            >
              Return for Correction
            </DashboardToolbarButton>
            <DashboardToolbarButton
              variant="primary"
              disabled={busy || locked}
              title={lockReason}
              onClick={() => {
                void (async () => {
                  setBusy(true);
                  try {
                    await operationsApi.acceptSalesTicket(detail.id);
                    toastSuccess("Ticket accepted");
                    await reload();
                  } catch (err) {
                    toastApiError(err);
                  } finally {
                    setBusy(false);
                  }
                })();
              }}
            >
              Accept
            </DashboardToolbarButton>
          </>
        ) : null}
      </div>
    ) : null,
    [detail?.id, detail?.readOnly, detail?.employeeId, noHours, lockReason, canManage, busy, nsReason, nsRef, router],
  );

  const d = detail?.detail;
  const correction = d?.netsuiteCorrection;
  const input = "w-full rounded-lg border-[0.5px] border-[#3F3F46] bg-[#09090B] px-3 font-sans text-[14px] text-[#E4E4E7] outline-none focus:border-[#A1A1AA] disabled:opacity-60";
  // Only for a ticket that can still change, or that holds a correction.
  const correctionPanel =
    detail && (!locked || correction?.status || correction?.reason || correction?.reference) ? (
      <RecordPanel
        title="NetSuite correction"
        icon="sync"
        trailing={correction?.status ? <DashboardBadge variant="error">{[words(correction.status), correction.valueLabel].filter(Boolean).join(" · ")}</DashboardBadge> : undefined}
      >
        <div className="space-y-4 font-sans text-[13px] text-[#A1A1AA]">
          <label className="block space-y-1.5">
            <span>Reason for the correction</span>
            <textarea className={cn(input, "min-h-[88px] py-2")} disabled={locked || !canManage} value={nsReason} onChange={(e) => setNsReason(e.target.value)} />
          </label>
          <label className="block space-y-1.5">
            <span>NetSuite reference</span>
            <input className={cn(input, "h-10")} disabled={locked || !canManage} value={nsRef} onChange={(e) => setNsRef(e.target.value)} />
          </label>
          {/* No NetSuite connection: nothing can be confirmed as updated there (the API refuses it too). */}
          <div className="flex flex-wrap items-center gap-3">
            <DashboardToolbarButton disabled title="NetSuite isn't connected yet.">
              Mark Updated in NetSuite
            </DashboardToolbarButton>
            <span>NetSuite isn&apos;t connected yet.</span>
          </div>
        </div>
      </RecordPanel>
    ) : null;

  if (notFound) {
    return (
      <div className="bg-[#09090B] p-5">
        <OpsStatePanel
          icon={<Icon icon={FlashIcon} size={16} />}
          title="Sales ticket not found"
          description={`No sales ticket ${ticketId} exists, or it was archived.`}
          actions={
            <Link href={listBackHref("/operations/sales-tickets")} className="font-sans text-[13px] text-[#A1A1AA] underline">
              Back to Sales Tickets
            </Link>
          }
        />
      </div>
    );
  }

  return (
    <OpsDetailStateGate
      loading={loading}
      error={error}
      onRetry={() => void reload()}
    >
      {detail && d ? (
        <div data-readable className="space-y-4 overflow-x-hidden bg-shell p-3 sm:p-5">
          <Link href={listBackHref("/operations/sales-tickets")} className="inline-block font-sans text-[13px] text-[#A1A1AA] hover:text-[#E4E4E7]">
            ← Sales tickets
          </Link>
          <RecordHeader
            title={`Sales ticket ${detail.code.replace(/^ST-/, "")}`}
            status={{ label: words(detail.approvalLabel ?? detail.status), variant: detail.status === "APPROVED" ? "success" : "warning" }}
            clientRecord={detail.netsuiteLabel === "PRE-PLATFORM"}
            facts={[
              { label: "Customer", value: <RecordLink href={`/crm/accounts/${detail.customerId}`}>{detail.customerName}</RecordLink> },
              { label: "Job", value: detail.workOrderCode && d.hasJobPage ? <RecordLink href={`/operations/work-orders/${detail.workOrderId}`}>{detail.workOrderCode}</RecordLink> : null },
              { label: "Date", value: d.jobDate ? formatYardDate(d.jobDate) : known(detail.jobDateLabel) },
              {
                label: d.crew.length > 1 ? "Technicians" : "Technician",
                value: d.crew.length
                  ? d.crew.map((person, index) => (
                      <React.Fragment key={person.id ?? person.name}>
                        {index ? ", " : null}
                        <RecordLink href={person.id ? `/hr/employees/${person.id}` : null}>{person.name}</RecordLink>
                      </React.Fragment>
                    ))
                  : known(detail.techName),
              },
              { label: "Total", value: <strong className="font-[590] tabular-nums">{money(d.total)}</strong> },
              { label: "Billing", value: billingState(detail) },
            ]}
          />
          {detail.readOnlyReason ? <p className="font-sans text-[13px] leading-5 text-[#A1A1AA]">{detail.readOnlyReason}</p> : null}
          {locked ? null : (
            <Stepper
              steps={d.stepper ?? ["DRAFT", "SUBMITTED", "NEEDS_REVIEW", "APPROVED", "READY_FOR_NETSUITE", "SENT_TO_NETSUITE", "CORRECTION_NEEDED", "CLOSED"]}
              current={detail.workflowStep}
            />
          )}
          <RecordTabs
            label="Sales ticket"
            value={tab}
            onChange={setTab}
            tabs={[
              {
                id: "lines",
                label: "Lines",
                count: d.documents.reduce((n, doc) => n + doc.lines.length, 0),
                render: () => <LinesTab ticket={detail} correction={correctionPanel} />,
              },
              {
                id: "pictures",
                label: "Signatures and pictures",
                count: d.photos.length,
                render: () =>
                  d.photos.length ? (
                    <PicturesTab photos={d.photos} />
                  ) : (
                    <RecordEmpty title="No signatures or pictures with this ticket" why={locked ? "None came with the client's form for it." : undefined} />
                  ),
              },
              { id: "time", label: "Time", count: d.techTime.length, render: () => <TimeTab ticket={detail} /> },
              {
                id: "vendor-pos",
                label: "Vendor POs",
                count: d.vendorPos.items.length,
                render: () =>
                  d.vendorPos.items.length || d.vendorPos.alert ? (
                    <VendorTab vendorPos={d.vendorPos} />
                  ) : (
                    <RecordEmpty title="No vendor POs for this ticket" why="No purchase order names this ticket or its job, so there is nothing to bill back." />
                  ),
              },
              {
                id: "history",
                label: "History",
                count: d.auditNotes?.length ?? 0,
                render: () =>
                  d.auditNotes?.length ? (
                    <HistoryTab notes={d.auditNotes} />
                  ) : (
                    <RecordEmpty title="No changes made in this app" why={detail.readOnlyReason ?? undefined} later={locked ? undefined : "Each edit, return and approval shows here."} />
                  ),
              },
            ]}
          />

          <AdjustRateModal
            open={adjustOpen}
            ticket={detail}
            onClose={() => setAdjustOpen(false)}
            onApplied={() => void reload()}
          />
          <ReturnTicketForCorrectionModal
            open={returnOpen}
            ticket={detail}
            fields={fields}
            onClose={() => setReturnOpen(false)}
            onReturned={() => void reload()}
          />
        </div>
      ) : null}
    </OpsDetailStateGate>
  );
}
