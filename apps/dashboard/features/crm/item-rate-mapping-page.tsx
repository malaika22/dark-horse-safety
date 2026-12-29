"use client";

import * as React from "react";
import {
  DashboardDataTable,
  DashboardMenuPopover,
  DashboardPagination,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  cn,
  type DashboardDataTableColumn,
} from "@dark-horse-safety/ui";
import {
  crmApi,
  downloadCsv,
  fetchAllPages,
  type CrmItemRateMapping,
} from "@/lib/crm-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { PageLoader } from "@/features/loading/brand-loader";
import { formatYardDate } from "@/lib/yard-time";
import { useCrmDialogs } from "./use-crm-dialogs";
import { useDebouncedValue, useUrlParams, useUrlSearch } from "@/lib/use-url-search";
import { useCanManage } from "@/features/app-shell/managers-only";

type StatusFilter = "" | "MAPPED" | "REVIEW" | "UNMAPPED";

// "Mapped" here means the DHS rate equals the NetSuite base price (not "synced", as on NetSuite Item Mapping).
const STATUS_LABEL: Record<string, string> = {
  MAPPED: "Rate matches",
  REVIEW: "Rate differs",
  UNMAPPED: "No NetSuite item",
};

const STATUS_OPTIONS: { id: StatusFilter; label: string }[] = [
  { id: "", label: "All statuses" },
  { id: "MAPPED", label: "Rate matches NetSuite" },
  { id: "REVIEW", label: "Rate differs / no NetSuite rate" },
  { id: "UNMAPPED", label: "No NetSuite item" },
];

const SORT_OPTIONS = [
  { id: "name-asc", sort: "name", dir: "asc", label: "Item A–Z" },
  { id: "name-desc", sort: "name", dir: "desc", label: "Item Z–A" },
  { id: "rate-desc", sort: "dhsRate", dir: "desc", label: "DHS rate (highest)" },
  { id: "rate-asc", sort: "dhsRate", dir: "asc", label: "DHS rate (lowest)" },
  { id: "code-asc", sort: "code", dir: "asc", label: "Code" },
] as const;

const URL_DEFAULTS = { status: "", sort: "name", dir: "asc", page: "1", pageSize: "25" };

const NOT_CONNECTED = "NetSuite connection not set up yet";

const MONEY = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function formatMoney(value?: number | null) {
  if (value == null || Number.isNaN(value)) return "—";
  return `${value < 0 ? "-" : ""}$${MONEY.format(Math.abs(value))}`;
}

function formatVariance(value?: number | null) {
  if (value == null) return "—";
  if (Math.abs(value) < 0.005) return "$0.00";
  return `${value > 0 ? "+" : "-"}$${MONEY.format(Math.abs(value))}`;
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

function statusTone(status: string) {
  const s = status.toUpperCase();
  if (s === "MAPPED") return "bg-[#1F3A2E] text-[#6EE7B7]";
  if (s === "REVIEW") return "bg-[#3A2E1A] text-[#E8C47C]";
  return "bg-[#18181B] text-[#71717B]";
}

function varianceTone(value?: number | null) {
  if (value == null) return "text-[#71717B]";
  if (Math.abs(value) < 0.005) return "text-[#E4E4E7]";
  if (value < 0) return "text-[#6EE7B7]";
  return "text-[#FF6B6B]";
}

export function ItemRateMappingPage() {
  const canManage = useCanManage();
  const { askConfirm, askPrompt, dialogs } = useCrmDialogs();
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [rows, setRows] = React.useState<CrmItemRateMapping[]>([]);
  const [total, setTotal] = React.useState(0);
  const [search, setSearch] = useUrlSearch();
  const debouncedQ = useDebouncedValue(search.trim(), 250);
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const status = url.status as StatusFilter;
  const sortKey = url.sort;
  const sortDir: "asc" | "desc" = url.dir === "desc" ? "desc" : "asc";
  const page = Math.max(1, Number(url.page) || 1);
  const pageSize = Number(url.pageSize) || 25;
  const [kpi, setKpi] = React.useState<{ mapped: number; review: number; unmapped: number; items: number } | null>(null);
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

  // KPIs cover every item, so they reload only after a write, not on each search or page change.
  React.useEffect(() => {
    crmApi
      .itemRateMappingKpi()
      .then((res) =>
        setKpi({
          mapped: res.data.mapped ?? 0,
          review: res.data.review ?? 0,
          unmapped: res.data.unmapped ?? 0,
          items: res.data.items ?? 0,
        }),
      )
      .catch(toastApiError);
  }, [reloadKey]);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const listRes = await crmApi.listItemRateMappings({ ...listParams, page, pageSize });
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
      const preview = await crmApi.autoMatchItemRates(true);
      const n = preview.data.matched;
      if (!n) {
        toastSuccess("No unmapped item has exactly one NetSuite directory name match");
        return;
      }
      const ok = await askConfirm({
        title: `Auto-match ${n} item${n === 1 ? "" : "s"}?`,
        description: `Sets the NetSuite item ID and the NetSuite base price (from the client's NetSuite item list) on ${n} unmapped item${n === 1 ? "" : "s"} whose name matches exactly one NetSuite item. DHS rates are not changed and nothing is sent to NetSuite.`,
        confirmLabel: `Match ${n}`,
      });
      if (!ok) return;
      const res = await crmApi.autoMatchItemRates();
      toastSuccess(`Auto-matched ${res.data.matched} items`);
      setReloadKey((k) => k + 1);
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function openMap(row: CrmItemRateMapping) {
    const value = await askPrompt({
      title: `${row.netsuiteItemId ? "Change" : "Map"} NetSuite Item · ${row.name}`,
      label: "NetSuite Item ID",
      placeholder: "NetSuite internal ID, e.g. 1234",
      defaultValue: row.netsuiteItemId ?? "",
      confirmLabel: row.netsuiteItemId ? "Save" : "Map",
    });
    if (value == null) return;
    const netsuiteItemId = value.trim().toUpperCase();
    if (!/^(?:\d{1,10}|NS-ITM-[A-Z0-9-]+)$/i.test(netsuiteItemId)) {
      toastApiError(new Error("NetSuite Item ID must be the numeric NetSuite internal ID"));
      return;
    }
    if (netsuiteItemId === (row.netsuiteItemId ?? "").toUpperCase()) return;
    try {
      await crmApi.mapItemRate(row.id, netsuiteItemId);
      toastSuccess("Item mapped");
      setReloadKey((k) => k + 1);
    } catch (err) {
      toastApiError(err);
    }
  }

  async function acceptNetSuiteRate(row: CrmItemRateMapping) {
    const ok = await askConfirm({
      title: "Use the NetSuite rate?",
      description: `Changes the DHS rate of ${row.name} from ${formatMoney(row.dhsRate)} to ${formatMoney(row.netsuiteRate)} in this app. Nothing is sent to NetSuite.`,
      confirmLabel: "Use NetSuite rate",
    });
    if (!ok) return;
    try {
      await crmApi.acceptItemRateNs(row.id);
      toastSuccess("DHS rate updated from NetSuite");
      setReloadKey((k) => k + 1);
    } catch (err) {
      toastApiError(err);
    }
  }

  async function handleExport() {
    setBusy(true);
    try {
      const all = await fetchAllPages((p, size) =>
        crmApi.listItemRateMappings({ ...listParams, page: p, pageSize: size }),
      );
      const header = ["Item", "Code", "DHS Rate", "NetSuite Item", "NetSuite Rate", "Price List", "Variance", "Status"];
      const lines = all.map((r) =>
        [
          r.name,
          r.code,
          r.dhsRate.toFixed(2),
          r.netsuiteItemId ?? "",
          r.netsuiteRate != null ? r.netsuiteRate.toFixed(2) : "",
          r.effectiveDetail ?? "",
          r.variance != null ? r.variance.toFixed(2) : "",
          STATUS_LABEL[r.status] ?? r.status,
        ]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
          .join(","),
      );
      downloadCsv([header.join(","), ...lines].join("\n"), "item-rate-mapping.csv");
      toastSuccess(`Exported ${all.length} items`);
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  const columns = React.useMemo<
    DashboardDataTableColumn<CrmItemRateMapping>[]
  >(
    () => [
      {
        id: "item",
        header: "Item",
        // 200 + the other columns fit the 983 px table box at 1280 px; long names truncate with a tooltip.
        className: "min-w-[200px]",
        cell: (row) => (
          <div className="min-w-0">
            <p className="truncate font-sans text-[13px] font-normal uppercase text-[#E4E4E7]" title={row.name}>
              {row.name}
            </p>
            <span className="mt-0.5 inline-block font-sans text-[12px] uppercase text-[#71717B]">
              {row.code}
            </span>
          </div>
        ),
      },
      {
        id: "dhsRate",
        header: "DHS Rate",
        className: "min-w-[90px]",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase tabular-nums text-[#E4E4E7]">
            {formatMoney(row.dhsRate)}
          </span>
        ),
      },
      {
        id: "netsuiteItem",
        header: "NetSuite Item",
        className: "min-w-[100px]",
        cell: (row) =>
          row.netsuiteItemId ? (
            <span className="font-sans text-[13px] uppercase tabular-nums text-[#E4E4E7]">
              {row.netsuiteItemId}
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
        id: "netsuiteRate",
        header: "NetSuite Rate",
        className: "min-w-[100px]",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase tabular-nums text-[#E4E4E7]">
            {formatMoney(row.netsuiteRate)}
          </span>
        ),
      },
      {
        id: "priceList",
        header: "Price List",
        className: "min-w-[100px]",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">
            {[row.effectiveFrom ? formatYardDate(row.effectiveFrom) : null, row.effectiveDetail]
              .filter(Boolean)
              .join(" / ") || "—"}
          </span>
        ),
      },
      {
        id: "variance",
        header: "Variance",
        className: "min-w-[90px]",
        cell: (row) => (
          <span
            className={cn(
              "font-sans text-[13px] uppercase tabular-nums",
              varianceTone(row.variance),
            )}
          >
            {formatVariance(row.variance)}
          </span>
        ),
      },
      {
        id: "status",
        header: "Status",
        className: "min-w-[120px]",
        cell: (row) => (
          <span
            className={cn(
              "inline-flex rounded-full px-2.5 py-1 font-sans text-[12px] font-normal uppercase whitespace-nowrap",
              statusTone(row.status),
            )}
          >
            {STATUS_LABEL[row.status] ?? row.status}
          </span>
        ),
      },
      {
        id: "actions",
        header: "",
        className: "w-12",
        cell: (row) =>
          canManage ? (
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
          ) : null,
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canManage],
  );

  const rowMenu = rows.find((r) => r.id === rowMenuId) ?? null;
  const statusLabel = STATUS_OPTIONS.find((o) => o.id === status)?.label;
  const sortLabel =
    SORT_OPTIONS.find((o) => o.sort === sortKey && o.dir === sortDir)?.label ?? "Item A–Z";
  const kpiValue = (n?: number) => (kpi ? String(n ?? 0) : "…");

  return (
    <div className="space-y-5 overflow-x-hidden bg-shell p-5">
      <DashboardStatGrid>
        <DashboardStatRow columns={4}>
          <DashboardStatCell
            title="Rate matches NetSuite"
            value={kpiValue(kpi?.mapped)}
            meta="DHS rate = NetSuite base price"
            icon="lightning"
          />
          <DashboardStatCell
            title="Rate differs"
            value={kpiValue(kpi?.review)}
            meta="Or no NetSuite rate"
            icon="document"
          />
          <DashboardStatCell
            title="No NetSuite item"
            value={kpiValue(kpi?.unmapped)}
            meta="Not mapped"
            icon="customers"
          />
          <DashboardStatCell
            title="Items"
            value={kpiValue(kpi?.items)}
            meta="With a DHS list price"
            icon="folder"
          />
        </DashboardStatRow>
      </DashboardStatGrid>

      <div className="rounded-lg border-[0.5px] border-divider bg-panel px-4 py-3 sm:px-5">
        <p className="font-sans text-[12px] uppercase text-[#E4E4E7]">
          {NOT_CONNECTED}. NetSuite rates come from the client&apos;s NetSuite
          item list; nothing is sent to or read from NetSuite.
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
            placeholder="Search item, code or NetSuite ID…"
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
            className="min-w-[220px]"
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
        <PageLoader className="min-h-[50vh]" label="Loading rate mappings" />
      ) : (
        <>
          <DashboardDataTable
            columns={columns}
            rows={rows}
            getRowId={(r) => r.id}
            emptyMessage="No item rate mappings found"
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
        className="min-w-[240px]"
        items={
          rowMenu
            ? [
                {
                  id: "map",
                  label: rowMenu.netsuiteItemId ? "Change NetSuite Item" : "Map to a NetSuite Item",
                  onSelect: () => void openMap(rowMenu),
                },
                ...(rowMenu.status === "REVIEW" && rowMenu.netsuiteRate != null
                  ? [
                      {
                        id: "accept",
                        label: "Use NetSuite Rate as DHS Rate",
                        onSelect: () => void acceptNetSuiteRate(rowMenu),
                      },
                    ]
                  : []),
                ...(rowMenu.netsuiteItemId
                  ? [
                      {
                        id: "push",
                        label: "Push DHS Rate to NetSuite · Not set up",
                        onSelect: () => {
                          void askConfirm({
                            title: NOT_CONNECTED,
                            description:
                              "There is no NetSuite connection, so the DHS rate can't be sent to NetSuite. Change the price in NetSuite directly.",
                            confirmLabel: "OK",
                          });
                        },
                      },
                      {
                        id: "unmap",
                        label: "Unmap",
                        destructive: true,
                        onSelect: () => {
                          void (async () => {
                            const ok = await askConfirm({
                              title: "Unmap from NetSuite?",
                              description: `Remove NetSuite item ${rowMenu.netsuiteItemId} and its NetSuite rate from ${rowMenu.name}.`,
                              confirmLabel: "Unmap",
                              destructive: true,
                            });
                            if (!ok) return;
                            try {
                              await crmApi.unmapItemRate(rowMenu.id);
                              toastSuccess("Item unmapped");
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
