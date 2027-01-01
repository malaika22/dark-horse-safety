"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardRowActionMenu,
  nameCase,
  personCase,
  plainText,
  sentenceCase,
  type DashboardBadgeVariant,
  type DashboardMenuItem,
} from "@dark-horse-safety/ui";
import {
  crmApi,
  type CrmContact,
  type CrmCustomerDocument,
  type CrmCustomerOverview,
  type CrmCustomerRules,
  type CrmLocation,
  type CrmPricingRule,
  type CrmSalesActivity,
  type CrmTask,
  type CrmWorkOrder,
} from "@/lib/crm-api";
import { formatAddress } from "@/lib/crm-ui";
import { formsApi } from "@/lib/forms-api";
import { fleetApi, type FleetCustomerOwned } from "@/lib/fleet-api";
import { jobStatusBadge } from "@/lib/job-label";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { useUrlParams } from "@/lib/use-url-search";
import { formatYardDate, formatYardDateTime, yardTodayYmd } from "@/lib/yard-time";
import { useCanEditPrice, useCanManage } from "@/features/app-shell/managers-only";
import { EmailLink, PhoneLink } from "@/features/records/contact-links";
import { RecordList, RecordLoad, RecordPager, RecordSearch, RecordSelect, useRecordData } from "@/features/records/record-list";
import { InvoicesOf } from "@/features/operations/invoices";
import { EmptyLine, Facts, RecordEmpty, RecordLink, RecordMissing, RecordPanel, RelatedList, RelatedRow, money } from "@/features/records/record-parts";
import { TicketLines } from "@/features/records/ticket-lines";
import { PanelBones, Skeleton } from "@/features/loading/skeletons";
import { CrmHistoryModal } from "./crm-action-modals";
import { ruleFormName, ruleStage } from "./form-rules-page";
import { RequirementsPage } from "./requirements-page";
import { useCrmDialogs } from "./use-crm-dialogs";

type Customer = CrmCustomerOverview;
type TabProps = { customer: Customer; /** Loads the page again after a change. */ onChanged: () => void };

const words = (value: string) => value.replace(/_/g, " ").toLowerCase();
/** The same where it stands alone: "On hold". */
const label = (value: string) => sentenceCase(value.replace(/_/g, " ").toUpperCase());
export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const personName = (user?: { firstName?: string | null; lastName?: string | null; email?: string | null } | null) =>
  user ? personCase([user.firstName, user.lastName].filter(Boolean).join(" ").trim()) || user.email || null : null;
export const accountOwner = (customer: Customer) => personName(customer.assignedRep) ?? (customer.accountOwnerName ? personCase(customer.accountOwnerName) : null);
export const pageOf = (value: string) => Math.max(1, Number(value) || 1);

/** "$1,200.00" owed, or "$50.00 credit". */
export const balanceText = (balance: number) => (balance < 0 ? `${money(-balance)} credit` : money(balance));

export function TextButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA] underline underline-offset-2 hover:text-[#E4E4E7]">
      {children}
    </button>
  );
}

/** A row's text on the left, its actions on the right. */
export function WithActions({ items, children }: { items: DashboardMenuItem[]; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">{children}</div>
      {items.length ? <DashboardRowActionMenu items={items} className="shrink-0" /> : null}
    </div>
  );
}

const STATUS_TONE: Record<string, DashboardBadgeVariant> = {
  COMPLETE: "success",
  WON: "success",
  ACTIVE: "success",
  APPROVED: "success",
  ON_HOLD: "warning",
  PENDING: "warning",
  NEEDS_REVIEW: "warning",
  LOST: "error",
  EXPIRED: "error",
  OVERDUE: "error",
  IN_PROGRESS: "offline",
};
const StatusBadge = ({ status }: { status: string }) => <DashboardBadge variant={STATUS_TONE[status] ?? "neutral"}>{label(status)}</DashboardBadge>;

/** `at`: on this record's own page, so its name is not said on every row. */
export function JobRow({ job, at }: { job: CrmWorkOrder; at?: "site" }) {
  const site = at === "site" ? null : job.location?.name ?? (job.locationName === "—" ? null : job.locationName);
  const technicians = job.technicians ?? [];
  // A plain "Complete" is not said on every row; anything else is, in the words of the job's own page.
  const badge = job.status ? jobStatusBadge(job) : null;
  const label = badge && (job.jobLabel || (job.shownStatus ?? job.status) !== "COMPLETE") ? badge : null;
  return (
    <RelatedRow
      title={
        <span className="flex flex-wrap items-center gap-2">
          <RecordLink href={`/operations/work-orders/${job.id}`}>{job.code ?? "Work order"}</RecordLink>
          {label ? <DashboardBadge variant={label.variant}>{label.label}</DashboardBadge> : null}
        </span>
      }
      meta={[
        job.jobDateLabel === "—" ? "No date" : job.jobDateLabel,
        site ? <RecordLink href={job.location ? `/crm/locations/${job.location.id}` : null}>{nameCase(site)}</RecordLink> : null,
        !job.jobType || job.jobType === "—" ? null : sentenceCase(job.jobType),
        technicians.length
          ? technicians.map((person, index) => (
              <React.Fragment key={person.id ?? person.name}>
                {index ? ", " : null}
                <RecordLink href={person.id ? `/hr/employees/${person.id}` : null}>{personCase(person.name)}</RecordLink>
              </React.Fragment>
            ))
          : null,
        job.formsFiled ? `${count(job.formsFiled, "safety form")} filed` : "No safety forms filed",
      ]}
      trailing={job.billed == null ? <span className="text-[12px] text-[#A1A1AA]">Not billed</span> : money(job.billed)}
    />
  );
}

function ContactDetails({ contact, actions }: { contact: CrmContact; actions?: DashboardMenuItem[] }) {
  return (
    <WithActions items={actions ?? []}>
      <RelatedRow
        title={
          <span className="flex flex-wrap items-center gap-2">
            <RecordLink href={`/crm/contacts/${contact.id}`}>{personCase(contact.fullName)}</RecordLink>
            {contact.isPrimary ? <DashboardBadge>Main contact</DashboardBadge> : null}
            {contact.doNotContact ? <DashboardBadge variant="warning">Do not contact</DashboardBadge> : null}
          </span>
        }
        meta={[
          contact.roleTitle,
          contact.mobile ? <PhoneLink phone={contact.mobile} /> : null,
          contact.officePhone && contact.officePhone !== contact.mobile ? <PhoneLink phone={contact.officePhone} /> : null,
          contact.email ? <EmailLink email={contact.email} /> : null,
        ]}
      />
    </WithActions>
  );
}

/** `at`: on this contact's own page. `notes`: with what the rep wrote. */
export function ActivityRow({ activity, at, notes }: { activity: CrmSalesActivity; at?: "contact"; notes?: boolean }) {
  return (
    <>
      <RelatedRow
        title={<RecordLink href={`/crm/sales/${activity.id}`}>{activity.subject || label(activity.type)}</RecordLink>}
        meta={[
          formatYardDate(activity.activityAt),
          activity.subject ? words(activity.type) : null,
          personName(activity.rep) ?? (activity.repName ? personCase(activity.repName) : null),
          at === "contact" ? null : activity.contact ? <RecordLink href={`/crm/contacts/${activity.contact.id}`}>{personCase(activity.contact.fullName)}</RecordLink> : activity.sourceContact,
          activity.outcome ? sentenceCase(activity.outcome) : null,
          activity.linkedQuote ? <RecordLink href={`/crm/quotes/${activity.linkedQuote.id}`}>Quote {activity.linkedQuote.quoteNumber}</RecordLink> : null,
        ]}
      />
      {notes && activity.notes?.trim() ? <p className="mt-1 whitespace-pre-line break-words text-[13px] leading-5 text-[#D4D4D8]">{plainText(activity.notes.trim())}</p> : null}
    </>
  );
}

export function OverviewTab({ customer, openTab }: { customer: Customer; openTab: (id: string) => void }) {
  const { counts, billed, receivable } = customer;
  const jobs = useRecordData(customer.id, async () =>
    counts.jobs ? crmApi.listWorkOrders({ customerId: customer.id, page: 1, pageSize: 5, sort: "serviceDate", direction: "desc" }) : { data: null },
  );
  const total = billed.reduce((sum, year) => sum + year.billed, 0);
  const billedJobs = billed.reduce((sum, year) => sum + year.jobs, 0);
  const figures = receivable?.figures;
  const missing = [
    !counts.contacts && { text: "No contacts", tab: "people" },
    !counts.locations && { text: "No sites", tab: "people" },
    !counts.jobs && { text: "No jobs", tab: "jobs" },
    !counts.quotes && { text: "No quotes", tab: "quotes" },
    !billedJobs && { text: "Nothing billed", tab: "billing" },
    !receivable && { text: "No balance on file" },
  ];
  const address = formatAddress(customer.billingAddress);
  const mailing = formatAddress(customer.mailingAddress);
  const details = [
    { label: "Legal name", value: customer.legalEntityName },
    { label: "Billing address", value: address === "—" ? null : address },
    { label: "Mailing address", value: mailing === "—" || mailing === address ? null : mailing },
    { label: "Phone", value: customer.phone ? <PhoneLink phone={customer.phone} /> : null },
    { label: "Email", value: customer.email ? <EmailLink email={customer.email} /> : null },
    { label: "Website", value: customer.website ? <a href={customer.website} target="_blank" rel="noreferrer" className="break-all underline decoration-[#52525B] underline-offset-2">{customer.website}</a> : null },
    { label: "Parent company", value: customer.parentCompany ? <RecordLink href={`/crm/accounts/${customer.parentCompany.id}`}>{nameCase(customer.parentCompany.name)}</RecordLink> : null },
    { label: "NetSuite ID", value: customer.netsuiteId || "No NetSuite ID" },
    { label: "NetSuite error", value: customer.netsuiteSyncError },
    { label: "Tax exempt", value: customer.taxExempt ? "Yes" : null },
    { label: "Customer PO", value: customer.requiresPo ? "Required before invoicing" : null },
    { label: "Service agreement", value: customer.msaExpiry ? `Until ${formatYardDate(customer.msaExpiry)}` : customer.msaOnFile ? "On file" : null },
    { label: "Insurance certificate", value: customer.coiExpiry ? `Until ${formatYardDate(customer.coiExpiry)}` : null },
    { label: "First job", value: customer.firstJobAt ? formatYardDate(customer.firstJobAt) : null },
    { label: "Added", value: customer.imported ? null : formatYardDate(customer.createdAt) },
  ];
  return (
    <>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <div className="min-w-0 space-y-4">
          {counts.contacts ? (
            <RecordPanel title="Contacts to call" icon="activity">
              {customer.callContacts.length ? (
                <ul className="space-y-2.5 font-sans text-[13px] uppercase readable:normal-case leading-5 text-[#E4E4E7]">
                  {customer.callContacts.map((contact) => (
                    <li key={contact.id}>
                      <ContactDetails contact={contact} />
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyLine>No phone number on any contact</EmptyLine>
              )}
              {counts.contacts > customer.callContacts.length ? (
                <div className="mt-3">
                  <TextButton onClick={() => openTab("people")}>See {count(counts.contacts, "contact")}</TextButton>
                </div>
              ) : null}
            </RecordPanel>
          ) : null}
          {counts.locations ? (
            <RecordPanel title="Sites" icon="clipboard">
              <ul className="space-y-2.5 font-sans text-[13px] uppercase readable:normal-case leading-5 text-[#E4E4E7]">
                {customer.sites.map((site) => (
                  <li key={site.id}>
                    <RelatedRow
                      title={<RecordLink href={`/crm/locations/${site.id}`}>{nameCase(site.name)}</RecordLink>}
                      meta={[[site.county, site.state].filter(Boolean).join(", "), site.lastJobAt ? `Last job ${formatYardDate(site.lastJobAt)}` : null]}
                    />
                  </li>
                ))}
              </ul>
              {counts.locations > customer.sites.length ? (
                <div className="mt-3">
                  <TextButton onClick={() => openTab("people")}>See {count(counts.locations, "site")}</TextButton>
                </div>
              ) : null}
            </RecordPanel>
          ) : null}
        </div>
        <div className="min-w-0 space-y-4">
          {billedJobs || receivable ? (
            <RecordPanel title="Money" icon="chart">
              <p className="font-sans text-[13px] uppercase readable:normal-case leading-5 text-[#E4E4E7]">
                {[
                  billedJobs ? `${money(total)} billed on ${count(billedJobs, "job")}` : null,
                  figures ? (figures.balance === 0 ? (billedJobs ? "nothing owed" : "Nothing owed") : figures.balance < 0 ? balanceText(figures.balance) : `${money(figures.balance)} owed`) : null,
                  figures && figures.overdue > 0 ? `${money(figures.overdue)} overdue` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <div className="mt-3">
                <TextButton onClick={() => openTab("billing")}>See billing</TextButton>
              </div>
            </RecordPanel>
          ) : null}
          {counts.jobs ? (
            <RecordPanel title={counts.openJobs ? `Latest jobs · ${counts.openJobs} open` : "Latest jobs"} icon="lightning">
              {jobs.data ? (
                <ul className="space-y-2.5 font-sans text-[13px] uppercase readable:normal-case leading-5 text-[#E4E4E7]">
                  {jobs.data.items.map((job) => (
                    <li key={job.id}>
                      <JobRow job={job} />
                    </li>
                  ))}
                </ul>
              ) : (
                <RecordLoad what="jobs" error={jobs.error} onRetry={jobs.reload} />
              )}
              {counts.jobs > 5 ? (
                <div className="mt-3">
                  <TextButton onClick={() => openTab("jobs")}>See {count(counts.jobs, "job")}</TextButton>
                </div>
              ) : null}
            </RecordPanel>
          ) : null}
          {details.some((item) => item.value) ? (
            <RecordPanel title="Details" icon="document">
              <Facts items={details} />
            </RecordPanel>
          ) : null}
        </div>
      </div>
      <RecordMissing items={missing} openTab={openTab} />
    </>
  );
}

const JOB_URL = { jobSearch: "", jobFilter: "", jobPage: "1" };
const JOB_FILTERS: Record<string, { label: string; params: Record<string, string> }> = {
  open: { label: "Open jobs", params: { status: "DRAFT,OPEN,PENDING,IN_PROGRESS,SENT,ON_HOLD" } },
  unbilled: { label: "Not billed", params: { exceptions: "MISSING ST" } },
  noforms: { label: "No safety forms filed", params: { exceptions: "MISSING FORMS" } },
};

/** The jobs of a customer, a contact or a site, paged and searched on the server. */
export function JobsTab({ of, title = "Work orders", openJobs, at }: { of: { customerId: string } | { contactId: string } | { locationId: string }; title?: string; openJobs?: number; at?: "site" }) {
  const [url, setUrl] = useUrlParams(JOB_URL);
  const filter = JOB_FILTERS[url.jobFilter];
  return (
    <RecordList
      title={title}
      icon="lightning"
      what="jobs"
      listKey={`${JSON.stringify(of)}|${url.jobSearch}|${url.jobFilter}`}
      load={(paging) =>
        crmApi.listWorkOrders({ ...of, q: url.jobSearch || undefined, sort: "serviceDate", direction: "desc", ...filter?.params, ...paging })
      }
      page={pageOf(url.jobPage)}
      onPage={(page) => setUrl({ jobPage: String(page) })}
      getKey={(job) => job.id}
      render={(job) => <JobRow job={job} at={at} />}
      empty="No jobs"
      filtered={Boolean(url.jobSearch || filter)}
      onClear={() => setUrl(JOB_URL)}
      trailing={
        // The Work Orders list has no filter for a contact.
        "contactId" in of ? null : (
          <RecordLink href={`/operations/work-orders?${new URLSearchParams(of)}`} className="font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA]">
            Open in Work Orders
          </RecordLink>
        )
      }
    >
      <RecordSearch label="Search number, site or ticket" value={url.jobSearch} onSearch={(jobSearch) => setUrl({ jobSearch, jobPage: "1" })} />
      <RecordSelect
        label="Show"
        value={filter ? url.jobFilter : ""}
        onChange={(jobFilter) => setUrl({ jobFilter, jobPage: "1" })}
        options={[
          { value: "", label: "All jobs" },
          ...Object.entries(JOB_FILTERS)
            .filter(([id]) => id !== "open" || openJobs !== 0 || url.jobFilter === "open")
            .map(([value, { label }]) => ({ value, label })),
        ]}
      />
    </RecordList>
  );
}

const FORM_URL = { formSearch: "", formPage: "1" };

export function FormsTab({ of }: { of: { customerId: string } | { locationId: string } }) {
  const [url, setUrl] = useUrlParams(FORM_URL);
  return (
    <RecordList
      title="Job safety analyses and permits"
      icon="document"
      what="forms"
      listKey={`${JSON.stringify(of)}|${url.formSearch}`}
      load={(paging) => formsApi.list({ ...of, q: url.formSearch || undefined, ...paging })}
      page={pageOf(url.formPage)}
      onPage={(page) => setUrl({ formPage: String(page) })}
      getKey={(form) => form.id}
      render={(form) => (
        <RelatedRow
          title={<RecordLink href={`/forms/${form.id}`}>{form.name}</RecordLink>}
          meta={[form.filedAt ? formatYardDate(form.filedAt) : null, form.filedBy, form.number]}
          trailing={
            form.workOrderCode ? (
              <RecordLink href={form.workOrderId ? `/operations/work-orders/${form.workOrderId}` : null}>Job {form.workOrderCode}</RecordLink>
            ) : null
          }
        />
      )}
      empty="No safety forms filed"
      filtered={Boolean(url.formSearch)}
      onClear={() => setUrl(FORM_URL)}
    >
      <RecordSearch label="Search number, job or person" value={url.formSearch} onSearch={(formSearch) => setUrl({ formSearch, formPage: "1" })} />
    </RecordList>
  );
}

function BalancePanel({ customer }: { customer: Customer }) {
  const { receivable } = customer;
  const figures = receivable?.figures;
  return (
    <RecordPanel title="What they owe" icon="chart">
      {receivable?.heldBy ? (
        <p className="font-sans text-[13px] uppercase readable:normal-case leading-5 text-[#E4E4E7]">
          The balance for NetSuite ID {customer.netsuiteId} is kept on{" "}
          <RecordLink href={`/crm/accounts/${receivable.heldBy.id}?tab=billing`}>{nameCase(receivable.heldBy.name)}</RecordLink>, so it is counted once.
        </p>
      ) : figures ? (
        <>
          <Facts
            className="sm:grid-cols-3"
            items={[
              { label: "Balance", value: figures.balance === 0 ? "Nothing owed" : balanceText(figures.balance) },
              { label: "Overdue", value: figures.overdue > 0 ? <span className="text-[#FFB900]">{money(figures.overdue)}</span> : null },
              { label: "Days overdue", value: figures.overdue > 0 && figures.daysOverdue > 0 ? figures.daysOverdue.toLocaleString("en-US") : null },
              { label: "Credit hold", value: figures.creditHold ? <span className="text-[#FF6467]">On hold</span> : null },
              { label: "Terms", value: figures.terms },
              { label: "Credit limit", value: figures.creditLimit == null ? null : money(figures.creditLimit) },
              { label: "Unbilled orders", value: figures.unbilledOrders > 0 ? money(figures.unbilledOrders) : null },
              { label: "First sale", value: figures.firstSale ? formatYardDate(figures.firstSale) : null },
            ]}
          />
          <p className="mt-3 font-sans text-[12px] leading-5 text-[#A1A1AA]">From the client&apos;s NetSuite customer list, as supplied by the client. The list gives no date for its balances.</p>
        </>
      ) : (
        <EmptyLine>No balance on file</EmptyLine>
      )}
    </RecordPanel>
  );
}

const TICKET_URL = { ticketYear: "", ticketPage: "1" };

export function BillingTab({ customer }: { customer: Customer }) {
  const [url, setUrl] = useUrlParams(TICKET_URL);
  const page = pageOf(url.ticketPage);
  const { billed } = customer;
  const year = billed.some((row) => String(row.year) === url.ticketYear) ? url.ticketYear : "";
  const tickets = useRecordData(`${customer.id}|${year}|${page}`, () =>
    crmApi.listCustomerTickets(customer.id, { year: year || undefined, page, pageSize: 25 }),
  );
  const sum = (key: "jobs" | "invoiced" | "other" | "billed" | "waiting") => billed.reduce((total, row) => total + row[key], 0);
  const parts = (row: { jobs: number; invoiced: number; other: number; waiting: number }) => [
    count(row.jobs, "job"),
    row.other ? `${money(row.invoiced)} on sales tickets` : null,
    row.other ? `${money(row.other)} on cash sales, field tickets and PO requests` : null,
    row.waiting ? `${money(row.waiting)} waiting for approval` : null,
  ];
  const hasUnits = tickets.data?.items.some((item) => item.documents.some((doc) => doc.lines.some((line) => line.unit)));
  return (
    <>
      <BalancePanel customer={customer} />
      <InvoicesOf of={{ customerId: customer.id }} />
      {billed.length ? (
        <>
          <RecordPanel title="Billed" icon="document">
            <ul className="divide-y-[0.5px] divide-[#27272A] font-sans text-[13px] uppercase readable:normal-case leading-5 text-[#E4E4E7]">
              {billed.map((row) => (
                <li key={row.year} className="py-2.5 first:pt-0">
                  <RelatedRow
                    title={
                      <button
                        type="button"
                        aria-pressed={year === String(row.year)}
                        onClick={() => setUrl({ ticketYear: year === String(row.year) ? "" : String(row.year), ticketPage: "1" })}
                        className="uppercase readable:normal-case underline decoration-[#52525B] underline-offset-2 hover:decoration-current"
                      >
                        {row.year}
                      </button>
                    }
                    meta={parts(row)}
                    trailing={money(row.billed)}
                  />
                </li>
              ))}
              {billed.length > 1 ? (
                <li className="pt-2.5">
                  <RelatedRow title="All years" meta={parts({ jobs: sum("jobs"), invoiced: sum("invoiced"), other: sum("other"), waiting: sum("waiting") })} trailing={money(sum("billed"))} />
                </li>
              ) : null}
            </ul>
          </RecordPanel>
          <RecordPanel title={tickets.data ? `Sales tickets · ${count(tickets.data.total, "job")}` : "Sales tickets"} icon="clipboard">
            <RecordSelect
              label="Job year"
              value={year}
              onChange={(ticketYear) => setUrl({ ticketYear, ticketPage: "1" })}
              options={[{ value: "", label: "All years" }, ...billed.map((row) => ({ value: String(row.year), label: String(row.year) }))]}
            />
            {!tickets.data ? (
              <div className="mt-4">
                <RecordLoad what="sales tickets" error={tickets.error} onRetry={tickets.reload} />
              </div>
            ) : (
              <div aria-busy={tickets.busy} className={tickets.busy ? "mt-4 space-y-2 opacity-60" : "mt-4 space-y-2"}>
                {tickets.data.items.length ? null : <EmptyLine>Nothing on this page</EmptyLine>}
                {tickets.data.items.flatMap((item) =>
                  item.documents.map((doc, index) => (
                    <TicketLines
                      key={`${item.id}-${index}`}
                      open={false}
                      doc={{ ...doc, date: doc.date ?? item.jobDate }}
                      context={
                        <>
                          {item.job ? <>Job <RecordLink href={`/operations/work-orders/${item.job.id}`}>{item.job.code}</RecordLink></> : "No work order"}
                          {item.site ? <> · <RecordLink href={`/crm/locations/${item.site.id}`}>{nameCase(item.site.name)}</RecordLink></> : null}
                        </>
                      }
                    />
                  )),
                )}
                <RecordPager page={page} total={tickets.data.total} onPage={(next) => setUrl({ ticketPage: String(next) })} />
              </div>
            )}
          </RecordPanel>
          {hasUnits ? <p className="font-sans text-[12px] text-[#A1A1AA]">Hours, days and miles are read from the item&apos;s name.</p> : null}
        </>
      ) : (
        <RecordEmpty
          icon="chart"
          title="Nothing billed to this customer"
          why={customer.imported ? "The client's files have no sales ticket for it." : null}
          later="What was billed by year and each sales ticket show here."
        />
      )}
    </>
  );
}

const PEOPLE_URL = { contactSearch: "", contactPage: "1", siteSearch: "", sitePage: "1" };

export function PeopleTab({ customer, onChanged }: TabProps) {
  const router = useRouter();
  const canManage = useCanManage();
  const { askConfirm, dialogs } = useCrmDialogs();
  const [url, setUrl] = useUrlParams(PEOPLE_URL);
  const [version, setVersion] = React.useState(0);
  const change = async (action: () => Promise<unknown>, done: string) => {
    try {
      await action();
      toastSuccess(done);
      setVersion((v) => v + 1);
      onChanged();
    } catch (err) {
      toastApiError(err);
    }
  };
  const unlink = async (contact: CrmContact) => {
    const ok = await askConfirm({
      title: "Remove from this customer",
      description: `Take ${personCase(contact.fullName)} off ${nameCase(customer.name)}? The contact stays in Contacts, with any other customer.`,
      confirmLabel: "Remove",
      destructive: true,
    });
    if (ok) await change(() => crmApi.unlinkContact(contact.id, customer.id), "Contact removed from this customer");
  };
  const archive = async (site: CrmLocation) => {
    const ok = await askConfirm({
      title: "Archive site",
      description: `Archive ${nameCase(site.name)}? It leaves every list in the app, not only this customer.`,
      confirmLabel: "Archive",
      destructive: true,
    });
    if (ok) await change(() => crmApi.archiveLocation(site.id), "Site archived");
  };
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
      {customer.counts.contacts ? (
        <RecordList
          title="Contacts"
          icon="activity"
          what="contacts"
          listKey={`${customer.id}|${url.contactSearch}|${version}`}
          load={(paging) => crmApi.listContacts({ customerId: customer.id, q: url.contactSearch || undefined, sort: "fullName", direction: "asc", ...paging })}
          page={pageOf(url.contactPage)}
          onPage={(page) => setUrl({ contactPage: String(page) })}
          getKey={(contact) => contact.id}
          render={(contact) => (
            <ContactDetails
              contact={contact}
              actions={[
                { id: "edit", label: "Edit contact", onSelect: () => router.push(`/crm/contacts/${contact.id}/edit`) },
                ...(contact.isPrimary
                  ? []
                  : [{ id: "primary", label: "Set as main contact", onSelect: () => void change(() => crmApi.setContactPrimary(contact.id, customer.id), "Main contact set") }]),
                { id: "log", label: "Log activity", onSelect: () => router.push(`/crm/sales/new?customerId=${customer.id}&contactId=${contact.id}`) },
                ...(canManage
                  ? [{ id: "unlink", label: "Remove from this customer", destructive: true, onSelect: () => void unlink(contact) }]
                  : []),
              ]}
            />
          )}
          empty="No contacts"
          filtered={Boolean(url.contactSearch)}
          onClear={() => setUrl({ contactSearch: "", contactPage: "1" })}
        >
          <RecordSearch label="Search contacts" value={url.contactSearch} onSearch={(contactSearch) => setUrl({ contactSearch, contactPage: "1" })} />
        </RecordList>
      ) : null}
      {customer.counts.locations ? (
        <RecordList
          title="Sites"
          icon="clipboard"
          what="sites"
          listKey={`${customer.id}|${url.siteSearch}|${version}`}
          load={(paging) => crmApi.listLocations({ customerId: customer.id, q: url.siteSearch || undefined, sort: "name", direction: "asc", ...paging })}
          page={pageOf(url.sitePage)}
          onPage={(page) => setUrl({ sitePage: String(page) })}
          getKey={(site) => site.id}
          render={(site) => {
            const visited = site.lastVisitedAt ?? site.clientLastJobDate;
            return (
              <WithActions
                items={[
                  { id: "jobs", label: "Jobs at this site", onSelect: () => router.push(`/operations/work-orders?locationId=${site.id}`) },
                  { id: "edit", label: "Edit site and radius", onSelect: () => router.push(`/crm/locations/${site.id}/edit`) },
                  ...(canManage && !site.imported
                    ? [{ id: "archive", label: "Archive site", destructive: true, onSelect: () => void archive(site) }]
                    : []),
                ]}
              >
                <RelatedRow
                  title={
                    <span className="flex flex-wrap items-center gap-2">
                      <RecordLink href={`/crm/locations/${site.id}`}>{nameCase(site.name)}</RecordLink>
                      {site.status === "ACTIVE" ? null : <StatusBadge status={site.status} />}
                    </span>
                  }
                  meta={[
                    [site.county, site.state].filter(Boolean).join(", "),
                    site.jobs ? count(site.jobs, "work order") : "No work orders",
                    visited ? `Last job ${formatYardDate(visited)}` : null,
                    site.latitude == null || site.longitude == null ? "No GPS" : null,
                  ]}
                />
              </WithActions>
            );
          }}
          empty="No sites"
          filtered={Boolean(url.siteSearch)}
          onClear={() => setUrl({ siteSearch: "", sitePage: "1" })}
        >
          <RecordSearch label="Search sites" value={url.siteSearch} onSearch={(siteSearch) => setUrl({ siteSearch, sitePage: "1" })} />
        </RecordList>
      ) : null}
      {dialogs}
    </div>
  );
}

const EQUIPMENT_URL = { equipmentSearch: "", equipmentStatus: "", equipmentPage: "1" };

export function EquipmentTab({ customer }: { customer: Customer }) {
  const [url, setUrl] = useUrlParams(EQUIPMENT_URL);
  return (
    <RecordList<FleetCustomerOwned>
      title="Equipment they own"
      icon="document"
      what="equipment"
      listKey={`${customer.id}|${url.equipmentSearch}|${url.equipmentStatus}`}
      load={(paging) =>
        // Linked to this customer, or typed with its name and linked to nobody.
        fleetApi.listCustomerOwned({
          customerId: customer.id,
          customerName: customer.name,
          q: url.equipmentSearch || undefined,
          status: url.equipmentStatus || undefined,
          ...paging,
        })
      }
      page={pageOf(url.equipmentPage)}
      onPage={(page) => setUrl({ equipmentPage: String(page) })}
      getKey={(item) => item.id}
      render={(item) => (
        <RelatedRow
          title={<RecordLink href={`/fleet/customer-owned-equipment?q=${encodeURIComponent(item.code)}`}>{item.description ? sentenceCase(item.description) : item.code}</RecordLink>}
          meta={[
            item.code,
            item.type ? sentenceCase(item.type) : null,
            item.wellSite && item.wellSite !== "—" ? <RecordLink href={item.locationId ? `/crm/locations/${item.locationId}` : null}>{nameCase(item.wellSite)}</RecordLink> : null,
            item.lastInspectionAt ? `Inspected ${formatYardDate(item.lastInspectionAt)}${item.lastInspectionResult ? `: ${words(item.lastInspectionResult)}` : ""}` : null,
            item.nextDueAt ? `Next due ${formatYardDate(item.nextDueAt)}` : null,
          ]}
          trailing={
            <DashboardBadge variant={item.statusTone === "danger" || item.statusTone === "error" ? "error" : item.statusTone === "warning" ? "warning" : item.statusTone === "success" ? "success" : "neutral"}>
              {sentenceCase(item.statusLabel)}
            </DashboardBadge>
          }
        />
      )}
      empty="No equipment"
      filtered={Boolean(url.equipmentSearch || url.equipmentStatus)}
      onClear={() => setUrl(EQUIPMENT_URL)}
    >
      <RecordSearch label="Search equipment or well" value={url.equipmentSearch} onSearch={(equipmentSearch) => setUrl({ equipmentSearch, equipmentPage: "1" })} />
      <RecordSelect
        label="Status"
        value={url.equipmentStatus}
        onChange={(equipmentStatus) => setUrl({ equipmentStatus, equipmentPage: "1" })}
        options={[
          { value: "", label: "All statuses" },
          { value: "OVERDUE", label: "Overdue" },
          { value: "EXPIRING", label: "Expiring soon" },
          { value: "NEEDS_REVIEW", label: "Needs review" },
          { value: "CURRENT", label: "Current" },
        ]}
      />
    </RecordList>
  );
}

export function RulesTab({ customer, onChanged }: TabProps) {
  const canManage = useCanManage();
  const { data, error, reload } = useRecordData(customer.id, () => crmApi.getCustomerRules(customer.id));
  const refresh = () => {
    reload();
    onChanged();
  };
  if (!data) return <RecordLoad what="rules" error={error} onRetry={reload} skeleton={<Skeleton what="rules"><PanelBones /><PanelBones /></Skeleton>} />;
  const { requirements } = customer.counts;
  return (
    <div className="space-y-6">
      {data.pricingRules.length || data.formRules.length || data.routeRules.length || customer.clockInRadius ? (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
          <PriceList rules={data.pricingRules} onChanged={refresh} />
          <RuleLists customerId={customer.id} rules={data} />
          {customer.clockInRadius ? (
            <RecordPanel title="Clock-in radius" icon="activity">
              <Facts items={[{ label: "For this customer's sites", value: customer.clockInRadius }]} />
            </RecordPanel>
          ) : null}
        </div>
      ) : null}
      <section aria-labelledby="customer-requirements" className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-3 font-sans">
          <h2 id="customer-requirements" className="text-[15px] font-[510] text-[#E4E4E7]">
            Requirements <span className="tabular-nums text-[#A1A1AA]">{requirements.toLocaleString("en-US")}</span>
          </h2>
          {requirements && canManage ? <RecordLink href={`/crm/requirements/new?customerId=${customer.id}`}>Add requirement</RecordLink> : null}
        </div>
        {requirements ? (
          <RequirementsPage customerId={customer.id} onChanged={onChanged} />
        ) : (
          <RecordEmpty
            icon="clipboard"
            title="No requirements"
            later="What this customer asks of you before work starts, like a certificate or a form, shows here."
            action={canManage ? { label: "Add requirement", href: `/crm/requirements/new?customerId=${customer.id}` } : undefined}
          />
        )}
      </section>
    </div>
  );
}

function PriceList({ rules, onChanged }: { rules: CrmPricingRule[]; onChanged: () => void }) {
  const router = useRouter();
  const canManage = useCanManage();
  const canEditPrice = useCanEditPrice();
  const { askConfirm, dialogs } = useCrmDialogs();
  const [history, setHistory] = React.useState<{ title: string; events: Array<{ id: string; at: string; label: string; detail?: string }> } | null>(null);
  const run = async (question: Parameters<typeof askConfirm>[0], action: () => Promise<unknown>, done: string) => {
    if (!(await askConfirm(question))) return;
    try {
      await action();
      toastSuccess(done);
      onChanged();
    } catch (err) {
      toastApiError(err);
    }
  };
  const showHistory = async (rule: CrmPricingRule) => {
    try {
      const res = await crmApi.pricingRuleHistory(rule.id);
      setHistory({ title: `History · ${rule.serviceItem}`, events: (res.data.events ?? []).map((event) => ({ ...event, at: formatYardDateTime(event.at) })) });
    } catch (err) {
      toastApiError(err);
    }
  };
  return (
    <>
      <RelatedList
        title="Customer prices"
        icon="chart"
        items={rules}
        first={25}
        getKey={(rule) => rule.id}
        render={(rule) => (
          <WithActions
            items={[
              ...(canEditPrice(rule) ? [{ id: "edit", label: "Edit price", onSelect: () => router.push(`/crm/pricing-rules/${rule.id}/edit`) }] : []),
              { id: "history", label: "View history", onSelect: () => void showHistory(rule) },
              ...(canManage
                ? [
                    {
                      id: "duplicate",
                      label: "Duplicate price",
                      onSelect: () =>
                        void run(
                          { title: "Duplicate price", description: "Make a copy of this price for this customer?", confirmLabel: "Duplicate" },
                          () => crmApi.duplicatePricingRule(rule.id),
                          "Price duplicated",
                        ),
                    },
                    {
                      id: "delete",
                      label: "Archive price",
                      destructive: true,
                      onSelect: () =>
                        void run(
                          { title: "Archive price", description: "Take this price out of use? The customer pays the list price again. The price is kept in the records.", confirmLabel: "Archive", destructive: true },
                          () => crmApi.deletePricingRule(rule.id),
                          "Price archived",
                        ),
                    },
                  ]
                : []),
            ]}
          >
            <RelatedRow
              title={<RecordLink href={`/crm/price-list?q=${encodeURIComponent(rule.serviceItem)}`}>{rule.serviceItem}</RecordLink>}
              meta={[
                rule.effectiveFrom ? `From ${formatYardDate(rule.effectiveFrom)}` : null,
                rule.effectiveTo ? `Until ${formatYardDate(rule.effectiveTo)}` : null,
                rule.approvalStatus === "PENDING" ? "Waiting for approval" : null,
              ]}
              trailing={`${money(Number(rule.rate))}${rule.unit ? ` / ${words(rule.unit)}` : ""}`}
            />
          </WithActions>
        )}
      />
      <CrmHistoryModal open={history != null} title={history?.title ?? ""} events={history?.events ?? []} onClose={() => setHistory(null)} />
      {dialogs}
    </>
  );
}

/** Managers open a rule to change it; everyone else sees it as text. */
function RuleLists({ customerId, rules }: { customerId: string; rules: CrmCustomerRules }) {
  const canManage = useCanManage();
  const all = (href: string, label: string) => (
    <div className="mt-2 font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA]">
      <RecordLink href={href}>{label}</RecordLink>
    </div>
  );
  return (
    <div className="min-w-0 space-y-4 empty:hidden">
      {rules.formRules.length ? (
        <div>
          <RelatedList
            title="Required forms"
            icon="document"
            items={rules.formRules}
            first={10}
            getKey={(rule) => rule.id}
            render={(rule) => (
              <RelatedRow
                title={<RecordLink href={canManage ? `/crm/form-rules?rule=${rule.id}` : null}>{ruleFormName(rule)}</RecordLink>}
                meta={[rule.jobType ? sentenceCase(rule.jobType) : "All job types", ruleStage(rule.stage), rule.customer ? null : "All customers", rule.on ? "On" : "Off"]}
              />
            )}
          />
          {all(`/crm/form-rules?customerId=${customerId}`, "Open in Required forms")}
        </div>
      ) : null}
      {rules.routeRules.length ? (
        <div>
          <RelatedList
            title="Clock-in and route rules"
            icon="activity"
            items={rules.routeRules}
            first={10}
            getKey={(rule) => rule.id}
            render={(rule) => (
              <RelatedRow
                title={<RecordLink href={canManage ? `/crm/route-rules/${rule.id}/edit?customerId=${customerId}` : null}>{rule.routeLabel ?? rule.code}</RecordLink>}
                meta={[
                  rule.location ? <RecordLink href={`/crm/locations/${rule.location.id}?tab=rules`}>{nameCase(rule.location.name)}</RecordLink> : "All sites",
                  rule.geofenceRadius ? `${rule.geofenceRadius} radius` : null,
                  rule.gpsRequired ? "GPS required" : null,
                ]}
              />
            )}
          />
          {all(`/crm/locations?tab=rules&customer=${customerId}`, "Open in Route rules")}
        </div>
      ) : null}
    </div>
  );
}

const ACTIVITY_URL = { activityPage: "1", taskPage: "1" };

export function ActivityTab({ customer, onChanged }: TabProps) {
  const [url, setUrl] = useUrlParams(ACTIVITY_URL);
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
      {customer.counts.activities ? (
        <RecordList<CrmSalesActivity>
          title="Sales activity"
          icon="activity"
          what="sales activity"
          listKey={customer.id}
          load={(paging) => crmApi.listSalesActivities({ customerId: customer.id, sort: "activityAt", direction: "desc", ...paging })}
          page={pageOf(url.activityPage)}
          onPage={(page) => setUrl({ activityPage: String(page) })}
          getKey={(activity) => activity.id}
          render={(activity) => <ActivityRow activity={activity} />}
          empty="No sales activity"
        />
      ) : null}
      <div className="min-w-0 space-y-4 empty:hidden">
        {customer.counts.tasks ? (
          <RecordList<CrmTask>
            title="Tasks"
            icon="clipboard"
            what="tasks"
            listKey={customer.id}
            load={(paging) => crmApi.listTasks({ customerId: customer.id, sort: "dueAt", direction: "desc", ...paging })}
            page={pageOf(url.taskPage)}
            onPage={(page) => setUrl({ taskPage: String(page) })}
            getKey={(task) => task.id}
            render={(task) => (
              <RelatedRow
                title={<RecordLink href={`/crm/tasks/${task.id}`}>{task.title}</RecordLink>}
                meta={[task.dueAt ? `Due ${formatYardDate(task.dueAt)}` : null, personName(task.assignee)]}
                trailing={<StatusBadge status={task.displayStatus ?? task.status} />}
              />
            )}
            empty="No tasks"
          />
        ) : null}
        <DocumentList customer={customer} onChanged={onChanged} />
        {customer.accountNotes?.trim() ? (
          <RecordPanel title="Notes" icon="document">
            <p className="whitespace-pre-line break-words font-sans text-[13px] leading-5 text-[#E4E4E7]">{customer.accountNotes.trim()}</p>
          </RecordPanel>
        ) : null}
      </div>
    </div>
  );
}

function DocumentList({ customer, onChanged }: TabProps) {
  const canManage = useCanManage();
  const { askConfirm, askPrompt, dialogs } = useCrmDialogs();
  const change = async (action: () => Promise<unknown>, done: string) => {
    try {
      await action();
      toastSuccess(done);
      onChanged();
    } catch (err) {
      toastApiError(err);
    }
  };
  const replaceLink = async (doc: CrmCustomerDocument) => {
    const next = await askPrompt({ title: "Replace document link", label: "Document link", placeholder: "https://…", defaultValue: doc.url ?? "", confirmLabel: "Save" });
    if (next != null) await change(() => crmApi.updateCustomerDocument(customer.id, doc.id, { url: next.trim() || null }), "Document updated");
  };
  const setExpiry = async (doc: CrmCustomerDocument) => {
    const next = await askPrompt({
      title: "Set expiry date",
      label: "Expiry date",
      type: "date",
      defaultValue: doc.expiresAt?.slice(0, 10) ?? "",
      confirmLabel: "Save",
    });
    if (next == null) return;
    await change(() => crmApi.updateCustomerDocument(customer.id, doc.id, { expiresAt: next ? `${next}T00:00:00.000Z` : null }), "Expiry saved");
  };
  const remove = async (doc: CrmCustomerDocument) => {
    if (await askConfirm({ title: "Delete document", description: "Delete this document? This cannot be undone.", confirmLabel: "Delete", destructive: true }))
      await change(() => crmApi.deleteCustomerDocument(customer.id, doc.id), "Document deleted");
  };
  return (
    <>
      <RelatedList
        title="Documents"
        icon="document"
        items={customer.documents ?? []}
        getKey={(doc) => doc.id}
        render={(doc) => (
          <WithActions
            items={[
              { id: "replace", label: "Replace link", onSelect: () => void replaceLink(doc) },
              { id: "expiry", label: "Set expiry date", onSelect: () => void setExpiry(doc) },
              ...(canManage ? [{ id: "delete", label: "Delete", destructive: true, onSelect: () => void remove(doc) }] : []),
            ]}
          >
            <RelatedRow
              title={
                doc.url ? (
                  <a href={doc.url} target="_blank" rel="noreferrer" className="break-words underline decoration-[#52525B] underline-offset-2 hover:decoration-current">
                    {doc.name}
                  </a>
                ) : (
                  doc.name
                )
              }
              meta={[
                doc.kind,
                doc.expiresAt ? `${doc.expiresAt.slice(0, 10) < yardTodayYmd() ? "Expired" : "Expires"} ${formatYardDate(doc.expiresAt)}` : null,
                doc.url ? null : "No file",
              ]}
            />
          </WithActions>
        )}
      />
      {dialogs}
    </>
  );
}

/** What needs someone to act, above the tabs: money overdue, holds, late tasks, expired papers. */
export function AttentionPanel({ customer, openTab }: { customer: Customer; openTab: (id: string) => void }) {
  const figures = customer.receivable?.figures;
  const today = yardTodayYmd();
  const expired = [
    { label: "Service agreement", at: customer.msaExpiry },
    { label: "Insurance certificate", at: customer.coiExpiry },
  ].filter(({ at }) => at && at.slice(0, 10) < today);
  const lines: Array<{ key: string; bad?: boolean; text: React.ReactNode }> = [
    ...(figures?.creditHold ? [{ key: "hold", bad: true, text: <button type="button" className="text-left uppercase readable:normal-case underline decoration-[#52525B] underline-offset-2" onClick={() => openTab("billing")}>On credit hold</button> }] : []),
    ...(figures && figures.overdue > 0
      ? [
          {
            key: "overdue",
            bad: true,
            text: (
              <>
                <button type="button" className="text-left uppercase readable:normal-case underline decoration-[#52525B] underline-offset-2" onClick={() => openTab("billing")}>
                  {money(figures.overdue)} overdue
                </button>
                <span className="text-[#A1A1AA]">
                  {figures.daysOverdue > 0 ? ` · ${count(figures.daysOverdue, "day")} overdue` : ""} · as supplied by the client
                </span>
              </>
            ),
          },
        ]
      : []),
    ...(customer.jobsOnHold.length
      ? [
          {
            key: "jobs",
            text: (
              <>
                {customer.jobsOnHold.length === 1 ? "Job on hold: " : "Jobs on hold: "}
                {customer.jobsOnHold.map((job, index) => (
                  <React.Fragment key={job.id}>
                    {index ? ", " : null}
                    <RecordLink href={`/operations/work-orders/${job.id}`}>{job.code}</RecordLink>
                  </React.Fragment>
                ))}
              </>
            ),
          },
        ]
      : []),
    ...(customer.overdueTasks
      ? [
          {
            key: "tasks",
            text: (
              <button type="button" className="text-left uppercase readable:normal-case underline decoration-[#52525B] underline-offset-2" onClick={() => openTab("activity")}>
                {count(customer.overdueTasks, "task")} overdue
              </button>
            ),
          },
        ]
      : []),
    ...expired.map(({ label, at }) => ({
      key: label,
      text: (
        <RecordLink href={`/crm/accounts/${customer.id}/edit`}>
          {label} expired {formatYardDate(at)}
        </RecordLink>
      ),
    })),
  ];
  if (!lines.length) return null;
  return (
    <RecordPanel title="Needs attention">
      <ul className="space-y-2 font-sans text-[13px] uppercase readable:normal-case leading-5 text-[#E4E4E7]">
        {lines.map((line) => (
          <li key={line.key} className="flex gap-2">
            <span aria-hidden className={line.bad ? "text-[#FF6467]" : "text-[#FFB900]"}>
              !
            </span>
            <span className="min-w-0 break-words">{line.text}</span>
          </li>
        ))}
      </ul>
    </RecordPanel>
  );
}
