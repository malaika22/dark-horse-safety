"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardBadge, DashboardDateRange, DashboardFilterChips, DashboardPagination, DashboardRowActionMenu, DashboardSearchInput, DashboardToolbarButton, cn, nameCase, sentenceCase } from "@dark-horse-safety/ui";
import { crmApi, type CrmLocation } from "@/lib/crm-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { openListTab, useDebouncedValue, useRememberListUrl, useUrlParams, useUrlReady, useUrlSearch, useUrlValue } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { useCanManage } from "@/features/app-shell/managers-only";
import { CrmListEmptyState } from "@/features/crm/crm-states";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { FilterChoice, RecordSelect, useRecordData } from "@/features/records/record-list";
import { RecordLink } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { RecordTabs } from "@/features/records/record-tabs";
import { FigureRow } from "@/features/records/figures";
import { ListSkeleton, MapBones, Skeleton } from "@/features/loading/skeletons";
import { CrmLocationsListPanel, CrmMapPanel, CrmViewModeToggle } from "./crm-map-split-view";
import { ExportMenu, SavedViews } from "./list-tools";
import { count } from "./quote-parts";
import { RouteRulesPage } from "./route-rules-page";

/** The filters the figures on top set; pressing one replaces the other. */
const NO_FIGURE = { workOrders: "", gps: "" };
/** Only from a saved view or an old link. Shown as a chip to take off. */
const NO_SAVED = { status: "", openJobs: "" };
const NO_FILTERS = { ...NO_FIGURE, ...NO_SAVED, customerId: "", state: "", county: "", from: "", to: "" };
type Filters = typeof NO_FILTERS;
const FILTER_KEYS = Object.keys(NO_FILTERS) as (keyof Filters)[];
/** Filters, sort, page, view and the site picked on the map, as they sit in the URL (?county=…&view=list&site=…). */
const URL_DEFAULTS = { ...NO_FILTERS, sort: "customer", dir: "asc", page: "1", pageSize: "100", view: "split", site: "" };

const SORTS = [
  { value: "customer.asc", label: "Customer, A to Z" },
  { value: "name.asc", label: "Site name, A to Z" },
  { value: "county.asc", label: "County, A to Z" },
  { value: "lastVisited.desc", label: "Last visited, newest first" },
  { value: "lastVisited.asc", label: "Last visited, oldest first" },
];

/** A saved view from before the filters moved has other names for three of them. */
function filtersFromView(saved: Record<string, unknown>): Filters {
  const known: Record<string, unknown> = {
    ...saved,
    customerId: saved.customerId ?? saved.customer,
    openJobs: saved.openJobs || saved.hasOpenJobs ? "true" : "",
    from: saved.from ?? saved.lastVisitedFrom,
    to: saved.to ?? saved.lastVisitedTo,
  };
  return Object.fromEntries(FILTER_KEYS.map((key) => [key, typeof known[key] === "string" ? known[key] : ""])) as Filters;
}

const quiet = "text-[#A1A1AA]";
const plainLink = "no-underline hover:underline focus-visible:underline";
const area = (site: CrmLocation) => [site.county ? nameCase(site.county) : null, site.state].filter(Boolean).join(", ");
const hasGps = (site: CrmLocation) => site.latitude != null && site.longitude != null;

const COLUMNS: RecordColumn<CrmLocation>[] = [
  {
    id: "site",
    header: "Site",
    cell: (site) => (
      <>
        <span className="flex flex-wrap items-center gap-2">
          <RecordLink href={`/crm/locations/${site.id}`} className="font-[510]">
            {nameCase(site.name)}
          </RecordLink>
          {hasGps(site) ? null : <DashboardBadge variant="warning">No GPS</DashboardBadge>}
          {site.status === "ACTIVE" ? null : <DashboardBadge>{sentenceCase(site.status.replace(/_/g, " "))}</DashboardBadge>}
        </span>
        <span className={cn("block", quiet)}>{site.code}</span>
      </>
    ),
  },
  {
    id: "customer",
    header: "Customer",
    cell: ({ customer }) =>
      customer ? (
        <RecordLink href={`/crm/accounts/${customer.id}`} className={plainLink}>
          {nameCase(customer.name)}
        </RecordLink>
      ) : null,
  },
  { id: "county", header: "County", className: "w-[170px]", cell: (site) => area(site) || <span className={quiet}>Not known</span> },
  { id: "jobs", header: "Work orders", className: "w-[120px]", cell: ({ jobs }) => (jobs ? jobs.toLocaleString("en-US") : <span className={quiet}>None</span>) },
  {
    id: "visited",
    header: "Last visited",
    className: "w-[190px]",
    cell: ({ lastVisitedAt, clientLastJobDate }) =>
      lastVisitedAt ? (
        formatYardDate(lastVisitedAt)
      ) : clientLastJobDate ? (
        <>
          {formatYardDate(`${clientLastJobDate}T00:00:00.000Z`)}
          <span className={cn("block", quiet)}>From the client&apos;s job list</span>
        </>
      ) : (
        <span className={quiet}>Not visited yet</span>
      ),
  },
];

/** CRM → Locations: the sites, and the clock-in and route rules (each site's own are on its Rules tab). */
export function LocationsPage() {
  useRememberListUrl();
  // The first render may still read the previous page's URL: wait for this page's filters.
  return useUrlReady() ? <LocationsTabs /> : <ListSkeleton {...SHAPE} look="records" tabs={2} />;
}

const SHAPE = { what: "locations", records: true, tiles: 3, filters: 8, children: <MapBones /> };

function LocationsTabs() {
  const tab = useUrlValue("tab");
  // The whole lists, whatever the filters under the tabs.
  const sites = useRecordData("sites", () => crmApi.listLocations({ page: 1, pageSize: 1 }));
  const rules = useRecordData("rules", () => crmApi.listRouteRules({ page: 1, pageSize: 1 }));
  const recount = React.useCallback(() => {
    sites.reload();
    rules.reload();
    // Both only bump a counter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="space-y-4 overflow-x-hidden bg-shell p-3 sm:p-5">
      <RecordTabs
        label="Locations"
        value={tab}
        onChange={openListTab}
        tabs={[
          { id: "locations", label: "Locations", count: sites.data?.total, render: () => <LocationList onChanged={recount} /> },
          // A tab, not a filter of the sites: a rule for all sites of a customer has no site of its own.
          { id: "rules", label: "Route rules", count: rules.data?.total, render: () => <RouteRulesPage onChanged={recount} /> },
        ]}
      />
    </div>
  );
}

function LocationList({ onChanged }: { onChanged: () => void }) {
  const canManage = useCanManage();
  const router = useRouter();
  const { askConfirm, dialogs } = useCrmDialogs();
  const [query, setQuery] = useUrlSearch();
  const q = useDebouncedValue(query.trim());
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const view = url.view === "list" || url.view === "map" ? url.view : "split";
  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 100;
  /** Another filter starts at the first page. */
  const filter = (patch: Partial<Filters>) => setUrl({ ...patch, page: "1" });

  const asked = {
    q: q || undefined,
    customerId: url.customerId || undefined,
    state: url.state || undefined,
    county: url.county || undefined,
    gps: url.gps || undefined,
    workOrders: url.workOrders || undefined,
    status: url.status || undefined,
    hasOpenJobs: url.openJobs === "true" ? "yes" : undefined,
    lastVisitedFrom: url.from || undefined,
    lastVisitedTo: url.to || undefined,
  };
  const sorted = { ...asked, sort: url.sort, direction: url.dir === "desc" ? ("desc" as const) : ("asc" as const) };
  const list = useRecordData(JSON.stringify([sorted, page, pageSize]), () => crmApi.listLocations({ ...sorted, page, pageSize }));
  const figures = useRecordData(JSON.stringify(asked), () => crmApi.locationFilters(asked));
  // The map shows every site of the list, not only this page.
  const showMap = view !== "list";
  const pins = useRecordData(JSON.stringify([asked, showMap]), () => (showMap ? crmApi.locationsMapPins(asked) : Promise.resolve({ data: [] })));
  const reload = () => {
    list.reload();
    figures.reload();
    pins.reload();
  };

  if (!list.data || !figures.data) {
    const error = list.error ?? figures.error;
    return (
      <OpsDetailStateGate loading={!error} skeleton={<ListSkeleton {...SHAPE} look="bare" />} error={error ?? undefined} onRetry={reload}>
        {null}
      </OpsDetailStateGate>
    );
  }
  const { items: rows, total } = list.data;
  const { all, choices } = figures.data;
  const filtered = Object.values(asked).some(Boolean);

  const archive = async (site: CrmLocation) => {
    const ok = await askConfirm({ title: "Archive site", description: `Archive ${nameCase(site.name)}? It leaves every list in the app.`, confirmLabel: "Archive", destructive: true });
    if (!ok) return;
    try {
      await crmApi.archiveLocation(site.id);
      toastSuccess("Site archived");
      reload();
      onChanged();
    } catch (err) {
      toastApiError(err);
    }
  };
  const rowMenu = (site: CrmLocation) => (
    <DashboardRowActionMenu
      items={[
        { id: "open", label: "Open site", onSelect: () => router.push(`/crm/locations/${site.id}`) },
        ...(hasGps(site) ? [{ id: "map", label: "View on map", onSelect: () => setUrl({ site: site.id, view: view === "list" ? "split" : view }) }] : []),
        ...(canManage ? [{ id: "job", label: "New work order", onSelect: () => router.push(`/operations/work-orders/new?customerId=${site.customerId}&locationId=${site.id}`) }] : []),
        { id: "edit", label: "Edit", onSelect: () => router.push(`/crm/locations/${site.id}/edit`) },
        ...(canManage && !site.imported ? [{ id: "archive", label: "Archive", destructive: true, onSelect: () => void archive(site) }] : []),
      ]}
    />
  );

  const n = (key: keyof typeof NO_FIGURE, value: string) => choices[key].find((choice) => choice.value === value)?.n ?? 0;
  const figure = (label: string, value: number, about: string, patch: Partial<typeof NO_FIGURE>) => {
    const on = url.workOrders === (patch.workOrders ?? "") && url.gps === (patch.gps ?? "");
    return { label, value: value.toLocaleString("en-US"), about, on, onPick: () => filter({ ...NO_FIGURE, ...(on ? {} : patch) }) };
  };
  const chips = [
    url.status ? { id: "status", label: `Status: ${sentenceCase(url.status.replace(/_/g, " "))}`, reset: { status: "" } } : null,
    url.openJobs ? { id: "openJobs", label: "Has open work orders", reset: { openJobs: "" } } : null,
  ].flatMap((chip) => chip ?? []);

  const map = showMap ? (
    pins.error ? (
      <DashboardToolbarButton onClick={pins.reload}>The map could not load. Try again</DashboardToolbarButton>
    ) : !pins.data ? (
      <Skeleton what="the map">
        <MapBones places={0} full={view === "map"} />
      </Skeleton>
    ) : (
      <CrmMapPanel
        pins={pins.data}
        selectedId={url.site || null}
        onPinClick={(site) => setUrl({ site })}
        onOpenSite={(id) => router.push(`/crm/locations/${id}`)}
        full={view === "map"}
      />
    )
  ) : null;

  return (
    <div data-readable className="space-y-4">
      <FigureRow
        figures={[
          figure("All sites", all, "Wells, pads and yards", {}),
          { kind: "job", ...figure("With work orders", n("workOrders", "any"), "At least one job here", { workOrders: "any" }) },
          { kind: "site", tone: "act", ...figure("No GPS", n("gps", "missing"), "Clock-in cannot be checked", { gps: "missing" }) },
        ]}
      />

      <div className="flex flex-wrap items-center gap-2">
        <CrmViewModeToggle value={view} onChange={(next) => setUrl({ view: next })} />
        <DashboardSearchInput
          containerClassName="w-full flex-none sm:w-[260px]"
          aria-label="Search site, customer or county"
          placeholder="Search site, customer or county"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            if (page !== 1) setUrl({ page: "1" });
          }}
        />
        <FilterChoice label="Customer" all="All customers" value={url.customerId} choices={choices.customerId} words={nameCase} onChange={(customerId) => filter({ customerId })} />
        <FilterChoice label="State" all="All states" value={url.state} choices={choices.state} words={(state) => (state === "none" ? "No state" : state)} onChange={(state) => filter({ state, county: "" })} />
        <FilterChoice label="County" all="All counties" value={url.county} choices={choices.county} words={nameCase} onChange={(county) => filter({ county })} />
        <FilterChoice label="GPS" all="With or without GPS" value={url.gps} choices={choices.gps} words={(gps) => (gps === "set" ? "Has GPS" : "No GPS")} onChange={(gps) => filter({ gps })} />
        <FilterChoice
          label="Work orders"
          all="With or without work orders"
          value={url.workOrders}
          choices={choices.workOrders}
          words={(jobs) => (jobs === "any" ? "Has work orders" : "No work orders")}
          onChange={(workOrders) => filter({ workOrders })}
        />
        <DashboardDateRange label="Last visited" from={url.from} to={url.to} onChange={({ from, to }) => filter({ from, to })} />
        <RecordSelect
          label="Sort"
          value={SORTS.some(({ value }) => value === `${url.sort}.${url.dir}`) ? `${url.sort}.${url.dir}` : "customer.asc"}
          onChange={(next) => {
            const [sort, dir] = next.split(".");
            setUrl({ sort, dir, page: "1" });
          }}
          options={SORTS}
        />
        <ExportMenu every="Export every site" load={crmApi.exportLocations} list={sorted} />
        <SavedViews
          entity="LOCATIONS"
          current={{ filters: Object.fromEntries(FILTER_KEYS.map((key) => [key, url[key]])), sortField: url.sort, sortDirection: url.dir, query }}
          onApply={({ filters, sortField, sortDirection, query: saved }) => {
            setUrl({
              ...filtersFromView((filters ?? {}) as Record<string, unknown>),
              ...(typeof sortField === "string" ? { sort: sortField } : {}),
              ...(sortDirection === "asc" || sortDirection === "desc" ? { dir: sortDirection } : {}),
              page: "1",
            });
            if (typeof saved === "string") setQuery(saved);
          }}
        />
      </div>

      {chips.length ? <DashboardFilterChips chips={chips} onRemove={(id) => filter(chips.find((chip) => chip.id === id)?.reset ?? {})} onClearAll={() => filter(NO_SAVED)} /> : null}

      {filtered ? (
        <div className="flex flex-wrap items-center gap-3 font-sans text-[13px] leading-5 text-[#A1A1AA]">
          <span>{count(total, "site")}</span>
          <DashboardToolbarButton
            onClick={() => {
              setQuery("");
              filter(NO_FILTERS);
            }}
          >
            Clear all filters
          </DashboardToolbarButton>
        </div>
      ) : null}

      {rows.length ? (
        <>
          {/* Old rows stay readable but dimmed while the next page loads. */}
          <div
            aria-busy={list.busy}
            className={cn("transition-opacity", list.busy && "pointer-events-none opacity-50", view === "split" && "grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.45fr)_minmax(300px,0.9fr)]")}
          >
            {map}
            {view === "split" ? (
              <CrmLocationsListPanel
                sites={rows}
                selectedId={url.site || null}
                onPick={(site) => setUrl({ site })}
                renderSite={(site) => (
                  <>
                    <span className={cn("block", quiet)}>{[site.customer ? nameCase(site.customer.name) : null, area(site)].filter(Boolean).join(" · ")}</span>
                    <span className={cn("block", quiet)}>
                      {site.jobs ? count(site.jobs, "work order") : "No work orders"}
                      {site.lastVisitedAt ? ` · Last visited ${formatYardDate(site.lastVisitedAt)}` : null}
                    </span>
                  </>
                )}
                renderActions={rowMenu}
              />
            ) : null}
            {view === "list" ? (
              <div className="overflow-x-auto rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 pt-3 sm:px-2 sm:pt-2">
                <RecordTable label="Sites" className="sm:min-w-[960px]" columns={COLUMNS} rows={rows} getKey={(site) => site.id} rowHref={(site) => `/crm/locations/${site.id}`} menu={rowMenu} />
              </div>
            ) : null}
          </div>
          {view === "map" ? null : (
            <DashboardPagination
              page={page}
              pageSize={pageSize}
              total={total}
              onPageChange={(next) => setUrl({ page: String(next) })}
              onPageSizeChange={(size) => setUrl({ pageSize: String(size), page: "1" })}
            />
          )}
        </>
      ) : total ? (
        <DashboardToolbarButton onClick={() => setUrl({ page: "1" })}>Nothing on this page. Go to the first page</DashboardToolbarButton>
      ) : (
        <CrmListEmptyState
          query={q}
          filtersActive={FILTER_KEYS.some((key) => url[key])}
          emptyDescription="Create your first location to get started."
          createLabel="+ New Location"
          createHref="/crm/locations/new"
          onClearFilters={() => filter(NO_FILTERS)}
          onClearSearch={() => setQuery("")}
        />
      )}
      {dialogs}
    </div>
  );
}
