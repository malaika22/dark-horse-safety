"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardBadge, DashboardToolbarButton, nameCase, personCase, sentenceCase } from "@dark-horse-safety/ui";
import { ApiError } from "@dark-horse-safety/api-client";
import { crmApi, type CrmContactOverview } from "@/lib/crm-api";
import { assetUrl } from "@/lib/api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { listBackHref, useUrlParams } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { useSetHeaderActions, useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { useCanManage } from "@/features/app-shell/managers-only";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { EmailLink, PhoneLink } from "@/features/records/contact-links";
import { AccountHistory } from "@/features/records/history-timeline";
import { RecordList, RecordSelect } from "@/features/records/record-list";
import { EmptyLine, Facts, RecordEmpty, RecordHeader, RecordLink, RecordMedia, RecordMenu, RecordMissing, RecordNeighbors, RecordPanel, RecordRows, RelatedRow, money } from "@/features/records/record-parts";
import { RecordTabs, useRecordTab } from "@/features/records/record-tabs";
import { RecordSkeleton } from "@/features/loading/skeletons";
import { ActivityRow, JobRow, JobsTab, TextButton, WithActions, count, pageOf } from "./customer-tabs";
import { QuoteRow } from "./customer-quotes";
import { NotesPanel } from "./notes-panel";
import { useCrmDialogs } from "./use-crm-dialogs";

type Contact = CrmContactOverview;
type Customer = { id: string; name: string; role?: string | null };

// The handoff loaders stamp where a contact came from as its first note; it is a source, not something a rep wrote.
const LOADER_SOURCE = /^(from (?:work order contact|client contact list|sales call contact email))\s*(?:\n+|$)/i;
function splitLoaderSource(notes?: string | null) {
  const text = notes?.trim() ?? "";
  const match = LOADER_SOURCE.exec(text);
  return match ? { source: sentenceCase(match[1]!.toUpperCase()), notes: text.slice(match[0].length).trim() } : { source: null, notes: text };
}

const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();

/** Every customer of the contact, its main one first. */
function customersOf(contact: Contact): Customer[] {
  const links = (contact.customers ?? []).flatMap((link) => (link.customer ? [{ id: link.customer.id, name: link.customer.name, role: link.roleAtCustomer }] : []));
  const main = contact.primaryCustomer;
  return [...(main ? [links.find((link) => link.id === main.id) ?? { id: main.id, name: main.name }] : []), ...links.filter((link) => link.id !== main?.id)];
}

/** Previous / Next opens another contact in the same place: a new key starts it clean, on its own address. */
export function ContactDetailPage({ contactId }: { contactId: string }) {
  return <ContactPage key={contactId} contactId={contactId} />;
}

function ContactPage({ contactId }: { contactId: string }) {
  const router = useRouter();
  const canManage = useCanManage();
  const [tab, setTab] = useRecordTab();
  const { askConfirm, dialogs } = useCrmDialogs();
  const [contact, setContact] = React.useState<Contact | null>(null);
  const [error, setError] = React.useState<{ message: string; missing: boolean } | null>(null);
  const [version, setVersion] = React.useState(0);

  useSetHeaderBreadcrumb(contact ? `Accounts / Contacts / ${contact.fullName}` : "Accounts / Contacts / Detail");
  useSetHeaderActions(null, [contactId]);

  const reload = () => {
    setError(null);
    setVersion((v) => v + 1);
  };

  // A reload keeps the page (and the open tab) on screen until the new data is in.
  React.useEffect(() => {
    let live = true;
    crmApi
      .getContactOverview(contactId)
      .then((res) => live && setContact(res.data))
      .catch((err: unknown) => {
        if (!live) return;
        toastApiError(err);
        setError({ message: err instanceof Error ? err.message : "Failed to load this contact", missing: err instanceof ApiError && err.status === 404 });
      });
    return () => {
      live = false;
    };
  }, [contactId, version]);

  if (!contact) {
    return (
      <OpsDetailStateGate
        loading={!error}
        skeleton={<RecordSkeleton what="the contact" media facts={6} tabs={5} />}
        error={error?.message}
        errorTitle={error?.missing ? "Contact not found" : undefined}
        backHref={error?.missing ? listBackHref("/crm/contacts") : undefined}
        onRetry={error?.missing ? undefined : reload}
      >
        {null}
      </OpsDetailStateGate>
    );
  }

  const { counts, neighbors, lastJob } = contact;
  const archived = contact.status === "ARCHIVED";
  const customers = customersOf(contact);
  const main = customers[0];
  const phone = contact.mobile || contact.officePhone;

  const change = async (action: () => Promise<unknown>, done: string) => {
    try {
      await action();
      toastSuccess(done);
      reload();
    } catch (err) {
      toastApiError(err);
    }
  };
  const setMain = (customer: Customer) => void change(() => crmApi.setContactPrimary(contactId, customer.id), `Main contact of ${nameCase(customer.name)}`);
  const unlink = async (customer: Customer) => {
    const ok = await askConfirm({
      title: "Remove from this customer",
      description: `Take ${personCase(contact.fullName)} off ${nameCase(customer.name)}? The contact stays in Contacts.`,
      confirmLabel: "Remove",
      destructive: true,
    });
    if (ok) await change(() => crmApi.unlinkContact(contactId, customer.id), "Contact removed from this customer");
  };
  const archive = async () => {
    const ok = await askConfirm({ title: "Archive contact", description: "Archive this contact? It leaves every list in the app.", confirmLabel: "Archive", destructive: true });
    if (!ok) return;
    try {
      await crmApi.archiveContact(contactId);
      toastSuccess("Contact archived");
      router.push(listBackHref("/crm/contacts"));
    } catch (err) {
      toastApiError(err);
    }
  };
  const copyEmail = () =>
    void navigator.clipboard.writeText(contact.email ?? "").then(
      () => toastSuccess("Email address copied"),
      () => toastApiError(new Error("The email address could not be copied")),
    );

  const mainId = main ? `&customerId=${main.id}` : "";
  const activityHref = `/crm/sales/new?contactId=${contactId}${mainId}`;
  const quoteHref = `/crm/quotes/new?contactId=${contactId}${mainId}`;
  const menu = [
    { id: "edit", label: "Edit contact", onSelect: () => router.push(`/crm/contacts/${contactId}/edit`) },
    { id: "quote", label: "New quote", onSelect: () => router.push(quoteHref) },
    ...(phone ? [{ id: "call", label: "Call", onSelect: () => window.location.assign(`tel:${phone}`) }] : []),
    ...(contact.email
      ? [
          { id: "email", label: "Email", onSelect: () => window.location.assign(`mailto:${contact.email}`) },
          { id: "copy", label: "Copy email address", onSelect: copyEmail },
        ]
      : []),
    ...(canManage && !archived && !contact.imported ? [{ id: "archive", label: "Archive contact", destructive: true, onSelect: () => void archive() }] : []),
  ];
  const customerMenu = (customer: Customer) => [
    ...(archived || (contact.isPrimary && customer.id === main?.id) ? [] : [{ id: "main", label: "Set as main contact", onSelect: () => setMain(customer) }]),
    { id: "log", label: "Log activity", onSelect: () => router.push(`/crm/sales/new?contactId=${contactId}&customerId=${customer.id}`) },
    ...(canManage ? [{ id: "unlink", label: "Remove from this customer", destructive: true, onSelect: () => void unlink(customer) }] : []),
  ];
  const saveNote = async (entry: string) => {
    await crmApi.updateContact(contactId, { notes: [contact.notes?.trim(), entry].filter(Boolean).join("\n\n") });
    reload();
  };
  const openNeighbor = (id: string | null) => (id ? () => router.push(`/crm/contacts/${id}${tab ? `?tab=${encodeURIComponent(tab)}` : ""}`) : null);

  return (
    <OpsDetailStateGate>
      <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
        <RecordHeader
          title={personCase(contact.fullName)}
          code={`Contact · ${contact.code}`}
          media={
            <RecordMedia>
              {/* eslint-disable-next-line @next/next/no-img-element -- an upload of any size or host */}
              {contact.photoUrl ? <img src={assetUrl(contact.photoUrl)} alt="" className="h-full w-full object-cover" /> : initials(contact.fullName)}
            </RecordMedia>
          }
          neighbors={
            <RecordNeighbors
              what="contact"
              position={archived ? undefined : neighbors.position}
              total={neighbors.total}
              onPrevious={openNeighbor(neighbors.prevId)}
              onNext={openNeighbor(neighbors.nextId)}
            />
          }
          status={archived ? { label: "Archived", variant: "neutral" } : contact.isPrimary ? { label: "Main contact", variant: "success" } : undefined}
          statusNote={contact.doNotContact ? <DashboardBadge variant="warning">Do not contact</DashboardBadge> : null}
          clientRecord={contact.imported ? "From the client's records; its details can be edited" : false}
          facts={[
            { label: "Customer", value: main ? <RecordLink href={`/crm/accounts/${main.id}`}>{nameCase(main.name)}</RecordLink> : "No customer" },
            { label: "Mobile", value: contact.mobile ? <PhoneLink phone={contact.mobile} /> : null },
            { label: "Office phone", value: contact.officePhone && contact.officePhone !== contact.mobile ? <PhoneLink phone={contact.officePhone} /> : null },
            { label: "Phone", value: phone ? null : "No phone number" },
            { label: "Email", value: contact.email ? <EmailLink email={contact.email} /> : "No email address" },
            {
              label: "Last job",
              value: lastJob ? (
                <>
                  <RecordLink href={`/operations/work-orders/${lastJob.id}`}>{lastJob.code}</RecordLink>
                  <span className="block text-[13px] text-[#A1A1AA]">{formatYardDate(lastJob.serviceDate)}</span>
                </>
              ) : null,
            },
          ]}
          actions={
            <>
              <RecordMenu items={menu} />
              {archived ? null : (
                <DashboardToolbarButton variant="primary" onClick={() => router.push(activityHref)}>
                  Log activity
                </DashboardToolbarButton>
              )}
            </>
          }
        />

        {archived ? <EmptyLine>Archived: this contact is off the active lists</EmptyLine> : null}
        <RecordTabs
          label={`Contact ${contact.fullName}`}
          value={tab}
          onChange={setTab}
          tabs={[
            {
              id: "overview",
              label: "Overview",
              render: () => <Overview contact={contact} customers={customers} menu={customerMenu} openTab={setTab} onNote={saveNote} />,
            },
            {
              id: "work-orders",
              label: "Work orders",
              count: counts.jobs,
              empty: !counts.jobs && {
                icon: "lightning",
                title: "No work orders for this contact",
                why: main ? "No work order of the contact's customers names this person." : "This contact has no customer yet.",
                later: "Work orders that name this person show here, newest first.",
                link: main && { label: `Work orders of ${nameCase(main.name)}`, href: `/crm/accounts/${main.id}?tab=jobs` },
              },
              render: () => <WorkOrdersTab contact={contact} />,
            },
            {
              id: "quotes",
              label: "Quotes",
              count: counts.quotes,
              empty: !counts.quotes && {
                title: "No quotes for this contact",
                why: main ? "No quote of the contact's customers names this person." : "This contact has no customer yet.",
                later: "Quotes made for this person show here with their amount and the job they became.",
                action: !archived && { label: "New quote", href: quoteHref },
                link: main && { label: `Quotes of ${nameCase(main.name)}`, href: `/crm/accounts/${main.id}?tab=quotes` },
              },
              render: () => <QuotesTab contact={contact} />,
            },
            {
              id: "activity",
              label: "Activity",
              count: counts.activities,
              empty: !counts.activities && {
                icon: "activity",
                title: "No activity with this contact",
                why: contact.imported ? "None of the client's call logs is linked to this person." : null,
                later: "Calls, visits and emails with this person show here.",
                action: !archived && { label: "Log activity", href: activityHref },
              },
              render: () => <ActivityTab contactId={contactId} />,
            },
            { id: "history", label: "History", count: counts.history, render: () => <AccountHistory type="CONTACT" id={contactId} count={counts.history} /> },
          ]}
        />
      </div>
      {dialogs}
    </OpsDetailStateGate>
  );
}

function Overview({
  contact,
  customers,
  menu,
  openTab,
  onNote,
}: {
  contact: Contact;
  customers: Customer[];
  menu: (customer: Customer) => React.ComponentProps<typeof WithActions>["items"];
  openTab: (id: string) => void;
  onNote: (entry: string) => Promise<unknown>;
}) {
  const { counts, billed, nextJob, nextFollowUp, linkedIn, assignedRep: rep } = contact;
  const { source, notes } = splitLoaderSource(contact.notes);
  return (
    <>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <div className="min-w-0 space-y-4">
          <RecordPanel title="Customers" icon="clipboard" trailing={<RecordLink href={`/crm/contacts/${contact.id}/edit`} className="font-sans text-[13px] text-[#A1A1AA]">Add customer</RecordLink>}>
            {customers.length ? (
              <RecordRows
                items={customers}
                getKey={(customer) => customer.id}
                render={(customer) => (
                  <WithActions items={menu(customer)}>
                    <RelatedRow
                      title={
                        <span className="flex flex-wrap items-center gap-2">
                          <RecordLink href={`/crm/accounts/${customer.id}`}>{nameCase(customer.name)}</RecordLink>
                          {contact.isPrimary && customer.id === contact.primaryCustomerId ? <DashboardBadge>Main contact</DashboardBadge> : null}
                        </span>
                      }
                      meta={[customer.role ? sentenceCase(customer.role) : null]}
                    />
                  </WithActions>
                )}
              />
            ) : (
              <EmptyLine>No customer yet</EmptyLine>
            )}
          </RecordPanel>
          <RecordPanel title="Details" icon="document">
            <Facts
              items={[
                { label: "Job title", value: contact.roleTitle ? sentenceCase(contact.roleTitle) : null },
                { label: "Area", value: contact.locationLabel ? nameCase(contact.locationLabel) : null },
                { label: "Best way to reach", value: contact.preferredMethod ? sentenceCase(contact.preferredMethod) : null },
                { label: "Time zone", value: contact.timeZone },
                { label: "Our rep", value: rep ? personCase([rep.firstName, rep.lastName].filter(Boolean).join(" ")) || rep.email : null },
                { label: "Last activity", value: contact.lastActivityAt ? formatYardDate(contact.lastActivityAt) : null },
                { label: "Next follow-up", value: nextFollowUp ? <RecordLink href={`/crm/sales/${nextFollowUp.id}`}>{formatYardDate(nextFollowUp.followUpAt)}</RecordLink> : null },
                {
                  label: "Next job",
                  value: nextJob ? (
                    <>
                      <RecordLink href={`/operations/work-orders/${nextJob.id}`}>{nextJob.code}</RecordLink>, {formatYardDate(nextJob.serviceDate)}
                    </>
                  ) : null,
                },
                { label: "Billed", value: billed.jobs ? `${money(billed.total)} on ${count(billed.jobs, "job")}` : null },
                { label: "Quoted", value: counts.quotes ? `${money(contact.quoted)} on ${count(counts.quotes, "quote")}` : null },
                {
                  label: "LinkedIn",
                  value: linkedIn ? (
                    <a href={/^https?:\/\//i.test(linkedIn) ? linkedIn : `https://${linkedIn}`} target="_blank" rel="noreferrer" className="break-all underline decoration-[#52525B] underline-offset-2">
                      {linkedIn}
                    </a>
                  ) : null,
                },
                { label: "How we met", value: contact.howWeMet },
                { label: "Where it came from", value: source },
                { label: "Added", value: contact.imported ? null : formatYardDate(contact.createdAt) },
              ]}
            />
          </RecordPanel>
          <NotesPanel title="Notes" notes={notes} empty="No notes yet" onSave={onNote} />
        </div>
        <div className="min-w-0 space-y-4">
          {counts.jobs ? (
            <RecordPanel title="Latest work orders" icon="lightning">
              <RecordRows items={contact.latestJobs} getKey={(job) => job.id} render={(job) => <JobRow job={job} />} />
              {counts.jobs > contact.latestJobs.length ? (
                <div className="mt-3">
                  <TextButton onClick={() => openTab("work-orders")}>See {count(counts.jobs, "work order")}</TextButton>
                </div>
              ) : null}
            </RecordPanel>
          ) : null}
          {counts.activities ? (
            <RecordPanel title="Latest activity" icon="activity">
              <RecordRows items={contact.latestActivities} getKey={(activity) => activity.id} render={(activity) => <ActivityRow activity={activity} at="contact" />} />
              {counts.activities > contact.latestActivities.length ? (
                <div className="mt-3">
                  <TextButton onClick={() => openTab("activity")}>See {count(counts.activities, "activity", "activities")}</TextButton>
                </div>
              ) : null}
            </RecordPanel>
          ) : null}
          {counts.jobs || counts.activities ? null : (
            <RecordEmpty icon="activity" title="Nothing with this contact yet" why="No work order and no sales activity names this person." later="The latest of both show here." />
          )}
        </div>
      </div>
      <RecordMissing
        items={[
          !counts.jobs && { text: "No work orders", tab: "work-orders" },
          !counts.quotes && { text: "No quotes", tab: "quotes" },
          !counts.activities && { text: "No activity", tab: "activity" },
        ]}
        openTab={openTab}
      />
    </>
  );
}

const note = "font-sans text-[13px] leading-5 text-[#A1A1AA]";

function WorkOrdersTab({ contact }: { contact: Contact }) {
  const { billed } = contact;
  return (
    <>
      <p className={note}>
        {billed.jobs ? `${money(billed.total)} billed on ${count(billed.jobs, "job")}.` : "Nothing billed on these work orders."}
        {contact.imported ? " Matched by the name on the job form." : null}
      </p>
      <JobsTab of={{ contactId: contact.id }} />
    </>
  );
}

const QUOTE_URL = { quotePage: "1" };
function QuotesTab({ contact }: { contact: Contact }) {
  const [url, setUrl] = useUrlParams(QUOTE_URL);
  return (
    <>
      <p className={note}>
        {money(contact.quoted)} quoted.{contact.imported ? " Matched by the name on the quote form." : null}
      </p>
      <RecordList
        title="Quotes"
        icon="document"
        what="quotes"
        listKey={contact.id}
        load={(paging) => crmApi.listQuotes({ contactId: contact.id, sort: "createdAt", direction: "desc", ...paging })}
        page={pageOf(url.quotePage)}
        onPage={(page) => setUrl({ quotePage: String(page) })}
        getKey={(quote) => quote.id}
        render={(quote) => <QuoteRow quote={quote} />}
        empty="No quotes"
      />
    </>
  );
}

const ACTIVITY_URL = { activityPage: "1", activityType: "" };
const TYPES = ["CALL", "EMAIL", "VISIT", "MEETING", "OTHER"];
function ActivityTab({ contactId }: { contactId: string }) {
  const [url, setUrl] = useUrlParams(ACTIVITY_URL);
  const type = TYPES.includes(url.activityType) ? url.activityType : "";
  return (
    <RecordList
      title="Activity"
      icon="activity"
      what="activity"
      listKey={`${contactId}|${type}`}
      load={(paging) => crmApi.listSalesActivities({ contactId, type: type || undefined, sort: "activityAt", direction: "desc", ...paging })}
      page={pageOf(url.activityPage)}
      onPage={(page) => setUrl({ activityPage: String(page) })}
      getKey={(activity) => activity.id}
      render={(activity) => <ActivityRow activity={activity} at="contact" notes />}
      empty="No activity"
      filtered={Boolean(type)}
      onClear={() => setUrl(ACTIVITY_URL)}
    >
      <RecordSelect
        label="Type"
        value={type}
        onChange={(activityType) => setUrl({ activityType, activityPage: "1" })}
        options={[{ value: "", label: "All types" }, ...TYPES.map((value) => ({ value, label: sentenceCase(value) }))]}
      />
    </RecordList>
  );
}
