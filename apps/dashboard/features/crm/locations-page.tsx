"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  DashboardSelect,
  DashboardExportMenu,
  DashboardPagination,
  DashboardRowActionMenu,
  DashboardSaveNewViewModal,
  DashboardSaveViewsModal,
  DashboardSearchInput,
  DashboardSortMenu,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  DashboardToolbarIcons,
  type DashboardSortDirection,
  Dialog,
  SheetContent,
  DashboardDateRange,
} from "@dark-horse-safety/ui";
import {
  CrmLocationsListPanel,
  CrmMapPanel,
  CrmViewModeToggle,
  type CrmLocationCard,
  type CrmMapPin,
} from "./crm-map-split-view";
import { CustomerSitesTable } from "./location-sites-table";
import { crmApi, downloadCsv, downloadPdf, downloadXlsx } from "@/lib/crm-api";
import { mapLocationCard } from "@/lib/crm-mappers";
import { kpiCellsFromApi } from "@/lib/crm-ui";
import { useCrmList } from "@/lib/use-crm-list";
import { useCrmLookups, lookupOptions } from "@/lib/use-crm-lookups";
import { useCrmSavedViews } from "@/lib/use-crm-saved-views";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { CrmListLoadGate } from "@/features/crm/crm-list-skeleton";
import { CrmListEmptyState } from "@/features/crm/crm-states";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { LOCATIONS_KPI_SHELL, LOCATIONS_SORT_OPTIONS } from "./crm-constants";
import { openListTab, useUrlParams, useUrlReady, useUrlSearch, useUrlValue } from "@/lib/use-url-search";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { useRecordData } from "@/features/records/record-list";
import { RecordTabs } from "@/features/records/record-tabs";
import { RouteRulesPage } from "./route-rules-page";
import { useCanManage } from "@/features/app-shell/managers-only";

type LocationFilters = {
  customer: string;
  county: string;
  status: string;
  hasOpenJobs: boolean;
  gps: string;
  lastVisitedFrom: string;
  lastVisitedTo: string;
};

const DEFAULT_LOCATION_FILTERS: LocationFilters = {
  customer: "",
  county: "",
  status: "",
  hasOpenJobs: false,
  gps: "",
  lastVisitedFrom: "",
  lastVisitedTo: "",
};

/** Filters, sort, page and view as they sit in the URL (?county=…&sort=lastVisited&page=2&view=list). */
const URL_DEFAULTS = {
  customerId: "", county: "", status: "", openJobs: "", gps: "", from: "", to: "",
  sort: "customer", dir: "asc", page: "1", pageSize: "100", view: "split",
};
type LocationUrlState = typeof URL_DEFAULTS;

function filtersFromUrl(u: LocationUrlState): LocationFilters {
  return {
    customer: u.customerId, county: u.county, status: u.status, hasOpenJobs: u.openJobs === "true",
    gps: u.gps, lastVisitedFrom: u.from, lastVisitedTo: u.to,
  };
}

function filtersToUrl(f: LocationFilters): Partial<LocationUrlState> {
  return {
    customerId: f.customer, county: f.county, status: f.status, openJobs: f.hasOpenJobs ? "true" : "",
    gps: f.gps, from: f.lastVisitedFrom, to: f.lastVisitedTo, page: "1",
  };
}

const VIEW_MODES = ["list", "map", "split"] as const;

const GPS_OPTIONS = [
  { value: "set", label: "GPS Set" },
  { value: "missing", label: "GPS Missing" },
];

function FilterCheckMarkIcon({ className }: { className?: string }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden
      className={className}
    >
      <path
        d="M5 12.5l4.5 4.5L19 7"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function FilterSelectRow({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <p className="min-w-0 shrink truncate font-sans text-[12px] uppercase text-[#E4E4E7]">
        {label}
      </p>
      <div className="relative min-w-0 max-w-[200px] flex-1">
        <DashboardSelect
          aria-label={label}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="h-8 w-full rounded-md border-0 bg-[#18181B] px-2.5 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none"
        >
          <option value="">Any</option>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </DashboardSelect>
      </div>
    </div>
  );
}

function FilterToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <p className="min-w-0 truncate font-sans text-[12px] uppercase text-[#E4E4E7]">
        {label}
      </p>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
          checked ? "bg-[#E4E4E7]" : "bg-[#27272A]"
        }`}
      >
        <span
          className={`absolute h-3.5 w-3.5 rounded-full shadow transition-transform ${
            checked
              ? "translate-x-[18px] bg-[#18181B]"
              : "translate-x-1 bg-[#E4E4E7]"
          }`}
        />
      </button>
    </div>
  );
}

function FilterRangeRow({
  label,
  from,
  to,
  onChange,
}: {
  label: string;
  from: string;
  to: string;
  onChange: (range: { from: string; to: string }) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <p className="min-w-0 shrink truncate font-sans text-[12px] uppercase text-[#E4E4E7]">
        {label}
      </p>
      <DashboardDateRange label={label} from={from} to={to} onChange={onChange} className="h-8 w-full rounded-md border-0 text-[12px]" />
    </div>
  );
}

function LocationsFiltersDrawer({
  open,
  onClose,
  value,
  onChange,
  onApply,
  onClearAll,
  customerOptions,
  countyOptions,
  statusOptions,
}: {
  open: boolean;
  onClose: () => void;
  value: LocationFilters;
  onChange: (f: LocationFilters) => void;
  onApply: () => void;
  onClearAll: () => void;
  customerOptions: { value: string; label: string }[];
  countyOptions: { value: string; label: string }[];
  statusOptions: { value: string; label: string }[];
}) {
  function patch(p: Partial<LocationFilters>) {
    onChange({ ...value, ...p });
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent label="Filters" className="max-w-[360px]">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b-[0.5px] border-[#27272A] px-5 py-4">
          <h2 className="font-sans text-[13px] font-normal uppercase leading-none text-[#E4E4E7] md:text-[13px]">
            Filters
          </h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#E4E4E7] transition-colors hover:bg-[#27272A]"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
              <path
                d="M6 6l12 12M18 6L6 18"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-5 scrollbar-hidden">
          <FilterSelectRow
            label="Customer"
            value={value.customer}
            options={customerOptions}
            onChange={(v) => patch({ customer: v })}
          />
          <FilterSelectRow
            label="County"
            value={value.county}
            options={countyOptions}
            onChange={(v) => patch({ county: v })}
          />
          <FilterSelectRow
            label="Status"
            value={value.status}
            options={statusOptions}
            onChange={(v) => patch({ status: v })}
          />
          <FilterToggleRow
            label="Has Open Jobs?"
            checked={value.hasOpenJobs}
            onChange={(v) => patch({ hasOpenJobs: v })}
          />
          <FilterSelectRow
            label="GPS"
            value={value.gps}
            options={GPS_OPTIONS}
            onChange={(v) => patch({ gps: v })}
          />
          <FilterRangeRow
            label="Last Visited"
            from={value.lastVisitedFrom}
            to={value.lastVisitedTo}
            onChange={({ from, to }) => patch({ lastVisitedFrom: from, lastVisitedTo: to })}
          />
        </div>

        <div className="flex shrink-0 items-center gap-2 border-t-[0.5px] border-[#27272A] px-5 py-4">
          <DashboardToolbarButton
            onClick={onClose}
            className="flex-1 justify-center"
          >
            Close
          </DashboardToolbarButton>
          <DashboardToolbarButton
            onClick={onClearAll}
            className="flex-1 justify-center"
          >
            Clear All
          </DashboardToolbarButton>
          <DashboardToolbarButton
            variant="primary"
            onClick={() => {
              onApply();
              onClose();
            }}
            className="flex-1 justify-center"
          >
            Apply
          </DashboardToolbarButton>
        </div>
      </SheetContent>
    </Dialog>
  );
}

/** CRM → Locations: the sites, and the clock-in and route rules (each site's own are on its Rules tab). */
export function LocationsPage() {
  // The first render may still read the previous page's URL: wait for this page's filters.
  return useUrlReady() ? <LocationsTabs /> : <OpsDetailStateGate loading>{null}</OpsDetailStateGate>;
}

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
    <div className="space-y-4 overflow-x-hidden bg-shell p-5">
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
  const searchParams = useSearchParams();
  const { askConfirm, dialogs } = useCrmDialogs();
  const [query, setQuery] = useUrlSearch();
  // Filters, sort, page and view live in the URL, so refresh, Back and shared links keep them.
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const viewMode = VIEW_MODES.find((m) => m === url.view) ?? "split";
  const setViewMode = (view: (typeof VIEW_MODES)[number]) => setUrl({ view });
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const sortField = url.sort;
  const sortDirection: DashboardSortDirection = url.dir === "desc" ? "desc" : "asc";
  const setSortField = (sort: string) => setUrl({ sort, page: "1" });
  const setSortDirection = (dir: DashboardSortDirection) => setUrl({ dir, page: "1" });
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const appliedFilters = React.useMemo(() => filtersFromUrl(url), [url]);
  const setAppliedFilters = (f: LocationFilters) => setUrl(filtersToUrl(f));
  const [draftFilters, setDraftFilters] = React.useState<LocationFilters>(appliedFilters);
  const activeFilterCount = Object.values(appliedFilters).filter(Boolean).length;
  const filtersApplied = activeFilterCount > 0;
  const [savedViewsOpen, setSavedViewsOpen] = React.useState(false);
  const [saveNewViewOpen, setSaveNewViewOpen] = React.useState(false);
  const {
    savedViews,
    activeViewId,
    setActiveViewId,
    createView,
    deleteView,
  } = useCrmSavedViews("LOCATIONS");

  const { lookups, customers } = useCrmLookups({ includeLocations: false });
  const countyOptions = lookupOptions(lookups, "countiesInUse");
  const statusOptions = lookupOptions(lookups, "locationStatuses");

  const extraParams = React.useMemo(() => {
    const params: Record<string, string | boolean | undefined> = {};
    if (appliedFilters.customer) params.customerId = appliedFilters.customer;
    if (appliedFilters.county) params.county = appliedFilters.county;
    if (appliedFilters.status) params.status = appliedFilters.status;
    if (appliedFilters.gps) params.gps = appliedFilters.gps;
    if (appliedFilters.hasOpenJobs) params.hasOpenJobs = "yes";
    if (appliedFilters.lastVisitedFrom) params.lastVisitedFrom = appliedFilters.lastVisitedFrom;
    if (appliedFilters.lastVisitedTo) params.lastVisitedTo = appliedFilters.lastVisitedTo;
    return Object.keys(params).length ? params : undefined;
  }, [appliedFilters]);

  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 100;
  const setPage = (p: number) => setUrl({ page: String(p) });
  const setPageSize = (size: number) => setUrl({ pageSize: String(size), page: "1" });

  const { rows, total, kpiData, loading, initialLoading, error, reload } = useCrmList({
    list: (p) => crmApi.listLocations(p),
    mapRow: mapLocationCard,
    kpi: () => crmApi.locationsKpi(),
    q: query,
    page,
    pageSize,
    sort: sortField,
    direction: sortDirection,
    extraParams,
  });

  const kpiCells = React.useMemo(() => {
    const inactiveDetail =
      typeof kpiData.inactiveDetail === "string"
        ? kpiData.inactiveDetail
        : undefined;
    const counts: Record<string, number | string> = { ...kpiData };
    delete counts.inactiveDetail;
    const cells = kpiCellsFromApi(LOCATIONS_KPI_SHELL, counts);
    if (!inactiveDetail) return cells;
    return cells.map((cell) =>
      cell.title.toLowerCase() === "inactive"
        ? { ...cell, value: "", meta: inactiveDetail.toUpperCase() }
        : cell,
    );
  }, [kpiData]);

  function currentViewPayload() {
    return {
      filters: appliedFilters,
      sortField,
      sortDirection,
      query,
    };
  }

  function applySavedViewPayload(payload: unknown) {
    if (!payload || typeof payload !== "object") return;
    const p = payload as {
      filters?: LocationFilters;
      sortField?: string;
      sortDirection?: DashboardSortDirection;
      query?: string;
    };
    const nextFilters = { ...DEFAULT_LOCATION_FILTERS, ...p.filters };
    setUrl({
      ...(p.filters ? filtersToUrl(nextFilters) : {}),
      ...(typeof p.sortField === "string" ? { sort: p.sortField } : {}),
      ...(p.sortDirection === "asc" || p.sortDirection === "desc" ? { dir: p.sortDirection } : {}),
      page: "1",
    });
    if (p.filters) setDraftFilters(nextFilters);
    if (typeof p.query === "string") setQuery(p.query);
  }

  const [mapPins, setMapPins] = React.useState<CrmMapPin[]>([]);
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // The map shows the same sites as the list: same search and filters, every page.
        const res = await crmApi.locationsMapPins({ q: query.trim() || undefined, ...extraParams });
        if (cancelled) return;
        setMapPins(
          res.data.map((pin) => {
            const label = pin.label ?? pin.name ?? pin.id;
            // Sites without coordinates can't be plotted; the KPI row counts them as Missing GPS.
            if (pin.latitude == null || pin.longitude == null) return null;
            const gpsMissing =
              pin.latitude == null ||
              pin.longitude == null ||
              /missing|not set|unset|offline/i.test(pin.gpsStatus ?? "");
            const status =
              pin.status === "INACTIVE"
                ? ("inactive" as const)
                : gpsMissing
                  ? ("gps-missing" as const)
                  : ("active" as const);
            return {
              id: pin.id,
              label,
              lat: Number(pin.latitude),
              lng: Number(pin.longitude),
              status,
              geofenced: Boolean(pin.geofenceRadius) && status === "active",
              customer: pin.customer?.name ?? "",
              openJobs: pin.openJobs ?? 0,
              gpsSet: !gpsMissing,
              geofenceRadius: pin.geofenceRadius ?? null,
            };
          }).filter((pin): pin is NonNullable<typeof pin> => pin != null),
        );
      } catch (err) {
        toastApiError(err);
        setMapPins([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [query, extraParams]);

  const displayPins = React.useMemo(() => {
    const enriched =
      rows.length === 0
        ? mapPins
        : mapPins.map((pin) => {
            const row = rows.find((r) => r.id === pin.id);
            if (!row) return pin;
            const gpsMissing = !row.gpsSet;
            const status =
              row.status.label.toUpperCase() === "INACTIVE"
                ? ("inactive" as const)
                : gpsMissing
                  ? ("gps-missing" as const)
                  : ("active" as const);
            return {
              ...pin,
              status,
              geofenced: Boolean(row.geofenceRadius) || pin.geofenced,
              label: row.name || pin.label,
              customer: row.customer,
              openJobs: row.openJobs,
              gpsSet: row.gpsSet,
              geofenceRadius: row.geofenceRadius ?? null,
            };
          });
    return enriched;
  }, [mapPins, rows]);

  async function handleExport() {
    try {
      const res = await crmApi.exportLocations({
        q: query || undefined,
        sort: sortField,
        direction: sortDirection,
        ...extraParams,
      });
      if (!res.data.csv) throw new Error("No CSV");
      downloadCsv(res.data.csv, res.data.filename);
      toastSuccess("Export downloaded");
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleExportPdf() {
    try {
      const res = await crmApi.exportLocations({
        q: query || undefined,
        sort: sortField,
        direction: sortDirection,
        format: "pdf",
        ...extraParams,
      });
      if (!res.data.pdf) throw new Error("No PDF");
      downloadPdf(res.data.pdf, res.data.filename);
      toastSuccess("PDF downloaded");
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleExportExcel() {
    try {
      const res = await crmApi.exportLocations({
        q: query || undefined,
        sort: sortField,
        direction: sortDirection,
        format: "xlsx",
        ...extraParams,
      });
      if (!res.data.xlsx) throw new Error("No Excel file");
      downloadXlsx(res.data.xlsx, res.data.filename);
      toastSuccess("Excel downloaded");
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleArchive(id: string) {
    const ok = await askConfirm({
      title: "Archive location",
      description: "Archive this location? It will be removed from active lists.",
      confirmLabel: "Archive",
      destructive: true,
    });
    if (!ok) return;
    try {
      await crmApi.archiveLocation(id);
      toastSuccess("Location archived");
      reload();
      onChanged();
    } catch (err) {
      toastApiError(err);
    }
  }

  const listCards: CrmLocationCard[] = rows.map((r) => ({
    id: r.id,
    name: r.name,
    customer: r.customer,
    customerId: r.customerId,
    city: r.city,
    openJobs: r.openJobs,
    gpsStatus: r.gpsStatus,
    geofenceRadius: r.geofenceRadius,
    status: r.status,
  }));
  // The server searches and filters; the list shows one page of that result.
  const rangeLabel =
    total > rows.length
      ? `${((page - 1) * pageSize + 1).toLocaleString("en-US")}–${((page - 1) * pageSize + rows.length).toLocaleString("en-US")} of ${total.toLocaleString("en-US")}`
      : `${total.toLocaleString("en-US")}`;
  const showMap = viewMode === "map" || viewMode === "split";
  const showList = viewMode === "list" || viewMode === "split";

  React.useEffect(() => {
    const site = searchParams.get("site");
    if (!site) return;
    setSelectedId(site);
    if (viewMode === "list") setViewMode("split");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when ?site= changes
  }, [searchParams]);

  function openDetails(id: string) {
    router.push(`/crm/locations/${id}`);
  }

  function selectLocation(id: string) {
    setSelectedId(id);
  }

  return (
    <CrmListLoadGate
      loading={loading}
      hasData={!initialLoading}
      error={error}
      onRetry={reload}
      kpiCount={4}
    >
    <div className="space-y-5 overflow-x-hidden">
      <DashboardStatGrid>
        <DashboardStatRow columns={4}>
          {kpiCells.map((cell) => (
            <DashboardStatCell key={cell.title} {...cell} />
          ))}
        </DashboardStatRow>
      </DashboardStatGrid>

      <div className="space-y-3">
        <CrmViewModeToggle value={viewMode} onChange={setViewMode} />
        <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between lg:gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1 sm:max-w-md">
              <DashboardSearchInput
                placeholder="Search Well"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  if (page !== 1) setPage(1);
                }}
              />
            </div>
            <DashboardToolbarButton
              leftIcon={<DashboardToolbarIcons.Filter className="shrink-0" />}
              rightIcon={
                <FilterCheckMarkIcon className="shrink-0 text-[#71717B]" />
              }
              onClick={() => {
                setDraftFilters(appliedFilters);
                setFiltersOpen(true);
              }}
            >
              {activeFilterCount > 0 ? `Filter (${activeFilterCount})` : "Filter"}
            </DashboardToolbarButton>
          </div>
          <div className="flex w-full flex-wrap items-center gap-2.5 sm:w-auto lg:justify-end">
            <DashboardSortMenu
              options={LOCATIONS_SORT_OPTIONS}
              field={sortField}
              direction={sortDirection}
              onFieldChange={setSortField}
              onDirectionChange={setSortDirection}
              showDirectionInTrigger={false}
            />
            <DashboardExportMenu
              items={[
                {
                  id: "view-csv",
                  label: "Export current view • CSV",
                  onSelect: () => void handleExport(),
                },
                {
                  id: "all-csv",
                  label: "Export all • CSV",
                  onSelect: () => void handleExport(),
                },
                {
                  id: "xlsx",
                  label: "Export as Excel",
                  onSelect: () => void handleExportExcel(),
                },
                {
                  id: "pdf",
                  label: "Export as PDF",
                  onSelect: () => void handleExportPdf(),
                },
                {
                  id: "views",
                  label: "Saved views…",
                  onSelect: () => setSavedViewsOpen(true),
                },
              ]}
            />
          </div>
        </div>
      </div>

      <div
        className={
          viewMode === "split"
            ? "grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.45fr)_minmax(300px,0.9fr)]"
            : "grid grid-cols-1 gap-4"
        }
      >
        {showMap ? (
          <CrmMapPanel
            title="Map View"
            subtitle="Customer sites with GPS"
            pins={displayPins}
            selectedId={selectedId}
            onPinClick={(id) => setSelectedId(id || null)}
            onOpenSite={(id) => openDetails(id)}
            size={viewMode === "map" ? "full" : "default"}
            className={viewMode === "map" ? "w-full" : undefined}
          />
        ) : null}
        {showList ? (
          (viewMode === "list" ? rows : listCards).length === 0 ? (
            <CrmListEmptyState
              query={query}
              filtersActive={filtersApplied}
              emptyDescription="Create your first location to get started."
              createLabel="+ New Location"
              createHref="/crm/locations/new"
              onClearFilters={() => {
                setDraftFilters(DEFAULT_LOCATION_FILTERS);
                setAppliedFilters(DEFAULT_LOCATION_FILTERS);
              }}
              onClearSearch={() => setQuery("")}
            />
          ) : viewMode === "list" ? (
            <CustomerSitesTable
              rows={rows}
              totalLabel={rangeLabel}
              onRowClick={openDetails}
            />
          ) : (
            <CrmLocationsListPanel
              cards={listCards}
              countLabel={`Locations · ${rangeLabel}`}
              selectedId={selectedId}
              onCardClick={selectLocation}
              renderCardActions={(card) => (
                <DashboardRowActionMenu
                  items={[
                    {
                      id: "details",
                      label: "View Details",
                      onSelect: () => openDetails(card.id),
                    },
                    {
                      id: "map",
                      label: "View on Map",
                      onSelect: () => {
                        setSelectedId(card.id);
                      },
                    },
                    ...(canManage
                      ? [
                          {
                            id: "archive",
                            label: "Archive / Deactivate",
                            destructive: true,
                            onSelect: () => void handleArchive(card.id),
                          },
                        ]
                      : []),
                  ]}
                />
              )}
            />
          )
        ) : null}
      </div>
      {showList && total > 0 ? (
        <DashboardPagination
          page={Math.min(page, Math.max(1, Math.ceil(total / pageSize)))}
          pageSize={pageSize}
          total={total}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />
      ) : null}

      <LocationsFiltersDrawer
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        value={draftFilters}
        onChange={setDraftFilters}
        onApply={() => setAppliedFilters(draftFilters)}
        onClearAll={() => {
          setDraftFilters(DEFAULT_LOCATION_FILTERS);
          setAppliedFilters(DEFAULT_LOCATION_FILTERS);
        }}
        customerOptions={customers}
        countyOptions={countyOptions}
        statusOptions={statusOptions}
      />

      <DashboardSaveViewsModal
        open={savedViewsOpen}
        onClose={() => setSavedViewsOpen(false)}
        views={savedViews}
        activeViewId={activeViewId}
        onSelectView={(viewId) => {
          setActiveViewId(viewId);
          const view = savedViews.find((v) => v.id === viewId);
          if (view?.payload != null) applySavedViewPayload(view.payload);
          setSavedViewsOpen(false);
        }}
        onSaveNewView={() => setSaveNewViewOpen(true)}
        onViewAction={(viewId, action) => {
          if (action === "delete") void deleteView(viewId);
          if (action === "duplicate") {
            const source = savedViews.find((v) => v.id === viewId);
            if (source) {
              void createView(
                `${source.label} copy`,
                (source.payload as Record<string, unknown> | undefined) ??
                  currentViewPayload(),
              );
            }
          }
        }}
      />

      <DashboardSaveNewViewModal
        open={saveNewViewOpen}
        onClose={() => setSaveNewViewOpen(false)}
        onConfirm={({ name }) => {
          void createView(name, currentViewPayload());
        }}
      />
      {dialogs}
    </div>
    </CrmListLoadGate>
  );
}
