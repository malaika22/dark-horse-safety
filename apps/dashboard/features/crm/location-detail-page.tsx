"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardBadge, DashboardToolbarButton, nameCase, personCase, sentenceCase } from "@dark-horse-safety/ui";
import { ApiError } from "@dark-horse-safety/api-client";
import { crmApi, type CrmLocationOverview } from "@/lib/crm-api";
import { assetUrl } from "@/lib/api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { listBackHref, useUrlParams } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { useSetHeaderActions, useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { useCanManage } from "@/features/app-shell/managers-only";
import { SitePickerMap } from "@/features/maps/site-maps";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { EmailLink, PhoneLink } from "@/features/records/contact-links";
import { AccountHistory } from "@/features/records/history-timeline";
import { RecordList } from "@/features/records/record-list";
import { EmptyLine, Facts, MapLink, RecordEmpty, RecordHeader, RecordLink, RecordMenu, RecordMissing, RecordNeighbors, RecordPanel, RecordRows, money } from "@/features/records/record-parts";
import { RecordTabs, useRecordTab } from "@/features/records/record-tabs";
import { RecordSkeleton } from "@/features/loading/skeletons";
import { ActivityRow, FormsTab, JobRow, JobsTab, TextButton, count, pageOf } from "./customer-tabs";
import { QuoteRow } from "./customer-quotes";
import { NotesPanel } from "./notes-panel";
import { RouteRulesPage } from "./route-rules-page";
import { useCrmDialogs } from "./use-crm-dialogs";

type Site = CrmLocationOverview;

const RADIUS_FROM: Record<Site["clockIn"]["source"], string> = {
  SITE_RULE: "From the route rule of this site",
  SITE: "Set on this site",
  CUSTOMER_RULE: "From the customer's route rule for all sites",
  CUSTOMER: "Set on the customer",
  DEFAULT: "The usual radius: none is set for this site or its customer",
};
const feet = (ft: number) => (ft >= 5280 ? `${(ft / 5280).toLocaleString("en-US", { maximumFractionDigits: 2 })} mi` : `${ft.toLocaleString("en-US")} ft`);
const day = (ymd: string) => formatYardDate(`${ymd.slice(0, 10)}T00:00:00.000Z`);

/** Previous / Next opens another site in the same place: a new key starts it clean, on its own address. */
export function LocationDetailPage({ locationId }: { locationId: string }) {
  return <SitePage key={locationId} locationId={locationId} />;
}

function SitePage({ locationId }: { locationId: string }) {
  const router = useRouter();
  const canManage = useCanManage();
  const [tab, setTab] = useRecordTab();
  const { askConfirm, dialogs } = useCrmDialogs();
  const [site, setSite] = React.useState<Site | null>(null);
  const [error, setError] = React.useState<{ message: string; missing: boolean } | null>(null);
  const [version, setVersion] = React.useState(0);

  // Same root as the list (Accounts / Locations / Wells).
  useSetHeaderBreadcrumb(site ? `Accounts / Locations / Wells / ${site.name}` : "Accounts / Locations / Wells / Detail");
  useSetHeaderActions(null, [locationId]);

  const reload = () => {
    setError(null);
    setVersion((v) => v + 1);
  };

  // A reload keeps the page (and the open tab) on screen until the new data is in.
  React.useEffect(() => {
    let live = true;
    crmApi
      .getLocationOverview(locationId)
      .then((res) => live && setSite(res.data))
      .catch((err: unknown) => {
        if (!live) return;
        toastApiError(err);
        setError({ message: err instanceof Error ? err.message : "Failed to load this site", missing: err instanceof ApiError && err.status === 404 });
      });
    return () => {
      live = false;
    };
  }, [locationId, version]);

  if (!site) {
    return (
      <OpsDetailStateGate
        loading={!error}
        skeleton={<RecordSkeleton what="the site" facts={5} tabs={7} />}
        error={error?.message}
        errorTitle={error?.missing ? "Site not found" : undefined}
        backHref={error?.missing ? listBackHref("/crm/locations") : undefined}
        onRetry={error?.missing ? undefined : reload}
      >
        {null}
      </OpsDetailStateGate>
    );
  }

  const { counts, neighbors, customer, clockIn } = site;
  const archived = site.status === "ARCHIVED";
  const hasGps = site.latitude != null && site.longitude != null;
  const customerName = customer ? nameCase(customer.name) : "the customer";
  const visited = site.lastVisitedAt ?? site.clientLastJobDate;

  const archive = async () => {
    const ok = await askConfirm({ title: "Archive site", description: "Archive this site? It leaves every list in the app.", confirmLabel: "Archive", destructive: true });
    if (!ok) return;
    try {
      await crmApi.archiveLocation(locationId);
      toastSuccess("Site archived");
      router.push(listBackHref("/crm/locations"));
    } catch (err) {
      toastApiError(err);
    }
  };
  const saveNote = async (entry: string) => {
    await crmApi.updateLocation(locationId, { accessNotes: [site.accessNotes?.trim(), entry].filter(Boolean).join("\n\n") });
    reload();
  };

  const jobHref = `/operations/work-orders/new?customerId=${site.customerId}&locationId=${locationId}`;
  const quoteHref = `/crm/quotes/new?customerId=${site.customerId}`;
  const activityHref = `/crm/sales/new?customerId=${site.customerId}&locationId=${locationId}`;
  const directions = () => window.open(`https://www.google.com/maps/dir/?api=1&destination=${site.latitude},${site.longitude}`, "_blank", "noopener,noreferrer");
  const menu = [
    { id: "edit", label: "Edit site", onSelect: () => router.push(`/crm/locations/${locationId}/edit`) },
    ...(hasGps ? [{ id: "map", label: "View on map", onSelect: () => router.push(`/crm/locations?site=${locationId}`) }] : []),
    { id: "activity", label: "Log activity", onSelect: () => router.push(activityHref) },
    { id: "quote", label: "New quote", onSelect: () => router.push(quoteHref) },
    ...(canManage && !archived && !site.imported ? [{ id: "archive", label: "Archive site", destructive: true, onSelect: () => void archive() }] : []),
  ];
  const openNeighbor = (id: string | null) => (id ? () => router.push(`/crm/locations/${id}${tab ? `?tab=${encodeURIComponent(tab)}` : ""}`) : null);
  const newRuleHref = `/crm/route-rules/new?customerId=${site.customerId}&locationId=${locationId}`;

  return (
    <OpsDetailStateGate>
      <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
        <RecordHeader
          title={nameCase(site.name)}
          code={`Site · ${site.code}`}
          neighbors={
            <RecordNeighbors
              what="site"
              position={archived ? undefined : neighbors.position}
              total={neighbors.total}
              onPrevious={openNeighbor(neighbors.prevId)}
              onNext={openNeighbor(neighbors.nextId)}
            />
          }
          status={site.status === "ACTIVE" ? undefined : { label: sentenceCase(site.status.replace(/_/g, " ")), variant: "neutral" }}
          clientRecord={site.imported ? "From the client's records; its details can be edited" : false}
          problem={
            hasGps
              ? null
              : {
                  tone: "warning",
                  text: (
                    <>
                      No coordinates. Clock-in cannot be checked here. <RecordLink href={`/crm/locations/${locationId}/edit`}>Add them</RecordLink>
                    </>
                  ),
                }
          }
          facts={[
            { label: "Customer", value: customer ? <RecordLink href={`/crm/accounts/${customer.id}`}>{customerName}</RecordLink> : null },
            { label: "County", value: [site.county ? nameCase(site.county) : null, site.state].filter(Boolean).join(", ") },
            {
              label: "Last visited",
              value: visited ? (
                <>
                  {day(visited)}
                  {site.lastVisitedAt ? null : <span className="block text-[13px] text-[#A1A1AA]">From the client&apos;s job list; no work order here</span>}
                </>
              ) : (
                "Not visited yet"
              ),
            },
            { label: "Work orders", value: counts.jobs ? counts.jobs.toLocaleString("en-US") : "None" },
            { label: "Billed", value: site.billed.jobs ? money(site.billed.total) : null },
          ]}
          actions={
            <>
              <RecordMenu items={menu} />
              {hasGps ? <DashboardToolbarButton onClick={directions}>Directions</DashboardToolbarButton> : null}
              {canManage && !archived ? (
                <DashboardToolbarButton variant="primary" onClick={() => router.push(jobHref)}>
                  New work order
                </DashboardToolbarButton>
              ) : null}
            </>
          }
        />

        {archived ? <EmptyLine>Archived: this site is off the active lists</EmptyLine> : null}
        <RecordTabs
          label={`Site ${site.name}`}
          value={tab}
          onChange={setTab}
          tabs={[
            { id: "overview", label: "Overview", render: () => <Overview site={site} openTab={setTab} onNote={saveNote} newRuleHref={newRuleHref} /> },
            {
              id: "work-orders",
              label: "Work orders",
              count: counts.jobs,
              empty: !counts.jobs && {
                icon: "lightning",
                title: "No work orders at this site",
                why: site.clientLastJobDate ? `The client's job list has a job here on ${day(site.clientLastJobDate)}, with no work order behind it.` : null,
                later: "Work orders at this site show here, newest first.",
                action: canManage && !archived && { label: "New work order", href: jobHref },
                link: customer && { label: `Work orders of ${customerName}`, href: `/crm/accounts/${customer.id}?tab=jobs` },
              },
              render: () => (
                <>
                  <p className="font-sans text-[13px] leading-5 text-[#A1A1AA]">
                    {site.billed.jobs ? `${money(site.billed.total)} billed on ${count(site.billed.jobs, "job")}.` : "Nothing billed on these work orders."}
                  </p>
                  <JobsTab of={{ locationId }} openJobs={counts.openJobs} at="site" />
                </>
              ),
            },
            {
              id: "forms",
              label: "Safety forms",
              count: counts.forms,
              empty: !counts.forms && {
                icon: "clipboard",
                title: "No safety forms for this site",
                why: counts.jobs ? "None of the jobs at this site has a JSA or a permit on file." : "This site has no jobs yet.",
                later: archived ? null : "JSAs and permits filed on jobs at this site show here.",
              },
              render: () => <FormsTab of={{ locationId }} />,
            },
            {
              id: "quotes",
              label: "Quotes",
              count: counts.quotes,
              empty: !counts.quotes && {
                title: "No quotes for this site",
                why: "A quote names a customer, not a site. It counts here once it became a job at this site.",
                action: !archived && { label: "New quote", href: quoteHref },
                link: customer && counts.customerQuotes > 0 && { label: `${count(counts.customerQuotes, "quote")} of ${customerName}`, href: `/crm/accounts/${customer.id}?tab=quotes` },
              },
              render: () => <QuotesTab site={site} />,
            },
            {
              id: "activity",
              label: "Activity",
              count: counts.activities,
              empty: !counts.activities && {
                icon: "activity",
                title: "No activity at this site",
                why: site.imported ? "The client's call logs name a customer, not a site." : null,
                later: "Calls and visits logged for this site show here.",
                action: !archived && { label: "Log activity", href: activityHref },
                link: customer && { label: `Activity of ${customerName}`, href: `/crm/accounts/${customer.id}?tab=activity` },
              },
              render: () => <ActivityTab locationId={locationId} />,
            },
            {
              id: "rules",
              label: "Rules",
              count: counts.rules,
              empty: !counts.rules && {
                icon: "clipboard",
                title: "No route rules for this site",
                why: `Clock-in is checked at ${feet(clockIn.ft)}. ${RADIUS_FROM[clockIn.source]}.`,
                later: "A rule can set another radius, a clock-in window and the travel time.",
                action: canManage && !archived && { label: "Add route rule", href: newRuleHref },
              },
              render: () => (
                <>
                  <p className="font-sans text-[13px] leading-5 text-[#A1A1AA]">
                    Clock-in radius here: {feet(clockIn.ft)}. A rule for this site goes before the site&apos;s own radius, then the customer&apos;s rule for all sites, then the radius set on the customer, then 500 ft.
                  </p>
                  <RouteRulesPage site={{ locationId, customerId: site.customerId }} onChanged={reload} />
                </>
              ),
            },
            { id: "history", label: "History", count: counts.history, render: () => <AccountHistory type="LOCATION" id={locationId} count={counts.history} /> },
          ]}
        />
      </div>
      {dialogs}
    </OpsDetailStateGate>
  );
}

function Overview({ site, openTab, onNote, newRuleHref }: { site: Site; openTab: (id: string) => void; onNote: (entry: string) => Promise<unknown>; newRuleHref: string }) {
  const canManage = useCanManage();
  const { counts, clockIn, gpsFlags, siteContactRef: person, nextJob } = site;
  const { rule } = clockIn;
  const hasGps = site.latitude != null && site.longitude != null;
  const coords = hasGps ? { lat: Number(site.latitude), lng: Number(site.longitude) } : null;
  const photos = Array.isArray(site.sitePhotos) ? site.sitePhotos.filter((photo): photo is string => typeof photo === "string") : [];
  return (
    <>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <div className="min-w-0 space-y-4">
          <RecordPanel title="Site" icon="document">
            {coords ? (
              <div className="mb-4">
                <SitePickerMap coords={coords} radiusMiles={clockIn.ft / 5280} className="aspect-[16/9] w-full rounded-lg" />
              </div>
            ) : null}
            <Facts
              items={[
                { label: "Coordinates", value: coords ? <MapLink lat={coords.lat} lng={coords.lng}>{`${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}`}</MapLink> : "Not set" },
                { label: "City", value: site.city ? nameCase(site.city) : null },
                { label: "Site contact", value: person ? <RecordLink href={person.archivedAt ? null : `/crm/contacts/${person.id}`}>{personCase(person.fullName)}</RecordLink> : site.siteContact ? personCase(site.siteContact) : null },
                { label: "Contact's phone", value: person?.mobile || person?.officePhone ? <PhoneLink phone={person.mobile || person.officePhone} /> : null },
                { label: "Contact's email", value: person?.email ? <EmailLink email={person.email} /> : null },
                { label: "Site type", value: site.siteType ? sentenceCase(site.siteType) : null },
                { label: "API number", value: site.apiNumber },
                { label: "Well or pad number", value: site.wellPadNumber },
                {
                  label: "Next visit",
                  value: nextJob ? (
                    <>
                      <RecordLink href={`/operations/work-orders/${nextJob.id}`}>{nextJob.code}</RecordLink>, {formatYardDate(nextJob.serviceDate)}
                    </>
                  ) : null,
                },
                { label: "Open work orders", value: counts.openJobs || null },
                { label: "Added", value: site.imported ? null : formatYardDate(site.createdAt) },
              ]}
            />
            {photos.length ? (
              <ul className="mt-4 grid grid-cols-3 gap-2">
                {photos.map((photo, index) => (
                  <li key={photo}>
                    <a href={assetUrl(photo)} target="_blank" rel="noreferrer">
                      {/* eslint-disable-next-line @next/next/no-img-element -- an upload of any size or host */}
                      <img src={assetUrl(photo)} alt={`Site photo ${index + 1}`} className="aspect-square w-full rounded-lg object-cover" />
                    </a>
                  </li>
                ))}
              </ul>
            ) : null}
          </RecordPanel>
          <Emergency site={site} />
          <NotesPanel title="Access notes" notes={site.accessNotes?.trim() ?? ""} empty="No access notes yet" onSave={onNote} />
        </div>
        <div className="min-w-0 space-y-4">
          <RecordPanel title="Clock-in" icon="activity">
            <Facts
              items={[
                {
                  label: "Radius",
                  value: (
                    <>
                      {feet(clockIn.ft)}
                      <span className="block text-[13px] text-[#A1A1AA]">{RADIUS_FROM[clockIn.source]}</span>
                    </>
                  ),
                },
                // The phone goes by the site's own setting.
                { label: "GPS required", value: site.gpsRequired ? "Yes" : rule?.gpsRequired ? "Only in the route rule; the phone goes by the site" : "No" },
                { label: "Clock-in window", value: rule?.clockInWindow },
                { label: "Route from", value: rule?.routeFrom },
                { label: "Travel time", value: rule?.expectedTravelTime },
              ]}
            />
            {gpsFlags.length ? (
              <p className="mt-3 font-sans text-[14px] leading-5 text-[#FFB900]">{count(gpsFlags.length, "GPS flag")} here in the last 30 days. A larger radius may help.</p>
            ) : null}
            {canManage ? (
              <p className="mt-3 font-sans text-[13px] text-[#A1A1AA]">
                <RecordLink href={rule?.locationId ? `/crm/route-rules/${rule.id}/edit?locationId=${site.id}` : newRuleHref}>{rule?.locationId ? "Edit the route rule" : "Add a route rule for this site"}</RecordLink>
              </p>
            ) : null}
          </RecordPanel>
          {counts.jobs ? (
            <RecordPanel title={counts.openJobs ? `Latest work orders · ${counts.openJobs} open` : "Latest work orders"} icon="lightning">
              <RecordRows items={site.latestJobs} getKey={(job) => job.id} render={(job) => <JobRow job={job} at="site" />} />
              {counts.jobs > site.latestJobs.length ? (
                <div className="mt-3">
                  <TextButton onClick={() => openTab("work-orders")}>See {count(counts.jobs, "work order")}</TextButton>
                </div>
              ) : null}
            </RecordPanel>
          ) : null}
          {counts.activities ? (
            <RecordPanel title="Latest activity" icon="activity">
              <RecordRows items={site.latestActivities} getKey={(activity) => activity.id} render={(activity) => <ActivityRow activity={activity} />} />
              {counts.activities > site.latestActivities.length ? (
                <div className="mt-3">
                  <TextButton onClick={() => openTab("activity")}>See {count(counts.activities, "activity", "activities")}</TextButton>
                </div>
              ) : null}
            </RecordPanel>
          ) : null}
        </div>
      </div>
      <RecordMissing
        items={[
          !counts.jobs && { text: "No work orders", tab: "work-orders" },
          !counts.forms && { text: "No safety forms", tab: "forms" },
          !counts.quotes && { text: "No quotes", tab: "quotes" },
          !counts.activities && { text: "No activity", tab: "activity" },
          !counts.rules && { text: "No route rules", tab: "rules" },
        ]}
        openTab={openTab}
      />
    </>
  );
}

/** Who to call, with a mark on the numbers nobody has confirmed. */
function Emergency({ site }: { site: Site }) {
  const number = (kind: string, field: string, value?: string | null, office?: string | null) => {
    if (!value && !office) return null;
    const from = site.emergencySource?.[kind] ?? site.emergencySource?.[field];
    return (
      <>
        <PhoneLink phone={value} />
        {value && from?.label?.toLowerCase().includes("verify") ? (
          <span title={from.source ?? undefined} className="ml-2 inline-block">
            <DashboardBadge variant="warning">{sentenceCase(from.label)}</DashboardBadge>
          </span>
        ) : null}
        {office ? (
          <span className="block text-[13px] text-[#A1A1AA]">
            Not urgent: <PhoneLink phone={office} />
          </span>
        ) : null}
      </>
    );
  };
  const items = [
    { label: "EMS", value: number("ems", "emsEmergency", site.emsEmergency) },
    { label: "Fire", value: number("fire", "fireEmergency", site.fireEmergency, site.fireNonEmergency) },
    { label: "Police", value: number("police", "policeEmergency", site.policeEmergency, site.policeNonEmergency) },
    { label: "Ambulance", value: site.ambulance ? <PhoneLink phone={site.ambulance} /> : null },
    { label: "Nearest hospital", value: site.nearestHospital ? nameCase(site.nearestHospital) : null },
    { label: "Hospital phone", value: number("hospital", "hospitalPhone", site.hospitalPhone) },
    { label: "Hospital address", value: site.hospitalAddress ? nameCase(site.hospitalAddress) : null },
    { label: "Drive to the hospital", value: site.hospitalDriveTime },
    { label: "Where to meet in an emergency", value: site.musterPoint },
    { label: "Evacuation map", value: site.evacuationMapUrl ? <a href={assetUrl(site.evacuationMapUrl)} target="_blank" rel="noreferrer" className="underline decoration-[#52525B] underline-offset-2">Open the map</a> : null },
  ];
  return items.some((item) => item.value) ? (
    <RecordPanel title="Emergency" icon="activity">
      <Facts items={items} />
    </RecordPanel>
  ) : (
    <RecordEmpty icon="activity" title="No emergency numbers for this site" later="EMS, fire, police and the nearest hospital show here once they are added." action={{ label: "Edit site", href: `/crm/locations/${site.id}/edit` }} />
  );
}

const QUOTE_URL = { quotePage: "1" };
function QuotesTab({ site }: { site: Site }) {
  const [url, setUrl] = useUrlParams(QUOTE_URL);
  return (
    <RecordList
      title="Quotes that became a job here"
      icon="document"
      what="quotes"
      listKey={site.id}
      load={(paging) => crmApi.listQuotes({ locationId: site.id, sort: "createdAt", direction: "desc", ...paging })}
      page={pageOf(url.quotePage)}
      onPage={(page) => setUrl({ quotePage: String(page) })}
      getKey={(quote) => quote.id}
      render={(quote) => <QuoteRow quote={quote} />}
      empty="No quotes"
    />
  );
}

const ACTIVITY_URL = { activityPage: "1" };
function ActivityTab({ locationId }: { locationId: string }) {
  const [url, setUrl] = useUrlParams(ACTIVITY_URL);
  return (
    <RecordList
      title="Activity"
      icon="activity"
      what="activity"
      listKey={locationId}
      load={(paging) => crmApi.listSalesActivities({ locationId, sort: "activityAt", direction: "desc", ...paging })}
      page={pageOf(url.activityPage)}
      onPage={(page) => setUrl({ activityPage: String(page) })}
      getKey={(activity) => activity.id}
      render={(activity) => <ActivityRow activity={activity} notes />}
      empty="No activity"
    />
  );
}
