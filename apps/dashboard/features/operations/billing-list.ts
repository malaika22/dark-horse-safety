import type { BillingViewId, HoursResult } from "@/lib/operations-api";
import { addDaysYmd } from "../../lib/yard-time";

/**
 * The words of each view of the Billing page. What is in a view is decided once, by the API (operations/finance/billing-list).
 * `many` names its rows: "31 tickets to check". `none` says why it can be empty.
 */
export const VIEWS: Record<BillingViewId, { title: string; what: string; many: string; none: string }> = {
  ready: { title: "Ready to invoice", what: "Approved, and nothing is missing. Tick the tickets of one customer to put them on an invoice.", many: "tickets ready to invoice", none: "Every approved ticket is invoiced or waits for a PO." },
  po: { title: "Held for a PO", what: "Approved, but the job needs a customer PO and none is on file. Add the PO on the job and the ticket is ready; without it a manager has to write down why.", many: "tickets held for a PO", none: "No approved ticket is missing its customer PO." },
  approval: { title: "Not approved yet", what: "Sent in by a technician and not approved, or returned to the technician.", many: "tickets not approved yet", none: "Every ticket that was sent in is approved." },
  noticket: { title: "Job done, no ticket", what: "Finished in this app without a sales ticket, so there is nothing to invoice yet.", many: "jobs without a ticket", none: "Every job finished in this app has a sales ticket." },
  lines: { title: "Lines don't add up", what: "The lines come to another amount than the total on the ticket.", many: "tickets whose lines don't add up", none: "The lines of every ticket add up to its total." },
  hours: { title: "Hours don't match", what: "Only tickets with a line charged by the hour and time on that same ticket are compared. Day rates, rentals and flat charges are not.", many: "tickets whose hours don't match", none: "Where hours can be compared, they match." },
  discount: { title: "With a discount", what: "Something was taken off the price.", many: "tickets with a discount", none: "No ticket has a discount." },
  noinvoice: { title: "No invoiced total", what: "Client history without an invoiced total on file. Its amount is the one written on the ticket.", many: "tickets without an invoiced total", none: "Every client ticket has an invoiced total." },
  invoiced: { title: "Invoiced", what: "On an invoice made here, marked as sent, or client history from before this app.", many: "invoiced tickets", none: "No ticket was invoiced." },
  all: { title: "All tickets", what: "Every ticket, whatever its state.", many: "tickets", none: "There is no sales ticket." },
};
/** The work of the office: always every date, so old work can't hide. */
export const TO_DO: BillingViewId[] = ["ready", "po", "approval", "noticket"];
export const OF_PERIOD: BillingViewId[] = ["all", "invoiced", "lines", "hours", "discount", "noinvoice"];

export const HOURS_WORDS: Record<HoursResult, string> = {
  over: "More billed than worked",
  under: "Less billed than worked",
  match: "Billed and worked match",
  notime: "Billed by the hour, no time",
  noline: "Time, no hourly line",
  none: "No hours to compare",
};

/** The settings of the list a ticket was opened from. They travel in the ticket's address, so Previous, Next and Back stay inside it. `status` is on links from before the views. */
const KEYS = ["q", "view", "hours", "customerId", "status", "sort", "dir", "cycle", "pageSize"] as const;
export type BillingList = Partial<Record<(typeof KEYS)[number], string>>;

/** null when the ticket was not opened from the list: the list always names its cycle. */
export function billingListOf(address: string): BillingList | null {
  const params = new URLSearchParams(address);
  return params.get("cycle") ? Object.fromEntries(KEYS.flatMap((key) => (params.get(key) ? [[key, params.get(key)!]] : []))) : null;
}

const query = (settings: Record<string, string | undefined>) => new URLSearchParams(Object.entries(settings).filter((entry): entry is [string, string] => Boolean(entry[1]))).toString();

/** The ticket's page at a tab, for a ticket of `list`. */
export function ticketHref(id: string, list: BillingList | null = null, tab = "billing") {
  const address = query({ tab, ...list });
  return `/operations/sales-tickets/${id}${address ? `?${address}` : ""}`;
}

/** The list again, with its filters, on the page that holds the ticket. */
export function billingListHref({ cycle, ...list }: BillingList, position = 0) {
  const page = Math.ceil(position / (Number(list.pageSize) || 25));
  return `/operations/billing?${query({ ...list, cycle: cycle === "current" ? undefined : cycle, page: page > 1 ? String(page) : undefined })}`;
}

/** What the list holds, after its number: "of 36 tickets whose hours don't match". */
export function billingListWords({ view, hours }: { view: BillingViewId; hours: HoursResult | null }, q?: string) {
  return [VIEWS[view]?.many ?? "tickets", hours ? `(${HOURS_WORDS[hours].toLowerCase()})` : "", q ? `found for “${q}”` : ""].filter(Boolean).join(" ");
}

/** "Net 30" from the invoice date; terms that name no days give no due date. */
export function dueDate(terms: string, invoiceDate: string) {
  const days = /^\s*net\s*(\d{1,3})\b/i.exec(terms)?.[1];
  return days && /^\d{4}-\d{2}-\d{2}$/.test(invoiceDate) ? addDaysYmd(invoiceDate, Number(days)) : "";
}
