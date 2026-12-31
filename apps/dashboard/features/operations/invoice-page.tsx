"use client";

import * as React from "react";
import { BrandMark, DashboardToolbarButton, nameCase, personCase, plainText } from "@dark-horse-safety/ui";
import type { BillLine } from "@/lib/crm-api";
import { formatAddress } from "@/lib/crm-ui";
import { operationsApi, type InvoiceDetail } from "@/lib/operations-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { formatYardDate, yardTodayYmd } from "@/lib/yard-time";
import { useCanManage } from "@/features/app-shell/managers-only";
import { ReasonDialog } from "@/features/forms/form-review";
import { HistoryTimeline } from "@/features/records/history-timeline";
import { useRecordData } from "@/features/records/record-list";
import { Facts, RecordHeader, RecordLink, money } from "@/features/records/record-parts";
import { quantityLabel, splitItem } from "@/features/records/ticket-lines";
import { RecordSkeleton } from "@/features/loading/skeletons";
import { EditInvoice, exportLines, INVOICE_STATE, invoiceName, MarkInvoiceSent } from "./invoices";
import { OpsDetailStateGate } from "./operations-states";

/** One invoice: where it stands and what to do with it, and under that the page the customer gets, which is all that prints. */
export function InvoicePage({ id }: { id: string }) {
  const canManage = useCanManage();
  const { data, error, reload } = useRecordData(id, () => operationsApi.getInvoice(id));
  const history = useRecordData(id, () => operationsApi.invoiceHistory(id));
  const [dialog, setDialog] = React.useState<"edit" | "send" | "undo" | null>(null);
  const [undoing, setUndoing] = React.useState(false);
  if (!data) return <OpsDetailStateGate loading={!error} skeleton={<RecordSkeleton what="the invoice" facts={5} left={[10]} right={[]} />} error={error} onRetry={reload}>{null}</OpsDetailStateGate>;
  const saved = () => {
    setDialog(null);
    reload();
    history.reload();
  };
  const undo = async (reason: string) => {
    setUndoing(true);
    try {
      await operationsApi.undoInvoice(id, reason);
      toastSuccess("Invoice undone. Its tickets are ready to invoice again.");
      saved();
    } catch (err) {
      toastApiError(err);
    } finally {
      setUndoing(false);
    }
  };
  const { state, customer, tickets } = data;
  return (
    <div data-readable data-print-root className="space-y-4 bg-shell p-3 sm:p-5">
      <div data-print-hide>
        <RecordHeader
          title={invoiceName(data.number)}
          status={INVOICE_STATE[state]}
          facts={[
            { label: "Customer", value: <RecordLink href={`/crm/accounts/${customer.id}?tab=billing`}>{nameCase(customer.name)}</RecordLink> },
            { label: tickets.length === 1 ? "Ticket" : "Tickets", value: tickets.map((ticket, index) => <React.Fragment key={ticket.id}>{index ? ", " : null}<RecordLink href={`/operations/sales-tickets/${ticket.id}?tab=billing`}>{ticket.code}</RecordLink></React.Fragment>) },
            { label: "Total", value: <strong className="font-[590] tabular-nums">{money(data.total)}</strong> },
            { label: data.sentOn ? "Sent to" : "Goes to", value: data.recipient },
            { label: "Sent", value: data.sentOn && `${formatYardDate(data.sentOn)}, marked by ${personCase(data.sentByName ?? "")}` },
          ]}
          problem={
            state === "undone"
              ? { tone: "warning", text: `Undone by ${personCase(data.undoneByName ?? "")}, ${formatYardDate(data.undoneAt)}: ${data.undoneReason}` }
              : state === "prepared"
                ? { tone: "warning", text: "Not sent yet. Print it or save it as a PDF, send it to the customer yourself, then mark it as sent: the app does not send email." }
                : null
          }
          actions={
            <>
              {canManage && state === "prepared" ? <DashboardToolbarButton onClick={() => setDialog("edit")}>Edit</DashboardToolbarButton> : null}
              {canManage && state !== "undone" ? <DashboardToolbarButton onClick={() => setDialog("undo")}>Undo invoice</DashboardToolbarButton> : null}
              <DashboardToolbarButton onClick={() => exportLines(`invoice-${(data.number ?? id.slice(0, 8)).replace(/[^\w-]+/g, "-")}-lines.csv`, tickets)}>Lines for NetSuite (CSV)</DashboardToolbarButton>
              {state === "undone" ? null : <DashboardToolbarButton onClick={() => window.print()}>Print or save as PDF</DashboardToolbarButton>}
              {canManage && state === "prepared" ? <DashboardToolbarButton variant="primary" onClick={() => setDialog("send")}>Mark as sent</DashboardToolbarButton> : null}
            </>
          }
        />
      </div>
      <InvoiceSheet invoice={data} />
      <div data-print-hide>
        <HistoryTimeline history={history.error ? null : (history.data ?? { items: [], total: 0 })} recorded={[]} onRetry={history.reload} />
      </div>
      {dialog === "edit" ? <EditInvoice invoice={data} onClose={() => setDialog(null)} onSaved={saved} /> : null}
      {dialog === "send" ? <MarkInvoiceSent id={id} recipient={data.recipient} today={yardTodayYmd()} onClose={() => setDialog(null)} onSaved={saved} /> : null}
      {dialog === "undo" ? (
        <ReasonDialog
          title="Undo this invoice"
          label="Why is it undone?"
          hint={`${tickets.length === 1 ? "The ticket is" : "The tickets are"} ready to invoice again. This invoice stays in the list as undone.${state === "sent" ? " Tell the customer yourself that it no longer counts." : ""}`}
          confirm="Undo invoice"
          busy={undoing}
          onClose={() => setDialog(null)}
          onSend={(reason) => void undo(reason)}
        />
      ) : null}
    </div>
  );
}

const cell = "border-b-[0.5px] border-[#27272A] py-2 align-top font-normal";
const amount = "whitespace-nowrap pl-4 text-right tabular-nums";

/** What the customer reads. Whatever is not on record is left out. */
function InvoiceSheet({ invoice }: { invoice: InvoiceDetail }) {
  const { customer, company, tickets, number } = invoice;
  const address = formatAddress(customer.billingAddress, "\n");
  const from = [company?.streetAddress, company?.cityStateZip, company?.phone].filter(Boolean);
  return (
    <article className="mx-auto w-full max-w-[820px] rounded-lg border-[0.5px] border-[#27272A] bg-[#161616] px-5 py-7 font-sans text-[14px] leading-5 text-[#E4E4E7] sm:px-10 sm:py-10 print:border-0 print:p-0">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-2.5">
          <BrandMark />
          <div>
            <p className="font-[590]">Dark Horse Safety</p>
            {from.map((line) => <p key={line}>{nameCase(line!)}</p>)}
          </div>
        </div>
        <div className="sm:text-right">
          <h2 className="text-[22px] font-[590] leading-7 sm:text-[26px]">Invoice</h2>
          {number ? <p className="mt-1">Number {number}</p> : null}
        </div>
      </header>

      <div className="mt-7 border-y-[0.5px] border-[#27272A] py-4" data-print-keep>
        <p className="text-[13px] text-[#A1A1AA]">Bill to</p>
        <p className="mt-1 text-[18px] font-[590] leading-6">{nameCase(customer.legalEntityName || customer.name)}</p>
        {address === "—" ? null : <p className="whitespace-pre-line">{nameCase(address)}</p>}
      </div>

      <Facts
        className="mt-6 grid-cols-2 sm:grid-cols-4 print:grid-cols-4"
        items={[
          { label: "Invoice date", value: formatYardDate(invoice.invoiceDate) },
          { label: "Due date", value: invoice.dueDate && formatYardDate(invoice.dueDate) },
          { label: "Payment terms", value: invoice.terms },
          { label: "PO number", value: invoice.poNumber },
        ]}
      />

      {tickets.map((ticket) => (
        <section key={ticket.id} className="mt-8">
          <h3 className="text-[15px] font-[590]">
            {formatYardDate(ticket.day)}
            {ticket.site ? `, ${nameCase(ticket.site)}` : ""}
          </h3>
          <p className="text-[13px] text-[#A1A1AA]">
            Ticket {ticket.code}
            {ticket.job ? `, job ${ticket.job.code}` : ""}
          </p>
          <table className="mt-2 w-full border-collapse">
            <thead>
              <tr className="text-[13px] text-[#A1A1AA]">
                <th scope="col" className={`${cell} text-left`}>Item</th>
                <th scope="col" className={`${cell} ${amount}`}>Quantity</th>
                <th scope="col" className={`${cell} ${amount}`}>Rate</th>
                <th scope="col" className={`${cell} ${amount}`}>Amount</th>
              </tr>
            </thead>
            <tbody>{ticket.lines.map((line, index) => <SheetLine key={index} line={line} />)}</tbody>
            {tickets.length > 1 || ticket.linesDiffer || !ticket.lines.length ? (
              <tfoot>
                <tr data-print-keep>
                  <th scope="row" colSpan={3} className="py-2 text-left font-normal">Ticket total</th>
                  <td className={`py-2 ${amount}`}>{money(ticket.total)}</td>
                </tr>
              </tfoot>
            ) : null}
          </table>
          {ticket.linesDiffer ? (
            <p data-print-hide className="text-[13px] text-[#FFB900]">The lines don&apos;t add up to the total on the ticket. The invoice uses the ticket&apos;s total. This line is not printed.</p>
          ) : null}
        </section>
      ))}

      <p className="mt-8 flex items-baseline justify-between gap-6 border-t-[1px] border-[#52525B] pt-4 text-[20px] font-[590] leading-7" data-print-keep>
        <span>Total</span>
        <span className="tabular-nums">{money(invoice.total)}</span>
      </p>
    </article>
  );
}

function SheetLine({ line }: { line: BillLine }) {
  const { code, name } = splitItem(line.item);
  return (
    <tr data-print-keep>
      <td className={cell}>
        {plainText(name)}
        {code ? <span className="block text-[12px] text-[#A1A1AA]">{code}</span> : null}
      </td>
      <td className={`${cell} ${amount}`}>{quantityLabel(line)}</td>
      <td className={`${cell} ${amount}`}>{line.unitPrice == null ? null : money(line.unitPrice)}</td>
      <td className={`${cell} ${amount}`}>{line.total == null ? null : money(line.total)}</td>
    </tr>
  );
}
