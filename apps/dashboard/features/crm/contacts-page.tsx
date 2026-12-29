"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardBulkSelectBar,
  DashboardDataTable,
  DashboardDrawer,
  DashboardExportMenu,
  DashboardFilterChips,
  DashboardListToolbar,
  DashboardPagination,
  DashboardRowActionMenu,
  DashboardSaveNewViewModal,
  DashboardSaveViewsModal,
  DashboardSearchInput,
  DashboardSortMenu,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardTablePrimaryCell,
  DashboardToolbarButton,
  DashboardToolbarIcons,
  type DashboardDataTableColumn,
  type DashboardSortDirection,
} from "@dark-horse-safety/ui";
import { crmApi, downloadCsv, downloadPdf, downloadXlsx } from "@/lib/crm-api";
import { mapContactRow } from "@/lib/crm-mappers";
import { kpiCellsFromApi } from "@/lib/crm-ui";
import { useCrmList } from "@/lib/use-crm-list";
import { useCrmLookups, lookupOptions, optionLabel } from "@/lib/use-crm-lookups";
import { useCrmSavedViews, type CrmSavedViewItem } from "@/lib/use-crm-saved-views";
import { logContactChannel } from "@/lib/crm-activity-log";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { CrmListLoadGate } from "@/features/crm/crm-list-skeleton";
import { CrmListEmptyState } from "@/features/crm/crm-states";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import {
  CONTACTS_KPI_SHELL,
  CONTACTS_SORT_OPTIONS,
} from "./crm-constants";
import type { ContactRow } from "./crm-types";
import { useUrlParams, useUrlReady, useUrlSearch } from "@/lib/use-url-search";
import { addDaysYmd, yardTodayYmd } from "@/lib/yard-time";
import { useCanManage } from "@/features/app-shell/managers-only";

/* ── filter state ── */
type ContactFilters = {
  customer: string;
  role: string;
  isPrimary: boolean;
  hasEmail: boolean;
  hasPhone: boolean;
  assignedRep: string;
  lastActivityFrom: string;
  lastActivityTo: string;
  /** The "Missing Email" saved view (no drawer control). */
  missingEmail: boolean;
};

const DEFAULT_FILTERS: ContactFilters = {
  customer: "",
  role: "",
  isPrimary: false,
  hasEmail: false,
  hasPhone: false,
  assignedRep: "",
  lastActivityFrom: "",
  lastActivityTo: "",
  missingEmail: false,
};

/** Filters, sort and page as they sit in the URL (?customerId=…&sort=createdAt&page=2). */
const URL_DEFAULTS = {
  customerId: "", role: "", primary: "", hasEmail: "", hasPhone: "", noEmail: "",
  rep: "", from: "", to: "",
  sort: "fullName", dir: "asc", page: "1", pageSize: "25",
};
type ContactUrlState = typeof URL_DEFAULTS;

function filtersFromUrl(u: ContactUrlState): ContactFilters {
  return {
    customer: u.customerId, role: u.role, assignedRep: u.rep,
    isPrimary: u.primary === "true", hasEmail: u.hasEmail === "true", hasPhone: u.hasPhone === "true",
    missingEmail: u.noEmail === "true",
    lastActivityFrom: u.from, lastActivityTo: u.to,
  };
}

function filtersToUrl(f: ContactFilters): Partial<ContactUrlState> {
  const flag = (b: boolean) => (b ? "true" : "");
  return {
    customerId: f.customer, role: f.role, rep: f.assignedRep,
    primary: flag(f.isPrimary), hasEmail: flag(f.hasEmail), hasPhone: flag(f.hasPhone), noEmail: flag(f.missingEmail),
    from: f.lastActivityFrom, to: f.lastActivityTo, page: "1",
  };
}

function daysAgoIso(days: number) {
  return addDaysYmd(yardTodayYmd(), -days);
}

/** Figma default contact saved views (built-in). */
const CONTACT_VIEW_PRESETS: CrmSavedViewItem[] = [
  {
    id: "__preset_all_contacts",
    label: "All Contacts",
    builtin: true,
    payload: { filters: { ...DEFAULT_FILTERS }, query: "" },
  },
  {
    id: "__preset_primary_only",
    label: "Primary Contacts Only",
    builtin: true,
    payload: {
      filters: { ...DEFAULT_FILTERS, isPrimary: true },
      query: "",
    },
  },
  {
    id: "__preset_missing_email",
    label: "Missing Email",
    builtin: true,
    payload: {
      filters: { ...DEFAULT_FILTERS },
      query: "",
      missingEmail: true,
    },
  },
  {
    id: "__preset_no_activity_90",
    label: "No Activity 90 Days",
    builtin: true,
    payload: {
      filters: {
        ...DEFAULT_FILTERS,
        lastActivityTo: daysAgoIso(90),
      },
      query: "",
    },
  },
];

/** What removing each chip resets. */
const CHIP_RESET: Record<string, Partial<ContactFilters>> = {
  customer: { customer: "" },
  role: { role: "" },
  primary: { isPrimary: false },
  email: { hasEmail: false },
  phone: { hasPhone: false },
  rep: { assignedRep: "" },
  from: { lastActivityFrom: "" },
  to: { lastActivityTo: "" },
  "no-email": { missingEmail: false },
};

/* ── filter chips ── */
function chipsFromFilters(
  f: ContactFilters,
  opts: {
    customers: { value: string; label: string }[];
    roles: { value: string; label: string }[];
    reps: { value: string; label: string }[];
  },
) {
  const chips: { id: string; label: string }[] = [];
  if (f.customer.trim())
    chips.push({
      id: "customer",
      label: optionLabel(opts.customers, f.customer.trim()),
    });
  if (f.role.trim())
    chips.push({ id: "role", label: optionLabel(opts.roles, f.role.trim()) });
  if (f.isPrimary) chips.push({ id: "primary", label: "Primary contact" });
  if (f.hasEmail) chips.push({ id: "email", label: "Has email" });
  else if (f.missingEmail) chips.push({ id: "no-email", label: "Missing email" });
  if (f.hasPhone) chips.push({ id: "phone", label: "Has phone" });
  if (f.assignedRep.trim())
    chips.push({
      id: "rep",
      label: optionLabel(opts.reps, f.assignedRep.trim()),
    });
  if (f.lastActivityFrom.trim())
    chips.push({ id: "from", label: `From ${f.lastActivityFrom.trim()}` });
  if (f.lastActivityTo.trim())
    chips.push({ id: "to", label: `To ${f.lastActivityTo.trim()}` });
  return chips;
}

/* ── contacts filters drawer ── */
function ContactsFiltersDrawer({
  open,
  onClose,
  value,
  onChange,
  onApply,
  onClearAll,
  customerOptions,
  roleOptions,
  repOptions,
}: {
  open: boolean;
  onClose: () => void;
  value: ContactFilters;
  onChange: (f: ContactFilters) => void;
  onApply: () => void;
  onClearAll: () => void;
  customerOptions: { value: string; label: string }[];
  roleOptions: { value: string; label: string }[];
  repOptions: { value: string; label: string }[];
}) {
  function patch(p: Partial<ContactFilters>) { onChange({ ...value, ...p }); }

  return (
    <DashboardDrawer
      open={open}
      onClose={onClose}
      title="Filters"
      footer={
        <div className="flex items-center gap-2">
          <DashboardToolbarButton onClick={onClose} className="flex-1 justify-center">
            Close
          </DashboardToolbarButton>
          <DashboardToolbarButton onClick={() => { onClearAll(); }} className="flex-1 justify-center">
            Clear All
          </DashboardToolbarButton>
          <DashboardToolbarButton
            variant="primary"
            onClick={() => { onApply(); onClose(); }}
            className="flex-1 justify-center"
          >
            Apply
          </DashboardToolbarButton>
        </div>
      }
    >
      <div className="space-y-4">
        <FilterSelectRow
          label="Customer"
          value={value.customer}
          options={customerOptions}
          onChange={(v) => patch({ customer: v })}
        />
        {roleOptions.length ? (
          <FilterSelectRow
            label="Role"
            value={value.role}
            options={roleOptions}
            onChange={(v) => patch({ role: v })}
          />
        ) : null}
        <FilterToggleRow
          label="Is Primary Contact?"
          checked={value.isPrimary}
          onChange={(v) => patch({ isPrimary: v })}
        />
        <FilterToggleRow
          label="Has Email?"
          checked={value.hasEmail}
          onChange={(v) => patch({ hasEmail: v })}
        />
        <FilterToggleRow
          label="Has Phone?"
          checked={value.hasPhone}
          onChange={(v) => patch({ hasPhone: v })}
        />
        <FilterSelectRow
          label="Assigned Rep"
          value={value.assignedRep}
          options={repOptions}
          onChange={(v) => patch({ assignedRep: v })}
        />
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
          <p className="shrink-0 font-sans text-[12px] uppercase text-[#E4E4E7]">
            Last Activity
          </p>
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <input
              type="date"
              value={value.lastActivityFrom}
              onChange={(e) => patch({ lastActivityFrom: e.target.value })}
              className="h-8 w-full min-w-0 flex-1 rounded-md border-0 bg-[#18181B] px-2 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none sm:w-[72px] sm:flex-none"
            />
            <span className="font-sans text-[12px] text-[#E4E4E7]" aria-hidden>
              -
            </span>
            <input
              type="date"
              value={value.lastActivityTo}
              onChange={(e) => patch({ lastActivityTo: e.target.value })}
              className="h-8 w-full min-w-0 flex-1 rounded-md border-0 bg-[#18181B] px-2 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none sm:w-[72px] sm:flex-none"
            />
          </div>
        </div>
      </div>
    </DashboardDrawer>
  );
}

function FilterChevronIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M6 9l6 6 6-6"
        stroke="currentColor"
        strokeWidth="1.75"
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
      <p className="shrink-0 font-sans text-[12px] uppercase text-[#E4E4E7]">
        {label}
      </p>
      <div className="relative min-w-0 flex-1 max-w-[200px]">
        <select
          aria-label={label}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="h-8 w-full appearance-none rounded-md border-0 bg-[#18181B] py-0 pl-2.5 pr-8 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none"
        >
          <option value="" />
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center text-[#E4E4E7]">
          <FilterChevronIcon />
        </span>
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
      <p className="font-sans text-[12px] uppercase text-[#E4E4E7]">
        {label}
      </p>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full bg-[#E4E4E7] transition-colors"
      >
        <span
          className={`absolute h-3.5 w-3.5 rounded-full bg-[#27272A] shadow transition-transform ${
            checked ? "translate-x-[18px]" : "translate-x-1"
          }`}
        />
      </button>
    </div>
  );
}

/* ── page ── */
export function ContactsPage() {
  const canManage = useCanManage();
  const router = useRouter();
  const { askConfirm, dialogs } = useCrmDialogs();

  const [query,          setQuery]          = useUrlSearch();
  const [filtersOpen,    setFiltersOpen]    = React.useState(false);
  // Filters, sort and page live in the URL, so refresh, Back and shared links keep them.
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const urlReady = useUrlReady();
  const appliedFilters = React.useMemo(() => filtersFromUrl(url), [url]);
  const setAppliedFilters = (f: ContactFilters) => setUrl(filtersToUrl(f));
  const [draftFilters,   setDraftFilters]   = React.useState<ContactFilters>(appliedFilters);
  const sortField = url.sort;
  const sortDir: DashboardSortDirection = url.dir === "desc" ? "desc" : "asc";
  const setSortField = (sort: string) => setUrl({ sort, page: "1" });
  const setSortDir = (dir: DashboardSortDirection) => setUrl({ dir, page: "1" });
  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 25;
  const setPage = (p: number) => setUrl({ page: String(p) });
  const setPageSize = (size: number) => setUrl({ pageSize: String(size), page: "1" });
  const [selectedIds,    setSelectedIds]    = React.useState<string[]>([]);
  const [savedViewsOpen, setSavedViewsOpen] = React.useState(false);
  const [saveNewOpen,    setSaveNewOpen]    = React.useState(false);
  const {
    savedViews,
    activeViewId,
    setActiveViewId,
    createView,
    deleteView,
  } = useCrmSavedViews("CONTACTS");

  const viewsForModal = React.useMemo(() => {
    const apiLabels = new Set(
      savedViews.map((v) => v.label.trim().toLowerCase()),
    );
    const presets = CONTACT_VIEW_PRESETS.filter(
      (p) => !apiLabels.has(p.label.trim().toLowerCase()),
    );
    return [...presets, ...savedViews];
  }, [savedViews]);

  React.useEffect(() => {
    if (!activeViewId) setActiveViewId(CONTACT_VIEW_PRESETS[0]!.id);
  }, [activeViewId, setActiveViewId]);

  const { lookups, customers, repFilters: reps } = useCrmLookups({ includeLocations: false });
  const roleOptions = lookupOptions(lookups, "contactRolesInUse");
  // A name-only rep matches contacts of the accounts that rep owns.
  const repOptions = React.useMemo(
    () => [{ value: "unassigned", label: "Unassigned" }, ...reps],
    [reps],
  );

  const extraParams = React.useMemo(() => {
    const f = appliedFilters;
    const params: Record<string, string | undefined> = {};
    if (f.customer) params.customerId = f.customer;
    if (f.assignedRep) params.assignedRepId = f.assignedRep;
    if (f.role) params.roleTitle = f.role;
    if (f.isPrimary) params.isPrimary = "true";
    if (f.hasEmail) params.hasEmail = "true";
    else if (f.missingEmail) params.hasEmail = "false";
    if (f.hasPhone) params.hasPhone = "true";
    if (f.lastActivityFrom) params.lastActivityFrom = f.lastActivityFrom;
    if (f.lastActivityTo) params.lastActivityTo = f.lastActivityTo;
    return Object.keys(params).length ? params : undefined;
  }, [appliedFilters]);

  const { rows, total, kpiData, loading, initialLoading, error, reload } = useCrmList({
    list: (p) => crmApi.listContacts(p),
    mapRow: mapContactRow,
    kpi: () => crmApi.contactsKpi(),
    q: query,
    page,
    pageSize,
    sort: sortField,
    direction: sortDir,
    extraParams,
    enabled: urlReady,
  });

  const chips = chipsFromFilters(appliedFilters, { customers, roles: roleOptions, reps: repOptions });

  const kpiCells = React.useMemo(
    () =>
      // A loaded count of 0 is a real 0 (no contact is marked primary), not missing data.
      kpiCellsFromApi(CONTACTS_KPI_SHELL, kpiData).map((cell) =>
        cell.title === "Primary Contacts" && kpiData.primary === 0
          ? { ...cell, value: "0" }
          : cell,
      ),
    [kpiData],
  );

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const safePage  = Math.min(page, pageCount);


  function currentViewPayload() {
    return {
      filters: appliedFilters,
      sortField,
      sortDirection: sortDir,
      query,
    };
  }

  function applySavedViewPayload(payload: unknown) {
    if (!payload || typeof payload !== "object") return;
    const p = payload as {
      filters?: ContactFilters;
      sortField?: string;
      sortDirection?: DashboardSortDirection;
      query?: string;
      missingEmail?: boolean;
    };
    const nextFilters = { ...DEFAULT_FILTERS, ...p.filters, missingEmail: Boolean(p.missingEmail ?? p.filters?.missingEmail) };
    setUrl({
      ...filtersToUrl(nextFilters),
      ...(typeof p.sortField === "string" ? { sort: p.sortField } : {}),
      ...(p.sortDirection === "asc" || p.sortDirection === "desc" ? { dir: p.sortDirection } : {}),
    });
    setDraftFilters(nextFilters);
    if (typeof p.query === "string") setQuery(p.query);
  }

  async function runExport(opts?: {
    format?: "csv" | "pdf" | "xlsx";
    selectedOnly?: boolean;
  }) {
    try {
      if (opts?.selectedOnly && selectedIds.length === 0) {
        toastApiError(new Error("Select at least one contact to export"));
        return;
      }
      const format = opts?.format ?? "csv";
      const res = await crmApi.exportContacts({
        q: query || undefined,
        sort: sortField,
        direction: sortDir,
        format: format === "csv" ? undefined : format,
        ids: opts?.selectedOnly ? selectedIds.join(",") : undefined,
        ...extraParams,
      });
      if (format === "pdf") {
        if (!res.data.pdf) throw new Error("No PDF");
        downloadPdf(res.data.pdf, res.data.filename);
        toastSuccess("PDF downloaded");
        return;
      }
      if (format === "xlsx") {
        if (!res.data.xlsx) throw new Error("No Excel file");
        downloadXlsx(res.data.xlsx, res.data.filename);
        toastSuccess("Excel downloaded");
        return;
      }
      if (!res.data.csv) throw new Error("No CSV");
      downloadCsv(res.data.csv, res.data.filename);
      toastSuccess("Export downloaded");
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleArchive(id: string) {
    const ok = await askConfirm({
      title: "Archive contact",
      description: "Archive this contact? They will be removed from active lists.",
      confirmLabel: "Archive",
      destructive: true,
    });
    if (!ok) return;
    try {
      await crmApi.archiveContact(id);
      toastSuccess("Contact archived");
      reload();
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleBulkArchive() {
    const ok = await askConfirm({
      title: "Remove contacts",
      description: `Remove ${selectedIds.length} contact(s) from active lists?`,
      confirmLabel: "Remove",
      destructive: true,
    });
    if (!ok) return;
    try {
      await crmApi.bulkArchiveContacts(selectedIds);
      toastSuccess("Contacts removed");
      setSelectedIds([]);
      reload();
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleSetPrimary(id: string, customerId?: string) {
    if (!customerId) {
      toastApiError(new Error("Contact has no linked customer"));
      return;
    }
    try {
      await crmApi.setContactPrimary(id, customerId);
      toastSuccess("Contact set as primary");
      reload();
    } catch (err) {
      toastApiError(err);
    }
  }

  const columns: DashboardDataTableColumn<ContactRow>[] = React.useMemo(() => [
    {
      id: "contact",
      header: "Contact",
      className: "min-w-[130px] max-w-[190px]",
      cell: (row) => (
        <DashboardTablePrimaryCell title={row.name} subtitle={row.code} underline />
      ),
    },
    {
      id: "customer",
      header: "Customer",
      className: "min-w-[110px] max-w-[160px]",
      cell: (row) => row.customer,
    },
    {
      id: "role",
      header: "Role",
      className: "min-w-[90px] max-w-[140px]",
      cell: (row) => row.role,
    },
    {
      id: "email",
      header: "Email",
      className: "hidden min-w-[130px] max-w-[180px] lg:table-cell",
      cell: (row) => row.email,
    },
    {
      id: "phone",
      header: "Phone",
      className: "hidden min-w-[110px] max-w-[140px] md:table-cell",
      cell: (row) => row.phone,
    },
    {
      id: "location",
      header: "Location",
      className: "hidden min-w-[100px] max-w-[130px] lg:table-cell",
      cell: (row) => row.location,
    },
    {
      id: "primary",
      header: "Primary",
      className: "hidden min-w-[70px] max-w-[100px] md:table-cell",
      cell: (row) => row.primary,
    },
    {
      id: "status",
      header: "Status",
      className: "min-w-[90px] max-w-[120px]",
      cell: (row) => (
        <DashboardBadge variant={row.status.variant} pill className="max-w-full">
          {row.status.label}
        </DashboardBadge>
      ),
    },
    {
      id: "actions",
      header: "",
      className: "w-12",
      cell: (row) => (
        <DashboardRowActionMenu
          items={[
            { id: "open",    label: "Open Contact",  onSelect: () => router.push(`/crm/contacts/${row.id}`) },
            { id: "edit",    label: "Edit",           onSelect: () => router.push(`/crm/contacts/${row.id}/edit`) },
            {
              id: "log",
              label: "Log Activity",
              onSelect: () =>
                router.push(`/crm/sales/new?contactId=${encodeURIComponent(row.id)}`),
            },
            {
              id: "quote",
              label: "Create Quote",
              onSelect: () =>
                router.push(`/crm/quotes/new?contactId=${encodeURIComponent(row.id)}`),
            },
            {
              id: "primary",
              label: "Set as Primary",
              onSelect: () => void handleSetPrimary(row.id, row.primaryCustomerId),
            },
            {
              id: "email",
              label: "Email",
              onSelect: () => {
                void logContactChannel({
                  type: "EMAIL",
                  contactId: row.id,
                  customerId: row.primaryCustomerId,
                  email: row.hasEmail ? row.email : null,
                  label: row.name,
                });
              },
            },
            {
              id: "call",
              label: "Call",
              onSelect: () => {
                void logContactChannel({
                  type: "CALL",
                  contactId: row.id,
                  customerId: row.primaryCustomerId,
                  phone: row.hasPhone ? row.phone : null,
                  label: row.name,
                });
              },
            },
            ...(canManage ? [{ id: "remove",  label: "Remove", destructive: true, onSelect: () => void handleArchive(row.id) }] : []),
          ]}
        />
      ),
    },
  ], [router, canManage]);

  const bulkOpen = selectedIds.length > 0;

  return (
    <CrmListLoadGate
      loading={loading}
      hasData={!initialLoading}
      error={error}
      onRetry={reload}
      kpiCount={4}
    >
    <div className="space-y-5 overflow-x-hidden bg-shell p-5">
      {/* KPI strip */}
      <DashboardStatGrid>
        <DashboardStatRow columns={4}>
          {kpiCells.map((cell) => (
            <DashboardStatCell key={cell.title} {...cell} />
          ))}
        </DashboardStatRow>
      </DashboardStatGrid>

      {/* toolbar / bulk bar */}
      {bulkOpen ? (
        <DashboardBulkSelectBar
          selectedCount={selectedIds.length}
          actions={
            <>
              {canManage ? (
                <>
                  <DashboardToolbarButton
                    className="!border-[#4B212B] !bg-[#3D1F1F] !text-[#FFBBCA]"
                    onClick={() => void handleBulkArchive()}
                  >
                    Remove
                  </DashboardToolbarButton>
                  <DashboardToolbarButton
                    onClick={() => {
                      void (async () => {
                        try {
                          await Promise.all(
                            selectedIds.map((id) =>
                              crmApi.updateContact(id, { status: "ACTIVE" }),
                            ),
                          );
                          toastSuccess("Status set to Active");
                          setSelectedIds([]);
                          reload();
                        } catch (err) {
                          toastApiError(err);
                        }
                      })();
                    }}
                  >
                    Set status
                  </DashboardToolbarButton>
                </>
              ) : null}
              <DashboardExportMenu
                triggerLabel="Export selected"
                items={[
                  { id: "csv",  label: "Export selected • CSV", onSelect: () => void runExport({ selectedOnly: true }) },
                  { id: "all",  label: "Export all • CSV", onSelect: () => void runExport() },
                  {
                    id: "xlsx",
                    label: "Export as Excel",
                    onSelect: () => void runExport({ format: "xlsx", selectedOnly: true }),
                  },
                  {
                    id: "pdf",
                    label: "Export as PDF",
                    onSelect: () => void runExport({ format: "pdf", selectedOnly: true }),
                  },
                ]}
              />
            </>
          }
        />
      ) : (
        <DashboardListToolbar
          search={
            <DashboardSearchInput
              placeholder="Search Contacts"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                if (page !== 1) setPage(1);
              }}
            />
          }
          filters={
            <DashboardToolbarButton
              leftIcon={<DashboardToolbarIcons.Filter className="shrink-0" />}
              onClick={() => { setDraftFilters(appliedFilters); setFiltersOpen(true); }}
            >
              {`Filters${chips.length > 0 ? ` (${chips.length})` : ""}`}
            </DashboardToolbarButton>
          }
          actions={
            <>
              <DashboardToolbarButton onClick={() => setSavedViewsOpen(true)}>
                Saved Views
              </DashboardToolbarButton>
              <DashboardExportMenu
                items={[
                  { id: "view-csv", label: "Export current view • CSV", onSelect: () => void runExport() },
                  { id: "all-csv",  label: "Export all • CSV", onSelect: () => void runExport() },
                  {
                    id: "xlsx",
                    label: "Export as Excel",
                    onSelect: () => void runExport({ format: "xlsx" }),
                  },
                  {
                    id: "pdf",
                    label: "Export as PDF",
                    onSelect: () => void runExport({ format: "pdf" }),
                  },
                ]}
              />
              <DashboardSortMenu
                options={CONTACTS_SORT_OPTIONS}
                field={sortField}
                direction={sortDir}
                onFieldChange={setSortField}
                onDirectionChange={setSortDir}
              />
            </>
          }
          chips={
            chips.length > 0 ? (
              <DashboardFilterChips
                chips={chips}
                onRemove={(id) => {
                  const next = { ...appliedFilters, ...CHIP_RESET[id] };
                  setAppliedFilters(next);
                  setDraftFilters(next);
                }}
                onClearAll={() => {
                  setAppliedFilters(DEFAULT_FILTERS);
                  setDraftFilters(DEFAULT_FILTERS);
                }}
              />
            ) : null
          }
        />
      )}

      {/* table */}
      <DashboardDataTable
        columns={columns}
        rows={rows}
        getRowId={(row) => row.id}
        emptyMessage={
          <CrmListEmptyState
            query={query}
            filtersActive={chips.length > 0}
            emptyDescription="Create your first contact to get started."
            createLabel="+ New Contact"
            createHref="/crm/contacts/new"
            onClearFilters={() => {
              setAppliedFilters(DEFAULT_FILTERS);
              setDraftFilters(DEFAULT_FILTERS);
            }}
            onClearSearch={() => setQuery("")}
          />
        }
        selectable
        getRowLabel={(row) => row.name}
        selectedIds={selectedIds}
        onSelectedIdsChange={setSelectedIds}
        onRowClick={(row) => router.push(`/crm/contacts/${row.id}`)} rowHref={(row) => `/crm/contacts/${row.id}`}
      />

      {/* pagination */}
      {total > 0 ? (
        <DashboardPagination
          page={safePage}
          pageSize={pageSize}
          total={total}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />
      ) : null}

      {/* filters drawer */}
      <ContactsFiltersDrawer
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        value={draftFilters}
        onChange={setDraftFilters}
        onApply={() => setAppliedFilters(draftFilters)}
        onClearAll={() => {
          setDraftFilters(DEFAULT_FILTERS);
          setAppliedFilters(DEFAULT_FILTERS);
        }}
        customerOptions={customers}
        roleOptions={roleOptions}
        repOptions={repOptions}
      />

      {/* saved views */}
      <DashboardSaveViewsModal
        open={savedViewsOpen}
        onClose={() => setSavedViewsOpen(false)}
        views={viewsForModal}
        activeViewId={activeViewId}
        onSelectView={(viewId) => {
          setActiveViewId(viewId);
          const view = viewsForModal.find((v) => v.id === viewId);
          if (view?.payload != null) applySavedViewPayload(view.payload);
          setSavedViewsOpen(false);
        }}
        onSaveNewView={() => setSaveNewOpen(true)}
        onViewAction={(viewId, action) => {
          const view = viewsForModal.find((v) => v.id === viewId);
          if (view?.builtin) return;
          if (action === "delete") void deleteView(viewId);
          if (action === "duplicate") {
            const src = savedViews.find((v) => v.id === viewId);
            if (src) {
              void createView(
                `${src.label} copy`,
                (src.payload as Record<string, unknown> | undefined) ??
                  currentViewPayload(),
              );
            }
          }
        }}
      />
      <DashboardSaveNewViewModal
        open={saveNewOpen}
        onClose={() => setSaveNewOpen(false)}
        onConfirm={({ name }) => {
          void createView(name, currentViewPayload());
        }}
      />
      {dialogs}
    </div>
    </CrmListLoadGate>
  );
}
