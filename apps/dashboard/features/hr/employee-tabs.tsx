"use client";

import * as React from "react";
import { DashboardPagination, DashboardPanel, DashboardToolbarButton, nameCase, personCase, sentenceCase } from "@dark-horse-safety/ui";
import { hrApi, type HrEmployeeDetail, type HrEmployeeJob, type HrEmployeeTicket } from "@/lib/hr-api";
import { HistoryTimeline } from "@/features/records/history-timeline";
import { EmptyLine, Facts, RecordEmpty, RecordLink, RecordMissing, RecordPanel, RelatedList, RelatedRow, money } from "@/features/records/record-parts";
import { SentFromPhone } from "@/features/operations/tech-messages-parts";
import { TicketLines } from "@/features/records/ticket-lines";
import { jobStatusBadge } from "@/lib/job-label";
import { useUrlSearch } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";

const words = (value: string) => value.replace(/_/g, " ").toLowerCase();
const hours = (n: number) => `${Math.round(n * 100) / 100} h`;
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
/** Values typed on the client's forms: a date when it is one, else the text itself. */
const dateOr = (value: string | null, none: string) => (value ? (Number.isNaN(Date.parse(value)) ? value : formatYardDate(value)) : none);
const dayRange = (start: string, end: string | null) => (end && end !== start ? `${formatYardDate(start)} – ${formatYardDate(end)}` : formatYardDate(start));

/** Reads one tab's data when it is opened. A failure stays inside the tab, and the last page stays up while the next one loads. */
export function Loaded<T>({ load, what, children }: { /** Memoised: a new function reads again. */ load: () => Promise<{ data: T }>; what: string; children: (data: T) => React.ReactNode }) {
  const [state, setState] = React.useState<{ data?: T; error?: string }>({});
  const [version, setVersion] = React.useState(0);
  React.useEffect(() => {
    let live = true;
    load()
      .then((res) => live && setState({ data: res.data }))
      .catch((err: unknown) => live && setState({ error: err instanceof Error ? err.message : "Try again in a moment" }));
    return () => {
      live = false;
    };
  }, [load, version]);
  if (state.error !== undefined) {
    return (
      <RecordEmpty kind="failed" title={`${what} could not be loaded`} why={state.error} action={{ label: "Try again", onClick: () => setVersion((v) => v + 1) }} />
    );
  }
  if (state.data === undefined) {
    return (
      <DashboardPanel className="p-4" role="status">
        <EmptyLine>Loading {what.toLowerCase()}…</EmptyLine>
      </DashboardPanel>
    );
  }
  return children(state.data);
}

/** A list's page, kept in the address (?jobs=3) so Back from a record returns to it. */
function usePage(key: string) {
  const [value, setValue] = useUrlSearch(key);
  return [Math.max(1, Math.floor(Number(value)) || 1), (page: number) => setValue(page > 1 ? String(page) : "")] as const;
}

function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (page: number) => void }) {
  return total > pageSize || page > 1 ? <DashboardPagination page={page} pageSize={pageSize} total={total} onPageChange={onPage} /> : null;
}

function JobRow({ job }: { job: HrEmployeeJob }) {
  return (
    <RelatedRow
      title={<RecordLink href={`/operations/work-orders/${job.id}`}>{job.code}</RecordLink>}
      meta={[
        job.date ? dayRange(job.date, job.endDate) : "No date yet",
        <RecordLink key="customer" href={`/crm/accounts/${job.customer.id}`}>
          {nameCase(job.customer.name)}
        </RecordLink>,
        job.location ? (
          <RecordLink key="site" href={`/crm/locations/${job.location.id}`}>
            {nameCase(job.location.name)}
          </RecordLink>
        ) : (
          job.siteText && nameCase(job.siteText)
        ),
        job.jobType && sentenceCase(job.jobType),
        // A plain "Complete" is not said on every row; anything else is, in the words of the job's own page.
        !job.jobLabel && (job.shownStatus ?? job.status) === "COMPLETE" ? null : jobStatusBadge(job).label,
      ]}
      trailing={job.hours == null ? null : `${hours(job.hours)} worked`}
    />
  );
}

function JobList({ jobs }: { jobs: HrEmployeeJob[] }) {
  return (
    <ul className="divide-y-[0.5px] divide-[#27272A] font-sans text-[13px] uppercase readable:normal-case leading-5 text-[#E4E4E7]">
      {jobs.map((job) => (
        <li key={job.id} className="py-2.5 first:pt-0 last:pb-0">
          <JobRow job={job} />
        </li>
      ))}
    </ul>
  );
}

export function OverviewTab({ person, openTab }: { person: HrEmployeeDetail; openTab: (id: string) => void }) {
  const { counts } = person;
  const loadJobs = React.useCallback(() => hrApi.employeeJobs(person.id, 1, 5), [person.id]);
  const loadExpenses = React.useCallback(async () => ({ data: await hrApi.employeeExpenses(person.id) }), [person.id]);
  const outside = person.code.startsWith("EXT-");
  const missing = [
    !outside && !counts.jobs && { text: "No jobs", tab: "work" },
    !outside && !counts.tickets && { text: "No tickets", tab: "tickets" },
    !counts.training && { text: "No training on file", tab: "training" },
    !counts.forms && { text: "No submitted forms", tab: "forms" },
    !outside && !counts.equipment && { text: "No truck or equipment", tab: "equipment" },
  ];
  const about = [
    { label: "Email", value: person.email ? <span className="normal-case">{person.email}</span> : null },
    { label: "Job title", value: person.jobTitle && person.jobTitle.toUpperCase() !== person.roleTitle ? person.jobTitle : null },
    { label: "Crew", value: person.crew ? sentenceCase(person.crew) : null },
    { label: "First paycheck", value: dateOr(person.payrollProfile?.firstPaycheck ?? null, "") },
    { label: "Last paycheck", value: dateOr(person.payrollProfile?.lastPaycheck ?? null, "") },
    { label: "Last day", value: person.lastDay ? formatYardDate(person.lastDay) : null },
    { label: "Also written as", value: person.otherNames.join(", ") },
  ];
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
      <div className="min-w-0 space-y-4">
        {about.some(({ value }) => value) ? (
          <RecordPanel title="About" icon="lightning">
            <Facts items={about} />
          </RecordPanel>
        ) : null}
        <RecordMissing items={missing} openTab={openTab} />
        <RelatedList
          title="Direct reports"
          icon="clipboard"
          items={person.reports}
          getKey={(report) => report.id}
          render={(report) => <RelatedRow title={<RecordLink href={`/hr/employees/${report.id}`}>{personCase(report.name)}</RecordLink>} />}
        />
        <SentFromPhone employeeId={person.id} />
        <RelatedList
          title="Office notes"
          icon="document"
          items={person.notes ?? []}
          getKey={(note) => note.id}
          render={(note) => (
            <>
              <p className="whitespace-pre-line break-words normal-case">{note.text}</p>
              <p className="text-[12px] text-[#71717B] readable:text-[#A1A1AA]">{formatYardDate(note.createdAt)}</p>
            </>
          )}
        />
      </div>
      <div className="min-w-0 space-y-4">
        {counts.jobs ? (
          <Loaded load={loadJobs} what="Latest jobs">
            {({ items, total }) => (
              <RecordPanel title="Latest jobs" icon="cycle">
                <JobList jobs={items} />
                {total > items.length ? (
                  <DashboardToolbarButton className="mt-4" onClick={() => openTab("work")}>
                    See all {total.toLocaleString("en-US")} jobs
                  </DashboardToolbarButton>
                ) : null}
              </RecordPanel>
            )}
          </Loaded>
        ) : null}
        {outside ? null : (
          <Loaded load={loadExpenses} what="Card expenses">
            {({ data, total, totalAmount, shared }) =>
              shared ? (
                <RecordPanel title="Company card expenses" icon="chart">
                  <EmptyLine>Another employee has the same name, so card expenses can&apos;t be told apart</EmptyLine>
                </RecordPanel>
              ) : total ? (
                <RecordPanel title={`Company card expenses · ${total}`} icon="chart">
                  <Facts items={[{ label: "Total spent", value: money(totalAmount) }]} />
                  <ul className="mt-4 divide-y-[0.5px] divide-[#27272A] font-sans text-[13px] uppercase readable:normal-case leading-5 text-[#E4E4E7]">
                    {data.map((expense) => (
                      <li key={expense.id} className="py-2.5 last:pb-0">
                        <RelatedRow title={nameCase(expense.merchant)} meta={[formatYardDate(expense.expenseDate), expense.category && sentenceCase(expense.category)]} trailing={money(expense.amount)} />
                      </li>
                    ))}
                  </ul>
                  <p className="mt-3 font-sans text-[12px] leading-5 text-[#71717B] readable:text-[#A1A1AA]">
                    {total > data.length ? `Latest ${data.length}. ` : ""}Card records carry a name only: these are the ones written in this person&apos;s name.
                  </p>
                </RecordPanel>
              ) : null
            }
          </Loaded>
        )}
      </div>
    </div>
  );
}

export function WorkTab({ employeeId }: { employeeId: string }) {
  const [page, setPage] = usePage("jobs");
  const load = React.useCallback(() => hrApi.employeeJobs(employeeId, page), [employeeId, page]);
  return (
    <Loaded load={load} what="Jobs">
      {({ items, total, pageSize }) => (
        <>
          <RecordPanel title={`Jobs, newest first · ${total.toLocaleString("en-US")}`} icon="lightning">
            {items.length ? <JobList jobs={items} /> : <EmptyLine>No jobs on this page</EmptyLine>}
          </RecordPanel>
          <Pager page={page} pageSize={pageSize} total={total} onPage={setPage} />
        </>
      )}
    </Loaded>
  );
}

/** The ticket's documents, each opening to its lines. A job can have several (tickets, a cash sale, a field ticket). */
function Ticket({ ticket }: { ticket: HrEmployeeTicket }) {
  const several = ticket.documents.length > 1 && ticket.total != null;
  const meta = (
    <>
      {ticket.job ? (
        <>
          Job <RecordLink href={`/operations/work-orders/${ticket.job.id}`}>{ticket.job.code}</RecordLink> ·{" "}
        </>
      ) : null}
      <RecordLink href={`/crm/accounts/${ticket.customer.id}`}>{nameCase(ticket.customer.name)}</RecordLink>
      {several ? ` · ${ticket.documents.length} documents, ${money(ticket.total!)} in all` : null}
    </>
  );
  return ticket.documents.map((doc, index) => (
    <TicketLines key={`${doc.number}-${index}`} doc={{ ...doc, date: doc.date ?? ticket.date }} open={false} context={meta} />
  ));
}

export function TicketsTab({ employeeId }: { employeeId: string }) {
  const [page, setPage] = usePage("tickets");
  const load = React.useCallback(() => hrApi.employeeTickets(employeeId, page), [employeeId, page]);
  return (
    <>
      <RecordPanel title="Billed to customers" icon="chart">
        <p className="font-sans text-[13px] leading-5 text-[#A1A1AA]">
          What customers were billed on the sales tickets in this person&apos;s name. <strong className="font-[590] text-[#E4E4E7]">This is not their pay.</strong> A ticket carries one name, so other
          people may have worked on the same job.
        </p>
      </RecordPanel>
      <Loaded load={load} what="Tickets">
        {({ items, total, pageSize }) => (
          <>
            {items.length ? items.map((ticket) => <Ticket key={ticket.id} ticket={ticket} />) : <EmptyLine>No tickets on this page</EmptyLine>}
            <Pager page={page} pageSize={pageSize} total={total} onPage={setPage} />
          </>
        )}
      </Loaded>
    </>
  );
}

export function TimeTab({ employeeId, entries }: { employeeId: string; entries: number }) {
  const [page, setPage] = usePage("cycles");
  const load = React.useCallback(() => hrApi.employeeTime(employeeId, page), [employeeId, page]);
  return (
    <Loaded load={load} what="Time">
      {({ items, total, pageSize }) => (
        <>
          <p className="font-sans text-[12px] uppercase readable:normal-case leading-5 text-[#71717B] readable:text-[#A1A1AA]">
            {count(entries, "time entry", "time entries")} in {count(total, "pay cycle")}, newest first · <RecordLink href={`/hr/time-entries?tech=${employeeId}&cycle=all`}>Open in Time Entries</RecordLink>
          </p>
          {items.map((cycle, index) => (
            <DashboardPanel key={cycle.label} className="min-w-0 overflow-hidden">
              <details open={index === 0} className="group">
                <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-x-4 gap-y-1 p-4 font-sans text-[13px] uppercase readable:normal-case leading-5 text-[#E4E4E7] [&::-webkit-details-marker]:hidden">
                  <span className="flex min-w-0 flex-wrap items-center gap-x-2">
                    <span aria-hidden className="text-[#71717B] readable:text-[#A1A1AA] transition-transform group-open:rotate-90">
                      ›
                    </span>
                    <span>Cycle {cycle.label}</span>
                    {cycle.start ? <span className="text-[12px] text-[#71717B] readable:text-[#A1A1AA]">{dayRange(cycle.start, cycle.end)}</span> : null}
                    {cycle.byType.length > 1 ? (
                      <span className="basis-full text-[12px] text-[#A1A1AA]">{cycle.byType.map((t) => `${hours(t.hours)} ${words(t.type)}`).join(" · ")}</span>
                    ) : null}
                  </span>
                  <span>{hours(cycle.hours)}</span>
                </summary>
                <ul className="divide-y-[0.5px] divide-[#27272A] border-t-[0.5px] border-[#27272A] px-4 font-sans text-[13px] uppercase readable:normal-case leading-5 text-[#E4E4E7]">
                  {cycle.entries.map((entry) => (
                    <li key={entry.id} className="py-2.5">
                      <RelatedRow
                        title={<RecordLink href={`/hr/time-entries/${entry.id}`}>{formatYardDate(entry.date)}</RecordLink>}
                        meta={[
                          entry.clockIn ? [entry.clockIn, entry.clockOut].filter(Boolean).join(" – ") : null,
                          sentenceCase(entry.category.replace(/_/g, " ").toUpperCase()),
                          entry.job ? (
                            <React.Fragment key="job">
                              Job <RecordLink href={entry.job.id ? `/operations/work-orders/${entry.job.id}` : null}>{entry.job.code}</RecordLink>
                            </React.Fragment>
                          ) : null,
                          entry.customerName && nameCase(entry.customerName),
                          entry.status === "APPROVED" ? null : words(entry.status),
                          entry.repeated ? "Repeats another entry, not counted" : null,
                        ]}
                        trailing={hours(entry.hours)}
                      />
                    </li>
                  ))}
                </ul>
              </details>
            </DashboardPanel>
          ))}
          <Pager page={page} pageSize={pageSize} total={total} onPage={setPage} />
        </>
      )}
    </Loaded>
  );
}

export function FormsTab({ employeeId }: { employeeId: string }) {
  const load = React.useCallback(() => hrApi.employeeForms(employeeId), [employeeId]);
  return (
    <Loaded load={load} what="Submitted forms">
      {(forms) => (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
          <RelatedList
            title="Sent from the phone app"
            icon="document"
            items={forms.sent}
            getKey={(form) => form.number}
            render={(form) => (
              <RelatedRow
                title={<RecordLink href={form.href}>{sentenceCase(form.name)}</RecordLink>}
                meta={[form.date ? formatYardDate(form.date) : null, form.number, form.workOrderCode ? `Job ${form.workOrderCode}` : null, form.draft ? "Draft" : null]}
              />
            )}
          />
          <RelatedList
            title="Closeouts"
            icon="clipboard"
            items={forms.closeouts}
            getKey={(closeout) => closeout.id}
            render={(closeout) => (
              <RelatedRow
                title={<RecordLink href={`/operations/work-orders/${closeout.workOrder.id}`}>Job {closeout.workOrder.code}</RecordLink>}
                meta={[formatYardDate(closeout.submittedAt), words(closeout.status)]}
              />
            )}
          />
          <RelatedList
            title="Short-service (SSE) ratings"
            icon="clipboard"
            items={forms.sse}
            getKey={(form) => form.id}
            render={(form) => (
              <RelatedRow
                title={<RecordLink href={`/hr/training?tab=sse&q=${encodeURIComponent(form.number)}`}>{formatYardDate(form.date)}</RecordLink>}
                meta={[
                  <React.Fragment key="with">
                    {form.role === "SSE" ? "As the SSE, mentor " : "As the mentor of "}
                    <RecordLink href={form.withId ? `/hr/employees/${form.withId}` : null}>{personCase(form.with)}</RecordLink>
                  </React.Fragment>,
                  form.submitter ? `Filled in by the ${form.submitter}` : null,
                  form.number,
                ]}
                trailing={form.rating == null ? null : `Rated ${form.rating}`}
              />
            )}
          />
          <RelatedList
            title="Time edit requests"
            icon="cycle"
            items={forms.timeEdits}
            getKey={(edit) => edit.id}
            render={(edit) => (
              <RelatedRow
                title={<RecordLink href={`/hr/time-entries?tab=edit-requests&status=${/^(APPROVED|REJECTED)$/.test(edit.status) ? "DECIDED" : "OPEN"}&id=${edit.id}`}>{formatYardDate(edit.date)}</RecordLink>}
                meta={[sentenceCase(edit.type.replace(/_/g, " ").toUpperCase()), words(edit.status), edit.workOrderCode ? `Job ${edit.workOrderCode}` : null]}
              />
            )}
          />
          <RelatedList
            title="Time corrections from the client's forms"
            icon="cycle"
            items={forms.timeCorrections}
            getKey={(form, index) => `${form.submission}-${index}`}
            render={(form) => (
              <RelatedRow
                title={dateOr(form.date, "No date on the form")}
                meta={[form.clockIn || form.clockOut ? `${form.clockIn ?? "?"} – ${form.clockOut ?? "?"}` : null, form.submission, form.reason]}
              />
            )}
          />
        </div>
      )}
    </Loaded>
  );
}

export function TrainingTab({ person }: { person: HrEmployeeDetail }) {
  const load = React.useCallback(() => hrApi.employeeTraining(person.id), [person.id]);
  return (
    <Loaded load={load} what="Training">
      {(records) => (
        <RelatedList
          title="Training on file, newest first"
          icon="document"
          items={records}
          first={15}
          getKey={(record) => record.id}
          empty="No training on file"
          render={(record) => (
            <RelatedRow
              // The Training page finds it by its submission number, also for somebody who is not staff.
              title={<RecordLink href={record.submissionNumber ? `/hr/training?people=all&q=${encodeURIComponent(record.submissionNumber)}` : null}>{sentenceCase(record.topic)}</RecordLink>}
              meta={[
                record.date ? formatYardDate(record.date) : "No completion date",
                record.expiresAt ? `Expires ${formatYardDate(record.expiresAt)}` : null,
                record.instructor ? `Instructor ${personCase(record.instructor)}` : null,
                record.source,
                record.status === "COMPLETE" ? null : words(record.status),
              ]}
              trailing={
                record.certificateUrl ? (
                  <a href={record.certificateUrl} target="_blank" rel="noreferrer" className="underline decoration-[#52525B] underline-offset-2 hover:decoration-current">
                    Certificate
                  </a>
                ) : record.score ? (
                  `Score ${record.score}`
                ) : null
              }
            />
          )}
        />
      )}
    </Loaded>
  );
}

export function EquipmentTab({ person }: { person: HrEmployeeDetail }) {
  const load = React.useCallback(() => hrApi.employeeEquipment(person.id), [person.id]);
  const { truck } = person;
  return (
    <Loaded load={load} what="Truck and equipment">
      {({ assets, given, ppe }) => (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
          <RecordPanel title="Assigned to this person" icon="lightning">
            <Facts
              items={[
                { label: "Truck", value: truck ? <RecordLink href={`/fleet/trucks/${truck.id}`}>{truck.name}</RecordLink> : null },
                { label: "Equipment", value: given.map(sentenceCase).join(", ") },
                { label: "PPE issued", value: ppe.map(sentenceCase).join(", ") },
              ]}
            />
          </RecordPanel>
          {truck ? (
            <RelatedList
              title={`On truck ${truck.name}`}
              icon="document"
              items={assets}
              first={15}
              getKey={(asset) => asset.code}
              empty="No assets on this truck"
              render={(asset) => (
                <RelatedRow
                  title={<RecordLink href={`/fleet/assets/${encodeURIComponent(asset.code)}`}>{asset.code}</RecordLink>}
                  meta={[sentenceCase(asset.label), asset.type && !asset.label.includes(asset.type) ? sentenceCase(asset.type) : null]}
                  trailing={asset.status === "READY" ? null : <span className="text-[12px] text-[#FFB900]">{words(asset.status)}</span>}
                />
              )}
            />
          ) : null}
        </div>
      )}
    </Loaded>
  );
}

export function TimeOffTab({ person }: { person: HrEmployeeDetail }) {
  const load = React.useCallback(() => hrApi.employeeTimeOff(person.id), [person.id]);
  return (
    <Loaded load={load} what="Time off">
      {({ items, paid }) => {
        if (!items.length && !paid) {
          return (
            <RecordEmpty
              icon="clipboard"
              title="No time off on file"
              later="Requests, approved days and paid leave show here."
              link={{ label: "Request time off", href: "/hr/time-off/request" }}
            />
          );
        }
        const byYear = new Map<string, number>();
        for (const item of items) if (item.status === "APPROVED") byYear.set(item.start.slice(0, 4), (byYear.get(item.start.slice(0, 4)) ?? 0) + item.days);
        return (
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            <RelatedList
              title="Requests, newest first"
              icon="clipboard"
              items={items}
              first={10}
              getKey={(item) => item.id}
              empty="No time off on file"
              render={(item) => (
                <RelatedRow title={dayRange(item.start, item.end)} meta={[item.type ? words(item.type) : null, words(item.status)]} trailing={count(item.days, "day")} />
              )}
            />
            <div className="min-w-0 space-y-4">
              {byYear.size ? (
                <RecordPanel title="Approved days off" icon="chart">
                  <Facts items={[...byYear].slice(0, 4).map(([year, days]) => ({ label: `Starting in ${year}`, value: count(days, "day") }))} />
                </RecordPanel>
              ) : null}
              {paid ? (
                <RecordPanel title="Leave hours on paychecks" icon="cycle">
                  <Facts
                    items={[
                      { label: "PTO", value: paid.pto ? hours(paid.pto) : null },
                      { label: "Sick", value: paid.sick ? hours(paid.sick) : null },
                      { label: "Holiday", value: paid.holiday ? hours(paid.holiday) : null },
                      { label: "Checks dated", value: paid.from ? dayRange(paid.from, paid.to) : null },
                    ]}
                  />
                </RecordPanel>
              ) : null}
              <DashboardPanel className="p-4">
                <EmptyLine>
                  <RecordLink href={`/hr/time-off?q=${encodeURIComponent(person.code)}`}>Open in Time Off</RecordLink>
                </EmptyLine>
              </DashboardPanel>
            </div>
          </div>
        );
      }}
    </Loaded>
  );
}

export function HistoryTab({ person }: { person: HrEmployeeDetail }) {
  const load = React.useCallback(() => hrApi.employeeHistory(person.id), [person.id]);
  return (
    <Loaded load={load} what="History">
      {(history) => <HistoryTimeline history={history} recorded={person.recorded ?? []} onRetry={() => undefined} />}
    </Loaded>
  );
}
