"use client";

import * as React from "react";
import { DashboardBadge, DashboardToolbarButton, cn, personCase, plainText, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import { operationsApi, type BillingDetail, type SalesTicketDetail, type TicketBilling } from "@/lib/operations-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { formatYardDate, formatYardDateTime } from "@/lib/yard-time";
import { SendInvoiceModal } from "@/features/operations/invoice-send-modals";
import { RecordLoad, useRecordData } from "@/features/records/record-list";
import { EmptyLine, Facts, RecordLink, RecordPanel, RecordRows, RelatedRow, money } from "@/features/records/record-parts";
import { TicketLines } from "@/features/records/ticket-lines";

/** What is typed and not saved yet, by field. The page keeps it, so looking at another tab loses nothing. */
export type BillingDrafts = Partial<Record<"reason" | "reference" | "note" | "invoiceNotes" | "invoiceRef", string>>;

const input = "w-full rounded-lg border-[0.5px] border-[#3F3F46] bg-[#09090B] px-3 font-sans text-[14px] text-[#E4E4E7] outline-none focus:border-[#A1A1AA] disabled:opacity-60";
const quiet = "font-sans text-[13px] leading-5 text-[#A1A1AA]";

/** "2026-09-19 07:00" is the yard's clock already; anything else is an ISO time. */
const when = (value: string | null) => {
  if (!value) return null;
  const [, day, time] = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})$/.exec(value) ?? [];
  return day ? `${formatYardDate(day)}, ${time}` : formatYardDateTime(value);
};

const hours = (n: number) => `${n.toLocaleString("en-US", { maximumFractionDigits: 1 })} h`;

const STATE_TONES: Partial<Record<TicketBilling["state"], DashboardBadgeVariant>> = { approval: "warning", po: "warning", ready: "success" };

type Part = {
  ticket: SalesTicketDetail;
  canManage: boolean;
  drafts: BillingDrafts;
  onType: (patch: BillingDrafts) => void;
  /** Saves, forgets what was typed in `fields`, and reads the page again. */
  save: (fields: (keyof BillingDrafts)[], send: () => Promise<unknown>, done: string) => void;
  busy: boolean;
};

/** Everything about billing one ticket: where it stands, its hours, the invoice, the correction in NetSuite and the office's review. */
export function TicketBillingTab({
  billing,
  onSaved,
  openTab,
  onDrafts,
  ...part
}: Omit<Part, "save" | "busy" | "onType"> & {
  billing: ReturnType<typeof useRecordData<BillingDetail>>;
  /** Reads the ticket again; what hangs on it follows by itself. */
  onSaved: () => Promise<void>;
  openTab: (id: string) => void;
  onDrafts: (change: (drafts: BillingDrafts) => BillingDrafts) => void;
}) {
  const [busy, setBusy] = React.useState(false);
  const { ticket, canManage } = part;
  const onType = (patch: BillingDrafts) => onDrafts((drafts) => ({ ...drafts, ...patch }));
  const save: Part["save"] = (fields, send, done) => {
    void (async () => {
      setBusy(true);
      try {
        await send();
        onDrafts((drafts) => Object.fromEntries(Object.entries(drafts).filter(([key]) => !fields.includes(key as keyof BillingDrafts))));
        toastSuccess(done);
        await onSaved();
      } catch (err) {
        toastApiError(err);
      } finally {
        setBusy(false);
      }
    })();
  };
  // Client history is read-only, and says nothing where nothing was written.
  const own: Part = { ...part, canManage: canManage && !ticket.clientRecord, busy, save, onType };
  const detail = billing.data;
  return (
    <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-4">
        <Standing ticket={ticket} />
        <div data-print-hide>{detail ? <HoursPanel detail={detail} ticket={ticket} openTab={openTab} /> : <RecordLoad what="the billing check" error={billing.error} onRetry={billing.reload} />}</div>
        <InvoicePart ticket={ticket} canManage={canManage} onSaved={onSaved} />
      </div>
      <div data-print-hide className="min-w-0 space-y-4">
        {canManage ? null : <p className={quiet}>Only admins and supervisors can change the billing of a ticket.</p>}
        <ReviewNotes {...own} />
        <Correction {...own} />
        <InvoiceNotes {...own} />
        {detail ? <JobForms forms={detail.forms} jobId={ticket.detail.hasJobPage ? ticket.workOrderId : null} /> : null}
      </div>
    </div>
  );
}

/** Where the ticket stands and what to do next: the same rule and words as the Billing page. */
function Standing({ ticket: { billing, workOrderId, detail } }: { ticket: SalesTicketDetail }) {
  return (
    <div data-print-hide>
      <RecordPanel title="Where it stands" icon="clipboard" trailing={<DashboardBadge variant={STATE_TONES[billing.state] ?? "neutral"}>{billing.label}</DashboardBadge>}>
        <p className="font-sans text-[16px] leading-6 text-[#E4E4E7]">{billing.next}</p>
        {billing.state === "po" && detail.hasJobPage && workOrderId ? (
          <p className="mt-2 font-sans text-[14px] text-[#D4D4D8]">
            <RecordLink href={`/operations/work-orders/${workOrderId}`}>Open the job</RecordLink>
          </p>
        ) : null}
        {billing.checks.length ? (
          <ul className={cn("mt-3 space-y-1", quiet)}>
            {billing.checks.map((check) => (
              <li key={check}>Check: {check}.</li>
            ))}
          </ul>
        ) : null}
      </RecordPanel>
    </div>
  );
}

function HoursPanel({ detail, ticket, openTab }: { detail: BillingDetail; ticket: SalesTicketDetail; openTab: (id: string) => void }) {
  const { words, worked, billed, difference, basis, note, jobStart, jobEnd } = detail.hours;
  return (
    <RecordPanel title="Hours worked and billed" icon="chart">
      <p className="font-sans text-[14px] leading-5 text-[#E4E4E7]">{words}.</p>
      <div className="mt-4 empty:hidden">
        <Facts
          className="sm:grid-cols-3"
          items={[
            { label: "Worked, from time entries", value: worked == null ? null : hours(worked) },
            { label: "Billed, from the hourly lines", value: billed == null ? null : hours(billed) },
            { label: "Difference", value: difference ? hours(Math.abs(difference)) : null },
            { label: "Job started", value: when(jobStart) },
            { label: "Job ended", value: when(jobEnd) },
          ]}
        />
      </div>
      {worked != null && basis ? <p className={cn("mt-4", quiet)}>The client counted the worked hours from: {basis}.</p> : null}
      {note ? <p className={cn("mt-4", quiet)}>{note}</p> : null}
      {ticket.detail.techTime.length ? (
        <button type="button" onClick={() => openTab("time")} className="mt-4 font-sans text-[14px] text-[#D4D4D8] underline underline-offset-2">
          {ticket.detail.techTime.length === 1 ? "See the time entry behind it" : `See the ${ticket.detail.techTime.length} time entries behind it`}
        </button>
      ) : null}
    </RecordPanel>
  );
}

/** The ticket as the customer gets it: its number, terms and lines, and whether it was sent. */
function InvoicePart({ ticket, canManage, onSaved }: { ticket: SalesTicketDetail; canManage: boolean; onSaved: () => Promise<void> }) {
  const [dialog, setDialog] = React.useState<"open" | "sent" | null>(null);
  const preview = useRecordData(`${ticket.id}|${ticket.updatedAt}`, () => operationsApi.getInvoicePreview(ticket.id));
  const { documents, invoiceSend: sent } = ticket.detail;
  const { data } = preview;
  if (!data) return <RecordLoad what="the invoice" error={preview.error} onRetry={preview.reload} />;
  const { quoteCompare: quote } = data;
  return (
    <>
      <RecordPanel
        title="Invoice"
        icon="document"
        trailing={
          <div data-print-hide className="flex flex-wrap items-center gap-2">
            <DashboardToolbarButton onClick={() => window.print()}>Print</DashboardToolbarButton>
            {canManage && (ticket.billing.state === "ready" || ticket.billing.state === "sent") ? (
              <DashboardToolbarButton variant="primary" onClick={() => setDialog("open")}>
                {ticket.billing.state === "sent" ? "Mark as Sent Again" : "Mark as Sent"}
              </DashboardToolbarButton>
            ) : null}
          </div>
        }
      >
        <Facts
          className="sm:grid-cols-3"
          items={[
            { label: "Number, made from the ticket's", value: data.invoiceCode },
            { label: "Payment terms", value: data.terms },
            { label: "Total", value: <strong className="font-[590] tabular-nums">{money(data.total)}</strong> },
            { label: "State", value: sent ? `Marked as sent, ${formatYardDateTime(sent.sentAt)}` : ticket.billing.label },
            { label: "Sent to", value: sent && plainText(sent.recipient) },
            { label: "Cc", value: sent?.cc && plainText(sent.cc) },
            { label: "Subject", value: sent && plainText(sent.subject) },
          ]}
        />
        {sent?.message ? <p className={cn("mt-4 whitespace-pre-line", quiet)}>{plainText(sent.message)}</p> : null}
      </RecordPanel>
      {documents.map((doc, index) => (
        <TicketLines key={`${doc.number}-${index}`} doc={{ ...doc, ticketId: null }} forCustomer />
      ))}
      <div data-print-hide>
        <RecordPanel title="Quote and invoice" icon="chart">
          {quote ? (
            <Facts
              className="sm:grid-cols-4"
              items={[
                { label: "Quote", value: quote.reason.replace(/^QUOTE /, "") },
                { label: "Quoted", value: money(quote.quoted) },
                { label: "Invoiced", value: money(quote.invoiced) },
                { label: "Difference", value: `${money(quote.variance)} (${quote.variancePct}%)` },
              ]}
            />
          ) : (
            <EmptyLine>No quote is linked to this job.</EmptyLine>
          )}
        </RecordPanel>
      </div>
      <SendInvoiceModal
        open={dialog !== null}
        preview={data}
        onSent={() => setDialog("sent")}
        // Read again only now: a new preview would put the dialog back to its first step.
        onClose={() => {
          if (dialog === "sent") void onSaved();
          setDialog(null);
        }}
      />
    </>
  );
}

function ReviewNotes({ ticket, canManage, drafts, onType, save, busy }: Part) {
  const { adminNotes = [], billingReviewedAt: at, billingReviewedBy: by } = ticket.detail;
  const reference = drafts.reference?.trim();
  if (ticket.clientRecord && !at && !adminNotes.length) return null;
  return (
    <RecordPanel title="Office review" icon="clipboard" trailing={at ? <DashboardBadge variant="success">Reviewed</DashboardBadge> : undefined}>
      <div className="space-y-4">
        {at ? <p className={quiet}>{`Reviewed${by ? ` by ${personCase(by)}` : ""}, ${formatYardDateTime(at)}`}</p> : null}
        {adminNotes.length ? (
          <RecordRows items={adminNotes} getKey={(note, index) => `${note.when}-${index}`} render={(note) => <RelatedRow title={plainText(note.text)} meta={[personCase(note.when)]} />} />
        ) : (
          <EmptyLine>No notes yet</EmptyLine>
        )}
        {canManage ? (
          <>
            <label className="block space-y-1.5">
              <span className={quiet}>New note, saved with the review</span>
              <textarea className={cn(input, "min-h-[72px] py-2")} value={drafts.note ?? ""} onChange={(event) => onType({ note: event.target.value })} />
            </label>
            <DashboardToolbarButton
              disabled={busy}
              onClick={() => save(["note", "reference"], () => operationsApi.markBillingReviewed(ticket.id, { note: drafts.note?.trim() || undefined, netsuiteRef: reference || undefined }), "Marked reviewed")}
            >
              {at ? "Mark Reviewed Again" : "Mark Reviewed"}
            </DashboardToolbarButton>
          </>
        ) : null}
      </div>
    </RecordPanel>
  );
}

function Correction({ ticket, canManage, drafts, onType, save, busy }: Part) {
  const stored = ticket.detail.netsuiteCorrection;
  const reason = drafts.reason ?? stored?.reason ?? "";
  const reference = drafts.reference ?? stored?.reference ?? "";
  // The reason is part of the ticket, which is read-only once approved; the reference of a change made in NetSuite is not.
  const open = canManage && !ticket.readOnly;
  const invoiced = ticket.billing.state === "ready" || ticket.billing.state === "sent";
  if (!stored && !(canManage && (open || invoiced))) return null;
  return (
    <RecordPanel title="NetSuite correction" icon="sync" trailing={stored?.status === "UPDATED" ? <DashboardBadge variant="success">Updated by hand</DashboardBadge> : undefined}>
      <div className="space-y-4">
        <Facts
          className="min-[420px]:grid-cols-1"
          items={[
            { label: "Reason for the correction", value: open ? null : stored?.reason },
            { label: "NetSuite reference", value: canManage ? null : reference },
          ]}
        />
        {open ? (
          <label className="block space-y-1.5">
            <span className={quiet}>Reason for the correction</span>
            <textarea className={cn(input, "min-h-[88px] py-2")} value={reason} onChange={(event) => onType({ reason: event.target.value })} />
          </label>
        ) : null}
        {canManage ? (
          <>
            <label className="block space-y-1.5">
              <span className={quiet}>NetSuite reference of the change</span>
              <input className={cn(input, "h-10")} value={reference} onChange={(event) => onType({ reference: event.target.value })} />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              {open ? (
                <DashboardToolbarButton
                  disabled={busy}
                  onClick={() => save(["reason", "reference"], () => operationsApi.saveSalesTicket(ticket.id, { netsuiteReason: reason, netsuiteReference: reference }), "Saved")}
                >
                  Save
                </DashboardToolbarButton>
              ) : null}
              {invoiced ? (
                <DashboardToolbarButton
                  disabled={busy}
                  onClick={() => save(["reference"], () => operationsApi.markBillingReviewed(ticket.id, { netsuiteRef: reference.trim() || undefined, markNetsuiteUpdated: true }), "Recorded as updated in NetSuite")}
                >
                  Mark Updated in NetSuite
                </DashboardToolbarButton>
              ) : null}
            </div>
            <p className={quiet}>This only records that somebody made the change in NetSuite. NetSuite isn&apos;t connected yet, so nothing is sent.</p>
          </>
        ) : null}
      </div>
    </RecordPanel>
  );
}

function InvoiceNotes({ ticket, canManage, drafts, onType, save, busy }: Part) {
  const notes = drafts.invoiceNotes ?? ticket.detail.invoiceNotes ?? "";
  const reference = drafts.invoiceRef ?? ticket.detail.netsuiteRef ?? "";
  if (ticket.clientRecord && !notes && !reference) return null;
  return (
    <RecordPanel title="Invoice notes" icon="document">
      <div className="space-y-4">
        {canManage ? (
          <>
            <label className="block space-y-1.5">
              <span className={quiet}>Notes about this invoice</span>
              <textarea className={cn(input, "min-h-[88px] py-2")} value={notes} onChange={(event) => onType({ invoiceNotes: event.target.value })} />
            </label>
            <label className="block space-y-1.5">
              <span className={quiet}>Invoice number in NetSuite</span>
              <input className={cn(input, "h-10")} value={reference} onChange={(event) => onType({ invoiceRef: event.target.value })} />
            </label>
            <DashboardToolbarButton disabled={busy} onClick={() => save(["invoiceNotes", "invoiceRef"], () => operationsApi.saveInvoice(ticket.id, { invoiceNotes: notes, netsuiteRef: reference }), "Invoice notes saved")}>
              Save Notes
            </DashboardToolbarButton>
          </>
        ) : notes || reference ? (
          <>
            {notes ? <p className="whitespace-pre-line break-words font-sans text-[14px] leading-6 text-[#E4E4E7]">{notes}</p> : null}
            <Facts items={[{ label: "Invoice number in NetSuite", value: reference }]} />
          </>
        ) : (
          <EmptyLine>No invoice notes</EmptyLine>
        )}
      </div>
    </RecordPanel>
  );
}

function JobForms({ forms, jobId }: { forms: BillingDetail["forms"]; jobId?: string | null }) {
  const submitted = forms.filter((form) => form.status === "SUBMITTED").length;
  return (
    <RecordPanel title="Forms filed for this job" icon="document" trailing={forms.length ? <span className={quiet}>{`${submitted} of ${forms.length} submitted`}</span> : undefined}>
      {forms.length ? (
        <RecordRows
          items={forms}
          getKey={(form, index) => `${form.name}-${index}`}
          render={(form) => <RelatedRow title={plainText(form.name)} trailing={<DashboardBadge variant={form.status === "SUBMITTED" ? "success" : "warning"}>{plainText(form.status)}</DashboardBadge>} />}
        />
      ) : (
        <EmptyLine>No forms filed for this job</EmptyLine>
      )}
      {jobId ? (
        <p className="mt-3 font-sans text-[14px] text-[#D4D4D8]">
          <RecordLink href={`/operations/work-orders/${jobId}?tab=forms`}>Open the job&apos;s forms</RecordLink>
        </p>
      ) : null}
    </RecordPanel>
  );
}
