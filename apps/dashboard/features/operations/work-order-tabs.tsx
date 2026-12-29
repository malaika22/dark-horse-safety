"use client";

import * as React from "react";
import { DashboardBadge, DashboardPanel, DashboardToolbarButton, cn } from "@dark-horse-safety/ui";
import type { CrmJobPacket, FiledForm } from "@/lib/crm-api";
import { Facts, RecordEmpty, RecordLink, RecordMissing, RecordPanel, RelatedList, RelatedRow, money } from "@/features/records/record-parts";
import { TicketLines } from "@/features/records/ticket-lines";
import { formatYardDate } from "@/lib/yard-time";

/** The API's "—" for "nothing on file" reads as empty here, so the fact is left out. */
const known = (value?: string | null) => (value && value !== "—" ? value : null);
const words = (value: string) => value.replace(/_/g, " ").toLowerCase();
const hours = (n: number) => `${Math.round(n * 100) / 100} h`;
const employeeHref = (id?: string | null) => (id ? `/hr/employees/${id}` : null);

export function jobDays(days: CrmJobPacket["jobDays"]) {
  if (!days) return null;
  return days.span > 1 ? `${formatYardDate(days.start)} – ${formatYardDate(days.end)} (${days.span} days)` : formatYardDate(days.start);
}

/** Closed jobs have nothing left to chase; the page then says what is missing once, at the top. */
export const isFinished = (packet: CrmJobPacket) => packet.status === "COMPLETE" || packet.status === "ARCHIVED";

function poLabel(po: CrmJobPacket["po"]) {
  if (po.number) return po.number;
  if (po.missing) return <span className="text-[#FFB900]">Required, none on file</span>;
  if (po.required) return "Received, number not recorded";
  return po.notRequired ? "Not required" : null;
}

/** Quoted against billed, for a job that came from a quote. */
function QuoteFacts({ packet }: { packet: CrmJobPacket }) {
  const { quoted, billed } = packet.charges;
  const difference = quoted != null && billed != null ? Math.round((billed - quoted) * 100) / 100 : null;
  return (
    <Facts
      items={[
        { label: "Quote", value: packet.quote ? <RecordLink href={`/crm/quotes/${packet.quote.id}`}>{packet.quote.quoteNumber ?? "Open quote"}</RecordLink> : null },
        { label: "Quoted", value: quoted == null ? null : money(quoted) },
        { label: "Billed", value: billed != null ? money(billed) : isFinished(packet) ? "Not billed" : "Nothing billed yet" },
        {
          label: "Difference",
          value: difference == null ? null : difference === 0 ? "Billed as quoted" : `${money(Math.abs(difference))} ${difference > 0 ? "over" : "under"} the quote`,
        },
      ]}
    />
  );
}

export function OverviewTab({ packet, openTab }: { packet: CrmJobPacket; openTab: (id: string) => void }) {
  const { jobInfo, charges } = packet;
  const contact = known(jobInfo.contact);
  // The create form keeps some answers as text; lines starting with "[" are the app's own markers (hold, cancel, PO).
  const notes = packet.imported ? "" : (packet.notes ?? "").split("\n").filter((line) => line.trim() && !line.startsWith("[")).join("\n");
  const billed = charges.billed != null || charges.waiting != null;
  const facts = [
            { label: "Subcategory", value: known(jobInfo.subcategory) },
            // A client job keeps only its first day here; the header has all its dates.
            { label: "Start", value: packet.imported ? null : packet.scheduledStart },
            { label: "End", value: packet.imported ? null : packet.scheduledEnd },
            { label: "Rig number", value: packet.rigNumber },
            { label: "PO / AFE", value: poLabel(packet.po) },
            {
              label: "Contact",
              value: contact ? (
                <>
                  <RecordLink href={packet.contactId ? `/crm/contacts/${packet.contactId}` : null}>{contact}</RecordLink>
                  {jobInfo.phone ? <span className="block text-[12px] text-[#71717B]">{jobInfo.phone}</span> : null}
                </>
              ) : null,
            },
            { label: "Approved by", value: known(packet.approvedBy) },
            { label: "Office owner", value: known(packet.assignedRep?.name) },
            { label: "Form number", value: packet.submissionNumber },
            {
              label: "Form filled in at",
              value: packet.formLocation ? (
                <a
                  href={`https://www.google.com/maps?q=${packet.formLocation.lat},${packet.formLocation.lng}`}
                  target="_blank"
                  rel="noreferrer"
                  className="underline decoration-[#52525B] underline-offset-2 hover:decoration-current"
                >
                  Open map
                </a>
              ) : null,
            },
  ];
  const beside = Boolean(packet.quote || billed || notes);
  return (
    <>
    <div className={cn("grid grid-cols-1 items-start gap-4", beside && "lg:grid-cols-2")}>
      {facts.some((fact) => fact.value) ? (
        <RecordPanel title="Job" icon="lightning">
          <Facts items={facts} className={beside ? undefined : "sm:grid-cols-3 lg:grid-cols-4"} />
        </RecordPanel>
      ) : null}
      {beside ? (
      <div className="min-w-0 space-y-4">
        {packet.quote ? (
          <RecordPanel title="Quote" icon="document">
            <QuoteFacts packet={packet} />
          </RecordPanel>
        ) : null}
        {billed ? (
          <RecordPanel title="Billing" icon="chart">
            <Facts
              items={[
                { label: "Billed", value: charges.billed == null ? null : money(charges.billed) },
                { label: "Waiting for approval", value: charges.waiting == null ? null : money(charges.waiting) },
              ]}
            />
            <DashboardToolbarButton className="mt-4" onClick={() => openTab("billing")}>
              See the lines
            </DashboardToolbarButton>
          </RecordPanel>
        ) : null}
        {notes ? (
          <RecordPanel title="Notes" icon="clipboard">
            <p className="whitespace-pre-line break-words font-sans text-[13px] leading-5 text-[#E4E4E7]">{notes}</p>
          </RecordPanel>
        ) : null}
      </div>
      ) : null}
    </div>
    <RecordMissing
      openTab={openTab}
      items={[
        !packet.location && !packet.siteText && { text: "No site recorded" },
        !crewRows(packet) && { text: "No crew or equipment recorded", tab: "crew" },
        !packet.forms.length && { text: "No forms filed", tab: "forms" },
        !packet.charges.documents.length && !billed && { text: isFinished(packet) ? "Not billed" : "Nothing billed yet", tab: "billing" },
        !packet.quote && { text: "No quote attached" },
        !packet.photos.count && { text: "No photos", tab: "photos" },
      ]}
    />
    </>
  );
}

/** Technicians' hours on the closeout, only when there are no time entries to show. */
const closeoutHours = (packet: CrmJobPacket) => (packet.timeEntries.length ? [] : packet.timeSummary.rows.filter((row) => Number(row.clocked) > 0));

/** The rows of the Crew & equipment tab. "Hours by pay cycle" adds up rows already counted. */
export const crewRows = (packet: CrmJobPacket) =>
  packet.crew.length + (packet.fleetAssets?.length ?? 0) + packet.timeEntries.length + closeoutHours(packet).length + (packet.timeCorrections?.length ?? 0);

/** The rows of the Billing tab: tickets and other documents, the quote, purchases for the job. */
export const billingRows = (packet: CrmJobPacket) => packet.charges.documents.length + packet.vendorPos.length + (packet.quote ? 1 : 0);

export function CrewTab({ packet }: { packet: CrmJobPacket }) {
  const cycles = packet.hoursByPayCycle?.cycles ?? [];
  // This job's own inspection of each asset, newest first.
  const inspections = new Map<string, { result: string; href: string }>();
  for (const asset of packet.forms.flatMap((form) => form.assets ?? [])) {
    if (!inspections.has(asset.code.toUpperCase())) inspections.set(asset.code.toUpperCase(), asset);
  }
  const closeoutRows = closeoutHours(packet);
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
      <div className="min-w-0 space-y-4">
        <RelatedList
          title="Technicians"
          icon="lightning"
          items={packet.crew}
          first={10}
          getKey={(person) => person.id ?? person.name}
          render={(person) => (
            <RelatedRow
              title={<RecordLink href={employeeHref(person.id)}>{person.name}</RecordLink>}
              meta={[
                person.id ? null : "Name from the client's record, not matched to an employee",
                ...person.dispatches.map((d) =>
                  [
                    formatYardDate(d.date),
                    d.start ? [d.start, d.end].filter(Boolean).join(" – ") : null,
                    // Imported jobs were never dispatched from the app: the stored answer is the import's.
                    packet.imported ? null : words(d.status),
                  ]
                    .filter(Boolean)
                    .join(", "),
                ),
              ]}
              trailing={person.hours == null ? null : `${hours(person.hours)} worked`}
            />
          )}
        />
        <RelatedList
          title="Assets"
          icon="document"
          items={packet.fleetAssets ?? []}
          getKey={(code) => code}
          render={(code) => {
            const inspection = inspections.get(code.toUpperCase());
            return (
              <RelatedRow
                title={<RecordLink href={`/fleet/assets/${encodeURIComponent(code)}`}>{code}</RecordLink>}
                trailing={
                  inspection ? (
                    <span className="text-[12px] text-[#A1A1AA]">
                      <RecordLink href={inspection.href}>Inspected: {words(inspection.result)}</RecordLink>
                    </span>
                  ) : null
                }
              />
            );
          }}
        />
      </div>
      <div className="min-w-0 space-y-4">
        <RelatedList
          title="Time worked"
          icon="cycle"
          items={[...packet.timeEntries].reverse()}
          getKey={(entry) => entry.id}
          render={(entry) => (
            <RelatedRow
              title={<RecordLink href={employeeHref(entry.employeeId)}>{entry.name}</RecordLink>}
              meta={[
                formatYardDate(entry.date),
                entry.clockIn ? [entry.clockIn, entry.clockOut].filter(Boolean).join(" – ") : null,
                entry.billable ? null : "Not billable",
              ]}
              trailing={hours(entry.hours)}
            />
          )}
        />
        <RelatedList
          title="Time on the closeout"
          icon="cycle"
          items={closeoutRows}
          getKey={(row, index) => `${String(row.technician)}-${index}`}
          render={(row) => <RelatedRow title={String(row.technician ?? "Technician")} trailing={hours(Number(row.clocked))} />}
        />
        <RelatedList
          title={cycles.length > 1 ? "Hours by pay cycle: this job spans more than one" : "Hours by pay cycle"}
          icon="cycle"
          items={cycles}
          getKey={(cycle) => cycle.id}
          render={(cycle) => <RelatedRow title={cycle.label} trailing={hours(cycle.totalHours)} />}
        />
        <RelatedList
          title="Time corrections requested"
          icon="clipboard"
          items={[...(packet.timeCorrections ?? [])].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""))}
          getKey={(row, index) => `${row.submission}-${index}`}
          render={(row) => (
            <RelatedRow
              title={row.date ? formatYardDate(row.date) : "No date on the form"}
              meta={[row.clockIn || row.clockOut ? `${row.clockIn ?? "?"} – ${row.clockOut ?? "?"}` : null, row.submission, row.reason]}
            />
          )}
        />
      </div>
    </div>
  );
}

const FORM_GROUPS: Array<{ kind: FiledForm["kind"]; title: string }> = [
  { kind: "JSA", title: "Job safety analyses" },
  { kind: "PERMIT", title: "Permits" },
  { kind: "AIR", title: "Air quality and sampling" },
  { kind: "SITE", title: "Site equipment inspections" },
  { kind: "ASSET", title: "Asset inspections" },
  { kind: "CALIBRATION", title: "Monitor and calibration reports" },
  { kind: "SUBMITTAL", title: "Documentation submittals" },
  { kind: "AUDIT", title: "Audits" },
  { kind: "OTHER", title: "Other forms" },
];

export function FormsTab({ packet, onRequest }: { packet: CrmJobPacket; /** Only for roles and jobs that can still ask for one. */ onRequest?: (name: string) => void }) {
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
      <RelatedList
        title="Missing"
        icon="clipboard"
        items={packet.missingForms}
        getKey={(name, index) => `${name}-${index}`}
        render={(name) => (
          <RelatedRow title={name} trailing={onRequest ? <DashboardToolbarButton onClick={() => onRequest(name)}>Request</DashboardToolbarButton> : null} />
        )}
      />
      {FORM_GROUPS.map(({ kind, title }) => (
        <RelatedList
          key={kind}
          title={title}
          icon="document"
          items={packet.forms.filter((form) => form.kind === kind)}
          getKey={(form, index) => `${form.number}-${index}`}
          render={(form) => (
            <>
              <RelatedRow
                title={<RecordLink href={form.href}>{form.name}</RecordLink>}
                meta={[
                  form.date ? formatYardDate(form.date) : null,
                  form.by,
                  form.number,
                  form.devices ? `${form.devices} ${form.devices === 1 ? "device" : "devices"}` : null,
                  form.assets?.length === 1 ? form.assets[0]!.code : null,
                ]}
                trailing={form.draft ? <DashboardBadge>Draft</DashboardBadge> : null}
              />
              {form.assets && form.assets.length > 1 ? (
                <details className="mt-1 text-[12px]">
                  <summary className="cursor-pointer text-[#A1A1AA] hover:text-[#E4E4E7]">{form.assets.length} assets inspected</summary>
                  <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                    {form.assets.map((asset) => (
                      <li key={asset.href}>
                        <RecordLink href={asset.href}>{asset.code}</RecordLink>
                        {asset.result === "PASS" ? null : <span className="text-[#FFB900]"> {words(asset.result)}</span>}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </>
          )}
        />
      ))}
    </div>
  );
}

export function BillingTab({ packet, onReveal }: { packet: CrmJobPacket; onReveal: () => void }) {
  const { documents, billed, waiting } = packet.charges;
  const nothing = !billingRows(packet) && billed == null && waiting == null;
  const showTop = !nothing && (packet.quote || billed != null || waiting != null || poLabel(packet.po));
  const hasUnits = documents.some((doc) => doc.lines.some((line) => line.unit));
  return (
    <>
      {nothing ? (
        <RecordEmpty
          icon="chart"
          title={isFinished(packet) ? "Not billed" : "Nothing billed yet"}
          why={packet.imported ? "The client's records have no sales ticket, invoice or purchase order with this job number." : null}
          later={packet.po.missing ? "This customer needs a PO, and none is on file." : isFinished(packet) ? null : "Sales tickets, invoices and vendor purchases for this job show here."}
          link={{ label: `Billing for ${packet.customer.name}`, href: `/crm/accounts/${packet.customer.id}?tab=billing` }}
        />
      ) : null}
      {showTop ? (
        <RecordPanel title="Billing" icon="chart">
          <div className="space-y-4">
            {packet.quote ? <QuoteFacts packet={packet} /> : null}
            <Facts
              items={[
                { label: documents.length > 1 ? `Billed on ${documents.length} documents` : "Billed", value: packet.quote || billed == null ? null : money(billed) },
                { label: "Waiting for approval", value: waiting == null ? null : money(waiting) },
                { label: "PO / AFE", value: poLabel(packet.po) },
              ]}
            />
          </div>
        </RecordPanel>
      ) : null}
      {documents.map((doc, index) => (
        <TicketLines key={`${doc.kind}-${doc.number}-${index}`} doc={doc} open={documents.length <= 3} />
      ))}
      {hasUnits ? <p className="font-sans text-[12px] text-[#71717B]">Hours, days and miles are read from the item&apos;s name.</p> : null}
      <RelatedList
        title="Bought from vendors for this job"
        icon="document"
        items={packet.vendorPos}
        getKey={(po) => po.code}
        render={(po) => (
          <RelatedRow
            title={<RecordLink href={`/operations/purchase-orders?q=${encodeURIComponent(packet.code)}`}>PO {po.code}</RecordLink>}
            meta={[po.vendor, po.billedBack === "YES" ? "Billed back to the customer" : po.billedBack === "NO" ? "Not billed back" : null]}
            trailing={po.total == null ? null : money(po.total)}
          />
        )}
      />
      <PaySummary packet={packet} onReveal={onReveal} />
    </>
  );
}

/** Technician pay for the pay periods that cover this job: admins only, the amount hidden until revealed (and logged). */
function PaySummary({ packet, onReveal }: { packet: CrmJobPacket; onReveal: () => void }) {
  const pay = packet.payrollSummary;
  if (!pay || !packet.canReveal) return null;
  const checkHours = (
    [
      [pay.regularHours, "regular"],
      [pay.overtimeHours, "overtime"],
      [pay.ptoHours, "PTO"],
      [pay.otherHours, "other"],
      [pay.unclassifiedHours ?? 0, "not split by type"],
    ] as const
  ).filter(([n]) => n > 0);
  return (
    <DashboardPanel className="p-4">
      <details>
        <summary className="cursor-pointer font-sans text-[13px] uppercase text-[#A1A1AA] hover:text-[#E4E4E7]">Pay summary · admins only</summary>
        <Facts
          className="mt-4"
          items={[
            { label: "Checks matched", value: pay.checks },
            { label: "Hours on this job", value: pay.jobHours?.map((h) => `${h.hours} ${words(h.type)}`).join(" · ") },
            { label: "Hours on matched checks", value: checkHours.map(([n, label]) => `${Math.round(n * 10) / 10} ${label}`).join(" · ") },
            {
              label: "Gross pay",
              value: (
                <span className="flex flex-wrap items-center gap-3">
                  {pay.grossPayUnavailable ? "Not available" : pay.grossPay === null ? "••••••" : money(pay.grossPay)}
                  <DashboardToolbarButton onClick={onReveal}>{pay.grossPay === null && !pay.grossPayUnavailable ? "Reveal" : "Hide"}</DashboardToolbarButton>
                </span>
              ),
            },
          ]}
        />
        <p className="mt-3 font-sans text-[12px] leading-5 text-[#71717B]">
          Paychecks whose pay period covers this job. One check can cover several jobs, so don&apos;t add these across jobs. Each reveal is logged.
          {pay.viaAlias ? " Matched through a payroll name alias." : ""}
        </p>
      </details>
    </DashboardPanel>
  );
}

const PHOTO_PAGE = 24;

/** The job's pictures under the form they came from, captioned with the question they answer, a page at a time. */
export function PhotosTab({ packet }: { packet: CrmJobPacket }) {
  const [shown, setShown] = React.useState(PHOTO_PAGE);
  const photos = React.useMemo(
    () => [...(packet.photos.items ?? [])].sort((a, b) => (a.formName ?? "").localeCompare(b.formName ?? "")),
    [packet.photos.items],
  );
  const totals = new Map<string, number>();
  for (const photo of photos) totals.set(photo.formName ?? "", (totals.get(photo.formName ?? "") ?? 0) + 1);
  const groups = new Map<string, typeof photos>();
  for (const photo of photos.slice(0, shown)) groups.set(photo.formName ?? "", [...(groups.get(photo.formName ?? "") ?? []), photo]);
  return (
    <>
      {[...groups].map(([form, items]) => (
        <RecordPanel key={form} title={`${form || "No form named"} · ${totals.get(form)}`} icon="document">
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
            {items.map((photo, index) => {
              const caption = photo.columnName?.replace(/_/g, " ").trim();
              return (
                <li key={`${photo.url}-${index}`} className="min-w-0">
                  <a href={photo.url} target="_blank" rel="noreferrer" className="block font-sans text-[12px] uppercase leading-4 text-[#A1A1AA] hover:text-[#E4E4E7]">
                    <img
                      src={photo.url}
                      alt={caption || form || "Job photo"}
                      loading="lazy"
                      className="aspect-square w-full rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] object-cover"
                    />
                    {caption ? <span className="mt-1.5 line-clamp-2 break-words">{caption}</span> : null}
                  </a>
                </li>
              );
            })}
          </ul>
        </RecordPanel>
      ))}
      {photos.length > shown ? (
        <DashboardToolbarButton onClick={() => setShown((n) => n + PHOTO_PAGE)}>
          Show {Math.min(PHOTO_PAGE, photos.length - shown)} more · {photos.length - shown} left
        </DashboardToolbarButton>
      ) : null}
    </>
  );
}
