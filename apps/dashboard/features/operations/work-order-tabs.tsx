"use client";

import * as React from "react";
import { DashboardPanel, DashboardSelect, DashboardToolbarButton, nameCase, personCase, plainText } from "@dark-horse-safety/ui";
import { crmApi, type CrmJobPacket } from "@/lib/crm-api";
import { toastApiError } from "@/lib/toast";
import { fleetApi, type FleetAsset } from "@/lib/fleet-api";
import { LinkSource } from "@/features/crm/quote-link";
import { formText } from "@/features/forms/form-text";
import { Facts, MapLink, RecordEmpty, RecordLink, RecordPanel, RecordRows, RelatedList, RelatedRow, money } from "@/features/records/record-parts";
import { RecordLoad, useRecordData } from "@/features/records/record-list";
import { TicketLines } from "@/features/records/ticket-lines";
import { InvoicesOf } from "@/features/operations/invoices";
import { JobEquipmentReadiness } from "@/features/operations/job-equipment-readiness";
import { formatYardDate, formatYardDateTime } from "@/lib/yard-time";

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

export function poLabel(po: CrmJobPacket["po"]) {
  if (po.number) return po.number;
  if (po.missing) return <span className="text-[#FFB900]">Required, none on file</span>;
  // A client job that needed a PO and has no number: a fact of the record, nothing to chase.
  if (po.required) return po.received ? "Received, number not recorded" : "Required, no number on record";
  return po.notRequired ? "Not required" : null;
}

/** Quoted against billed, for a job that came from a quote. */
export function QuoteFacts({ packet }: { packet: CrmJobPacket }) {
  const { quoted, billed } = packet.charges;
  const difference = quoted != null && billed != null ? Math.round((billed - quoted) * 100) / 100 : null;
  return (
    <Facts
      items={[
        { label: "Quote", value: packet.quote ? <RecordLink href={`/crm/quotes/${packet.quote.id}`}>{packet.quote.quoteNumber ?? "Open quote"}</RecordLink> : null },
        // Said only where the link was not made by turning the quote into this job.
        { label: "How it was linked", value: packet.quote && packet.quoteLinkSource ? <LinkSource source={packet.quoteLinkSource} /> : null },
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

/** Technicians' hours on the closeout, only when there are no time entries to show. */
const closeoutHours = (packet: CrmJobPacket) => (packet.timeEntries.length ? [] : packet.timeSummary.rows.filter((row) => Number(row.clocked) > 0));

/** The rows of the Crew & equipment tab. "Hours by pay cycle" adds up rows already counted. */
export const crewRows = (packet: CrmJobPacket) =>
  packet.crew.length + (packet.fleetAssets?.length ?? 0) + packet.timeEntries.length + closeoutHours(packet).length + (packet.timeCorrections?.length ?? 0);

/** The rows of the Billing tab: tickets and other documents, the quote, purchases for the job. */
export const billingRows = (packet: CrmJobPacket) => packet.charges.documents.length + packet.vendorPos.length + (packet.quote ? 1 : 0);

/** The fleet's items to pick from, without the trucks: a truck goes with its technician. */
function AddEquipment({ taken, onAdd }: { taken: string[]; onAdd: (code: string) => Promise<void> }) {
  const [items, setItems] = React.useState<FleetAsset[] | null>(null);
  const [code, setCode] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    let live = true;
    fleetApi
      .listAssets()
      .then((res) => live && setItems(res.data.items))
      .catch((err) => {
        if (!live) return;
        setItems([]);
        toastApiError(err);
      });
    return () => {
      live = false;
    };
  }, []);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <DashboardSelect aria-label="Equipment to add" className="h-9 min-w-[220px] max-w-full rounded-[8px] border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[14px] text-[#E4E4E7]" value={code} loading={!items} emptyMessage="No equipment in the fleet yet" onChange={(event) => setCode(event.target.value)}>
        <option value="">Choose equipment</option>
        {(items ?? [])
          .filter((item) => !["TRUCK", "TRUCKS & TRAILERS"].includes(item.equipmentType) && !taken.includes(item.assetCode))
          .map((item) => (
            <option key={item.assetCode} value={item.assetCode}>
              {[...new Set([item.assetCode, item.assetLabel, item.equipmentType])].filter(Boolean).join(" · ")}
            </option>
          ))}
      </DashboardSelect>
      <DashboardToolbarButton
        disabled={!code || busy}
        onClick={async () => {
          setBusy(true);
          await onAdd(code);
          setBusy(false);
          setCode("");
        }}
      >
        Add
      </DashboardToolbarButton>
    </div>
  );
}

/** `equipment`: only for someone who may change what is on the job. */
export function CrewTab({ packet, equipment }: { packet: CrmJobPacket; equipment?: { add: (code: string) => Promise<void>; remove: (code: string) => Promise<void> } }) {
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
        {/* Only while the job is still to be done: it shows the equipment as it is now. */}
        {packet.imported || isFinished(packet) ? null : (
          <JobEquipmentReadiness jobId={packet.id} on={[...(packet.fleetAssets ?? []), ...packet.crew.flatMap((person) => person.dispatches.map((d) => `${person.id}/${d.truck}/${d.status}`))].join()} />
        )}
        <RelatedList
          title="Technicians"
          icon="lightning"
          items={packet.crew}
          first={10}
          getKey={(person) => person.id ?? person.name}
          render={(person) => (
            <RelatedRow
              title={<RecordLink href={employeeHref(person.id)}>{personCase(person.name)}</RecordLink>}
              meta={[
                person.id ? null : "Name from the client's record, not matched to an employee",
                ...person.dispatches.map((d) =>
                  [
                    formatYardDate(d.date),
                    d.start ? [d.start, d.end].filter(Boolean).join(" – ") : null,
                    // Imported jobs were never dispatched from the app: the stored answer is the import's.
                    packet.imported ? null : words(d.status),
                    d.truck ? `truck ${d.truck}` : null,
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
                  inspection || equipment ? (
                    <span className="flex items-center gap-3 text-[12px] text-[#A1A1AA]">
                      {inspection ? <RecordLink href={inspection.href}>Inspected: {words(inspection.result)}</RecordLink> : null}
                      {equipment ? (
                        <button type="button" aria-label={`Take ${code} off the job`} onClick={() => void equipment.remove(code)} className="underline underline-offset-2 hover:text-[#E4E4E7]">
                          Take off
                        </button>
                      ) : null}
                    </span>
                  ) : null
                }
              />
            );
          }}
        />
        {equipment ? (
          <RecordPanel title="Put equipment on this job" icon="document">
            <AddEquipment taken={packet.fleetAssets ?? []} onAdd={equipment.add} />
            <p className="mt-2 font-sans text-[13px] text-[#A1A1AA]">The technicians on this job see it on the phone, with its calibration date and any problem.</p>
          </RecordPanel>
        ) : null}
      </div>
      <div className="min-w-0 space-y-4">
        <RelatedList
          title="Time worked"
          icon="cycle"
          items={[...packet.timeEntries].reverse()}
          getKey={(entry) => entry.id}
          render={(entry) => (
            <RelatedRow
              title={<RecordLink href={employeeHref(entry.employeeId)}>{personCase(entry.name)}</RecordLink>}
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
          render={(row) => <RelatedRow title={personCase(String(row.technician ?? "Technician"))} trailing={hours(Number(row.clocked))} />}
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
              meta={[row.clockIn || row.clockOut ? `${row.clockIn ?? "?"} – ${row.clockOut ?? "?"}` : null, row.submission, row.reason && plainText(row.reason)]}
            />
          )}
        />
      </div>
    </div>
  );
}

export function BillingTab({ packet, onLinkQuote }: { packet: CrmJobPacket; onLinkQuote?: () => void }) {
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
          action={onLinkQuote && { label: "Link a quote", onClick: onLinkQuote }}
          link={{ label: `Billing for ${nameCase(packet.customer.name)}`, href: `/crm/accounts/${packet.customer.id}?tab=billing` }}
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
      {packet.imported || !documents.length ? null : <InvoicesOf of={{ workOrderId: packet.id }} empty="Not on an invoice yet" />}
      {hasUnits ? <p className="font-sans text-[12px] text-[#A1A1AA]">Hours, days and miles are read from the item&apos;s name.</p> : null}
      <RelatedList
        title="Bought from vendors for this job"
        icon="document"
        items={packet.vendorPos}
        getKey={(po) => po.code}
        render={(po) => (
          <RelatedRow
            title={<RecordLink href={`/operations/purchase-orders?q=${encodeURIComponent(packet.code)}`}>PO {po.code}</RecordLink>}
            meta={[po.vendor && nameCase(po.vendor), po.billedBack === "YES" ? "Billed back to the customer" : po.billedBack === "NO" ? "Not billed back" : null]}
            trailing={po.total == null ? null : money(po.total)}
          />
        )}
      />
      <JobExpenses jobId={packet.id} />
      <PaySummary packet={packet} />
    </>
  );
}

/** Company expenses bought for this job; nothing when there are none. */
function JobExpenses({ jobId }: { jobId: string }) {
  const list = `/operations/expenses?job=${jobId}&period=all`;
  const { data, error, reload } = useRecordData(jobId, () => crmApi.listExpenses({ job: jobId, period: "all", pageSize: 5 }));
  if (error) return <RecordLoad what="this job's expenses" error={error} onRetry={reload} />;
  if (!data?.total) return null;
  return (
    <RecordPanel title={`Expenses for this job · ${data.total}`} icon="chart" trailing={money(data.totalAmount)}>
      <RecordRows
        items={data.items}
        getKey={(expense) => expense.id}
        render={(expense) => (
          <RelatedRow
            title={<RecordLink href={`${list}&open=${expense.id}`}>{nameCase(expense.merchant)}</RecordLink>}
            meta={[formatYardDate(expense.day), personCase(expense.person.name), expense.category]}
            trailing={money(expense.amount)}
          />
        )}
      />
      {data.total > data.items.length ? (
        <p className="mt-3 font-sans text-[13px]">
          <RecordLink href={list}>See all {data.total} expenses</RecordLink>
        </p>
      ) : null}
    </RecordPanel>
  );
}

/** Technician pay for the pay periods that cover this job. The API gives it to admins only. */
function PaySummary({ packet }: { packet: CrmJobPacket }) {
  const pay = packet.payrollSummary;
  if (!pay) return null;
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
        <summary className="cursor-pointer font-sans text-[13px] text-[#A1A1AA] hover:text-[#E4E4E7]">Pay summary · admins only</summary>
        <Facts
          className="mt-4"
          items={[
            { label: "Checks matched", value: pay.checks },
            { label: "Hours on this job", value: pay.jobHours?.map((h) => `${h.hours} ${words(h.type)}`).join(" · ") },
            { label: "Hours on matched checks", value: checkHours.map(([n, label]) => `${Math.round(n * 10) / 10} ${label}`).join(" · ") },
            { label: "Gross pay", value: pay.grossPay == null ? "Not available" : money(pay.grossPay) },
          ]}
        />
        <p className="mt-3 font-sans text-[12px] leading-5 text-[#A1A1AA]">
          Paychecks whose pay period covers this job. One check can cover several jobs, so don&apos;t add these across jobs.
          {pay.viaAlias ? " Matched through a payroll name alias." : ""}
        </p>
      </details>
    </DashboardPanel>
  );
}

const PHOTO_PAGE = 24;

/** Who took a photo with the phone, when and where, as far as it is known; nothing under the client's own. */
function PhotoOrigin({ photo }: { photo: NonNullable<CrmJobPacket["photos"]["items"]>[number] }) {
  const { capturedAt, takenBy, lat, lng } = photo;
  const lines = [
    takenBy ? `By ${personCase(takenBy)}` : null,
    capturedAt ? formatYardDateTime(capturedAt) : null,
    lat != null && lng != null ? <MapLink lat={lat} lng={lng}>Open the map</MapLink> : null,
  ].filter(Boolean);
  if (!lines.length) return null;
  return (
    <div className="mt-1 break-words font-sans text-[13px] leading-[18px] text-[#A1A1AA]">
      {lines.map((line, index) => (
        <p key={index}>{line}</p>
      ))}
    </div>
  );
}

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
        <RecordPanel key={form} title={`${formText(form) || "No form named"} · ${totals.get(form)}`} icon="document">
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
            {items.map((photo, index) => {
              const caption = formText(photo.columnName?.replace(/_/g, " ").trim() ?? "");
              return (
                <li key={`${photo.url}-${index}`} className="min-w-0">
                  <a href={photo.url} target="_blank" rel="noreferrer" className="block font-sans text-[13px] leading-[18px] text-[#A1A1AA] hover:text-[#E4E4E7]">
                    <img
                      src={photo.url}
                      alt={caption || formText(form) || "Job photo"}
                      loading="lazy"
                      className="aspect-square w-full rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] object-cover"
                    />
                    {caption ? <span className="mt-1.5 line-clamp-2 break-words">{caption}</span> : null}
                  </a>
                  <PhotoOrigin photo={photo} />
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
