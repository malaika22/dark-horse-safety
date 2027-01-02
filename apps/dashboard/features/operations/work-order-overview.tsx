"use client";

import * as React from "react";
import { cn, nameCase, personCase, sentenceCase } from "@dark-horse-safety/ui";
import { crmApi, type CrmJobOverview, type CrmJobPacket } from "@/lib/crm-api";
import { formatYardDate } from "@/lib/yard-time";
import { formText } from "@/features/forms/form-text";
import { JobFormsSummary, type JobFormProblems } from "@/features/forms/job-forms";
import { EmailLink, PhoneLink } from "@/features/records/contact-links";
import { useRecordData } from "@/features/records/record-list";
import { Facts, RecordLink, RecordMissing, RecordPanel, RecordRows, RelatedList, RelatedRow, money } from "@/features/records/record-parts";
import { quantityLabel, splitItem } from "@/features/records/ticket-lines";
import { billedLines, jobAssets, jobDates, newestPhotos } from "./job-overview";
import { CustomerPo } from "./work-order-po";
import { QuoteFacts, crewRows, isFinished } from "./work-order-tabs";

const FIRST_LINES = 5;
const FIRST_PHOTOS = 6;
const LINK = "underline decoration-[#52525B] underline-offset-2 hover:decoration-current";
/** The API's "—" is "nothing on file". */
const known = (value?: string | null) => (value && value !== "—" ? value : null);
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

function TabButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className={cn("mt-3 font-sans text-[13px] text-[#A1A1AA] hover:text-[#E4E4E7]", LINK)}>
      {children}
    </button>
  );
}

function OutLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={LINK}>
      {children}
    </a>
  );
}

type Props = { packet: CrmJobPacket; formProblems: JobFormProblems; openTab: (id: string) => void; /** Opens "Add PO", for people who may change the job's PO. */ onAddPo?: (() => void) | null | false; /** Emails the customer for the PO. */ onRequestPo?: (() => void) | null | false; /** Picks a quote for a job that has none; managers only. */ onLinkQuote?: () => void };

/**
 * The job at a glance, in the order the office asks: what was done and what was billed, who was there, anything wrong,
 * then where it was and what surrounds it. A block with nothing in it is left out; the last line names what is missing.
 */
export function WorkOrderOverview({ packet, formProblems, openTab, onAddPo, onRequestPo, onLinkQuote }: Props) {
  // Read again with the page (a new packet), so the two always tell the same.
  const { data: more, error, reload } = useRecordData(`${packet.id}@${packet.generatedAt}`, () => crmApi.getWorkOrderOverview(packet.id));
  const billed = packet.charges.billed != null || packet.charges.waiting != null;
  return (
    <>
      <JobDays packet={packet} />
      {/* Two columns; on a phone one, in the order given by `order-`. */}
      <div className="flex flex-col gap-4 lg:grid lg:grid-cols-2 lg:items-start">
        <div className="contents min-w-0 lg:block lg:space-y-4">
          <div className="order-1 empty:hidden">
            <WorkDone packet={packet} more={more} />
          </div>
          <div className="order-3 empty:hidden">
            <Billed packet={packet} openTab={openTab} />
          </div>
          <div className="order-3 empty:hidden">
            <CustomerPo packet={packet} onAdd={onAddPo} onRequest={onRequestPo} />
          </div>
          <div className="order-4 space-y-4 empty:hidden">
            <JobFormsSummary packet={packet} problems={formProblems} />
          </div>
          <div className="order-8 empty:hidden">
            <AroundTheJob packet={packet} more={more} />
          </div>
        </div>
        <div className="contents min-w-0 lg:block lg:space-y-4">
          <div className="order-2 empty:hidden">
            <Crew packet={packet} more={more} />
          </div>
          <div className="order-5 empty:hidden">
            <Equipment packet={packet} more={more} />
          </div>
          <div className="order-6 empty:hidden">
            <Photos packet={packet} openTab={openTab} />
          </div>
          <div className="order-7 empty:hidden">
            <SiteAndContact packet={packet} more={more} />
          </div>
        </div>
      </div>
      {error ? (
        <p role="status" className="font-sans text-[13px] leading-6 text-[#A1A1AA]">
          The description of the work, site details and nearby jobs could not be loaded.{" "}
          <button type="button" onClick={reload} className={LINK}>
            Try again
          </button>
        </p>
      ) : null}
      <RecordMissing
        openTab={openTab}
        items={[
          more && !more.work.length && { text: "No description of the work" },
          !packet.location && !packet.siteText && { text: "No site recorded" },
          !crewRows(packet) && { text: "No crew or equipment recorded", tab: "crew" },
          !packet.forms.length && { text: "No safety forms filed", tab: "forms" },
          !packet.charges.documents.length && !billed && { text: isFinished(packet) ? "Not billed" : "Nothing billed yet", tab: "billing" },
          !packet.quote && (onLinkQuote ? { text: "No quote linked: link one", onClick: onLinkQuote } : { text: "No quote linked" }),
          !packet.photos.count && { text: "No photos", tab: "photos" },
        ]}
      />
    </>
  );
}

/** "Sep 25, 2026: Work order made, worked" and so on, left to right. */
function JobDays({ packet }: { packet: CrmJobPacket }) {
  const days = jobDates(packet);
  // One date alone is already in the header.
  if (days.flatMap((day) => day.what).length < 2) return null;
  return (
    <ol aria-label="What happened" className="flex flex-col gap-x-8 gap-y-2 rounded-xl border-[0.5px] border-[#27272A] px-4 py-3 font-sans text-[14px] leading-5 sm:flex-row sm:flex-wrap">
      {days.map(({ from, to, what }) => (
        <li key={`${from}-${to}`} className="min-w-0">
          <span className="block text-[13px] text-[#A1A1AA]">
            {formatYardDate(from)}
            {to !== from ? ` – ${formatYardDate(to)}` : null}
          </span>
          <span className="text-[#E4E4E7]">{what.map((text, index) => (index ? text.toLowerCase() : text)).join(", ")}</span>
        </li>
      ))}
    </ol>
  );
}

/** What the forms say was done, then the facts of the client's work order. */
function WorkDone({ packet, more }: { packet: CrmJobPacket; more: CrmJobOverview | null }) {
  const { jobInfo } = packet;
  const [all, setAll] = React.useState(false);
  const work = more?.work ?? [];
  const subcategory = known(jobInfo.subcategory);
  // The create form keeps some answers as text; lines starting with "[" are the app's own markers (hold, cancel, PO).
  const typed = packet.imported ? [] : (packet.notes ?? "").split("\n").filter((line) => line.trim() && !line.startsWith("["));
  const notes = [...typed, ...(more?.closeoutNote ? [more.closeoutNote] : []), ...(more?.notes ?? []).map((note) => sentenceCase(note.text))];
  const scope = packet.scope?.trim();
  const facts = [
    { label: packet.imported ? "Subcategory" : "Job title", value: subcategory && sentenceCase(subcategory) },
    { label: "Extra forms for this job", value: packet.requiredForms?.length ? packet.requiredForms.map((name) => formText(name)).join(", ") : null },
    // A client job keeps only its first day here; the header has all its dates.
    { label: "Start", value: packet.imported ? null : packet.scheduledStart },
    { label: "End", value: packet.imported ? null : packet.scheduledEnd },
    { label: "Rig number", value: packet.rigNumber },
    { label: "Approved by", value: known(packet.approvedBy) && personCase(packet.approvedBy) },
    { label: "Office owner", value: known(packet.assignedRep?.name) },
    { label: "Work order form no.", value: packet.submissionNumber },
    {
      label: "Work order written at",
      value: packet.formLocation ? <OutLink href={mapUrl(packet.formLocation.lat, packet.formLocation.lng)}>Open map</OutLink> : null,
    },
  ];
  const texts = work.length > 0 || notes.length > 0 || Boolean(scope);
  if (!texts && !facts.some((fact) => fact.value)) return null;
  return (
    <RecordPanel title={work.length ? "Work done" : "Job"} icon="lightning">
      {texts ? (
        <div className="mb-4 space-y-3 border-b-[0.5px] border-[#27272A] pb-4 font-sans text-[15px] leading-6 text-[#E4E4E7] last:mb-0 last:border-b-0 last:pb-0">
          {work.length ? (
            <ul className="space-y-1.5">
              {(all ? work : work.slice(0, 3)).map((note) => (
                <li key={note.formId + note.text} className="break-words">
                  {sentenceCase(note.text)}
                  {/* One text describes the whole job; of several, the day tells them apart. */}
                  {work.length > 1 && note.date ? <span className="text-[13px] text-[#A1A1AA]"> · {formatYardDate(note.date)}</span> : null}
                </li>
              ))}
            </ul>
          ) : null}
          {work.length > 3 ? (
            <button type="button" aria-expanded={all} onClick={() => setAll((v) => !v)} className={cn("text-[13px] text-[#A1A1AA] hover:text-[#E4E4E7]", LINK)}>
              {all ? "Show fewer" : `Show all ${work.length} descriptions`}
            </button>
          ) : null}
          {scope ? (
            <div>
              <p className="text-[13px] leading-5 text-[#A1A1AA]">Scope</p>
              <p className="whitespace-pre-line break-words text-[14px]">{sentenceCase(scope)}</p>
            </div>
          ) : null}
          {notes.length ? (
            <div>
              <p className="text-[13px] leading-5 text-[#A1A1AA]">Notes</p>
              <p className="whitespace-pre-line break-words text-[14px]">{notes.slice(0, 5).join("\n")}</p>
            </div>
          ) : null}
        </div>
      ) : null}
      <Facts items={facts} className="grid-cols-2 sm:grid-cols-3" />
    </RecordPanel>
  );
}

function Billed({ packet, openTab }: { packet: CrmJobPacket; openTab: Props["openTab"] }) {
  const { billed, waiting, documents } = packet.charges;
  const lines = billedLines(packet);
  if (!documents.length && billed == null && waiting == null && !packet.quote) return null;
  const total = billed ?? waiting;
  return (
    <RecordPanel
      title={billed == null && waiting != null ? "Waiting for approval" : billed == null ? "Billing" : "Billed"}
      icon="chart"
      trailing={total == null ? null : <span className="font-sans text-[18px] font-[590] tabular-nums text-white">{money(total)}</span>}
    >
      {packet.quote ? (
        <div className={lines.length ? "mb-4 border-b-[0.5px] border-[#27272A] pb-4" : undefined}>
          <QuoteFacts packet={packet} />
        </div>
      ) : null}
      {billed != null && waiting != null ? <p className="mb-3 font-sans text-[14px] text-[#FFB900]">{money(waiting)} more waits for approval</p> : null}
      {lines.length ? (
        <RecordRows
          items={lines.slice(0, FIRST_LINES)}
          getKey={(_, index) => String(index)}
          render={(line) => (
            <RelatedRow
              title={sentenceCase(splitItem(line.item).name)}
              meta={[
                line.office ? `By the office: ${line.office.reason}` : [quantityLabel(line), line.unitPrice == null ? null : money(line.unitPrice)].filter(Boolean).join(" × "),
                <RecordLink key="ticket" href={line.ticketId ? `/operations/sales-tickets/${line.ticketId}` : null}>
                  {line.document}
                </RecordLink>,
              ]}
              trailing={line.total == null ? null : <span className="tabular-nums">{money(line.total)}</span>}
            />
          )}
        />
      ) : (
        <ul className="space-y-1 font-sans text-[14px] leading-5 text-[#E4E4E7]">
          {documents.map((doc, index) => (
            <li key={index}>
              <RecordLink href={doc.ticketId ? `/operations/sales-tickets/${doc.ticketId}` : null}>{[doc.name, doc.number].filter(Boolean).join(" ")}</RecordLink>
              <span className="text-[#A1A1AA]"> · No lines on file</span>
            </li>
          ))}
        </ul>
      )}
      {documents.length ? (
        <TabButton onClick={() => openTab("billing")}>{lines.length > FIRST_LINES ? `See all ${lines.length} lines` : "Open billing"}</TabButton>
      ) : null}
    </RecordPanel>
  );
}

function Crew({ packet, more }: { packet: CrmJobPacket; more: CrmJobOverview | null }) {
  return (
    <RelatedList
      title="Crew"
      icon="lightning"
      items={packet.crew}
      getKey={(person) => person.id ?? person.name}
      render={(person) => (
        <RelatedRow
          title={<RecordLink href={person.id ? `/hr/employees/${person.id}` : null}>{personCase(person.name)}</RecordLink>}
          meta={[person.id ? more?.roles[person.id] : "Not matched to an employee"]}
          trailing={person.hours == null ? null : `${person.hours} h`}
        />
      )}
    />
  );
}

function Equipment({ packet, more }: { packet: CrmJobPacket; more: CrmJobOverview | null }) {
  return (
    <RelatedList
      title="Equipment"
      icon="cycle"
      items={jobAssets(packet.fleetAssets ?? [], more?.assets ?? [])}
      getKey={(asset) => asset.code}
      render={(asset) => (
        <RelatedRow
          title={<RecordLink href={`/fleet/assets/${encodeURIComponent(asset.code)}`}>{asset.code}</RecordLink>}
          meta={[asset.type && sentenceCase(asset.type), asset.model]}
        />
      )}
    />
  );
}

function Photos({ packet, openTab }: { packet: CrmJobPacket; openTab: Props["openTab"] }) {
  const photos = newestPhotos(packet.photos.items ?? [], FIRST_PHOTOS);
  if (!photos.length) return null;
  return (
    <RecordPanel title={`Photos · ${packet.photos.count}`} icon="document">
      <ul className="grid grid-cols-3 gap-2 sm:grid-cols-6 lg:grid-cols-3 xl:grid-cols-6">
        {photos.map((photo) => (
          <li key={photo.url}>
            <a href={photo.url} target="_blank" rel="noreferrer">
              <img
                src={photo.url}
                alt={sentenceCase([photo.formName, photo.columnName?.replace(/_/g, " ")].filter(Boolean).join(", ")) || "Job photo"}
                loading="lazy"
                className="aspect-square w-full rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] object-cover"
              />
            </a>
          </li>
        ))}
      </ul>
      {packet.photos.count > photos.length ? <TabButton onClick={() => openTab("photos")}>See all {packet.photos.count} photos</TabButton> : null}
    </RecordPanel>
  );
}

const mapUrl = (lat: number, lng: number) => `https://www.google.com/maps?q=${lat},${lng}`;

function SiteAndContact({ packet, more }: { packet: CrmJobPacket; more: CrmJobOverview | null }) {
  const contact = known(packet.jobInfo.contact);
  const phone = more?.contact.phone ?? packet.jobInfo.phone;
  const site = more?.site;
  // 0,0 is "not filled in", not a place in the ocean.
  const at = site && Number(site.latitude) && Number(site.longitude) ? `${Number(site.latitude)},${Number(site.longitude)}` : null;
  const siteName = packet.location?.name ?? packet.siteText;
  return (
    <SitePanel
      items={[
        {
          label: "Contact",
          value:
            contact || phone || more?.contact.email ? (
              <>
                {contact ? <RecordLink href={packet.contactId ? `/crm/contacts/${packet.contactId}` : null}>{personCase(contact)}</RecordLink> : null}
                {more?.contact.role ? <span className="block text-[13px] text-[#A1A1AA]">{sentenceCase(more.contact.role)}</span> : null}
                {phone ? <PhoneLink phone={phone} className="block w-fit" /> : null}
                <EmailLink email={more?.contact.email} />
              </>
            ) : null,
        },
        {
          label: "Customer",
          value:
            more?.contact.customerPhone || more?.contact.customerEmail ? (
              <>
                {more.contact.customerPhone && more.contact.customerPhone !== phone ? <PhoneLink phone={more.contact.customerPhone} className="block w-fit" /> : null}
                <EmailLink email={more.contact.customerEmail} />
              </>
            ) : null,
        },
        {
          label: "Site",
          value: siteName ? (
            <>
              <RecordLink href={packet.location ? `/crm/locations/${packet.location.id}` : null}>{nameCase(siteName)}</RecordLink>
              {site ? (
                <span className="block text-[13px] text-[#A1A1AA]">
                  {[site.city && personCase(site.city), site.county && `${personCase(site.county)}${/county/i.test(site.county) ? "" : " County"}`, site.state].filter(Boolean).join(", ")}
                </span>
              ) : null}
            </>
          ) : null,
        },
        {
          label: "Find the site",
          value: at ? (
            <>
              <OutLink href={`https://www.google.com/maps?q=${at}`}>Map</OutLink>
              {" · "}
              <OutLink href={`https://www.google.com/maps/dir/?api=1&destination=${at}`}>Directions</OutLink>
            </>
          ) : null,
        },
        { label: "Contact at the site", value: known(site?.siteContact) && personCase(site!.siteContact!) },
        { label: "Getting in", value: site?.accessNotes },
      ]}
    />
  );
}

function SitePanel({ items }: { items: React.ComponentProps<typeof Facts>["items"] }) {
  if (!items.some((item) => item.value)) return null;
  return (
    <RecordPanel title="Site and contact" icon="document">
      <Facts items={items} className="grid-cols-2" />
    </RecordPanel>
  );
}

function AroundTheJob({ packet, more }: { packet: CrmJobPacket; more: CrmJobOverview | null }) {
  if (!more) return null;
  const near = (job: CrmJobOverview["earlier"]) =>
    job ? (
      <>
        <RecordLink href={`/operations/work-orders/${job.id}`}>{job.code}</RecordLink>
        <span className="block text-[13px] text-[#A1A1AA]">{[formatYardDate(job.date), job.jobType && sentenceCase(job.jobType)].filter(Boolean).join(" · ")}</span>
      </>
    ) : null;
  const { balance } = more;
  return (
    <RecordPanel title="Around this job" icon="cycle">
      <Facts
        className="grid-cols-2"
        items={[
          { label: "Job before, same site", value: near(more.earlier) },
          { label: "Job after, same site", value: near(more.later) },
          {
            label: "This site",
            value:
              more.siteJobs > 1 ? (
                <RecordLink href={`/operations/work-orders?locationId=${packet.location?.id}`}>{count(more.siteJobs, "job")}</RecordLink>
              ) : more.siteJobs === 1 ? (
                "The only job here"
              ) : null,
          },
          {
            label: nameCase(packet.customer.name),
            value:
              more.customerJobs > 1 ? (
                <RecordLink href={`/operations/work-orders?customerId=${packet.customer.id}`}>{count(more.customerJobs, "job")}</RecordLink>
              ) : (
                "Their only job"
              ),
          },
          {
            label: "Customer balance",
            value: balance ? (
              <>
                <RecordLink href={`/crm/accounts/${packet.customer.id}?tab=billing`}>
                  {balance.owed === 0 ? "Nothing owed" : balance.owed < 0 ? `${money(-balance.owed)} credit` : `${money(balance.owed)} owed`}
                </RecordLink>
                {balance.overdue > 0 ? (
                  <span className="block text-[13px] text-[#FFB900]">
                    {money(balance.overdue)} overdue{balance.daysOverdue > 0 ? `, ${count(balance.daysOverdue, "day")}` : ""}
                  </span>
                ) : null}
              </>
            ) : null,
          },
        ]}
      />
    </RecordPanel>
  );
}
