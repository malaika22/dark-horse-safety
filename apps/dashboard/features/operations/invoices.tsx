"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardBadge, DashboardModal, DashboardPagination, DashboardSearchInput, DashboardTextAreaField, DashboardTextField, DashboardToolbarButton, cn, nameCase, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import { operationsApi, type InvoiceFields, type InvoiceList as InvoiceListData, type InvoiceListItem, type InvoiceState, type InvoiceTicket } from "@/lib/operations-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { pushUrl, useDebouncedValue, useRememberListUrl, useUrlParams, useUrlSearch } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { downloadCsv } from "@/features/fleet/fleet-ui";
import { RecordLoad, RecordPager, useRecordData } from "@/features/records/record-list";
import { EmptyLine, RecordEmpty, RecordLink, RecordPanel, RecordRows, RelatedRow, money } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { TicketLines, splitItem } from "@/features/records/ticket-lines";
import { FigureRow, type Figure } from "@/features/records/figures";
import { ListSkeleton } from "@/features/loading/skeletons";
import { dueDate } from "./billing-list";

export const INVOICE_STATE: Record<InvoiceState, { label: string; variant: DashboardBadgeVariant }> = {
  prepared: { label: "Prepared, not sent", variant: "warning" },
  sent: { label: "Marked as sent", variant: "success" },
  undone: { label: "Undone", variant: "neutral" },
};
const LOOKS: Record<InvoiceState, Pick<Figure, "kind" | "tone">> = {
  prepared: { kind: "waiting", tone: "act" },
  sent: { kind: "done" },
  undone: { kind: "stopped" },
};
export const invoiceHref = (id: string) => `/operations/billing/invoices/${id}`;
export const invoiceName = (number: string | null) => (number ? `Invoice ${number}` : "Invoice without a number");
const quiet = "font-sans text-[13px] leading-5 text-[#A1A1AA]";
const count = (n: number, what: string) => `${n.toLocaleString("en-US")} ${what}${n === 1 ? "" : "s"}`;

/** One row per line, for whoever types the tickets into NetSuite. */
export function exportLines(filename: string, tickets: InvoiceTicket[]) {
  downloadCsv(
    filename,
    ["Customer", "Customer number in NetSuite", "Ticket", "Job", "Day", "Site", "PO number", "Item number", "Item", "Quantity", "Unit", "Rate", "Amount", "Ticket total"],
    tickets.flatMap((ticket) => {
      const { customer, job, day, site, poNumber, total } = ticket;
      const start = [nameCase(customer.name), customer.netsuiteId, ticket.code, job?.code, day, site && nameCase(site), poNumber];
      if (!ticket.lines.length) return [[...start, "", "", "", "", "", "", total.toFixed(2)]];
      return ticket.lines.map((line) => {
        const { code, name } = splitItem(line.item);
        return [...start, code, name, line.quantity, line.unit?.toLowerCase(), line.unitPrice?.toFixed(2), line.total?.toFixed(2), total.toFixed(2)];
      });
    }),
  );
}

/** The invoices of one ticket, job or customer, the undone ones too. Without `empty` nothing shows when there are none. */
export function InvoicesOf({ of, empty }: { of: { ticketId: string } | { workOrderId: string } | { customerId: string }; empty?: string }) {
  const [page, setPage] = React.useState(1);
  const { data, error, reload } = useRecordData(JSON.stringify([of, page]), () => operationsApi.listInvoices({ ...of, page, pageSize: 25 }));
  if (!data) return error || empty ? <RecordPanel title="Invoices" icon="document"><RecordLoad what="the invoices" error={error} onRetry={reload} /></RecordPanel> : null;
  if (!data.total && !empty) return null;
  return (
    <RecordPanel title={data.total ? `Invoices · ${data.total}` : "Invoices"} icon="document">
      {data.items.length ? (
        <RecordRows
          items={data.items}
          getKey={(invoice) => invoice.id}
          render={(invoice) => (
            <RelatedRow
              title={<RecordLink href={invoiceHref(invoice.id)}>{invoiceName(invoice.number)}</RecordLink>}
              meta={[
                formatYardDate(invoice.invoiceDate),
                count(invoice.tickets.length, "ticket"),
                invoice.sentOn && `sent ${formatYardDate(invoice.sentOn)}${invoice.recipient ? ` to ${invoice.recipient}` : ""}`,
                invoice.undoneReason && `undone: ${invoice.undoneReason}`,
              ]}
              trailing={
                <>
                  <span className="block tabular-nums">{money(invoice.total)}</span>
                  <DashboardBadge variant={INVOICE_STATE[invoice.state].variant}>{INVOICE_STATE[invoice.state].label}</DashboardBadge>
                </>
              }
            />
          )}
        />
      ) : (
        <EmptyLine>{empty}</EmptyLine>
      )}
      <RecordPager page={page} total={data.total} onPage={setPage} />
    </RecordPanel>
  );
}

const LIST_URL = { state: "", page: "1", pageSize: "25" };
const COLUMNS: RecordColumn<InvoiceListItem>[] = [
  { id: "number", header: "Invoice", className: "w-[170px]", cell: (row) => <RecordLink href={invoiceHref(row.id)} className="font-[510]">{row.number ?? "No number yet"}</RecordLink> },
  { id: "customer", header: "Customer", cell: (row) => <RecordLink href={`/crm/accounts/${row.customer.id}?tab=billing`} className="no-underline hover:underline focus-visible:underline">{nameCase(row.customer.name)}</RecordLink> },
  {
    id: "tickets",
    header: "Tickets",
    className: "w-[170px]",
    cell: (row) => (row.tickets.length === 1 ? <RecordLink href={`/operations/sales-tickets/${row.tickets[0]!.id}?tab=billing`}>{row.tickets[0]!.code}</RecordLink> : count(row.tickets.length, "ticket")),
  },
  { id: "date", header: "Invoice date", className: "w-[120px]", cell: (row) => formatYardDate(row.invoiceDate) },
  { id: "due", header: "Due", className: "w-[120px]", cell: (row) => row.dueDate && formatYardDate(row.dueDate) },
  { id: "total", header: "Total", align: "right", strong: true, className: "w-[120px]", cell: (row) => money(row.total) },
  {
    id: "state",
    header: "Where it stands",
    className: "w-[240px]",
    cell: (row) => (
      <>
        <DashboardBadge variant={INVOICE_STATE[row.state].variant}>{`${INVOICE_STATE[row.state].label}${row.state === "sent" ? `, ${formatYardDate(row.sentOn)}` : ""}`}</DashboardBadge>
        {row.state === "undone" ? <span className="mt-1 block">{row.undoneReason}</span> : row.recipient ? <span className="mt-1 block">{row.sentOn ? "Sent to" : "Goes to"} {row.recipient}</span> : null}
      </>
    ),
  },
];

/** The invoices made in the app: a view of the Billing page. */
export function InvoiceList() {
  useRememberListUrl();
  const [url, setUrl] = useUrlParams(LIST_URL);
  const [typed, setTyped] = useUrlSearch();
  const q = useDebouncedValue(typed.trim());
  const [page, pageSize] = [Math.max(1, Number(url.page) || 1), Number(url.pageSize) || 25];
  const state = url.state in INVOICE_STATE ? (url.state as InvoiceState) : "";
  const { data, error, busy, reload } = useRecordData<InvoiceListData>(JSON.stringify([q, state, page, pageSize]), () => operationsApi.listInvoices({ q, state, page, pageSize }));
  const clear = () => {
    setTyped("");
    setUrl({ state: "", page: "1" });
  };
  return (
    <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h1 className="font-sans text-[18px] font-[590] text-[#E4E4E7] md:text-[22px]">Invoices</h1>
          <p className={quiet}>NetSuite is not connected: print an invoice, send it yourself, then mark it as sent here.</p>
        </div>
        <DashboardToolbarButton onClick={() => pushUrl({ view: "", state: "", q: "", page: "", pageSize: "" })}>Back to the tickets</DashboardToolbarButton>
      </div>
      {!data ? (
        error ? <RecordPanel title="Invoices" icon="document"><RecordLoad what="the invoices" error={error} onRetry={reload} /></RecordPanel> : <ListSkeleton what="the invoices" look="bare" records tiles={4} filters={0} cols={7} />
      ) : (
        <>
          <FigureRow
            figures={data.states.map((one) => ({
              ...LOOKS[one.state],
              label: INVOICE_STATE[one.state].label,
              value: one.n.toLocaleString("en-US"),
              note: one.n ? money(one.amount) : null,
              on: one.state === state,
              onPick: () => setUrl({ state: one.state === state ? "" : one.state, page: "1" }),
            }))}
          />
          <div className="flex flex-wrap items-center gap-2">
            <DashboardSearchInput
              containerClassName="w-full flex-none sm:w-[320px]"
              aria-label="Search number, customer, PO, ticket or job"
              placeholder="Search number, customer, PO, ticket or job"
              value={typed}
              onChange={(event) => {
                setTyped(event.target.value);
                if (page !== 1) setUrl({ page: "1" });
              }}
            />
            {q || state ? <DashboardToolbarButton onClick={clear}>Clear all filters</DashboardToolbarButton> : null}
          </div>
          {data.items.length ? (
            <>
              <div aria-busy={busy} className={cn("overflow-x-auto rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 pt-3 sm:px-2 sm:pt-2 transition-opacity", busy && "pointer-events-none opacity-50")}>
                <RecordTable label="Invoices" className="sm:min-w-[980px]" columns={COLUMNS} rows={data.items} getKey={(row) => row.id} rowHref={(row) => invoiceHref(row.id)} />
              </div>
              <DashboardPagination page={page} pageSize={pageSize} total={data.total} onPageChange={(next) => setUrl({ page: String(next) })} onPageSizeChange={(size) => setUrl({ pageSize: String(size), page: "1" })} />
            </>
          ) : data.total ? (
            <RecordEmpty title="Nothing on this page" action={{ label: "First page", onClick: () => setUrl({ page: "1" }) }} />
          ) : q || state ? (
            <RecordEmpty icon="document" title="No invoice matches" action={{ label: "Clear all filters", onClick: clear }} />
          ) : (
            <RecordEmpty
              icon="document"
              title="No invoices yet"
              why="Tickets from before this app were invoiced elsewhere and have no invoice here."
              later="Choose tickets under “Ready to invoice” on the Billing page to make the first one."
              action={{ label: "See what is ready", onClick: () => pushUrl({ view: "ready", state: "", q: "", page: "", pageSize: "" }) }}
            />
          )}
        </>
      )}
    </div>
  );
}

/** What is written on the invoice. */
function InvoiceFieldset({ value, onType, children }: { value: InvoiceFields; onType: (patch: Partial<InvoiceFields>) => void; children?: React.ReactNode }) {
  const field = (key: keyof InvoiceFields) => ({ value: value[key], onChange: (event: React.ChangeEvent<HTMLInputElement>) => onType({ [key]: event.target.value }) });
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <DashboardTextField label="Invoice number" hint="For example the one from NetSuite. It can wait." maxLength={60} {...field("number")} />
      <DashboardTextField label="PO number" maxLength={200} {...field("poNumber")} />
      <DashboardTextField label="Invoice date" type="date" {...field("invoiceDate")} />
      <DashboardTextField label="Due date" type="date" min={value.invoiceDate} {...field("dueDate")} />
      <DashboardTextField label="Payment terms" maxLength={100} {...field("terms")} />
      <DashboardTextField label="Goes to" hint="A name or an email address" maxLength={300} {...field("recipient")} />
      {children}
    </div>
  );
}

function InvoiceDialog({ title, confirm, ready, busy, onClose, onConfirm, children }: { title: string; confirm: string; ready: boolean; busy: boolean; onClose: () => void; onConfirm: () => void; children: React.ReactNode }) {
  return (
    <DashboardModal
      open
      onClose={onClose}
      title={title}
      widthClassName="max-w-3xl"
      footer={
        <>
          <DashboardToolbarButton onClick={onClose}>Cancel</DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" disabled={busy || !ready} onClick={onConfirm}>{confirm}</DashboardToolbarButton>
        </>
      }
    >
      <div className="space-y-4">{children}</div>
    </DashboardModal>
  );
}

/** Checks the lines, terms, PO and recipient of these tickets, then puts them on an invoice and opens it. */
export function CreateInvoice({ ticketIds, onClose }: { ticketIds: string[]; onClose: () => void }) {
  const router = useRouter();
  const { data: draft, error, reload } = useRecordData(ticketIds.join(","), () => operationsApi.invoiceDraft(ticketIds));
  const [typed, setTyped] = React.useState<Partial<InvoiceFields>>({});
  const [poReason, setPoReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const { invoiceDate, terms, poNumber, recipient } = draft ?? { invoiceDate: "", terms: "", poNumber: "", recipient: "" };
  const given = { number: "", invoiceDate, terms: terms ?? "", poNumber: poNumber ?? "", recipient: recipient ?? "", ...typed };
  // Follows the terms and the date until somebody types a due date.
  const value: InvoiceFields = { ...given, dueDate: typed.dueDate ?? dueDate(given.terms, given.invoiceDate) };
  const held = draft?.jobsWithoutPo ?? [];
  const create = async () => {
    setBusy(true);
    try {
      const { data } = await operationsApi.createInvoice({ ...value, ticketIds, ...(held.length ? { poReason } : {}) });
      toastSuccess("Invoice prepared");
      router.push(invoiceHref(data.id));
    } catch (err) {
      toastApiError(err);
      setBusy(false);
    }
  };
  return (
    <InvoiceDialog title="Create invoice" confirm="Create invoice" ready={Boolean(draft && value.invoiceDate) && (!held.length || Boolean(poReason.trim()))} busy={busy} onClose={onClose} onConfirm={() => void create()}>
      {!draft ? (
        <RecordLoad what="the tickets" error={error} onRetry={reload} />
      ) : (
        <>
          <p className="font-sans text-[16px] leading-6 text-[#E4E4E7]">
            {nameCase(draft.customer.name)}: {count(draft.tickets.length, "ticket")}, <strong className="font-[590] tabular-nums">{money(draft.total)}</strong>
          </p>
          {draft.tickets.map((ticket) => (
            <TicketLines
              key={ticket.id}
              open={draft.tickets.length <= 2}
              forCustomer
              context={[ticket.job && `Job ${ticket.job.code}`, ticket.site && nameCase(ticket.site)].filter(Boolean).join(", ")}
              doc={{ kind: "TICKET", name: "Sales ticket", number: ticket.code, date: ticket.day, ticketId: null, status: null, lines: ticket.lines, linesTotal: null, ticketTotal: ticket.total, total: ticket.total, linesDiffer: ticket.linesDiffer }}
            />
          ))}
          <InvoiceFieldset value={value} onType={(patch) => setTyped((before) => ({ ...before, ...patch }))}>
            {held.length ? (
              <DashboardTextAreaField
                containerClassName="sm:col-span-2"
                label="Why it goes out without the customer PO *"
                hint={`The customer needs a PO and none is on ${held.map((job) => `job ${job.code}`).join(", ")}. Add it there, or write the reason here: it is kept in the Override Log.`}
                maxLength={1000}
                value={poReason}
                onChange={(event) => setPoReason(event.target.value)}
              />
            ) : null}
          </InvoiceFieldset>
          <p className={quiet}>Nothing is sent from here. The next page prints the invoice, and there you mark it as sent.</p>
        </>
      )}
    </InvoiceDialog>
  );
}

/** Changes what is written on an invoice that was not sent yet. The tickets and the total stay. */
export function EditInvoice({ invoice, onClose, onSaved }: { invoice: { id: string } & Record<keyof InvoiceFields, string | null>; onClose: () => void; onSaved: () => void }) {
  const { id, number, invoiceDate, dueDate: due, terms, poNumber, recipient } = invoice;
  const [value, setValue] = React.useState<InvoiceFields>({ number: number ?? "", invoiceDate: invoiceDate ?? "", dueDate: due ?? "", terms: terms ?? "", poNumber: poNumber ?? "", recipient: recipient ?? "" });
  const [busy, setBusy] = React.useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await operationsApi.updateInvoice(id, value);
      toastSuccess("Invoice saved");
      onSaved();
    } catch (err) {
      toastApiError(err);
      setBusy(false);
    }
  };
  return (
    <InvoiceDialog title="Edit invoice" confirm="Save" ready={Boolean(value.invoiceDate)} busy={busy} onClose={onClose} onConfirm={() => void save()}>
      <InvoiceFieldset value={value} onType={(patch) => setValue((before) => ({ ...before, ...patch }))} />
    </InvoiceDialog>
  );
}

/** The office sent it itself: to whom and when. */
export function MarkInvoiceSent({ id, recipient, today, onClose, onSaved }: { id: string; recipient: string | null; today: string; onClose: () => void; onSaved: () => void }) {
  const [to, setTo] = React.useState(recipient ?? "");
  const [sentOn, setSentOn] = React.useState(today);
  const [busy, setBusy] = React.useState(false);
  const send = async () => {
    setBusy(true);
    try {
      await operationsApi.markInvoiceSent(id, { recipient: to, sentOn });
      toastSuccess("Marked as sent");
      onSaved();
    } catch (err) {
      toastApiError(err);
      setBusy(false);
    }
  };
  return (
    <InvoiceDialog title="Mark as sent" confirm="Mark as sent" ready={Boolean(to.trim() && sentOn)} busy={busy} onClose={onClose} onConfirm={() => void send()}>
      <p className={quiet}>The app does not send email. This records that you sent the invoice yourself.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <DashboardTextField label="Sent to *" hint="A name or an email address" maxLength={300} value={to} onChange={(event) => setTo(event.target.value)} />
        <DashboardTextField label="Sent on *" type="date" max={today} value={sentOn} onChange={(event) => setSentOn(event.target.value)} />
      </div>
    </InvoiceDialog>
  );
}
