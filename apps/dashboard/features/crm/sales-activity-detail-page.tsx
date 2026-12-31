"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardBadge, DashboardTextAreaField, DashboardToolbarButton, nameCase, personCase, plainText, sentenceCase, type DashboardMenuItem } from "@dark-horse-safety/ui";
import { ApiError } from "@dark-horse-safety/api-client";
import { crmApi, type CrmActivityLine, type CrmQuoteJob, type CrmSalesActivityOverview, type CrmTask } from "@/lib/crm-api";
import { activityKind, activityPurpose, activityResult } from "@/lib/sales-activity-words";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { listBackHref } from "@/lib/use-url-search";
import { formatYardDate, formatYardDateTime, formatYardTime, yardDateTimeToIso, yardTodayYmd, yardYmd } from "@/lib/yard-time";
import { useSetHeaderActions, useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { sessionDisplayName, useSession } from "@/features/app-shell/session-context";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { EmailLink, PhoneLink } from "@/features/records/contact-links";
import {
  EmptyLine,
  Facts,
  RecordEmpty,
  RecordHeader,
  RecordLink,
  RecordMenu,
  RecordPanel,
  RecordRows,
  RelatedList,
  RelatedRow,
  money,
} from "@/features/records/record-parts";
import { RecordTabs, useRecordTab } from "@/features/records/record-tabs";
import { CreateTaskModal, TaskCreatedSuccessModal, type CreateTaskFormPayload } from "./create-task-modals";
import { balanceText } from "./customer-tabs";
import { ExpenseForm } from "@/features/operations/expense-form";
import { RecordSkeleton } from "@/features/loading/skeletons";
import { QuoteStatusBadge, count, plainSubject } from "./quote-parts";
import { TaskDetailsDrawer } from "./task-details-drawer";

type Activity = CrmSalesActivityOverview;

const MUTED = "text-[13px] leading-5 text-[#A1A1AA]";
const jobHref = (id: string) => `/operations/work-orders/${id}`;
const customerHref = (id: string, tab?: string) => `/crm/accounts/${id}${tab ? `?tab=${tab}` : ""}`;

/** What a rep typed for "nothing": "NA", ".", "none". */
const typed = (value?: string | null) => {
  const text = value?.trim().replace(/^'/, "");
  return text && !/^(n\/?a|none|[^a-z0-9]*)$/i.test(text) ? text : null;
};

/** The company as the page calls it: the linked customer, else the name the rep typed. */
const companyOf = (a: Activity) => a.customer?.name ?? typed(a.sourceCustomer);
const contactOf = (a: Activity) => a.contact?.fullName ?? typed(a.sourceContact);
const repOf = (a: Activity) => (a.rep ? [a.rep.firstName, a.rep.lastName].filter(Boolean).join(" ") || a.rep.email : a.repName) || null;

const toBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? "").split(",").pop() ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

/** Another activity opens clean, on its own address. */
export function SalesActivityDetailPage({ activityId }: { activityId: string }) {
  return <ActivityPage key={activityId} activityId={activityId} />;
}

function ActivityPage({ activityId }: { activityId: string }) {
  const router = useRouter();
  const [tab, setTab] = useRecordTab();
  const [activity, setActivity] = React.useState<Activity | null>(null);
  const [error, setError] = React.useState<{ message: string; missing: boolean } | null>(null);
  const [version, setVersion] = React.useState(0);
  const [dialog, setDialog] = React.useState<"task" | "expense" | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [createdTask, setCreatedTask] = React.useState<CrmTask | null>(null);
  const [openTask, setOpenTask] = React.useState<string | null>(null);
  const [reps, setReps] = React.useState<{ value: string; label: string }[]>([]);

  const company = activity ? companyOf(activity) : null;
  useSetHeaderBreadcrumb(activity ? `CRM / Sales / ${company ? nameCase(company) : activityKind(activity)}` : "CRM / Sales / Sales activity");
  useSetHeaderActions(null, [activityId]);

  const reload = () => {
    setError(null);
    setVersion((v) => v + 1);
  };

  // A reload keeps the page (and the open tab) on screen until the new data is in.
  React.useEffect(() => {
    let live = true;
    crmApi
      .getSalesActivityOverview(activityId)
      .then((res) => live && setActivity(res.data))
      .catch((err: unknown) => {
        if (!live) return;
        toastApiError(err);
        setError({ message: err instanceof Error ? err.message : "Couldn't load this activity", missing: err instanceof ApiError && err.status === 404 });
      });
    return () => {
      live = false;
    };
  }, [activityId, version]);

  if (!activity) {
    return (
      <OpsDetailStateGate
        loading={!error}
        skeleton={<RecordSkeleton what="the activity" facts={8} tabs={5} />}
        error={error?.message}
        errorTitle={error?.missing ? "Activity not found" : undefined}
        backHref={error?.missing ? listBackHref("/crm/sales") : undefined}
        onRetry={error?.missing ? undefined : reload}
      >
        {null}
      </OpsDetailStateGate>
    );
  }

  const { account, companyActivities, sameDay, callLog } = activity;
  const kind = activityKind(activity);
  const contact = contactOf(activity);
  const rep = repOf(activity);
  const result = activityResult(activity.outcome, callLog?.potentialOf5);
  const purpose = activityPurpose(activity.subject);
  const tasks = activity.tasks ?? [];
  const expenses = activity.expenses ?? [];
  // Only a real link is stored on what is made here, never the probable customer.
  const customerId = activity.customer?.id;
  const time = formatYardTime(activity.activityAt);
  const after = activity.after.quotes.length + activity.after.jobs.total;
  const title = company ? nameCase(company) : contact ? personCase(contact) : kind;

  const openTaskDialog = () => {
    setDialog("task");
    if (!reps.length) {
      crmApi.lookupReps().then(
        (res) => setReps(res.data.map((r) => ({ value: r.id, label: [r.firstName, r.lastName].filter(Boolean).join(" ") || r.email || r.id }))),
        toastApiError,
      );
    }
  };
  const createTask = async (payload: CreateTaskFormPayload) => {
    setBusy(true);
    try {
      let file: { url: string; fileName: string } | undefined;
      if (payload.file) {
        if (payload.file.size > 10 * 1024 * 1024) throw new Error("File must be 10MB or smaller");
        const contentBase64 = await toBase64(payload.file);
        file = (await crmApi.uploadFile({ folder: "tasks", fileName: payload.file.name, mimeType: payload.file.type || undefined, contentBase64 })).data;
      }
      const { data } = await crmApi.createTask({
        taskType: payload.taskType,
        title: payload.notes.trim() || payload.taskType,
        priority: payload.priority,
        dueAt: yardDateTimeToIso(`${payload.dueDate}T${payload.dueTime || "10:00"}`),
        reminder: payload.reminder,
        notes: payload.notes,
        relatedLabel: payload.relatedTo,
        attachmentUrl: file?.url,
        attachmentFileName: file?.fileName,
        salesActivityId: activityId,
        customerId,
        quoteId: activity.linkedQuote?.id,
        assigneeId: payload.assignedTo || activity.rep?.id,
      });
      setDialog(null);
      setCreatedTask(data);
      reload();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  };

  const go = (id: string, label: string, href: string): DashboardMenuItem => ({ id, label, onSelect: () => router.push(href) });
  const menu: DashboardMenuItem[] = [
    // The client's own log stays as the rep wrote it.
    ...(callLog || activity.automatic ? [] : [go("edit", "Edit activity", `/crm/sales/${activityId}/edit`)]),
    go("log", customerId ? "Log another activity with them" : "Log another activity", `/crm/sales/new${customerId ? `?customerId=${customerId}` : ""}`),
    go("quote", "New quote", customerId && company ? `/crm/quotes/new?customer=${encodeURIComponent(company)}&customerId=${customerId}` : "/crm/quotes/new"),
    ...(customerId ? [{ id: "expense", label: "Log expense", onSelect: () => setDialog("expense") }] : []),
    { id: "print", label: "Print this page", onSelect: () => window.print() },
  ];

  const noCustomer = company ? `${nameCase(company)} is not in the customer list` : "No company was named";

  return (
    <OpsDetailStateGate>
      <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
        <RecordHeader
          title={title}
          code={`${kind} · ${activity.activityCode}`}
          // Every activity in the client's logs is a finished one: "Complete" says nothing there.
          status={activity.status === "COMPLETE" ? undefined : { label: sentenceCase(activity.status.replace(/_/g, " ")), variant: "warning" }}
          statusNote={<CustomerNote activity={activity} />}
          clientRecord={callLog ? "From the client's call log: it stays as the rep wrote it" : false}
          facts={[
            {
              label: "Date",
              value: (
                <>
                  {formatYardDate(activity.activityAt)}
                  {time ? <span className={`block ${MUTED}`}>{time}</span> : null}
                </>
              ),
            },
            { label: "Rep", value: rep ? personCase(rep) : null },
            { label: "Contact", value: contact ? personCase(contact) : null },
            { label: "Purpose", value: purpose },
            { label: result?.label ?? "Outcome", value: result?.value },
            { label: "Next step", value: activity.nextAction?.trim() && activity.nextAction.trim().toUpperCase() !== "OTHER" ? sentenceCase(activity.nextAction.trim()) : null },
            { label: "Follow up on", value: activity.followUpAt ? formatYardDate(activity.followUpAt) : null },
            { label: "Duration", value: activity.duration },
          ]}
          actions={
            <>
              <RecordMenu items={menu} />
              <DashboardToolbarButton variant="primary" onClick={openTaskDialog}>
                Create task
              </DashboardToolbarButton>
            </>
          }
        />

        <RecordTabs
          label={`Sales activity with ${title}`}
          value={tab}
          onChange={setTab}
          tabs={[
            { id: "overview", label: "Overview", render: () => <OverviewTab activity={activity} openTab={setTab} onSaved={reload} /> },
            {
              id: "company",
              label: "Same company",
              count: companyActivities.length,
              empty: !companyActivities.length && {
                icon: "activity",
                title: company ? `Nothing else logged with ${nameCase(company)}` : "No company to look for",
                why: company ? "This is the only call, visit or message on file with this company." : "The rep did not name a company on this one.",
              },
              render: () => (
                <RecordPanel title={`Other activity with ${nameCase(company ?? "")} · ${companyActivities.length}`} icon="activity">
                  <CompanyLines activity={activity} />
                </RecordPanel>
              ),
            },
            {
              id: "after",
              label: "Quotes & jobs after",
              count: after,
              empty: !after && {
                icon: "lightning",
                kind: account ? "none" : "na",
                title: account ? "No quote or job since" : noCustomer,
                why: account
                  ? `${nameCase(account.name)} has no quote and no job from ${formatYardDate(activity.activityAt)} on.`
                  : "Quotes and jobs belong to customers, so there are none to show.",
                link: account?.jobs ? { label: "Jobs before that day", href: customerHref(account.id, "jobs") } : null,
              },
              render: () => <AfterTab activity={activity} />,
            },
            {
              id: "day",
              label: "Same day",
              count: sameDay.length,
              empty: !sameDay.length && {
                icon: "activity",
                title: `Nothing else logged on ${formatYardDate(activity.activityAt)}`,
                why: rep ? `${personCase(rep)} logged no other company that day.` : "No rep is named on this activity.",
              },
              render: () => (
                <RelatedList
                  title={`Also logged by ${personCase(rep ?? "")} on ${formatYardDate(activity.activityAt)}`}
                  icon="activity"
                  first={15}
                  items={sameDay}
                  getKey={(line) => line.id}
                  render={(line) => <DayLine line={line} />}
                />
              ),
            },
            {
              id: "tasks",
              label: "Tasks & expenses",
              count: tasks.length + expenses.length,
              empty: !(tasks.length + expenses.length) && {
                icon: "clipboard",
                title: "No tasks or expenses",
                later: "Tasks made from this activity, and what it cost, show here.",
                action: { label: "Create task", onClick: openTaskDialog },
              },
              render: () => <TasksTab activity={activity} onOpen={setOpenTask} />,
            },
          ]}
        />
      </div>

      <CreateTaskModal
        open={dialog === "task"}
        onClose={() => setDialog(null)}
        busy={busy}
        defaults={{ relatedTo: [company, activity.activityCode, activity.linkedQuote?.quoteNumber].filter(Boolean).join(" · "), assignedTo: activity.rep?.id ?? "", notes: "" }}
        reps={reps}
        onCreate={createTask}
      />
      <TaskCreatedSuccessModal
        open={Boolean(createdTask)}
        onClose={() => setCreatedTask(null)}
        task={createdTask}
        onCreateAnother={() => {
          setCreatedTask(null);
          openTaskDialog();
        }}
      />
      <TaskDetailsDrawer open={Boolean(openTask)} taskId={openTask} onClose={() => setOpenTask(null)} onCompleted={reload} />
      {customerId && dialog === "expense" ? (
        <ExpenseForm
          start={{ customerId, salesActivityId: activityId }}
          onClose={() => setDialog(null)}
          onSaved={(_, again) => {
            if (!again) setDialog(null);
            reload();
          }}
        />
      ) : null}
    </OpsDetailStateGate>
  );
}

/** Under the name: the customer's page, the probable customer, or that there is none. */
function CustomerNote({ activity }: { activity: Activity }) {
  const { account, customersWithName } = activity;
  if (account?.probable) {
    return (
      <span title="No link is on file. It is the only customer with the name the rep typed.">
        Probably <RecordLink href={customerHref(account.id)}>{nameCase(account.name)}</RecordLink>
      </span>
    );
  }
  if (account) return <RecordLink href={customerHref(account.id)}>Customer page</RecordLink>;
  if (!companyOf(activity)) return null;
  return <span>{customersWithName ? `${customersWithName} customers have this name` : "Not in the customer list"}</span>;
}

function OverviewTab({ activity, openTab, onSaved }: { activity: Activity; openTab: (id: string) => void; onSaved: () => void }) {
  const { account, companyActivities, sameDay, linkedQuote: quote } = activity;
  const rep = repOf(activity);
  const linkedJobs = madeFromQuote(activity);
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(280px,1fr)]">
      <div className="min-w-0 space-y-4">
        {/* A note the app keeps for itself; only an old link or a reminder opens one. */}
        <RecordPanel title={activity.automatic ? "Written by the app, not by a rep" : "What the rep wrote"} icon="document">
          {activity.automatic && activity.subject ? <p className={`mb-2 font-sans ${MUTED}`}>{activity.subject}</p> : null}
          {activity.notes?.trim() ? (
            <p className="whitespace-pre-wrap break-words font-sans text-[15px] leading-6 text-[#E4E4E7]">{plainText(activity.notes.trim())}</p>
          ) : (
            <EmptyLine>No note was written</EmptyLine>
          )}
          {activity.callLog ? null : <AddNote activity={activity} onSaved={onSaved} />}
        </RecordPanel>
        {account || quote ? <AfterPanel activity={activity} openTab={openTab} /> : null}
        {companyActivities.length ? (
          <RecordPanel title="With this company before and after" icon="activity">
            <CompanyLines activity={activity} first={4} />
            {companyActivities.length > 4 ? (
              <DashboardToolbarButton className="mt-3" onClick={() => openTab("company")}>
                See all {companyActivities.length}
              </DashboardToolbarButton>
            ) : null}
          </RecordPanel>
        ) : null}
        {/* Nothing else is known about the company: what the rep did that day is the closest thing on file. */}
        {!account && !companyActivities.length && sameDay.length ? (
          <RecordPanel title="Also logged that day" icon="activity">
            <RecordRows items={sameDay.slice(0, 5)} getKey={(line) => line.id} render={(line) => <DayLine line={line} />} />
            {sameDay.length > 5 ? (
              <DashboardToolbarButton className="mt-3" onClick={() => openTab("day")}>
                See all {sameDay.length}{rep ? ` by ${personCase(rep)}` : ""}
              </DashboardToolbarButton>
            ) : null}
          </RecordPanel>
        ) : null}
      </div>
      <div className="min-w-0 space-y-4">
        <CustomerPanel activity={activity} />
        <ContactPanel activity={activity} />
        {quote ? (
          <RecordPanel title="Linked quote" icon="document">
            <RelatedRow
              title={<RecordLink href={`/crm/quotes/${quote.id}`}>{quote.quoteNumber}</RecordLink>}
              meta={[quote.status ? <QuoteStatusBadge key="status" status={quote.status} /> : null]}
              trailing={quote.amount ? money(Number(quote.amount)) : null}
            />
            {linkedJobs.length ? (
              <div className="mt-3 border-t-[0.5px] border-[#27272A] pt-3">
                <RecordRows items={linkedJobs} getKey={(job) => job.id} render={(job) => <JobRow job={job} made />} />
              </div>
            ) : null}
          </RecordPanel>
        ) : null}
        <LogPanel activity={activity} />
      </div>
    </div>
  );
}

function AddNote({ activity, onSaved }: { activity: Activity; onSaved: () => void }) {
  const { user } = useSession();
  const [note, setNote] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const save = async () => {
    setSaving(true);
    try {
      const line = `[${formatYardDate(new Date().toISOString())} · ${sessionDisplayName(user)}] ${note.trim()}`;
      await crmApi.updateSalesActivity(activity.id, { notes: [activity.notes?.trim(), line].filter(Boolean).join("\n\n") });
      toastSuccess("Note added");
      setNote("");
      onSaved();
    } catch (err) {
      toastApiError(err);
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="mt-4 space-y-2" data-print-hide>
      <DashboardTextAreaField label="Add a note" value={note} disabled={saving} onChange={(e) => setNote(e.target.value)} />
      {note.trim() ? (
        <DashboardToolbarButton disabled={saving} onClick={() => void save()}>
          Save note
        </DashboardToolbarButton>
      ) : null}
    </div>
  );
}

function CustomerPanel({ activity }: { activity: Activity }) {
  const { account, customersWithName } = activity;
  const company = companyOf(activity);
  if (!account) {
    return (
      <RecordPanel title="Customer" icon="chart">
        <EmptyLine>
          {!company
            ? "No company was named."
            : customersWithName
              ? `${customersWithName} customers are called ${nameCase(company)}, so it can't be told which one this is.`
              : `No customer is called ${nameCase(company)}, so there are no quotes, jobs or bills to show.`}
        </EmptyLine>
      </RecordPanel>
    );
  }
  const { receivable, lastJob } = account;
  const figures = receivable?.figures;
  return (
    <RecordPanel title={account.probable ? "Probably this customer" : "Customer"} icon="chart">
      <Facts
        items={[
          { label: "Name", value: <RecordLink href={customerHref(account.id)}>{nameCase(account.name)}</RecordLink> },
          {
            label: "Open balance",
            value: figures ? (
              <>
                {figures.balance ? balanceText(figures.balance) : "Nothing owed"}
                {figures.overdue > 0 ? <span className="block text-[13px] text-[#FFB900]">{money(figures.overdue)} overdue</span> : null}
              </>
            ) : receivable?.heldBy ? (
              <>
                On file for <RecordLink href={customerHref(receivable.heldBy.id, "billing")}>{nameCase(receivable.heldBy.name)}</RecordLink>
              </>
            ) : null,
          },
          {
            label: "Last job",
            value: lastJob ? (
              <>
                <RecordLink href={jobHref(lastJob.id)}>{lastJob.code}</RecordLink>
                <span className={`block ${MUTED}`}>{formatYardDate(lastJob.serviceDate)}</span>
              </>
            ) : (
              "No jobs yet"
            ),
          },
          { label: "Billed so far", value: account.billed ? <RecordLink href={customerHref(account.id, "billing")}>{money(account.billed)}</RecordLink> : null },
        ]}
      />
      {account.probable ? (
        <p className={`mt-3 font-sans ${MUTED}`}>The rep typed “{activity.sourceCustomer?.trim()}”. No link is on file, but it is the only customer with that name.</p>
      ) : null}
    </RecordPanel>
  );
}

function ContactPanel({ activity }: { activity: Activity }) {
  const { contact } = activity;
  const name = contactOf(activity);
  const typedEmail = typed(activity.sourceEmail);
  const typedPhone = typed(activity.sourcePhone);
  const emails = [contact?.email, typedEmail].flatMap((e) => e ?? []);
  // The newer log has one box for the phone or the email.
  const phones = [contact?.officePhone, contact?.mobile, typedPhone === typedEmail || typedPhone?.includes("@") ? null : typedPhone].flatMap((p) => p ?? []);
  if (!name && !emails.length && !phones.length) {
    return (
      <RecordPanel title="Contact" icon="activity">
        <EmptyLine>Nobody was named</EmptyLine>
      </RecordPanel>
    );
  }
  return (
    <RecordPanel title="Contact" icon="activity">
      <Facts
        items={[
          {
            label: "Name",
            value: name ? (
              <>
                <RecordLink href={contact ? `/crm/contacts/${contact.id}` : null}>{personCase(name)}</RecordLink>
                {contact?.roleTitle ? <span className={`block ${MUTED}`}>{sentenceCase(contact.roleTitle)}</span> : null}
              </>
            ) : null,
          },
          {
            label: "Phone",
            value: phones.length ? [...new Set(phones)].map((phone) => <span key={phone} className="block"><PhoneLink phone={phone} /></span>) : null,
          },
          {
            label: "Email",
            value: emails.length
              ? [...new Set(emails)].map((email) => <span key={email} className="block">{/^\S+@\S+\.\S+$/.test(email) ? <EmailLink email={email} /> : email}</span>)
              : null,
          },
        ]}
      />
      {!contact && activity.callLog ? <p className={`mt-3 font-sans ${MUTED}`}>As typed on the call log; not in the contact list.</p> : null}
    </RecordPanel>
  );
}

/** Where it was, who else was there, and the client's form it comes from. */
function LogPanel({ activity }: { activity: Activity }) {
  const { callLog: log, location } = activity;
  const people = (activity.attendees ?? []).map((person) => person.label).filter(Boolean);
  const items = [
    { label: "Place", value: location ? <RecordLink href={`/crm/locations/${location.id}`}>{nameCase(location.name)}</RecordLink> : null },
    { label: "Also there", value: people.length ? people.join(", ") : null },
    { label: "Activity form no.", value: log?.number },
    {
      label: "Filled in at",
      value: log?.gps ? (
        <a href={`https://www.google.com/maps?q=${log.gps.lat},${log.gps.lng}`} target="_blank" rel="noreferrer" className="underline decoration-[#52525B] underline-offset-2 hover:decoration-current">
          Show on a map
        </a>
      ) : null,
    },
    { label: "Note on the whole sheet", value: log?.sheetNote },
  ];
  if (!items.some(({ value }) => value)) return null;
  return (
    <RecordPanel title={log ? "From the call log" : "Details"} icon="clipboard">
      <Facts items={items} />
    </RecordPanel>
  );
}

const quotedText = (quote: Activity["after"]["quotes"][number]) => money(Number(quote.amount) || 0);
const billedText = (billed: number | null) => (billed === null ? <span className={MUTED}>Not billed</span> : money(billed));

/** The jobs made from the linked quote: they come first, and all of them are sent. */
const madeFromQuote = ({ after }: Activity) => after.jobs.first.slice(0, after.linkedJobs.length);

/** `made`: a job of the linked quote. That link is on file; for every other job only the date is known. */
function JobRow({ job, made }: { job: CrmQuoteJob; made?: boolean }) {
  return (
    <RelatedRow
      title={
        <>
          {made ? "Became job " : null}
          <RecordLink href={jobHref(job.id)}>{job.code}</RecordLink>
        </>
      }
      meta={[job.serviceDate ? formatYardDate(job.serviceDate) : "No date yet", job.jobType ? sentenceCase(job.jobType) : null, job.location ? nameCase(job.location.name) : null]}
      trailing={billedText(job.billed)}
    />
  );
}

/** The linked quote and what it became; without one, the first quote and job from that day on, by their dates only. */
function AfterPanel({ activity, openTab }: { activity: Activity; openTab: (id: string) => void }) {
  const { account, after, linkedQuote } = activity;
  const [quote] = after.quotes;
  const [job] = after.jobs.first;
  const made = after.linkedJobs.length > 0;
  const lastJobBefore = account?.lastJobBefore;
  return (
    <RecordPanel title="What came after" icon="lightning">
      <ul className="divide-y-[0.5px] divide-[#27272A] font-sans text-[14px] leading-5 text-[#E4E4E7]">
        <li className="pb-3">
          {quote ? (
            <RelatedRow
              title={<>{linkedQuote ? "Linked quote" : "First quote"}: <RecordLink href={`/crm/quotes/${quote.id}`}>{quote.quoteNumber}</RecordLink></>}
              meta={[formatYardDate(quote.createdAt), quote.subject ? plainSubject(quote.subject) : null]}
              trailing={quotedText(quote)}
            />
          ) : (
            <span className="text-[#A1A1AA]">No quote from this day on</span>
          )}
        </li>
        <li className="pt-3">
          {job && made ? (
            <JobRow job={job} made />
          ) : job ? (
            <RelatedRow
              title={<>First job: <RecordLink href={jobHref(job.id)}>{job.code}</RecordLink></>}
              meta={[formatYardDate(job.serviceDate), job.jobType ? sentenceCase(job.jobType) : null]}
              trailing={billedText(job.billed)}
            />
          ) : (
            <span className="text-[#A1A1AA]">No job from this day on</span>
          )}
        </li>
      </ul>
      {account ? <p className={`mt-3 font-sans ${MUTED}`}>
        {lastJobBefore ? (
          <>
            Already a customer: the last job before was <RecordLink href={jobHref(lastJobBefore.id)}>{lastJobBefore.code}</RecordLink> on {formatYardDate(lastJobBefore.serviceDate)}.
          </>
        ) : account.quotesBefore ? (
          `No job before this day, but ${count(account.quotesBefore, "quote")}.`
        ) : (
          "No quote or job before this day."
        )}
      </p> : null}
      {after.quotes.length + after.jobs.total > 2 ? (
        <DashboardToolbarButton className="mt-3" onClick={() => openTab("after")}>
          See {[after.quotes.length ? count(after.quotes.length, "quote") : null, after.jobs.total ? count(after.jobs.total, "job") : null].filter(Boolean).join(" and ")}
        </DashboardToolbarButton>
      ) : null}
    </RecordPanel>
  );
}

function AfterTab({ activity }: { activity: Activity }) {
  const { account, after, linkedQuote } = activity;
  const { quotes, jobs, linkedJobs } = after;
  const day = yardYmd(activity.activityAt);
  return (
    <>
      <p className={`font-sans ${MUTED}`}>
        {linkedQuote ? `The linked quote${linkedJobs.length ? ` and ${linkedJobs.length === 1 ? "the job" : "the jobs"} made from it` : ""} first${account ? `, then the customer's others from ${formatYardDate(day)} on` : ""}.` : `From ${formatYardDate(day)} on, oldest first. Nothing on file says that this activity led to them.`}
      </p>
      <RelatedList
        title="Quotes"
        icon="document"
        items={quotes}
        getKey={(quote) => quote.id}
        empty="No quote from this day on"
        render={(quote) => (
          <RelatedRow
            title={
              <span className="flex flex-wrap items-center gap-2">
                <RecordLink href={`/crm/quotes/${quote.id}`}>{quote.quoteNumber}</RecordLink>
                <QuoteStatusBadge status={quote.status} />
              </span>
            }
            meta={[quote.id === linkedQuote?.id ? "Linked to this activity" : null, formatYardDate(quote.createdAt), quote.subject ? plainSubject(quote.subject) : null]}
            trailing={quotedText(quote)}
          />
        )}
      />
      <RecordPanel title={`Jobs · ${jobs.total}`} icon="lightning">
        {jobs.first.length ? (
          <RecordRows items={jobs.first} getKey={(job) => job.id} render={(job) => <JobRow job={job} made={linkedJobs.includes(job.id)} />} />
        ) : (
          <EmptyLine>No job from this day on</EmptyLine>
        )}
        {account && jobs.total > jobs.first.length ? (
          <RecordLink href={`/operations/work-orders?customerId=${account.id}&from=${day}&to=${account.jobsAfter.until}&sort=serviceDate&dir=asc`} className="mt-3 inline-block font-sans text-[13px] text-[#D4D4D8]">
            See all {account.jobsAfter.total} from this day on in the job list
          </RecordLink>
        ) : null}
      </RecordPanel>
    </>
  );
}

const lineWords = (line: CrmActivityLine) => {
  const result = activityResult(line.outcome);
  return [activityPurpose(line.subject), result ? `${result.label} ${result.value.toLowerCase()}` : null];
};

function CompanyLines({ activity, first }: { activity: Activity; first?: number }) {
  // Newest first, so the later ones come before the earlier ones.
  const { companyActivities, activityAt } = activity;
  const later = companyActivities.filter((line) => line.activityAt > activityAt).length;
  // On the overview: the ones closest to this activity, both ways.
  const start = first ? Math.max(0, Math.min(later - Math.ceil(first / 2), companyActivities.length - first)) : 0;
  return (
    <RecordRows
      items={first ? companyActivities.slice(start, start + first) : companyActivities}
      getKey={(line) => line.id}
      render={(line) => (
        <RelatedRow
          title={
            <RecordLink href={`/crm/sales/${line.id}`}>
              {activityKind({ type: line.type, sourceChannel: line.channel })}
              {line.contact ? ` with ${personCase(line.contact)}` : ""}
            </RecordLink>
          }
          meta={[line.repName ? personCase(line.repName) : null, ...lineWords(line), line.notes?.trim()]}
          trailing={
            <>
              {formatYardDate(line.activityAt)}
              <span className={`block ${MUTED}`}>{yardYmd(line.activityAt) === yardYmd(activityAt) ? "Same day" : line.activityAt > activityAt ? "Later" : "Earlier"}</span>
            </>
          }
        />
      )}
    />
  );
}

function DayLine({ line }: { line: CrmActivityLine }) {
  const kind = activityKind({ type: line.type, sourceChannel: line.channel });
  return (
    <RelatedRow
      title={<RecordLink href={`/crm/sales/${line.id}`}>{line.company ? nameCase(line.company) : line.contact ? personCase(line.contact) : kind}</RecordLink>}
      meta={[kind, line.company && line.contact ? personCase(line.contact) : null, ...lineWords(line), line.notes?.trim()]}
      trailing={formatYardTime(line.activityAt) || null}
    />
  );
}

function TasksTab({ activity, onOpen }: { activity: Activity; onOpen: (id: string) => void }) {
  const tasks = activity.tasks ?? [];
  const expenses = activity.expenses ?? [];
  const today = yardTodayYmd();
  return (
    <>
      <RelatedList
        title="Tasks"
        icon="clipboard"
        items={tasks}
        getKey={(task) => task.id}
        render={(task) => {
          const late = task.status !== "COMPLETE" && Boolean(task.dueAt) && yardYmd(task.dueAt) < today;
          return (
            <RelatedRow
              title={
                <button type="button" onClick={() => onOpen(task.id)} className="text-left underline decoration-[#52525B] underline-offset-2 hover:decoration-current">
                  {task.title}
                </button>
              }
              meta={[task.dueAt ? `Due ${formatYardDateTime(task.dueAt)}` : null]}
              trailing={<DashboardBadge variant={late ? "error" : "neutral"}>{late ? "Overdue" : sentenceCase(task.status.replace(/_/g, " "))}</DashboardBadge>}
            />
          );
        }}
      />
      <RelatedList
        title="Expenses"
        icon="chart"
        items={expenses}
        getKey={(expense) => expense.id}
        render={(expense) => <RelatedRow title={<RecordLink href={`/operations/expenses?period=all&open=${expense.id}`}>{nameCase(expense.merchant)}</RecordLink>} meta={[formatYardDate(expense.expenseDate), expense.category ? sentenceCase(expense.category) : null]} trailing={money(Number(expense.amount))} />}
      />
    </>
  );
}
