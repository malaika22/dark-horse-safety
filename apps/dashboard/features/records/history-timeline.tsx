"use client";

import * as React from "react";
import { DashboardToolbarButton, personCase, plainText, sentenceCase } from "@dark-horse-safety/ui";
import { crmApi, type CrmRecordEvent } from "@/lib/crm-api";
import { cancelledWords, editedWords, movedWords } from "@/lib/job-history";
import { formatYardDate, formatYardDateTime } from "@/lib/yard-time";
import { versionName } from "@/features/forms/form-text";
import { RecordLoad, useRecordData } from "./record-list";
import { EmptyLine, RecordEmpty, RecordPanel } from "./record-parts";

/** "Sep 25, 2026, 1:57 PM CT · 95d ago": the date, then how long ago. */
function relative(iso: string) {
  const hrs = Math.floor((Date.now() - new Date(iso).getTime()) / 3_600_000);
  const ago = hrs < 1 ? "Just now" : hrs < 48 ? `${hrs}h ago` : `${Math.floor(hrs / 24)}d ago`;
  return `${formatYardDateTime(iso)} · ${ago}`;
}

const ACTIONS: Record<string, string> = {
  INVOICE_MADE: "Invoice prepared",
  INVOICE_CHANGED: "Invoice changed",
  INVOICE_SENT: "Marked as sent",
  INVOICE_UNDONE: "Invoice undone",
  CREATED: "Work order created",
  MADE_FROM_QUOTE: "Made from a quote",
  QUOTE_LINKED: "Linked to quote",
  QUOTE_UNLINKED: "Unlinked from quote",
  BECAME_JOB: "Work order made from this quote:",
  JOB_LINKED: "Work order linked:",
  JOB_UNLINKED: "Work order unlinked:",
  POSTED: "Posted to the phone",
  JOB_NOTE: "Note from the phone",
  HOLD: "Put on hold",
  RELEASE: "Released from hold",
  ACCEPT: "Job accepted on the phone",
  DECLINE: "Job declined on the phone",
  PRIORITY_HIGH: "Marked as high priority",
  PRIORITY_NORMAL: "No longer high priority",
  START: "Work started",
  START_ALLOWED: "Allowed to start without its forms",
  CLOSEOUT_SENT: "Closeout sent",
  CLOSEOUT_ADDED: "Closeout added to by another technician",
  CLOSEOUT_ACCEPTED: "Closeout accepted",
  CLOSEOUT_RETURNED: "Closeout returned to the technician",
  CLOSEOUT_HELD: "Closeout put on hold",
  EQUIPMENT_ADDED: "Equipment put on the job",
  EQUIPMENT_REMOVED: "Equipment taken off the job",
  TRAVEL_ENTERED: "Miles and extra costs entered on the phone",
  FORM_APPROVED: "Form approved",
  FORM_RETURNED: "Form returned to the technician",
  FORM_SENT_AGAIN: "Form sent again",
  COMPLETED_BY_ITSELF: "Completed by itself",
  EDITED: "Work order edited",
  CANCEL: "Cancelled",
  COMPLETE: "Approved",
  PO_REQUESTED: "PO requested from the customer",
  PO_RECEIVED: "PO marked received",
  PO_ATTACHED: "PO added",
  OVERRIDE: "Dispatch override",
  PUBLISHED: "Put on the phones",
  VERSION_PUBLISHED: "Changed on the phones, now",
  DRAFT_ARCHIVED: "Draft archived",
  TAKEN_OFF_PHONES: "Taken off the phones",
  CREATE_LOGIN: "App access given",
  APPROVE_SIGN_UP: "Sign-up approved",
  RESET_PASSWORD: "Temporary password given",
  PREVIEW: "Dashboard previewed as this person",
  DISABLE: "Login turned off",
  ENABLE: "Login turned on",
  SERIES_EDITED: "Series changed",
  SERIES_PAUSED: "Paused",
  SERIES_RESUMED: "Resumed",
  SERIES_ENDED: "Series ended",
  ITEM_ADDED: "Added to the price list",
  ITEM_ARCHIVED: "Taken off the price list",
  EXPENSE_ADDED: "Expense added",
  EXPENSE_APPROVED: "Approved",
  EXPENSE_AUTO_APPROVED: "Approved by itself: a small amount with a receipt",
  EXPENSE_RETURNED: "Sent back",
  EXPENSE_ARCHIVED: "Expense removed",
  CUSTOMER_ADDED: "Customer added",
  CUSTOMER_ARCHIVED: "Customer archived",
  CONTACT_ADDED: "Contact added",
  CONTACT_ARCHIVED: "Contact archived",
  SITE_ADDED: "Site added",
  SITE_ARCHIVED: "Site archived",
};

/** The step that came last. */
const FINISHED_BY: Record<string, string> = {
  FORM_FILED: "when the last form was filed",
  FORM_APPROVED: "when the last form was approved",
  CLOSEOUT_ACCEPTED: "when the closeout was accepted",
  TICKET_APPROVED: "when the sales ticket was approved",
  RELEASED: "when it was released from hold",
};

/** "Truck changed from DHS-1012 to DHS-1025 · J. Smith": which one, and whose. */
function truckLabel({ old, new: next }: CrmRecordEvent) {
  const [from, to] = [old?.truck, next?.truck];
  const what = to && from ? `Truck changed from ${String(from)} to ${String(to)}` : to ? `Truck ${String(to)} picked` : `Truck ${String(from)} taken off`;
  return typeof next?.technician === "string" ? `${what} · ${personCase(next.technician)}` : what;
}

type ChangedField = [key: string, label: string, show: (value: unknown) => string];
const amount = (value: unknown) => `$${Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const plain = (value: unknown) => sentenceCase(String(value));

/** "Vendor from Shell to Exxon · Notes added": only what changed. */
const changedWords = ({ old, new: next }: CrmRecordEvent, fields: ChangedField[]) =>
  fields.flatMap(([key, label, show]) => {
    const [from, to] = [old?.[key] ?? null, next?.[key] ?? null];
    if (from === to) return [];
    return to == null ? `${label} ${show(from)} removed` : from == null ? `${label} ${show(to)} added` : `${label} from ${show(from)} to ${show(to)}`;
  });

function expenseLabel(event: CrmRecordEvent) {
  const changes = changedWords(event, [
    ["date", "Date", (value) => formatYardDate(String(value))],
    ["vendor", "Vendor", String],
    ["category", "Category", plain],
    ["amount", "Amount", amount],
    ["person", "Person", (value) => personCase(String(value))],
    ["customer", "Customer", String],
    ["site", "Site", String],
    ["job", "Job", String],
    ["attendees", "Who was there", String],
    ["receipt", "Receipt", String],
    ["noReceiptBecause", "No receipt:", String],
    ["notes", "Notes", String],
  ]);
  // The history holds no card numbers, only that this changed.
  if (event.old?.paidWithCard || event.new?.paidWithCard) changes.push("Paid with changed");
  return [event.old?.draft && !event.new?.draft ? "Handed in" : null, ...changes].filter(Boolean).join(" · ") || "Saved again without a change";
}

/** "List price from $95.00 to $110.00 · NetSuite ID 412 added": only what changed on the item. */
function itemLabel(event: CrmRecordEvent) {
  const fields: ChangedField[] = [
    ["name", "Name", String],
    ["listPrice", "List price", amount],
    ["unit", "Price per", plain],
    ["category", "Category", plain],
    ["netsuiteId", "NetSuite ID", String],
    ["netsuitePrice", "NetSuite price", amount],
  ];
  return changedWords(event, fields).join(" · ") || "Item changed";
}

/** Fields of a customer, contact or site whose own name does not read well. */
const FIELD_NAMES: Record<string, string> = {
  isnId: "ISNetworld ID",
  veriforceId: "Veriforce ID",
  netsuiteId: "NetSuite ID",
  taxAccountNumber: "Tax ID",
  w9: "W-9",
  poRequired: "Customer PO required",
  gpsRequired: "GPS required",
  emsNumber: "EMS number",
  apiNumber: "API number",
  linkedIn: "LinkedIn",
};
const fieldName = (key: string) => FIELD_NAMES[key] ?? sentenceCase(key.replace(/([A-Z])/g, " $1").toUpperCase());

/** "Terms from Net 30 to Net 45 · Notes changed": what changed on a customer, contact or site. */
function recordLabel({ old, new: next }: CrmRecordEvent) {
  const show = (value: unknown) => (value === true ? "yes" : value === false ? "no" : /^[A-Z_]+$/.test(String(value)) ? sentenceCase(String(value).replace(/_/g, " ")) : String(value));
  return (
    [...new Set([...Object.keys(old ?? {}), ...Object.keys(next ?? {})])]
      .map((key) => {
        const [from, to] = [old?.[key] ?? null, next?.[key] ?? null];
        const name = fieldName(key);
        // The history says only that a phone number or an address changed; a long note is read on the record.
        if (key === "notes" || key === "accessNotes" || from === "changed" || to === "changed" || show(from).length + show(to).length > 160) return `${name} changed`;
        return to === null ? `${name} ${show(from)} removed` : from === null ? `${name} ${show(to)} added` : typeof to === "boolean" ? `${name}: ${show(to)}` : `${name} from ${show(from)} to ${show(to)}`;
      })
      .join(" · ") || "Saved"
  );
}

function eventLabel(event: CrmRecordEvent) {
  if (["CUSTOMER_CHANGED", "CONTACT_CHANGED", "SITE_CHANGED"].includes(event.action)) return recordLabel(event);
  if (event.action === "SETTING_CHANGED") return `${String(event.new?.check)}: from ${String(event.old?.level)} to ${String(event.new?.level)}`;
  if (event.action === "FORM_SETTINGS") {
    const { needsApproval, managersOnly } = event.new ?? {};
    return [
      needsApproval == null ? null : needsApproval ? "Needs approval from now on" : "Needs no approval any more",
      managersOnly == null ? null : managersOnly ? "Only admins and supervisors can file it" : "Everyone with the phone app can file it",
    ].filter(Boolean).join(" · ");
  }
  if (["PUBLISHED", "VERSION_PUBLISHED"].includes(event.action) && typeof event.new?.version === "string")
    return `${ACTIONS[event.action]} ${event.action === "PUBLISHED" ? "as " : ""}${versionName(event.new.version).toLowerCase()}`;
  if (event.action === "TRUCK_CHANGED") return truckLabel(event);
  if (event.action === "ITEM_CHANGED") return itemLabel(event);
  if (event.action === "EXPENSE_CHANGED") return expenseLabel(event);
  if (event.action === "DATE_CHANGED") return movedWords(event.old, event.new);
  if (event.action === "OVERRIDE" && event.new?.customerId) return `Went ahead for this customer anyway: ${String(event.old?.conflict ?? "")}`;
  // In the person's own history: what was let past, and for which job.
  if (event.action === "OVERRIDE" && typeof event.new?.job === "string") return `Put on ${event.new.job} for ${formatYardDate(String(event.new.day))} anyway: ${String(event.old?.conflict ?? "")}`;
  // An override of a job that was still waiting sends it to the phone in the same step.
  const what = event.action === "OVERRIDE" && event.new?.dispatchStatus === "POSTED" ? "Dispatch override, posted to the phone" : ACTIONS[event.action] ?? sentenceCase(event.action.replace(/_/g, " "));
  if (event.action === "STATUS" && typeof event.new?.status === "string") {
    return `Status changed to ${event.new.status.replace(/_/g, " ").toLowerCase()}`;
  }
  if (event.action === "MADE_FROM_QUOTE" && typeof event.new?.quote === "string") return `Made from quote ${event.new.quote}`;
  if (event.action === "SERIES_STARTED") return `Series started with work order ${String(event.new?.job)}`;
  if (event.action === "SERIES_JOB_MADE") return `Work order ${String(event.new?.job)} made for ${formatYardDate(String(event.new?.day))}`;
  if (event.action === "IN_SERIES") return `Part of recurring series ${String(event.new?.series)}, planned day ${formatYardDate(String(event.new?.day))}`;
  // The link as it is now, or as it was before it was taken off.
  if (["QUOTE_LINKED", "QUOTE_UNLINKED"].includes(event.action)) return `${what} ${String(event.new?.quote ?? event.old?.quote)}`;
  if (["BECAME_JOB", "JOB_LINKED", "JOB_UNLINKED"].includes(event.action)) return `${what} ${String(event.new?.job ?? event.old?.job)}`;
  if (event.action === "COMPLETED_BY_ITSELF" && typeof event.new?.finishedBy === "string") return `${what}, ${FINISHED_BY[event.new.finishedBy] ?? "when the last step was done"}`;
  if (event.action === "CLOSEOUT_SENT" && Number(event.new?.round) > 1) return `Closeout sent again, round ${Number(event.new?.round)}`;
  if (typeof event.new?.equipment === "string") return `${what} · ${event.new.equipment}`;
  if (typeof event.new?.form === "string") return `${what} · ${event.new.form}`;
  if (event.action === "CHANGE_ROLE" && typeof event.new?.role === "string") return `Role changed to ${event.new.role.replace(/_/g, " ").toLowerCase()}`;
  return typeof event.new?.technician === "string" ? `${what} · ${personCase(event.new.technician)}` : what;
}

const eventDetail = (event: CrmRecordEvent) =>
  [
    event.reason ? `Reason: ${plainText(event.reason)}` : null,
    event.action === "JOB_NOTE" && typeof event.new?.note === "string" ? event.new.note : null,
    ...(["EDITED", "SERIES_EDITED"].includes(event.action) ? editedWords(event.old, event.new) : event.action === "CANCEL" ? cancelledWords(event.new) : []),
  ]
    .filter(Boolean)
    .join("\n") || null;

/** Who did what and when, newest first; under it, the dates the record itself carries. */
export function HistoryTimeline({
  history,
  recorded,
  recordedBy,
  onRetry,
}: {
  /** Null while it could not be loaded; the page around it still works. */
  history: { items: CrmRecordEvent[]; total: number } | null;
  recorded: Array<{ id: string; at: string; label: string }>;
  /** Where those dates come from ("From the client's record"). */
  recordedBy?: string;
  onRetry: () => void;
}) {
  const entries = [
    ...(history?.items ?? []).map((e) => ({ id: e.id, label: eventLabel(e), meta: `${personCase(e.userName)} · ${relative(e.createdAt)}`, detail: eventDetail(e) })),
    ...recorded.map((r) => ({ id: r.id, label: r.label, meta: [recordedBy, relative(r.at)].filter(Boolean).join(" · "), detail: null })),
  ];
  if (history && !entries.length) {
    return <RecordEmpty icon="activity" title="No changes recorded yet" later="Who changed what, and when, shows here from the first change on." />;
  }
  return (
    <RecordPanel title="History" icon="activity">
      {!history ? (
        <div className="mb-4 flex flex-wrap items-center gap-3" role="alert">
          <EmptyLine>Changes made in the app could not be loaded</EmptyLine>
          <DashboardToolbarButton onClick={onRetry}>Try again</DashboardToolbarButton>
        </div>
      ) : null}
      <ol className="space-y-3 font-sans text-[12px] uppercase readable:text-[14px] readable:normal-case leading-5">
        {entries.map((entry) => (
          <li key={entry.id} className="border-l-[1px] border-[#27272A] pl-3">
            <p className="break-words text-[#E4E4E7]">{entry.label}</p>
            <p className="text-[#A1A1AA]">{entry.meta}</p>
            {entry.detail ? <p className="whitespace-pre-line break-words text-[#A1A1AA]">{entry.detail}</p> : null}
          </li>
        ))}
      </ol>
      {history && history.total > history.items.length ? (
        <p className="mt-3 font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA]">
          Latest {history.items.length} of {history.total}
        </p>
      ) : null}
    </RecordPanel>
  );
}

/** The History tab of a customer, contact or site. `count`: how many the page counted, so a new one loads it again. */
export function AccountHistory({ type, id, count }: { type: "CUSTOMER" | "CONTACT" | "LOCATION"; id: string; count: number }) {
  const history = useRecordData(`${type}|${id}|${count}`, () => crmApi.getAccountHistory(type, id));
  if (history.busy && !history.data) return <RecordLoad what="history" error={null} onRetry={history.reload} />;
  return <HistoryTimeline history={history.data} recorded={[]} onRetry={history.reload} />;
}
