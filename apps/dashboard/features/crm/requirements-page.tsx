"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardSelect,
  DashboardBadge,
  DashboardBulkSelectBar,
  DashboardDataTable,
  DashboardExportMenu,
  DashboardFilterChips,
  DashboardListToolbar,
  DashboardPagination,
  DashboardPanel,
  DashboardPanelTitle,
  DashboardRowActionMenu,
  DashboardSaveNewViewModal,
  DashboardSaveViewsModal,
  DashboardSearchInput,
  DashboardSortMenu,
  DashboardTablePrimaryCell,
  DashboardToolbarButton,
  DashboardToolbarIcons,
  type DashboardBadgeVariant,
  type DashboardDataTableColumn,
  type DashboardSortDirection,
  Dialog,
  SheetContent,
} from "@dark-horse-safety/ui";
import { crmApi, downloadCsv, downloadPdf, downloadXlsx } from "@/lib/crm-api";
import { mapRequirementRow } from "@/lib/crm-mappers";
import { formatKpiValue } from "@/lib/crm-ui";
import { useCrmList } from "@/lib/use-crm-list";
import { useCrmLookups, lookupOptions } from "@/lib/use-crm-lookups";
import { withoutPlaceholderCustomer } from "./use-customer-options";
import { useCrmSavedViews } from "@/lib/use-crm-saved-views";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { CrmListLoadGate } from "@/features/crm/crm-list-skeleton";
import { CrmListEmptyState } from "@/features/crm/crm-states";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { RecordLink } from "@/features/records/record-parts";
import { REQUIREMENTS_SORT_OPTIONS } from "./crm-constants";
import type { RequirementRow } from "./crm-types";
import { useUrlParams, useUrlSearch } from "@/lib/use-url-search";
import { useCanManage } from "@/features/app-shell/managers-only";
import { FigureRow, onlyFilter } from "@/features/records/figures";
import { ListSkeleton } from "@/features/loading/skeletons";

type Badge = { label: string; variant: DashboardBadgeVariant };
/** What the panels under the list show: of the requirement picked, or of the whole list. */
type Affected = {
  /** The requirement picked. */
  of: string | null;
  contacts: { id: string; name: string; role: string; fails?: string | null; status: Badge }[];
  workOrders: { id: string; workOrder: string; subtitle?: string; blockedBy?: string | null }[];
  statuses: { id: string; label: string; count: number; variant: DashboardBadgeVariant }[];
  actions: { id: string; label: string; level: Badge }[];
};
type AffectedAnswer = Awaited<ReturnType<typeof crmApi.requirementsAffectedSummary>>["data"];

const NONE_AFFECTED: Affected = { of: null, contacts: [], workOrders: [], statuses: [], actions: [] };
const VARIANTS = ["success", "warning", "error", "offline", "neutral"] as const;
const asBadgeVariant = (value?: string): DashboardBadgeVariant => VARIANTS.find((variant) => variant === value) ?? "neutral";

function affectedFrom(data: AffectedAnswer, of: string | null): Affected {
  return {
    of,
    contacts: data.technicians.map((contact) => ({
      ...contact,
      status: { label: contact.status?.label ?? "", variant: asBadgeVariant(contact.status?.variant) },
    })),
    workOrders: data.workOrders,
    statuses: (data.requirementStatus ?? []).map((status) => ({ ...status, variant: asBadgeVariant(status.variant) })),
    actions: (data.blockedActions ?? []).map((action) => ({
      ...action,
      level: { label: action.level.label, variant: asBadgeVariant(action.level.variant) },
    })),
  };
}

function AffectedPanel({ title, note, children }: { title: string; note: string; children: React.ReactNode }) {
  return (
    <DashboardPanel className="overflow-hidden">
      <div className="px-4 pt-4 pb-2 sm:px-5">
        <DashboardPanelTitle
          icon="lightning"
          title={title}
          trailing={
            <span className="font-sans text-[12px] font-normal uppercase readable:normal-case text-[#A1A1AA] md:text-[13px]">
              {note}
            </span>
          }
        />
      </div>
      <div className="divide-y divide-[#27272A] pb-1">{children}</div>
    </DashboardPanel>
  );
}

function AffectedLine({ title, note, badge }: { title: React.ReactNode; note?: React.ReactNode; badge?: Badge }) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3.5 font-sans text-[13px] uppercase readable:normal-case sm:px-5">
      <div className="min-w-0">
        <p className="truncate text-[#E4E4E7]">{title}</p>
        {note ? <p className="mt-1 text-[12px] leading-relaxed text-[#A1A1AA]">{note}</p> : null}
      </div>
      {badge?.label ? (
        <DashboardBadge variant={badge.variant} className="shrink-0">
          {badge.label}
        </DashboardBadge>
      ) : null}
    </div>
  );
}

const notMet = (name?: string | null) => (name ? <span className="text-[#FF6B7A]">Not met: {name}</span> : null);
const quietLine = (text: string) => (
  <p className="px-4 py-3 font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA] sm:px-5">{text}</p>
);

type RequirementFilters = {
  customer: string;
  requirementType: string;
  enforcement: string;
  status: string;
};

const DEFAULT_FILTERS: RequirementFilters = {
  customer: "",
  requirementType: "",
  enforcement: "",
  status: "",
};

/** Filters and sort as they sit in the URL (?customerId=…&status=ACTIVE&sort=dueDate), so refresh and links keep them. */
const URL_DEFAULTS = {
  customerId: "", requirementType: "", enforcementLevel: "", status: "",
  sort: "customer", dir: "asc", pageSize: "25",
};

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

function RequirementsFiltersDrawer({
  open,
  onClose,
  value,
  onChange,
  onApply,
  onClearAll,
  customerOptions,
  typeOptions,
  enforcementOptions,
  statusOptions,
}: {
  open: boolean;
  onClose: () => void;
  value: RequirementFilters;
  onChange: (f: RequirementFilters) => void;
  onApply: () => void;
  onClearAll: () => void;
  /** Left out on a customer's page. */
  customerOptions?: { value: string; label: string }[];
  typeOptions: { value: string; label: string }[];
  enforcementOptions: { value: string; label: string }[];
  statusOptions: { value: string; label: string }[];
}) {
  function patch(p: Partial<RequirementFilters>) {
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
          {customerOptions ? (
            <FilterSelectRow
              label="Customer"
              value={value.customer}
              options={customerOptions}
              onChange={(v) => patch({ customer: v })}
            />
          ) : null}
          <FilterSelectRow
            label="Requirement Type"
            value={value.requirementType}
            options={typeOptions}
            onChange={(v) => patch({ requirementType: v })}
          />
          <FilterSelectRow
            label="Enforcement"
            value={value.enforcement}
            options={enforcementOptions}
            onChange={(v) => patch({ enforcement: v })}
          />
          <FilterSelectRow
            label="Record Status"
            value={value.status}
            options={statusOptions}
            onChange={(v) => patch({ status: v })}
          />
        </div>

        <div className="flex shrink-0 items-center justify-between gap-3 border-t-[0.5px] border-[#27272A] px-5 py-4">
          <DashboardToolbarButton onClick={onClose}>Close</DashboardToolbarButton>
          <div className="flex items-center gap-2">
            <DashboardToolbarButton onClick={onClearAll}>
              Clear All
            </DashboardToolbarButton>
            <DashboardToolbarButton
              variant="primary"
              onClick={() => {
                onApply();
                onClose();
              }}
            >
              Apply
            </DashboardToolbarButton>
          </div>
        </div>
      </SheetContent>
    </Dialog>
  );
}

function optionLabel(
  options: { value: string; label: string }[],
  value: string,
) {
  return options.find((o) => o.value === value)?.label ?? value;
}

function chipsFromFilters(
  f: RequirementFilters,
  opts: {
    customers: { value: string; label: string }[];
    types: { value: string; label: string }[];
    enforcement: { value: string; label: string }[];
    statuses: { value: string; label: string }[];
  },
) {
  const chips: { id: string; label: string }[] = [];
  if (f.customer)
    chips.push({
      id: "customer",
      label: optionLabel(opts.customers, f.customer),
    });
  if (f.requirementType)
    chips.push({
      id: "requirementType",
      label: optionLabel(opts.types, f.requirementType),
    });
  if (f.enforcement)
    chips.push({
      id: "enforcement",
      label: optionLabel(opts.enforcement, f.enforcement),
    });
  if (f.status)
    chips.push({
      id: "status",
      label: optionLabel(opts.statuses, f.status),
    });
  return chips;
}

/** Every requirement (Customers → Requirements), or those of one customer (its Rules tab). */
export function RequirementsPage({ customerId, onChanged }: { customerId?: string; /** One was changed or removed. */ onChanged?: () => void }) {
  const canManage = useCanManage();
  const router = useRouter();
  const { askConfirm, askPick, askPrompt, dialogs } = useCrmDialogs();

  const [query, setQuery] = useUrlSearch();
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  // On one customer's page every row has the same customer.
  const sortField = customerId && url.sort === "customer" ? "name" : url.sort;
  const sortDir = url.dir as DashboardSortDirection;
  const pageSize = Number(url.pageSize) || 25;
  const setSortField = (sort: string) => setUrl({ sort });
  const setSortDir = (dir: DashboardSortDirection) => setUrl({ dir });
  const setPageSize = (n: number) => setUrl({ pageSize: String(n) });
  const [page, setPage] = React.useState(1);
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [draftFilters, setDraftFilters] =
    React.useState<RequirementFilters>(DEFAULT_FILTERS);
  const appliedFilters = React.useMemo<RequirementFilters>(
    () => ({
      customer: customerId ? "" : url.customerId,
      requirementType: url.requirementType,
      enforcement: url.enforcementLevel,
      status: url.status,
    }),
    [customerId, url.customerId, url.requirementType, url.enforcementLevel, url.status],
  );
  const setAppliedFilters = (f: RequirementFilters) =>
    setUrl({
      customerId: f.customer,
      requirementType: f.requirementType,
      enforcementLevel: f.enforcement,
      status: f.status,
    });
  const filtersApplied = Object.values(appliedFilters).some(Boolean);
  const [savedViewsOpen, setSavedViewsOpen] = React.useState(false);
  const [saveNewOpen, setSaveNewOpen] = React.useState(false);
  const [affected, setAffected] = React.useState(NONE_AFFECTED);
  const {
    savedViews,
    activeViewId,
    setActiveViewId,
    createView,
    deleteView,
  } = useCrmSavedViews("REQUIREMENTS");

  const { lookups, customers } = useCrmLookups({ includeLocations: false });
  const typeOptions = lookupOptions(lookups, "requirementTypes");
  const enforcementOptions = lookupOptions(lookups, "enforcementLevels");
  const statusOptions = lookupOptions(lookups, "requirementStatuses");
  const filterChips = React.useMemo(
    () =>
      filtersApplied
        ? chipsFromFilters(appliedFilters, {
            customers,
            types: typeOptions,
            enforcement: enforcementOptions,
            statuses: statusOptions,
          })
        : [],
    [
      appliedFilters,
      customers,
      enforcementOptions,
      filtersApplied,
      statusOptions,
      typeOptions,
    ],
  );

  const extraParams = React.useMemo(() => {
    const params: Record<string, string | undefined> = {};
    const customer = customerId ?? appliedFilters.customer;
    if (customer) params.customerId = customer;
    if (appliedFilters.requirementType)
      params.requirementType = appliedFilters.requirementType;
    if (appliedFilters.enforcement)
      params.enforcementLevel = appliedFilters.enforcement;
    if (appliedFilters.status) params.status = appliedFilters.status;
    return Object.keys(params).length ? params : undefined;
  }, [appliedFilters, customerId]);

  const { rows, total, kpiData, loading, initialLoading, error, reload: reloadList } = useCrmList({
    list: (p) => crmApi.listRequirements(p),
    mapRow: mapRequirementRow,
    kpi: () => crmApi.requirementsKpi(customerId),
    q: query,
    page,
    pageSize,
    sort: sortField,
    direction: sortDir,
    extraParams,
  });

  const reload = React.useCallback(() => {
    reloadList();
    onChanged?.();
  }, [reloadList, onChanged]);

  const only = onlyFilter(DEFAULT_FILTERS, appliedFilters, query, (next) => {
    setAppliedFilters(next);
    setDraftFilters(next);
    setQuery("");
  });

  const bulkOpen = selectedIds.length > 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, pageCount);

  React.useEffect(() => { setPage(1); }, [query, appliedFilters, sortField, sortDir, pageSize, filtersApplied]);

  function currentViewPayload() {
    return {
      filters: appliedFilters,
      sortField,
      sortDirection: sortDir,
      query,
      filtersApplied,
    };
  }

  function applySavedViewPayload(payload: unknown) {
    if (!payload || typeof payload !== "object") return;
    const p = payload as {
      filters?: RequirementFilters;
      sortField?: string;
      sortDirection?: DashboardSortDirection;
      query?: string;
      filtersApplied?: boolean;
    };
    if (p.filters) {
      const nextFilters = { ...DEFAULT_FILTERS, ...p.filters };
      setAppliedFilters(p.filtersApplied === false ? DEFAULT_FILTERS : nextFilters);
      setDraftFilters(nextFilters);
    }
    if (typeof p.sortField === "string") setSortField(p.sortField);
    if (p.sortDirection === "asc" || p.sortDirection === "desc") {
      setSortDir(p.sortDirection);
    }
    if (typeof p.query === "string") setQuery(p.query);
  }

  // The one selected, else the whole list; again after a change.
  const picked = selectedIds.length === 1 ? selectedIds[0] : undefined;
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = picked ? await crmApi.requirementAffected(picked) : await crmApi.requirementsAffectedSummary(customerId);
        if (!cancelled) setAffected(affectedFrom(res.data, picked ? (rows.find((r) => r.id === picked)?.requirement ?? "1 selected") : null));
      } catch (err) {
        if (!cancelled) toastApiError(err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [picked, rows, customerId]);

  async function runExport(opts?: {
    format?: "csv" | "pdf" | "xlsx";
    selectedOnly?: boolean;
    /** Every requirement (of this customer, on its page): ignore the search and filters. */
    all?: boolean;
  }) {
    try {
      if (opts?.selectedOnly && selectedIds.length === 0) {
        toastApiError(new Error("Select at least one requirement to export"));
        return;
      }
      const format = opts?.format ?? "csv";
      const res = await crmApi.exportRequirements({
        q: opts?.all ? undefined : query || undefined,
        sort: sortField,
        direction: sortDir,
        format: format === "csv" ? undefined : format,
        ids: opts?.selectedOnly ? selectedIds.join(",") : undefined,
        ...(opts?.all ? { customerId } : extraParams),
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
      title: "Remove requirement",
      description: "Remove this requirement? This cannot be undone.",
      confirmLabel: "Remove",
      destructive: true,
    });
    if (!ok) return;
    try {
      await crmApi.archiveRequirement(id);
      toastSuccess("Requirement removed");
      reload();
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleBulkDelete() {
    const ok = await askConfirm({
      title: "Remove requirements",
      description: `Remove ${selectedIds.length} requirement(s)? This cannot be undone.`,
      confirmLabel: "Remove",
      destructive: true,
    });
    if (!ok) return;
    try {
      await crmApi.bulkDeleteRequirements(selectedIds);
      toastSuccess("Requirements removed");
      setSelectedIds([]);
      reload();
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleBulkSetStatus() {
    const status = await askPick({
      title: `Set status for ${selectedIds.length} requirement(s)`,
      label: "Status",
      confirmLabel: "Apply",
      options: statusOptions,
    });
    if (!status) return;
    const label = optionLabel(statusOptions, status);
    try {
      await Promise.all(
        selectedIds.map((id) => crmApi.updateRequirement(id, { status })),
      );
      toastSuccess(`Status set to ${label}`);
      setSelectedIds([]);
      reload();
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleEnforcementLevel(id: string) {
    const level = await askPick({
      title: "Set enforcement level",
      label: "Enforcement",
      confirmLabel: "Apply",
      options: [
        { value: "HARD_GATE", label: "Hard gate" },
        { value: "SOFT_GATE", label: "Warning" },
        { value: "ADVISORY", label: "Informational" },
      ],
    });
    if (!level) return;
    try {
      await crmApi.updateRequirement(id, {
        enforcementLevel: level,
      });
      toastSuccess(`Enforcement set to ${level.replace(/_/g, " ")}`);
      reload();
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleUploadEvidence(row: RequirementRow) {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*,.pdf,.doc,.docx,.png,.jpg,.jpeg";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      void (async () => {
        try {
          const contentBase64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result ?? ""));
            reader.onerror = () => reject(reader.error ?? new Error("Read failed"));
            reader.readAsDataURL(file);
          });
          const uploaded = await crmApi.uploadFile({
            folder: `requirements/${row.id}`,
            fileName: file.name,
            mimeType: file.type || undefined,
            contentBase64,
          });
          // Keep the user's notes and send the file for review instead of marking the requirement met.
          const current = await crmApi.getRequirement(row.id);
          const oldNotes = current.data.notes?.trim();
          await crmApi.updateRequirement(row.id, {
            evidenceRequired: true,
            docsRequired: true,
            evidenceUrl: uploaded.data.url,
            status: "NEEDS_REVIEW",
            notes: [oldNotes, `Evidence file: ${file.name}`].filter(Boolean).join("\n"),
          });
          toastSuccess(`Evidence uploaded for ${row.requirement} · status set to Needs Review`);
          reload();
        } catch (err) {
          toastApiError(err);
        }
      })();
    };
    input.click();
  }

  async function handleRequestFromCustomer(row: RequirementRow) {
    const ok = await askConfirm({
      title: "Request from customer",
      description: `Email ${row.customer} requesting evidence for "${row.requirement}"?`,
      confirmLabel: "Send request",
    });
    if (!ok) return;
    try {
      const res = await crmApi.requestRequirementEvidence(row.id);
      toastSuccess(
        res.data.to
          ? `Request emailed to ${res.data.to}`
          : `Request sent for ${row.customer}`,
      );
      reload();
    } catch (err) {
      toastApiError(err);
    }
  }

  function handleOpenRequirement(row: RequirementRow) {
    setSelectedIds([row.id]);
    void handleViewAffected(row.id, row.requirement, "techs");
    requestAnimationFrame(() => {
      document
        .getElementById("requirements-affected-panels")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  async function handleViewAffected(id: string, label: string, focus: "techs" | "wo") {
    try {
      const res = await crmApi.requirementAffected(id);
      setAffected(affectedFrom(res.data, label));
      const techCount = res.data.technicians?.length ?? 0;
      const woCount = res.data.workOrders?.length ?? 0;
      toastSuccess(
        focus === "techs"
          ? `${techCount} customer contact(s) · ${label}`
          : `${woCount} work order(s) · ${label}`,
      );
    } catch (err) {
      toastApiError(err);
    }
  }

  function requirementRowActions(row: RequirementRow) {
    return [
      {
        id: "open",
        label: "Open Requirement",
        onSelect: () => handleOpenRequirement(row),
      },
      {
        id: "edit",
        label: "Edit Requirement",
        // From the customer's page, Save and Cancel come back to it.
        onSelect: () => router.push(`/crm/requirements/${row.id}/edit${customerId ? `?customerId=${customerId}` : ""}`),
      },
      {
        id: "techs",
        label: "View Customer Contacts",
        onSelect: () =>
          void handleViewAffected(row.id, row.requirement, "techs"),
      },
      {
        id: "wo",
        label: "View Work Orders",
        onSelect: () => void handleViewAffected(row.id, row.requirement, "wo"),
      },
      {
        id: "level",
        label: "Change Enforcement Level",
        onSelect: () => void handleEnforcementLevel(row.id),
      },
      {
        id: "upload",
        label: "Upload Evidence",
        onSelect: () => void handleUploadEvidence(row),
      },
      {
        id: "request",
        label: "Request from Customer",
        onSelect: () => void handleRequestFromCustomer(row),
      },
      {
        id: "delete",
        label: "Remove Requirement",
        destructive: true,
        onSelect: () => void handleArchive(row.id),
      },
    ].filter((item) => canManage || !["edit", "level", "upload", "delete"].includes(item.id));
  }

  const columns: DashboardDataTableColumn<RequirementRow>[] = React.useMemo(
    () => [
      {
        id: "customer",
        header: "Customer",
        className: "min-w-[180px] max-w-[240px]",
        cell: (row) => (
          <span title={row.customer}>
            <RecordLink href={row.customerId ? `/crm/accounts/${row.customerId}?tab=rules` : null}>{row.customer}</RecordLink>
            {row.code ? <span className="block text-[12px] leading-4 text-[#A1A1AA]">{row.code}</span> : null}
          </span>
        ),
      },
      {
        id: "requirement",
        header: "Requirement",
        className: "min-w-[140px] max-w-[240px]",
        cell: (row) => (
          <DashboardTablePrimaryCell title={row.requirement} subtitle={[customerId ? row.code : null, row.recordStatus, row.notes].filter(Boolean).join(" · ")} />
        ),
      },
      {
        id: "status",
        // Derived MET / MISSING / EXPIRING state; the "Record Status" filter is the stored status.
        header: "Compliance",
        className: "min-w-[110px] max-w-[140px]",
        cell: (row) => (
          <DashboardBadge
            variant={row.status.variant}
            className="max-w-full"
          >
            {row.status.label}
          </DashboardBadge>
        ),
      },
      {
        id: "type",
        header: "Type",
        className: "hidden min-w-[100px] max-w-[130px] md:table-cell",
        cell: (row) => row.type,
      },
      {
        id: "owner",
        header: "Responsible",
        className: "hidden min-w-[110px] max-w-[140px] md:table-cell",
        cell: (row) => row.owner,
      },
      {
        id: "due",
        header: "Due",
        className: "hidden min-w-[110px] max-w-[140px] lg:table-cell",
        cell: (row) => row.due,
      },
      {
        id: "evidence",
        header: "Evidence",
        className: "hidden min-w-[110px] max-w-[140px] lg:table-cell",
        cell: (row) => (
          <DashboardBadge
            variant={row.evidence.variant}
            className="max-w-full"
          >
            {row.evidence.label}
          </DashboardBadge>
        ),
      },
      {
        id: "enforcement",
        header: "Enforcement",
        className: "hidden min-w-[120px] max-w-[150px] xl:table-cell",
        cell: (row) => (
          <DashboardBadge
            variant={row.enforcement.variant}
            className="max-w-full"
          >
            {row.enforcement.label}
          </DashboardBadge>
        ),
      },
      {
        id: "actions",
        header: "",
        className: "w-12",
        cell: (row) => (
          <DashboardRowActionMenu items={requirementRowActions(row)} />
        ),
      },
    ],
    // handlers close over latest state via component scope
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [router, rows, canManage, customerId],
  );

  return (
    <CrmListLoadGate
      loading={loading}
      hasData={!initialLoading}
      error={error}
      onRetry={reload}
      skeleton={<ListSkeleton what="requirements" look="bare" className="space-y-5" tiles={4} filters={4} cols={9} />}
    >
    <div className="space-y-5 overflow-x-hidden">
      <FigureRow
        figures={[
          { label: "All requirements", value: formatKpiValue(kpiData.total), ...only({}) },
          { kind: "rule", label: "Needs review", value: formatKpiValue(kpiData.needsReview), tone: "act", ...only({ status: "NEEDS_REVIEW" }) },
          { kind: "date", label: "Expiring", value: formatKpiValue(kpiData.expiring), tone: "act" },
          { kind: "form", label: "Missing docs", value: formatKpiValue(kpiData.missingDocs), tone: "act" },
        ]}
      />

      {bulkOpen ? (
        <DashboardBulkSelectBar
          selectedCount={selectedIds.length}
          actions={
            <>
              {canManage ? (
                <>
                  <DashboardToolbarButton
                    className="!border-[#4B212B] !bg-[#3D1F1F] !text-[#FFBBCA]"
                    onClick={() => void handleBulkDelete()}
                  >
                    Delete
                  </DashboardToolbarButton>
                  <DashboardToolbarButton onClick={() => void handleBulkSetStatus()}>
                    Set Status
                  </DashboardToolbarButton>
                </>
              ) : null}
              <DashboardExportMenu
                triggerLabel="Export selected"
                items={[
                  {
                    id: "csv",
                    label: "Export selected • CSV",
                    onSelect: () => void runExport({ selectedOnly: true }),
                  },
                  {
                    id: "all",
                    label: "Export all • CSV",
                    onSelect: () => void runExport({ all: true }),
                  },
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
              placeholder="Search Requirements"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          }
          filters={
            <DashboardToolbarButton
              leftIcon={<DashboardToolbarIcons.Filter className="shrink-0" />}
              rightIcon={
                filtersApplied ? (
                  <FilterCheckMarkIcon className="shrink-0 text-[#A1A1AA]" />
                ) : undefined
              }
              onClick={() => {
                setDraftFilters(appliedFilters);
                setFiltersOpen(true);
              }}
            >
              {`Filter${filterChips.length > 0 ? ` (${filterChips.length})` : ""}`}
            </DashboardToolbarButton>
          }
          actions={
            <>
              {customerId ? null : (
                <DashboardToolbarButton onClick={() => setSavedViewsOpen(true)}>
                  Saved Views
                </DashboardToolbarButton>
              )}
              <DashboardSortMenu
                options={customerId ? REQUIREMENTS_SORT_OPTIONS.filter((o) => !["customer", "techniciansAffected"].includes(o.id)) : REQUIREMENTS_SORT_OPTIONS}
                field={sortField}
                direction={sortDir}
                onFieldChange={setSortField}
                onDirectionChange={setSortDir}
                showDirectionInTrigger={false}
              />
              <DashboardExportMenu
                items={[
                  { id: "view-csv", label: "Export current view • CSV", onSelect: () => void runExport() },
                  { id: "all-csv", label: "Export all • CSV", onSelect: () => void runExport({ all: true }) },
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
            </>
          }
          chips={
            filterChips.length > 0 ? (
              <DashboardFilterChips
                chips={filterChips}
                onRemove={(id) => {
                  const next = { ...appliedFilters };
                  if (id === "customer") next.customer = "";
                  if (id === "requirementType") next.requirementType = "";
                  if (id === "enforcement") next.enforcement = "";
                  if (id === "status") next.status = "";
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

      <DashboardDataTable
        columns={customerId ? columns.filter((column) => column.id !== "customer") : columns}
        rows={rows}
        getRowId={(row) => row.id}
        emptyMessage={
          <CrmListEmptyState
            query={query}
            filtersActive={Boolean(filtersApplied) || filterChips.length > 0}
            emptyDescription="What a customer asks of you before work starts, like a certificate or a form, shows here."
            createLabel={canManage ? "Add requirement" : undefined}
            createHref={canManage ? `/crm/requirements/new${customerId ? `?customerId=${customerId}` : ""}` : undefined}
            onClearFilters={() => {
              setDraftFilters(DEFAULT_FILTERS);
              setAppliedFilters(DEFAULT_FILTERS);
            }}
            onClearSearch={() => setQuery("")}
          />
        }
        selectable
        selectedIds={selectedIds}
        onSelectedIdsChange={setSelectedIds}
      />

      <DashboardPagination
        page={safePage}
        pageSize={pageSize}
        total={total}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
      />

      {Number(kpiData.total) > 0 ? (
        <div id="requirements-affected-panels" className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
          <AffectedPanel title="Customer Contacts" note={affected.of ?? "Not checked against training"}>
            {affected.contacts.length
              ? affected.contacts.map((contact) => (
                  <AffectedLine key={contact.id} title={`${contact.name} · ${contact.role}`} note={notMet(contact.fails)} badge={contact.status} />
                ))
              : quietLine("No customer contacts")}
          </AffectedPanel>
          <AffectedPanel title="Latest Work Orders" note={affected.of ?? (customerId ? "For this customer" : "For these customers")}>
            {affected.workOrders.length
              ? affected.workOrders.map((job) => (
                  <AffectedLine key={job.id} title={job.workOrder} note={<>{job.subtitle}{job.blockedBy ? <> · {notMet(job.blockedBy)}</> : null}</>} />
                ))
              : quietLine("No work orders")}
          </AffectedPanel>
          <AffectedPanel title="Requirement Status" note={affected.of ?? `Across ${affected.statuses.reduce((sum, status) => sum + status.count, 0)} requirements`}>
            {affected.statuses.map((status) => (
              <AffectedLine key={status.id} title={status.label} badge={{ label: String(status.count), variant: status.variant }} />
            ))}
          </AffectedPanel>
          <AffectedPanel title="If Not Met" note="For your information: the app stops nothing yet">
            {affected.actions.length
              ? affected.actions.map((action) => <AffectedLine key={action.id} title={action.label} badge={action.level} />)
              : quietLine("Nothing is waiting on these requirements")}
          </AffectedPanel>
        </div>
      ) : null}

      <RequirementsFiltersDrawer
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        value={draftFilters}
        onChange={setDraftFilters}
        onApply={() => setAppliedFilters(draftFilters)}
        onClearAll={() => {
          setDraftFilters(DEFAULT_FILTERS);
          setAppliedFilters(DEFAULT_FILTERS);
        }}
        customerOptions={customerId ? undefined : withoutPlaceholderCustomer(customers)}
        typeOptions={typeOptions}
        enforcementOptions={enforcementOptions}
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
        }}
        onSaveNewView={() => setSaveNewOpen(true)}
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
