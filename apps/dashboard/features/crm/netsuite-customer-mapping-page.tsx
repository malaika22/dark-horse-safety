"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardDataTable,
  DashboardMenuPopover,
  DashboardPagination,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  type DashboardDataTableColumn,
} from "@dark-horse-safety/ui";
import {
  crmApi,
  downloadCsv,
  fetchAllPages,
  type CrmNetSuiteCustomerMapping,
} from "@/lib/crm-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { PageLoader } from "@/features/loading/brand-loader";
import { useCrmDialogs } from "./use-crm-dialogs";
import { useDebouncedValue, useUrlParams, useUrlSearch } from "@/lib/use-url-search";
import { useCanManage } from "@/features/app-shell/managers-only";

type StatusFilter = "" | "MAPPED" | "PENDING" | "UNMATCHED" | "FAILED" | "NEEDS_REVIEW";

const STATUS_OPTIONS: { id: StatusFilter; label: string }[] = [
  { id: "", label: "All statuses" },
  { id: "MAPPED", label: "Synced" },
  { id: "PENDING", label: "Pending (has ID)" },
  { id: "UNMATCHED", label: "Unmatched" },
  { id: "FAILED", label: "Failed" },
  { id: "NEEDS_REVIEW", label: "Customer needs review" },
];

const SORT_OPTIONS = [
  { id: "name-asc", sort: "name", dir: "asc", label: "Customer A–Z" },
  { id: "name-desc", sort: "name", dir: "desc", label: "Customer Z–A" },
  { id: "code-asc", sort: "code", dir: "asc", label: "Code" },
] as const;

const URL_DEFAULTS = { status: "", sort: "name", dir: "asc", page: "1", pageSize: "25" };

const NOT_CONNECTED = "NetSuite connection not set up yet";

function formatRelative(iso?: string | null) {
  if (!iso) return "—";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "—";
  const diff = Math.max(0, Date.now() - t);
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}
function SearchIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="1.75" />
      <path
        d="M16 16l4 4"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}

function FilterIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M4 6h16M7 12h10M10 18h4"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}

function SortIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M8 6v12M5 9l3-3 3 3M16 18V6M13 15l3 3 3-3"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ExportGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M12 4v10M8 10l4 4 4-4M5 18h14"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function KebabIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="5" r="1.5" fill="currentColor" />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" />
      <circle cx="12" cy="19" r="1.5" fill="currentColor" />
    </svg>
  );
}

function statusBadgeVariant(
  status: string,
): "success" | "warning" | "error" | "neutral" {
  const s = status.toUpperCase();
  if (s === "MAPPED") return "success";
  if (s === "PENDING") return "warning";
  if (s === "FAILED") return "error";
  return "neutral";
}

export function NetSuiteCustomerMappingPage() {
  const canManage = useCanManage();
  const router = useRouter();
  const { askConfirm, askPrompt, dialogs } = useCrmDialogs();
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [rows, setRows] = React.useState<CrmNetSuiteCustomerMapping[]>([]);
  const [total, setTotal] = React.useState(0);
  const [search, setSearch] = useUrlSearch();
  const debouncedQ = useDebouncedValue(search.trim(), 250);
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const status = url.status as StatusFilter;
  const sortKey = url.sort;
  const sortDir: "asc" | "desc" = url.dir === "desc" ? "desc" : "asc";
  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 25;
  const [kpi, setKpi] = React.useState({
    mapped: 0,
    pending: 0,
    unmatched: 0,
    errors: 0,
    lastSyncAt: null as string | null,
  });
  const [filterOpen, setFilterOpen] = React.useState(false);
  const [sortOpen, setSortOpen] = React.useState(false);
  const [exportOpen, setExportOpen] = React.useState(false);
  const [rowMenuId, setRowMenuId] = React.useState<string | null>(null);
  const filterRef = React.useRef<HTMLButtonElement>(null);
  const sortRef = React.useRef<HTMLButtonElement>(null);
  const exportRef = React.useRef<HTMLButtonElement>(null);
  const rowMenuRef = React.useRef<HTMLButtonElement>(null);
  const [reloadKey, setReloadKey] = React.useState(0);

  // A new search starts at page 1; the first render keeps the page from the URL.
  const lastQ = React.useRef(debouncedQ);
  React.useEffect(() => {
    if (lastQ.current === debouncedQ) return;
    lastQ.current = debouncedQ;
    setUrl({ page: "1" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedQ]);

  const listParams = React.useMemo(
    () => ({
      q: debouncedQ || undefined,
      status: status || undefined,
      sort: sortKey,
      direction: sortDir,
    }),
    [debouncedQ, status, sortKey, sortDir],
  );

  // KPIs cover every row, so they reload only after a write, not on each search or page change.
  React.useEffect(() => {
    crmApi
      .netsuiteCustomerMappingKpi()
      .then((kpiRes) =>
        setKpi({
          mapped: kpiRes.data.mapped ?? 0,
          pending: kpiRes.data.pending ?? 0,
          unmatched: kpiRes.data.unmatched ?? 0,
          errors: kpiRes.data.errors ?? 0,
          lastSyncAt: kpiRes.data.lastSyncAt ?? null,
        }),
      )
      .catch(toastApiError);
  }, [reloadKey]);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const listRes = await crmApi.listNetSuiteCustomerMappings({ ...listParams, page, pageSize });
      setRows(listRes.data.items ?? []);
      setTotal(listRes.data.total ?? 0);
    } catch (err) {
      toastApiError(err);
      setRows([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listParams, page, pageSize, reloadKey]);

  React.useEffect(() => {
    void load();
  }, [load]);

  async function handleAutoMatch() {
    setBusy(true);
    try {
      const preview = await crmApi.autoMatchNetSuiteCustomers(true);
      const n = preview.data.matched;
      if (!n) {
        toastSuccess("No unmatched customer has exactly one NetSuite directory name match");
        return;
      }
      const ok = await askConfirm({
        title: `Auto-match ${n} customer${n === 1 ? "" : "s"}?`,
        description: `Sets the NetSuite ID on ${n} unmatched customer${n === 1 ? "" : "s"} whose name matches exactly one NetSuite directory customer. This only changes the IDs stored in this app; nothing is sent to NetSuite.`,
        confirmLabel: `Match ${n}`,
      });
      if (!ok) return;
      const res = await crmApi.autoMatchNetSuiteCustomers();
      toastSuccess(`Auto-matched ${res.data.matched} customers`);
      setReloadKey((k) => k + 1);
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function openMap(row: CrmNetSuiteCustomerMapping) {
    const value = await askPrompt({
      title: `${row.netsuiteId ? "Change" : "Map"} NetSuite ID · ${row.name}`,
      label: "NetSuite ID",
      placeholder: "NetSuite internal ID, e.g. 1234",
      defaultValue: row.netsuiteId ?? "",
      confirmLabel: row.netsuiteId ? "Save" : "Map",
    });
    if (value == null) return;
    const netsuiteId = value.trim().toUpperCase();
    if (!/^(?:\d{1,10}|NS-\d{7})$/i.test(netsuiteId)) {
      toastApiError(new Error("NetSuite ID must be the numeric NetSuite internal ID"));
      return;
    }
    if (netsuiteId === (row.netsuiteId ?? "").toUpperCase()) return;
    try {
      await crmApi.mapNetSuiteCustomer(row.id, netsuiteId);
      toastSuccess("Customer mapped");
      setReloadKey((k) => k + 1);
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleExport() {
    setBusy(true);
    try {
      const all = await fetchAllPages((p, size) =>
        crmApi.listNetSuiteCustomerMappings({ ...listParams, page: p, pageSize: size }),
      );
      const header = ["Customer", "Code", "NetSuite ID", "Status", "Customer Type", "Account Owner"];
      const lines = all.map((r) =>
        [r.name, r.code, r.netsuiteId ?? "", r.status, r.customerType ?? "", r.owner?.name ?? ""]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
          .join(","),
      );
      downloadCsv([header.join(","), ...lines].join("\n"), "netsuite-customer-mapping.csv");
      toastSuccess(`Exported ${all.length} customers`);
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  const columns = React.useMemo<
    DashboardDataTableColumn<CrmNetSuiteCustomerMapping>[]
  >(
      () => [
        {
          id: "customer",
          header: "Customer",
          className: "min-w-[220px]",
          cell: (row) => (
            <div className="min-w-0">
              <p className="truncate font-sans text-[13px] font-normal uppercase text-[#E4E4E7]" title={row.name}>
                {row.name}
              </p>
              <Link
                href={`/crm/accounts/${row.id}`}
                className="mt-0.5 inline-block font-sans text-[12px] uppercase text-[#60A5FA] underline"
                onClick={(e) => e.stopPropagation()}
              >
                {row.code}
              </Link>
            </div>
          ),
        },
        {
          id: "netsuiteId",
          header: "NetSuite ID",
          className: "min-w-[110px]",
          cell: (row) =>
            row.netsuiteId ? (
              <span className="font-sans text-[13px] uppercase tabular-nums text-[#E4E4E7]">
                {row.netsuiteId}
              </span>
            ) : !canManage ? (
              "—"
            ) : (
              <button
                type="button"
                className="font-sans text-[12px] font-normal uppercase text-[#60A5FA] hover:underline"
                onClick={(e) => {
                  e.stopPropagation();
                  void openMap(row);
                }}
              >
                + Map
              </button>
            ),
        },
        {
          id: "status",
          header: "Status",
          className: "min-w-[100px]",
          cell: (row) => (
            <DashboardBadge variant={statusBadgeVariant(row.status)} pill>
              {row.status}
            </DashboardBadge>
          ),
        },
        {
          id: "customerType",
          header: "Customer Type",
          className: "min-w-[110px]",
          cell: (row) =>
            row.customerType ? (
              <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">{row.customerType}</span>
            ) : (
              <span className="text-[#71717B]">—</span>
            ),
        },
        {
          id: "owner",
          header: "Account Owner",
          className: "min-w-[120px]",
          cell: (row) =>
            row.owner?.name ? (
              <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">{row.owner.name}</span>
            ) : (
              <span className="text-[#71717B]">—</span>
            ),
        },
        {
          id: "actions",
          header: "",
          className: "w-12",
          cell: (row) => (
            <button
              type="button"
              aria-label="Row actions"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#71717B] hover:bg-[#27272A] hover:text-[#E4E4E7]"
              onClick={(e) => {
                e.stopPropagation();
                rowMenuRef.current = e.currentTarget;
                setRowMenuId((id) => (id === row.id ? null : row.id));
              }}
            >
              <KebabIcon />
            </button>
          ),
        },
      ],
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [canManage],
    );

  const rowMenu = rows.find((r) => r.id === rowMenuId) ?? null;
  const statusLabel = STATUS_OPTIONS.find((o) => o.id === status)?.label;
  const sortLabel =
    SORT_OPTIONS.find((o) => o.sort === sortKey && o.dir === sortDir)?.label ?? "Customer A–Z";

  return (
    <div className="space-y-5 overflow-x-hidden bg-shell p-5">
      <DashboardStatGrid>
        <DashboardStatRow columns={5}>
          <DashboardStatCell
            title="Synced"
            value={String(kpi.mapped)}
            meta="Confirmed with NetSuite"
            icon="lightning"
          />
          <DashboardStatCell
            title="Pending"
            value={String(kpi.pending)}
            meta="Has NetSuite ID, never synced"
            icon="document"
          />
          <DashboardStatCell
            title="Unmatched"
            value={String(kpi.unmatched)}
            meta="No NetSuite ID"
            icon="customers"
          />
          <DashboardStatCell
            title="Errors"
            value={String(kpi.errors)}
            meta="Failed syncs"
            icon="document"
          />
          <DashboardStatCell
            title="Last Sync"
            value={kpi.lastSyncAt ? formatRelative(kpi.lastSyncAt).replace(" ago", "") : "Never"}
            meta="Not connected"
            icon="folder"
          />
        </DashboardStatRow>
      </DashboardStatGrid>

      <div className="rounded-lg border-[0.5px] border-divider bg-panel px-4 py-3 sm:px-5">
        <p className="font-sans text-[12px] uppercase text-[#E4E4E7]">
          {NOT_CONNECTED}. This page records which NetSuite customer ID each
          customer has; nothing is sent to or read from NetSuite.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1 sm:max-w-[280px]">
          <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[#71717B]">
            <SearchIcon />
          </span>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search customer, code or NetSuite ID…"
            className="h-8 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] pr-3 pl-9 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none placeholder:text-[#3F3F46]"
          />
        </div>
        <div className="relative">
          <DashboardToolbarButton
            ref={filterRef}
            leftIcon={<FilterIcon />}
            onClick={() => setFilterOpen((o) => !o)}
          >
            {status ? `Filter: ${statusLabel}` : "Filter"}
          </DashboardToolbarButton>
          <DashboardMenuPopover
            open={filterOpen}
            onClose={() => setFilterOpen(false)}
            anchorRef={filterRef}
            align="right"
            className="min-w-[200px]"
            items={STATUS_OPTIONS.map((o) => ({
              id: o.id || "all",
              label: o.label,
              hint: o.id === status ? "✓" : undefined,
              onSelect: () => setUrl({ status: o.id, page: "1" }),
            }))}
          />
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="relative">
            <DashboardToolbarButton
              ref={sortRef}
              leftIcon={<SortIcon />}
              showChevron
              onClick={() => setSortOpen((o) => !o)}
            >
              Sort: {sortLabel}
            </DashboardToolbarButton>
            <DashboardMenuPopover
              open={sortOpen}
              onClose={() => setSortOpen(false)}
              anchorRef={sortRef}
              align="right"
              className="min-w-[200px]"
              items={SORT_OPTIONS.map((o) => ({
                id: o.id,
                label: o.label,
                hint: o.label === sortLabel ? "✓" : undefined,
                onSelect: () => setUrl({ sort: o.sort, dir: o.dir, page: "1" }),
              }))}
            />
          </div>
          {canManage ? (
            <DashboardToolbarButton disabled={busy} onClick={() => void handleAutoMatch()}>
              Auto-Match by Name
            </DashboardToolbarButton>
          ) : null}
          <DashboardToolbarButton disabled title={NOT_CONNECTED}>
            Sync Now · Not set up
          </DashboardToolbarButton>
          <div className="relative">
            <DashboardToolbarButton
              ref={exportRef}
              leftIcon={<ExportGlyph />}
              showChevron
              disabled={busy}
              onClick={() => setExportOpen((o) => !o)}
            >
              Export
            </DashboardToolbarButton>
            <DashboardMenuPopover
              open={exportOpen}
              onClose={() => setExportOpen(false)}
              anchorRef={exportRef}
              align="right"
              className="min-w-[180px]"
              items={[
                {
                  id: "csv",
                  label: "Export CSV (all filtered rows)",
                  onSelect: () => void handleExport(),
                },
              ]}
            />
          </div>
        </div>
      </div>

      {loading && rows.length === 0 ? (
        <PageLoader className="min-h-[50vh]" label="Loading mappings" />
      ) : (
        <>
          <DashboardDataTable
            columns={columns}
            rows={rows}
            getRowId={(r) => r.id}
            emptyMessage="No customer mappings found"
          />
          <DashboardPagination
            page={page}
            pageSize={pageSize}
            total={total}
            onPageChange={(p) => setUrl({ page: String(p) })}
            onPageSizeChange={(size) => setUrl({ pageSize: String(size), page: "1" })}
          />
        </>
      )}

      <DashboardMenuPopover
        open={Boolean(rowMenu)}
        onClose={() => setRowMenuId(null)}
        anchorRef={rowMenuRef}
        align="right"
        className="min-w-[220px]"
        items={
          rowMenu
            ? [
                {
                  id: "open",
                  label: "Open Customer",
                  onSelect: () => router.push(`/crm/accounts/${rowMenu.id}`),
                },
                {
                  id: "map",
                  label: rowMenu.netsuiteId ? "Change NetSuite ID" : "Map to a NetSuite ID",
                  onSelect: () => void openMap(rowMenu),
                },
                ...(rowMenu.syncError?.trim()
                  ? [
                      {
                        id: "error",
                        label: "View Error Detail",
                        onSelect: () => {
                          void askConfirm({
                            title: "Export Error Detail",
                            description: rowMenu.syncError ?? "",
                            confirmLabel: "OK",
                          });
                        },
                      },
                    ]
                  : []),
                ...(rowMenu.netsuiteId
                  ? [
                      {
                        id: "unmap",
                        label: "Unmap",
                        destructive: true,
                        onSelect: () => {
                          void (async () => {
                            const ok = await askConfirm({
                              title: "Unmap from NetSuite?",
                              description: `Remove NetSuite ID ${rowMenu.netsuiteId} from ${rowMenu.name}.`,
                              confirmLabel: "Unmap",
                              destructive: true,
                            });
                            if (!ok) return;
                            try {
                              await crmApi.unmapNetSuiteCustomer(rowMenu.id);
                              toastSuccess("Customer unmapped");
                              setReloadKey((k) => k + 1);
                            } catch (err) {
                              toastApiError(err);
                            }
                          })();
                        },
                      },
                    ]
                  : []),
              ].filter((item) => canManage || !["map", "accept", "push", "unmap"].includes(item.id))
            : []
        }
      />

      {dialogs}
    </div>
  );
}
