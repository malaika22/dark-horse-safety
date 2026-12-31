/** Status filter of Billing Reconciliation: "" = every exception, "ALL" = every ticket. */
export const STATUS_OPTIONS = [
  { id: "", label: "All exceptions" },
  { id: "UNDER_BILLED", label: "Under billed" },
  { id: "OVER_BILLED", label: "Over billed" },
  { id: "MISSING_TIME", label: "Missing time" },
  { id: "NOT_BILL", label: "Not bill" },
  { id: "MATCHED", label: "Matched" },
  { id: "NOT_RECONCILED", label: "Not reconciled" },
  { id: "ALL", label: "All tickets" },
];

/** The settings of the list a ticket was opened from. They travel in the ticket's address, so Previous, Next and Back stay inside it. */
const KEYS = ["q", "status", "sort", "dir", "cycle", "pageSize"] as const;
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

/** What the list holds: "31 of 55 exceptions". */
export function billingListWords({ status, q }: BillingList) {
  const picked = STATUS_OPTIONS.find(({ id }) => id && id === status);
  if (picked) return picked.id === "ALL" ? "tickets" : `${picked.label.toLowerCase()} tickets`;
  return q ? "tickets found" : "exceptions";
}
