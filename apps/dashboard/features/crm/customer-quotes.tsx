"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardPanel, cn, personCase } from "@dark-horse-safety/ui";
import { crmApi, type CrmQuote } from "@/lib/crm-api";
import { pushUrl, useUrlParams, useUrlValue } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { RECORD_PAGE_SIZE, RecordLoad, RecordPager, useRecordData } from "@/features/records/record-list";
import { RecordEmpty, RecordLink, RecordNeighbors, RecordPanel, RelatedRow, money } from "@/features/records/record-parts";
import { LineItems } from "./quote-line-items";
import { quoteTaxRate } from "./quote-flow-modals";
import { MUTED, Pairs, QuoteStatusBadge, ago, count, plainSubject, quoteTotals } from "./quote-parts";
import { JobOutcome } from "./quote-tabs";

// A customer's quotes, read on the customer page: the list beside the open quote, like the forms of a job.

const PANE = "customer-quote";
function openQuote(id: string) {
  pushUrl({ tab: "quotes", quote: id });
  // Keyboard and screen reader follow to the quote. After the paint: on a phone it is hidden until then.
  window.setTimeout(() => {
    const pane = document.getElementById(PANE);
    pane?.focus({ preventScroll: true });
    pane?.scrollIntoView({ block: window.matchMedia("(min-width: 1024px)").matches ? "nearest" : "start" });
  });
}
function closeQuote(id: string) {
  pushUrl({ quote: "" });
  window.setTimeout(() => document.querySelector<HTMLElement>(`[data-quote="${CSS.escape(id)}"]`)?.focus());
}

/** What came after it, in the words of the Quotes list. */
function jobWords({ workOrders, possibleJobs, status }: CrmQuote) {
  if (workOrders?.length) return `Became ${workOrders.map((job) => job.code ?? "a job").join(", ")}`;
  if (status === "DRAFT") return "Not sent yet";
  return possibleJobs ? `No job linked, ${possibleJobs.toLocaleString("en-US")} possible` : "No job linked";
}

/** One quote in a list on another record's page. */
export function QuoteRow({ quote }: { quote: CrmQuote }) {
  return (
    <RelatedRow
      title={
        <span className="flex flex-wrap items-center gap-2">
          <RecordLink href={`/crm/quotes/${quote.id}`}>{quote.quoteNumber}</RecordLink>
          <QuoteStatusBadge status={quote.status} />
        </span>
      }
      meta={[
        quote.subject ? plainSubject(quote.subject) : "No items listed",
        `${quote.sentAt ? "Sent" : "Written"} ${formatYardDate(quote.sentAt ?? quote.createdAt)}`,
        quote.expiresAt ? `Valid until ${formatYardDate(quote.expiresAt)}` : null,
        (quote.revision ?? 1) > 1 ? `Version ${quote.revision}` : null,
        jobWords(quote),
      ]}
      trailing={Number(quote.amount) ? money(Number(quote.amount)) : "No total"}
    />
  );
}

const PAGE = { quotePage: "1" };

export function QuotesTab({ customer }: { customer: { id: string } }) {
  const [url, setUrl] = useUrlParams(PAGE);
  const page = Math.max(1, Number(url.quotePage) || 1);
  const picked = useUrlValue("quote");
  const { data, error, busy, reload } = useRecordData(`${customer.id}|${page}`, () =>
    crmApi.listQuotes({ customerId: customer.id, sort: "createdAt", direction: "desc", page, pageSize: RECORD_PAGE_SIZE }),
  );
  if (!data) {
    return (
      <RecordPanel title="Quotes" icon="document">
        <RecordLoad what="quotes" error={error} onRetry={reload} />
      </RecordPanel>
    );
  }
  const { items, total } = data;
  const open = picked || items[0]?.id;
  const index = items.findIndex((quote) => quote.id === open);
  const step = (to: number) => (items[to] ? () => openQuote(items[to]!.id) : null);
  return (
    <div className="@container/quotes">
      <div className="grid grid-cols-1 items-start gap-4 @3xl/quotes:grid-cols-[280px_minmax(0,1fr)] @5xl/quotes:grid-cols-[320px_minmax(0,1fr)]">
        <nav aria-label="Quotes for this customer" className={cn("min-w-0 @3xl/quotes:sticky @3xl/quotes:top-3 @3xl/quotes:max-h-[calc(100dvh-96px)] @3xl/quotes:overflow-y-auto", picked && "@max-3xl/quotes:hidden")}>
          <DashboardPanel className="px-1 py-4">
            <h3 className="px-3 font-sans text-[13px] leading-5 text-[#A1A1AA]">Quotes for this customer · {total.toLocaleString("en-US")}</h3>
            <ul aria-busy={busy} className={cn("mt-1 space-y-0.5 font-sans text-[14px] leading-5 text-[#E4E4E7]", busy && "opacity-60")}>
              {items.map((quote) => {
                const current = quote.id === open;
                return (
                  <li key={quote.id}>
                    <a
                      href={`?tab=quotes&quote=${quote.id}`}
                      data-quote={quote.id}
                      aria-current={current ? "true" : undefined}
                      className={cn("block break-words rounded-md border-l-[3px] border-transparent px-3 py-2 hover:bg-white/5", current && "@3xl/quotes:border-[#E4E4E7] @3xl/quotes:bg-white/10")}
                      onClick={(event) => {
                        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                        event.preventDefault();
                        openQuote(quote.id);
                      }}
                    >
                      <span className="flex justify-between gap-3">
                        <span className="min-w-0">{quote.subject ? plainSubject(quote.subject) : "No items listed"}</span>
                        <span className="shrink-0 tabular-nums">{Number(quote.amount) ? money(Number(quote.amount)) : "No total"}</span>
                      </span>
                      <span className="block text-[13px] text-[#A1A1AA]">
                        {formatYardDate(quote.sentAt ?? quote.createdAt)} · {quote.quoteNumber}
                      </span>
                      <span className="block text-[13px] text-[#A1A1AA]">{jobWords(quote)}</span>
                    </a>
                  </li>
                );
              })}
            </ul>
            <div className="px-3">
              <RecordPager
                page={page}
                total={total}
                onPage={(next) => {
                  pushUrl({ quote: "" });
                  setUrl({ quotePage: String(next) });
                }}
              />
            </div>
          </DashboardPanel>
        </nav>
        <section id={PANE} tabIndex={-1} aria-label="The open quote" className={cn("@container/quote min-w-0 scroll-mt-4 space-y-4 outline-none", !picked && "@max-3xl/quotes:hidden")}>
          {picked ? (
            <button
              type="button"
              onClick={() => closeQuote(picked)}
              className="font-sans text-[14px] leading-6 text-[#D4D4D8] underline decoration-[#52525B] underline-offset-2 hover:decoration-current @3xl/quotes:hidden"
            >
              <span aria-hidden>‹ </span>All quotes for this customer
            </button>
          ) : null}
          {open ? (
            <QuotePane
              key={open}
              id={open}
              customerId={customer.id}
              neighbors={index >= 0 && total > 1 && total <= RECORD_PAGE_SIZE ? <RecordNeighbors what="quote" position={index + 1} total={total} onPrevious={step(index - 1)} onNext={step(index + 1)} /> : null}
            />
          ) : (
            <RecordEmpty icon="document" title={total ? "Nothing on this page" : "No quotes"} action={total ? { label: "First page", onClick: () => setUrl({ quotePage: "1" }) } : null} />
          )}
        </section>
      </div>
    </div>
  );
}

/** One quote to read: what was offered and what came of it. Sending, editing and answers are on its own page. */
function QuotePane({ id, customerId, neighbors }: { id: string; customerId: string; neighbors: React.ReactNode }) {
  const router = useRouter();
  const { data: quote, error, reload } = useRecordData(id, () => crmApi.getQuoteOverview(id));
  if (!quote) {
    return (
      <DashboardPanel className="min-h-[50dvh] p-4">
        <RecordLoad what="the quote" error={error} onRetry={reload} />
      </DashboardPanel>
    );
  }
  if (quote.customer?.id !== customerId) {
    return <RecordEmpty icon="document" title="This quote is for another customer" link={{ label: "Open the quote", href: `/crm/quotes/${id}` }} />;
  }
  const taxRate = quoteTaxRate(quote.notes);
  const { owner } = quote;
  const salesperson = owner ? [owner.firstName, owner.lastName].filter(Boolean).join(" ") || owner.email : (quote.clientForm?.salesperson ?? quote.ownerName);
  const contact = quote.contact?.fullName ?? quote.sourceContact?.name;
  const day = quote.sentAt ?? quote.createdAt;
  return (
    <article className="space-y-4">
      <DashboardPanel className="p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 font-sans">
            <p className={cn("flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1 break-words", MUTED)}>
              Quote {quote.quoteNumber}
              <QuoteStatusBadge status={quote.status} />
            </p>
            <h2 className="break-words text-[18px] font-[590] leading-6 text-[#E4E4E7]">
              {quote.subject ? plainSubject(quote.subject) : "No items listed"}
            </h2>
          </div>
          {neighbors}
        </div>
        <Pairs
          className="mt-3 grid-cols-2 border-t-[0.5px] border-[#27272A] pt-3 @2xl/quote:grid-cols-4"
          items={[
            { label: "Total", value: money(quoteTotals(quote.amount, quote.lineItems ?? [], taxRate).total) },
            {
              label: quote.sentAt ? "Sent" : "Written",
              value: (
                <>
                  {formatYardDate(day)}
                  <span className={cn("block", MUTED)}>{ago(day)}</span>
                </>
              ),
            },
            { label: "Salesperson", value: salesperson ? personCase(salesperson) : null },
            { label: "Contact", value: contact ? personCase(contact) : null },
          ]}
        />
        <p className="mt-3">
          <RecordLink href={`/crm/quotes/${id}`} className="font-sans text-[14px] text-[#D4D4D8]">
            Open full quote to send, print or change it
          </RecordLink>
        </p>
      </DashboardPanel>
      <LineItems quoteId={id} customerId={customerId} amount={quote.amount} lines={quote.lineItems ?? []} taxRate={taxRate} canEdit={false} onSave={() => Promise.resolve(false)} />
      <JobOutcome quote={quote} taxRate={taxRate} openTab={() => router.push(`/crm/quotes/${id}?tab=jobs`)} />
      {quote.clientForm?.comments ? (
        <RecordPanel title="Comments on the quote" icon="clipboard">
          <p className="whitespace-pre-line font-sans text-[14px] leading-6 text-[#E4E4E7] [overflow-wrap:anywhere]">{quote.clientForm.comments}</p>
        </RecordPanel>
      ) : null}
    </article>
  );
}
