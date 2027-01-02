"use client";

import * as React from "react";
import Link from "next/link";
import { DashboardToolbarButton, cn, nameCase, personCase, sentenceCase } from "@dark-horse-safety/ui";
import type { CrmPossibleJob, CrmQuoteJob, CrmQuoteOverview } from "@/lib/crm-api";
import { formatAddress } from "@/lib/crm-ui";
import { jobStatusBadge } from "@/lib/job-label";
import { formatYardDate, formatYardDateTime, yardTodayYmd, yardYmd } from "@/lib/yard-time";
import { RecordEmpty, RecordLink, RecordPanel, money } from "@/features/records/record-parts";
import { LinkSource, matchReasons } from "./quote-link";
import { splitQuoteNotes } from "./quote-flow-modals";
import { LineItems, type EditedLine } from "./quote-line-items";
import { MUTED, Pairs, QuoteStatusBadge, Row, Rows, ago, count, dayAndAgo, plainSubject, quoteTotals, type QuoteRates } from "./quote-parts";

type Quote = CrmQuoteOverview;

const jobHref = (id: string) => `/operations/work-orders/${id}`;
const customerJobs = (quote: Quote) => (quote.customer ? `/crm/accounts/${quote.customer.id}?tab=jobs` : null);
const billedText = (job: CrmQuoteJob) => (job.billed === null ? <span className={MUTED}>Not billed</span> : <>{money(job.billed)}<span className={cn("block", MUTED)}>billed</span></>);
const jobPlace = (job: CrmQuoteJob) => [job.jobType ? sentenceCase(job.jobType) : null, job.location ? nameCase(job.location.name) : null].filter(Boolean).join(" · ");
const telephone = (phone: string) => `tel:${phone.replace(/[^\d+]/g, "")}`;

const Phone = ({ value }: { value: string }) => <a href={telephone(value)} className="action-link">{value}</a>;
const Email = ({ value }: { value: string }) => <a href={`mailto:${value}`} className="action-link">{value}</a>;

/** What a manager can do about the jobs of a quote; left out where the quote is only read. */
export type JobLinks = { link: (job: CrmQuoteJob) => void; unlink: (job: CrmQuoteJob) => void; pick: () => void };

/** The button of a row, under what was billed. */
function JobTrailing({ job, action, onAction }: { job: CrmQuoteJob; action: string; onAction?: (job: CrmQuoteJob) => void }) {
  return (
    <>
      {billedText(job)}
      {onAction ? (
        <button type="button" aria-label={`${action} ${job.code}`} onClick={() => onAction(job)} className={cn("action-link mt-1 block w-full text-right font-sans", MUTED)}>
          {action}
        </button>
      ) : null}
    </>
  );
}

function PossibleJobRow({ job, links }: { job: CrmPossibleJob; links?: JobLinks }) {
  const [when, items] = matchReasons(job);
  return (
    <Row
      title={
        <>
          <RecordLink href={jobHref(job.id)}>{job.code}</RecordLink>
          <span className={MUTED}>{formatYardDate(job.serviceDate)}</span>
        </>
      }
      lines={[jobPlace(job), when, items ? <span className="text-[#D4D4D8]">{items}</span> : null]}
      trailing={<JobTrailing job={job} action="Link" onAction={links?.link} />}
    />
  );
}

function LinkedJobRow({ job, links }: { job: CrmQuoteJob; links?: JobLinks }) {
  return (
    <Row
      title={
        <>
          <RecordLink href={jobHref(job.id)}>{job.code}</RecordLink>
          {job.serviceDate ? <span className={MUTED}>{formatYardDate(job.serviceDate)}</span> : null}
          <LinkSource source={job.quoteLinkSource} />
        </>
      }
      lines={[jobPlace(job), jobStatusBadge(job).label]}
      trailing={<JobTrailing job={job} action="Unlink" onAction={links?.unlink} />}
    />
  );
}

/** Quoted against billed over all the jobs of the quote. */
function QuotedAndBilled({ quote, rates }: { quote: Quote; rates: QuoteRates }) {
  const quoted = quoteTotals(quote.amount, quote.lineItems ?? [], rates).total;
  const billed = quote.workOrders.reduce<number | null>((sum, job) => (job.billed === null ? sum : (sum ?? 0) + job.billed), null);
  const difference = billed === null ? null : Math.round((billed - quoted) * 100) / 100;
  return (
    <Pairs
      className="mb-4 grid-cols-2 border-b-[0.5px] border-[#27272A] pb-4 sm:grid-cols-3"
      items={[
        { label: "Quoted", value: money(quoted) },
        { label: "Billed", value: billed === null ? "Nothing billed yet" : money(billed) },
        { label: "Difference", value: difference === null ? null : difference === 0 ? "Billed as quoted" : `${money(Math.abs(difference))} ${difference > 0 ? "over" : "under"} the quote` },
      ]}
    />
  );
}

/** One honest line when nothing is linked and nothing can be suggested. */
function noJobText(quote: Quote) {
  if (quote.status === "DRAFT") return "This quote was not sent yet. Its jobs show here once it becomes work.";
  const { total, next, last } = quote.customerJobs;
  if (!total) return "This customer has no jobs on file, so no job can be matched to this quote.";
  const nearest = next ?? last;
  return (
    <>
      {quote.clientForm ? "The client's records don't link a job to this quote" : "No job is linked"}, and no job of this customer in the year after it has the same item at the same price.
      {nearest ? (
        <>
          {" "}
          Their {next ? "next" : "last"} job was <RecordLink href={jobHref(nearest.id)}>{nearest.code}</RecordLink> on {formatYardDate(nearest.serviceDate)}.
        </>
      ) : null}
    </>
  );
}

/** When and by whom it was turned into a job, and why when a manager went past a check that stopped it. */
function Conversion({ quote }: { quote: Quote }) {
  const { convertedAt, convertedBy: user, conversionOverrideReason: reason, cancelledJobs } = quote;
  const cancelled = quote.workOrders.length ? undefined : cancelledJobs[0];
  if (cancelled) {
    return (
      <p className={cn("mb-3 font-sans", MUTED)}>
        <RecordLink href={jobHref(cancelled.id)}>{cancelled.code}</RecordLink> was on this quote and was cancelled{quote.status === "CONVERTED" ? "." : ", so the quote can be used again."}
      </p>
    );
  }
  if (!convertedAt) return null;
  const who = user ? [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email : null;
  return (
    <div className={cn("mb-3 font-sans", MUTED)}>
      <p>Turned into a job on {formatYardDate(convertedAt)}{who ? ` by ${personCase(who)}` : ""}.</p>
      {reason ? <p className="mt-1 text-[#D4D4D8] [overflow-wrap:anywhere]">A check stopped it and a manager went ahead. Reason: {reason}</p> : null}
    </div>
  );
}

/** The client's files hold no link between a quote and its job, so for their quotes the reason is said. */
export function JobOutcome({ quote, rates, openTab, links }: { quote: Quote; rates: QuoteRates; openTab: (id: string) => void; links?: JobLinks }) {
  const { workOrders, possibleJobs } = quote;
  const list = workOrders.length ? workOrders : possibleJobs;
  return (
    <RecordPanel title="Did it become a job?" icon="lightning">
      <Conversion quote={quote} />
      {workOrders.length ? <QuotedAndBilled quote={quote} rates={rates} /> : null}
      <p className={cn("font-sans", MUTED, list.length && !workOrders.length && "mb-3")}>
        {workOrders.length
          ? null
          : possibleJobs.length
            ? `${quote.clientForm ? "The client's records don't say which job came from this quote." : "No job is linked."} ${possibleJobs.length === 1 ? "One job" : count(possibleJobs.length, "job")} of this customer may have come from it, with the same item at the same price:`
            : noJobText(quote)}
      </p>
      {workOrders.length ? (
        <Rows items={workOrders.slice(0, 3)} getKey={(job) => job.id} render={(job) => <LinkedJobRow job={job} links={links} />} />
      ) : possibleJobs.length ? (
        <Rows items={possibleJobs.slice(0, 2)} getKey={(job) => job.id} render={(job) => <PossibleJobRow job={job} links={links} />} />
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2 empty:hidden">
        {list.length > (workOrders.length ? 3 : 2) ? (
          <DashboardToolbarButton onClick={() => openTab("jobs")}>
            {workOrders.length ? `See all ${workOrders.length} jobs` : `See all ${possibleJobs.length} possible jobs`}
          </DashboardToolbarButton>
        ) : null}
        {links && !workOrders.length ? <DashboardToolbarButton onClick={links.pick}>{possibleJobs.length ? "Link another work order" : "Link a work order"}</DashboardToolbarButton> : null}
      </div>
    </RecordPanel>
  );
}

function ContactPanel({ quote }: { quote: Quote }) {
  const { contact, sourceContact: typed, contactMatches: matches, customer } = quote;
  const name = contact?.fullName ?? typed?.name;
  const phones = contact ? [contact.officePhone, contact.mobile].filter((p): p is string => Boolean(p)) : typed?.phone ? [typed.phone] : [];
  const email = contact?.email ?? typed?.email;
  const match = contact ? undefined : matches[0];
  // What the contact on file adds to the form.
  const more = match
    ? [
        ...(phones.length ? [] : [...new Set([match.officePhone, match.mobile])]).flatMap((p) => (p ? [<Phone key={p} value={p} />] : [])),
        ...(email || !match.email ? [] : [<Email key="email" value={match.email} />]),
      ]
    : [];
  const address = formatAddress(customer?.billingAddress, "\n");
  return (
    <RecordPanel title="Contact" icon="activity">
      <Pairs
        items={[
          {
            label: "Name",
            value: name ? (
              <>
                <RecordLink href={contact ? `/crm/contacts/${contact.id}` : null}>{personCase(name)}</RecordLink>
                {contact?.roleTitle ? <span className={cn("block", MUTED)}>{sentenceCase(contact.roleTitle)}</span> : null}
              </>
            ) : quote.clientForm ? (
              <span className="text-[#A1A1AA]">The quote form names no one</span>
            ) : (
              <span className="text-[#A1A1AA]">
                No contact chosen. <Link href={`/crm/quotes/${quote.id}/edit`} className="page-link">Choose one</Link>
              </span>
            ),
          },
          { label: "Phone", value: phones.length ? phones.map((p) => <span key={p} className="block"><Phone value={p} /></span>) : null },
          { label: "Email", value: email ? <Email value={email} /> : null },
          {
            label: matches.length > 1 ? "Matching contacts on file" : "Matching contact on file",
            value: match ? (
              <>
                {matches.slice(0, 3).map((m) => (
                  <span key={m.id} className="block">
                    <RecordLink href={`/crm/contacts/${m.id}`}>{personCase(m.fullName)}</RecordLink> <span className={MUTED}>same {m.by.join(" and ")}</span>
                  </span>
                ))}
                {more.map((item, index) => <span key={index} className="block">{item}</span>)}
              </>
            ) : null,
          },
        ]}
      />
      {name && !phones.length && !email && !match ? (
        <p className={cn("mt-3 font-sans", MUTED)}>
          {quote.clientForm ? "No phone or email was written on the quote. " : "No phone or email on file for this contact. "}
          {customer ? <RecordLink href={`/crm/accounts/${customer.id}?tab=people`}>See this customer&apos;s contacts</RecordLink> : null}
        </p>
      ) : null}
      {customer ? (
        <div className="mt-4 border-t-[0.5px] border-[#27272A] pt-4">
          <Pairs
            items={[
              { label: "Customer", value: <RecordLink href={`/crm/accounts/${customer.id}`}>{nameCase(customer.name)}</RecordLink> },
              { label: "Billing address", value: address !== "—" ? address : null },
              { label: "Company phone", value: customer.phone ? <Phone value={customer.phone} /> : null },
              { label: "Company email", value: customer.email && customer.email !== email ? <Email value={customer.email} /> : null },
              { label: "Payment terms", value: customer.paymentTerms },
            ]}
          />
        </div>
      ) : null}
    </RecordPanel>
  );
}

/** Whole yard days left; a quote is valid through its last day. */
function validity(expiresAt: string) {
  const over = yardYmd(expiresAt) < yardTodayYmd();
  return (
    <>
      {formatYardDate(expiresAt)}
      <span className={cn("block text-[13px]", over ? "text-[#FFB900]" : "text-[#A1A1AA]")}>{over ? `Ended ${ago(expiresAt)}` : `Ends ${ago(expiresAt)}`}</span>
    </>
  );
}

/** What a quote made in the app has besides its items; the client's form asks for none of it. */
function QuoteDetails({ quote }: { quote: Quote }) {
  const notes = quote.ownNotes ?? "";
  const noted = (label: string) => notes.match(new RegExp(`^${label}:\\s*(.+)$`, "im"))?.[1]?.trim();
  const approval = quote.approvalStatus && quote.approvalStatus !== "NOT_REQUIRED" ? sentenceCase(quote.approvalStatus.replace(/_/g, " ")) : null;
  const open = quote.status === "DRAFT" && !quote.clientForm;
  const items = [
    {
      label: "Valid until",
      value: quote.expiresAt ? (
        validity(quote.expiresAt)
      ) : open ? (
        <span className="text-[#A1A1AA]">
          Not set. <Link href={`/crm/quotes/${quote.id}/edit`} className="page-link">Set a date</Link>
        </span>
      ) : null,
    },
    { label: "Payment terms", value: quote.terms },
    { label: "Discount", value: noted("Discount") },
    { label: "Location", value: noted("Location") },
    { label: "Approval", value: approval },
    { label: "Customer PO", value: quote.poNumber || (quote.hasPo ? "Received" : null) },
    { label: "Sent to", value: quote.sentAt && !quote.scheduledSendAt && quote.scheduledTo ? <Email value={quote.scheduledTo} /> : null },
    { label: "Will be sent", value: quote.scheduledSendAt && !quote.scheduledError ? formatYardDateTime(quote.scheduledSendAt) : null },
  ];
  if (items.every(({ value }) => !value)) return null;
  return (
    <RecordPanel title="Terms" icon="document">
      <Pairs className="min-[420px]:grid-cols-2" items={items} />
    </RecordPanel>
  );
}

function Text({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <RecordPanel title={title} icon="clipboard">
      <p className="whitespace-pre-line font-sans text-[14px] leading-6 text-[#E4E4E7] [overflow-wrap:anywhere]">{children}</p>
    </RecordPanel>
  );
}

export function OverviewTab({ quote, rates, canEditItems, onSaveItems, openTab, links }: { quote: Quote; rates: QuoteRates; canEditItems: boolean; onSaveItems: (lines: EditedLine[]) => Promise<boolean>; openTab: (id: string) => void; links?: JobLinks }) {
  // The create form's own lines show as facts.
  const notes = splitQuoteNotes((quote.ownNotes ?? "").replace(/^(Location|Quote date|Discount|Tax):.*(\n|$)/gim, ""));
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-4">
        <LineItems quoteId={quote.id} customerId={quote.customer?.id} amount={quote.amount} lines={quote.lineItems ?? []} rates={rates} canEdit={canEditItems} onSave={onSaveItems} />
        {quote.clientForm?.comments ? <Text title="Comments on the quote">{quote.clientForm.comments}</Text> : null}
        {notes.customer ? <Text title="Notes for the customer">{notes.customer}</Text> : null}
        {notes.internal ? <Text title="Internal notes, not on the customer's copy">{notes.internal}</Text> : null}
      </div>
      <div className="min-w-0 space-y-4">
        <JobOutcome quote={quote} rates={rates} openTab={openTab} links={links} />
        <ContactPanel quote={quote} />
        <QuoteDetails quote={quote} />
      </div>
    </div>
  );
}

export function JobsTab({ quote, rates, links }: { quote: Quote; rates: QuoteRates; links?: JobLinks }) {
  const all = customerJobs(quote);
  const link = all && quote.customerJobs.total ? <RecordLink href={all} className={cn("font-sans", MUTED)}>All {count(quote.customerJobs.total, "job")} of this customer</RecordLink> : null;
  if (quote.workOrders.length) {
    return (
      <RecordPanel title={`Jobs from this quote · ${quote.workOrders.length}`} icon="lightning" trailing={link}>
        <Conversion quote={quote} />
        <QuotedAndBilled quote={quote} rates={rates} />
        <Rows items={quote.workOrders} first={25} getKey={(job) => job.id} render={(job) => <LinkedJobRow job={job} links={links} />} />
        {links ? <DashboardToolbarButton className="mt-3" onClick={links.pick}>Link another work order</DashboardToolbarButton> : null}
      </RecordPanel>
    );
  }
  if (!quote.possibleJobs.length) {
    return (
      <RecordEmpty icon="lightning" title="No job from this quote" why={noJobText(quote)} action={links && { label: "Link a work order", onClick: links.pick }} link={all && quote.customerJobs.total ? { label: `All ${count(quote.customerJobs.total, "job")} of this customer`, href: all } : null} />
    );
  }
  return (
    <>
      <p className={cn("font-sans", MUTED)}>
        No job is linked to this quote. These are suggestions: jobs of the same customer in the year after it, with the same item at the same price. {links ? "Link the ones that came from it." : "A manager can link the ones that came from it."} {link}
      </p>
      <RecordPanel title={`Same items charged · ${quote.possibleJobs.length}`} icon="lightning">
        <Rows items={quote.possibleJobs} first={10} getKey={(job) => job.id} render={(job) => <PossibleJobRow job={job} links={links} />} />
        {links ? <DashboardToolbarButton className="mt-3" onClick={links.pick}>Link another work order</DashboardToolbarButton> : null}
      </RecordPanel>
    </>
  );
}

export function OtherQuotesTab({ quote }: { quote: Quote }) {
  const { otherQuotes: others, customer } = quote;
  if (!others.length) {
    return (
      <RecordEmpty
        title="The only quote for this customer"
        later={`Other quotes for ${customer ? nameCase(customer.name) : "this customer"} show here with their total and the job they became.`}
        action={customer && { label: "New quote", href: `/crm/quotes/new?customer=${encodeURIComponent(customer.name)}&customerId=${customer.id}` }}
      />
    );
  }
  return (
    <RecordPanel title={`The customer's other quotes · ${others.length}`} icon="document">
      <Rows
        items={others}
        first={25}
        getKey={(other) => other.id}
        render={(other) => (
          <Row
            title={
              <>
                <RecordLink href={`/crm/quotes/${other.id}`}>{other.quoteNumber}</RecordLink>
                <QuoteStatusBadge status={other.status} />
              </>
            }
            lines={[
              other.subject ? <span className="text-[#D4D4D8]">{plainSubject(other.subject)}</span> : null,
              dayAndAgo(other.sentAt ?? other.createdAt),
              other.workOrders.length ? (
                <>
                  Became{" "}
                  {other.workOrders.map((job, index) => (
                    <React.Fragment key={job.id}>
                      {index ? ", " : null}
                      <RecordLink href={jobHref(job.id)}>{job.code}</RecordLink>
                    </React.Fragment>
                  ))}
                </>
              ) : other.possibleJobs ? (
                <>
                  No job linked, <RecordLink href={`/crm/quotes/${other.id}?tab=jobs`}>{count(other.possibleJobs, "possible job")}</RecordLink>
                </>
              ) : (
                "No job linked, none to suggest"
              ),
            ]}
            trailing={Number(other.amount) ? money(Number(other.amount)) : <span className={MUTED}>No total</span>}
          />
        )}
      />
    </RecordPanel>
  );
}

const fileSize = (bytes: number | null) => (bytes ? (bytes < 1_048_576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1_048_576).toFixed(1)} MB`) : null);

export function ActivityTab({ quote }: { quote: Quote }) {
  const { activities, tasks, attachments } = quote;
  if (!activities.length && !tasks.length && !attachments.length) {
    return (
      <RecordEmpty
        icon="activity"
        title="No calls, tasks or files yet"
        later="Follow-ups about this quote and files sent with it show here."
        action={quote.customer && { label: "Log a call or visit", href: `/crm/sales/new?customerId=${quote.customer.id}&quoteId=${quote.id}` }}
      />
    );
  }
  return (
    <>
      {activities.length ? (
        <RecordPanel title={`Calls and visits · ${activities.length}`} icon="activity">
          <Rows
            items={activities}
            first={10}
            getKey={(a) => a.id}
            render={(a) => (
              <Row
                title={<RecordLink href={`/crm/sales/${a.id}`}>{a.subject || sentenceCase(a.type.replace(/_/g, " "))}</RecordLink>}
                lines={[
                  [dayAndAgo(a.activityAt), [a.rep?.firstName, a.rep?.lastName].filter(Boolean).join(" ") || a.repName].filter(Boolean).join(" · "),
                  a.followUpAt ? `Follow up ${formatYardDate(a.followUpAt)}` : null,
                ]}
              />
            )}
          />
        </RecordPanel>
      ) : null}
      {tasks.length ? (
        <RecordPanel title={`Tasks · ${tasks.length}`} icon="clipboard">
          <Rows items={tasks} first={10} getKey={(t) => t.id} render={(t) => <Row title={<RecordLink href={`/crm/tasks/${t.id}`}>{t.title}</RecordLink>} lines={[sentenceCase(t.status.replace(/_/g, " ")), t.dueAt ? `Due ${formatYardDate(t.dueAt)}` : null]} />} />
        </RecordPanel>
      ) : null}
      {attachments.length ? (
        <RecordPanel title={`Files · ${attachments.length}`} icon="document">
          <Rows items={attachments} first={10} getKey={(f) => f.id} render={(f) => <Row title={f.fileName} lines={[[dayAndAgo(f.createdAt), fileSize(f.sizeBytes)].filter(Boolean).join(" · ")]} />} />
        </RecordPanel>
      ) : null}
    </>
  );
}

/** Every answer of the client's own form, as they typed it. */
export function FormTab({ quote }: { quote: Quote }) {
  const form = quote.clientForm;
  if (!form) {
    return (
      <RecordEmpty kind="na" title="Made in the app" why="This quote was written here, so there is no form behind it." later="Quotes from the client's records show their original answers here." />
    );
  }
  const columns = [
    { label: "Quantity", value: (l: (typeof form.lines)[number]) => l.quantity },
    { label: "Price", value: (l: (typeof form.lines)[number]) => l.price },
    { label: "Total", value: (l: (typeof form.lines)[number]) => (l.total && /^[\d,.]+$/.test(l.total) ? `$${l.total}` : l.total) },
  ];
  return (
    <>
      <RecordPanel title="Answers as typed on the quote form" icon="document">
        <Pairs className="sm:grid-cols-2 lg:grid-cols-3" items={form.answers} />
      </RecordPanel>
      <RecordPanel title={`Lines as typed · ${form.lines.length}`} icon="clipboard">
        <Rows
          items={form.lines.map((line, index) => ({ ...line, index }))}
          getKey={(line) => String(line.index)}
          render={(line) => (
            <>
              <p className="[overflow-wrap:anywhere]">{line.item}</p>
              <p className={cn("mt-0.5 flex flex-wrap gap-x-4", MUTED)}>
                {columns.map(({ label, value }) => (
                  <span key={label}>
                    {label}: {value(line) ?? "left blank"}
                  </span>
                ))}
              </p>
              {line.information ? <p className={cn("mt-0.5 whitespace-pre-line [overflow-wrap:anywhere]", MUTED)}>Additional information: {line.information}</p> : null}
            </>
          )}
        />
      </RecordPanel>
    </>
  );
}
