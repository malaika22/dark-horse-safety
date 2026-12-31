"use client";

import * as React from "react";
import Link from "next/link";
import {
  DashboardDataTable,
  DashboardDrawer,
  DashboardMenuPopover,
  DashboardPagination,
  DashboardSearchInput,
  DashboardSortMenu,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  cn,
  type DashboardDataTableColumn,
  type DashboardSortDirection,
} from "@dark-horse-safety/ui";
import {
  operationsApi,
  type OpsPurchaseOrderItem,
  type PurchaseOrderDetail,
  type PurchaseOrderKpi,
} from "@/lib/operations-api";
import { toastApiError } from "@/lib/toast";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { useSession } from "@/features/app-shell/session-context";
import { RecordLink } from "@/features/records/record-parts";
import {
  OpsLoadFailedState,
  OpsNoPurchaseOrdersState,
} from "@/features/operations/operations-states";
import { downloadCsv } from "@/features/fleet/fleet-ui";
import { useDebouncedValue, useUrlParams, useUrlSearch } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { LinesSkeleton, ListSkeleton } from "@/features/loading/skeletons";

function statusTone(v?: string | null) {
  const s = (v ?? "").toUpperCase();
  if (s.includes("NOT BILLED")) return "bg-[#460809] text-[#FF8589]";
  if (s.includes("APPROVED") || s.includes("BILLED")) return "bg-[#173404] text-[#C0DD97]";
  if (s.includes("NEEDS") || s.includes("REVIEW")) return "bg-[#412402] text-[#FAC775]";
  return "bg-[#2A2A2F] text-[#C4C4CC]";
}

const LIST_DEFAULTS = { status: "", sort: "date", dir: "desc", page: "1", size: "25" };

const SORT_OPTIONS = [
  { id: "date", label: "Date" },
  { id: "code", label: "PO #" },
  { id: "vendor", label: "Vendor" },
  { id: "amount", label: "Total" },
];

const money = (n: number | null | undefined) =>
  n == null ? "—" : `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dash = (v?: string | null) => (v && v.trim() ? v : "—");

export function PurchaseOrdersPage() {
  const { user } = useSession();
  // Same as the API's ManagerGuard on creating a PO.
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [loaded, setLoaded] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [items, setItems] = React.useState<OpsPurchaseOrderItem[]>([]);
  const [total, setTotal] = React.useState(0);
  const [kpi, setKpi] = React.useState<PurchaseOrderKpi | null>(null);
  const [statuses, setStatuses] = React.useState<Array<{ id: string; label: string; count: number }>>([]);
  const [q, setQ] = useUrlSearch();
  const query = useDebouncedValue(q.trim());
  const [params, setParams] = useUrlParams(LIST_DEFAULTS);
  const page = Number(params.page) || 1;
  const pageSize = Number(params.size) || 25;
  const [filterOpen, setFilterOpen] = React.useState(false);
  const filterRef = React.useRef<HTMLButtonElement>(null);
  const [version, setVersion] = React.useState(0);
  const [openKey, setOpenKey] = React.useState<string | null>(null);

  React.useEffect(() => {
    let alive = true;
    operationsApi
      .purchaseOrdersOverview({
        q: query || undefined,
        status: params.status || undefined,
        sort: params.sort,
        direction: params.dir === "asc" ? "asc" : "desc",
        page,
        pageSize,
      })
      .then((res) => {
        if (!alive) return;
        setItems(res.data.items);
        setTotal(res.data.total);
        setKpi(res.data.kpis);
        setStatuses(res.data.statuses);
        setError(null);
      })
      .catch((err) => {
        if (!alive) return;
        setError("Couldn't load purchase orders.");
        toastApiError(err);
      })
      .finally(() => {
        if (alive) setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, [query, params.status, params.sort, params.dir, page, pageSize, version]);

  useSetHeaderActions(
    canManage ? (
      <Link href="/operations/purchase-orders/new">
        <DashboardToolbarButton variant="primary">+ New Purchase Order</DashboardToolbarButton>
      </Link>
    ) : null,
    [canManage],
  );

  const statusLabel = statuses.find((s) => s.id === params.status)?.label ?? params.status;

  const columns = React.useMemo<DashboardDataTableColumn<OpsPurchaseOrderItem>[]>(
    () => [
      {
        id: "code",
        header: "PO #",
        cell: (row) => (
          <button
            type="button"
            onClick={() => setOpenKey(row.key)}
            className="text-left font-sans text-[13px] uppercase text-[#E4E4E7] underline"
          >
            {row.code}
          </button>
        ),
      },
      {
        id: "vendor",
        header: "Vendor",
        cell: (row) => <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">{dash(row.vendor)}</span>,
      },
      {
        id: "date",
        header: "Date",
        cell: (row) => (
          <span className="whitespace-nowrap font-sans text-[13px] uppercase text-[#C8C8C8]">
            {formatYardDate(row.dateLabel)}
          </span>
        ),
      },
      {
        id: "type",
        header: "Type",
        cell: (row) => (
          <div className="space-y-0.5">
            <p className="font-sans text-[13px] uppercase text-[#C8C8C8]">{dash(row.type)}</p>
            {row.itemsLabel ? (
              <p className="max-w-[280px] truncate font-sans text-[12px] uppercase text-[#A1A1AA]" title={row.itemsLabel}>
                {row.itemsLabel}
              </p>
            ) : null}
          </div>
        ),
      },
      {
        id: "emp",
        header: "Employee",
        cell: (row) => (
          <div className="space-y-0.5">
            <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">{dash(row.employsName)}</p>
            {row.employsCompany ? (
              <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">{row.employsCompany}</p>
            ) : null}
          </div>
        ),
      },
      {
        id: "total",
        header: "Total",
        align: "right",
        strong: true,
        cell: (row) => <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">{row.amountLabel}</span>,
      },
      {
        id: "approved",
        header: "Approved By",
        cell: (row) => <span className="font-sans text-[13px] uppercase text-[#C8C8C8]">{dash(row.approvedBy)}</span>,
      },
      {
        id: "status",
        header: "Status",
        cell: (row) => (
          <div className="space-y-1">
            <span
              className={cn(
                "inline-flex rounded-md px-2 py-0.5 font-sans text-[12px] uppercase",
                statusTone(row.statusLabel),
              )}
            >
              {row.statusLabel}
            </span>
            {row.note ? (
              <p className="max-w-[220px] truncate font-sans text-[12px] uppercase text-[#A1A1AA]" title={row.note}>
                {row.note}
              </p>
            ) : null}
          </div>
        ),
      },
    ],
    [],
  );

  if (!loaded) return <ListSkeleton what="purchase orders" tiles={5} icons filters={3} cols={8} />;
  if (error && !kpi)
    return <OpsLoadFailedState className="m-5" description={error} onRetry={() => setVersion((v) => v + 1)} />;

  const searching = Boolean(query || params.status);

  return (
    <div className="space-y-5 bg-[#09090B] p-5">
      {kpi ? (
        <DashboardStatGrid>
          <DashboardStatRow>
            <DashboardStatCell title="POs On Record" value={String(kpi.total)} meta={kpi.totalAmountLabel} icon="document" />
            <DashboardStatCell
              title="Received"
              value={kpi.received == null ? "—" : String(kpi.received)}
              meta={kpi.received == null ? "NOT ON CLIENT FORMS" : `AWAITING ${kpi.awaiting ?? 0}`}
              icon="time"
            />
            <DashboardStatCell
              title="Billed Back"
              value={String(kpi.billedBack)}
              meta={`${kpi.billedBackAmountLabel} · ${kpi.notBilled} NOT BILLED`}
              icon="folder"
            />
            <DashboardStatCell
              title="Before Invoice"
              value={kpi.missingBeforeInvoice == null ? "—" : String(kpi.missingBeforeInvoice)}
              meta={kpi.missingBeforeInvoice == null ? "NOT ON CLIENT FORMS" : "APP POS TO CHECK"}
              icon="alert"
            />
            <DashboardStatCell
              title={`Over ${kpi.overThresholdLabel.replace(/\.00$/, "")}`}
              value={String(kpi.overThreshold)}
              meta={kpi.needApproval ? `${kpi.needApproval} NEED APPROVAL` : "ALL APPROVED"}
              icon="alert"
            />
          </DashboardStatRow>
        </DashboardStatGrid>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setParams({ page: "1" });
          }}
          placeholder="Search PO #, vendor, customer, type, employee or item"
          aria-label="Search purchase orders"
          containerClassName="min-w-[180px] flex-1 basis-full sm:basis-auto"
        />
        <DashboardToolbarButton ref={filterRef} aria-expanded={filterOpen} onClick={() => setFilterOpen((o) => !o)}>
          {params.status ? `Filter: ${statusLabel}` : "Filter"}
        </DashboardToolbarButton>
        <DashboardMenuPopover
          open={filterOpen}
          onClose={() => setFilterOpen(false)}
          anchorRef={filterRef}
          items={[{ id: "", label: "All statuses", count: kpi?.total ?? 0 }, ...statuses].map((s) => ({
            id: s.id || "all",
            label: `${s.label} (${s.count})`,
            onSelect: () => setParams({ status: s.id, page: "1" }),
          }))}
        />
        <DashboardSortMenu
          options={SORT_OPTIONS}
          field={params.sort}
          direction={params.dir as DashboardSortDirection}
          onFieldChange={(sort) => setParams({ sort, page: "1" })}
          onDirectionChange={(dir) => setParams({ dir, page: "1" })}
          showDirectionInTrigger={false}
        />
        <DashboardToolbarButton
          onClick={() =>
            downloadCsv(
              "purchase-orders.csv",
              ["PO #", "Vendor", "Date", "Type", "Employee", "Customer", "Total", "Approved By", "Status", "Not billed reason"],
              items.map((r) => [r.code, r.vendor, r.dateLabel ?? "", r.type, r.employsName, r.customerName, r.amount, r.approvedBy, r.statusLabel, r.note ?? ""]),
            )
          }
        >
          Export page
        </DashboardToolbarButton>
      </div>

      {error ? <p className="font-sans text-[12px] uppercase text-[#FF8A9A]">{error}</p> : null}

      {items.length ? (
        <DashboardDataTable columns={columns} rows={items} getRowId={(r) => r.id} />
      ) : searching ? (
        <div className="rounded-lg border-[0.5px] border-[#18181B] bg-[#141414] px-6 py-10 text-center font-sans text-[12px] uppercase text-[#A1A1AA]">
          {query ? `No match for "${query}"` : "No match"}
          {params.status ? ` in ${statusLabel}` : ""}
        </div>
      ) : (
        <OpsNoPurchaseOrdersState />
      )}

      <DashboardPagination
        page={page}
        pageSize={pageSize}
        total={total}
        onPageChange={(next) => setParams({ page: String(next) })}
        onPageSizeChange={(size) => setParams({ size: String(size), page: "1" })}
      />

      <PurchaseOrderDrawer poKey={openKey} onClose={() => setOpenKey(null)} />
    </div>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b-[0.5px] border-[#18181B] py-2">
      <span className="shrink-0 font-sans text-[12px] uppercase text-[#A1A1AA]">{label}</span>
      <span className="min-w-0 text-right font-sans text-[13px] uppercase text-[#E4E4E7]">{value}</span>
    </div>
  );
}

const list = (values: string[]) => (values.length ? values.join(" · ") : "—");

/** One PO: the client's form answers, its lines and photos. */
function PurchaseOrderDrawer({ poKey, onClose }: { poKey: string | null; onClose: () => void }) {
  // Kept with the key it was loaded for, so a newly opened PO shows "Loading" instead of the last one.
  const [loadedFor, setLoadedFor] = React.useState<{ key: string; detail: PurchaseOrderDetail | null } | null>(null);
  const current = loadedFor && loadedFor.key === poKey ? loadedFor : null;
  const detail = current?.detail ?? null;
  const person = (name: string) => (name.trim() ? <RecordLink href={detail?.links.people[name]}>{name}</RecordLink> : "—");
  const failed = Boolean(current && !current.detail);

  React.useEffect(() => {
    if (!poKey) return;
    let alive = true;
    operationsApi
      .purchaseOrderDetail(poKey)
      .then((res) => {
        if (alive) setLoadedFor({ key: poKey, detail: res.data });
      })
      .catch((err) => {
        if (!alive) return;
        setLoadedFor({ key: poKey, detail: null });
        toastApiError(err);
      });
    return () => {
      alive = false;
    };
  }, [poKey]);

  return (
    <DashboardDrawer open={Boolean(poKey)} onClose={onClose} title={poKey ?? "Purchase order"} widthClassName="max-w-lg">
      {!detail && !failed ? (
        <LinesSkeleton what="the purchase order" lines={8} />
      ) : !detail ? (
        <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">Couldn&apos;t load this purchase order.</p>
      ) : (
        <div className="space-y-5">
          <div>
            <Row label="Status" value={detail.statusLabel} />
            {detail.notBilledReasons.length ? <Row label="Why not billed" value={list(detail.notBilledReasons)} /> : null}
            <Row label="Date" value={formatYardDate(detail.dateLabel)} />
            <Row label="Vendor" value={dash(detail.vendor)} />
            <Row label="Type" value={dash(detail.type)} />
            <Row label="Employee" value={person(detail.employeeName)} />
            <Row label="Approved by" value={person(detail.approvedBy)} />
            <Row label="Total" value={detail.amountLabel} />
            <Row label="Invoice / SO / quote #" value={list(detail.invoiceNumbers)} />
            <Row label="Asset / truck #" value={detail.assetNumbers.length ? detail.assetNumbers.map((code, index) => <React.Fragment key={code}>{index ? " · " : null}<RecordLink href={detail.links.assets[code]}>{code}</RecordLink></React.Fragment>) : "—"} />
            <Row label="Shipping method" value={list(detail.shippingMethods)} />
            <Row label="Inspected for defects" value={list(detail.inspected)} />
            <Row label="Customer" value={detail.customerName ? <RecordLink href={detail.links.customer}>{detail.customerName}</RecordLink> : "—"} />
            {detail.links.jobCustomer ? <Row label="Customer of the job" value={<RecordLink href={detail.links.jobCustomer.href}>{detail.links.jobCustomer.name}</RecordLink>} /> : null}
            <Row
              label="Work order"
              value={
                detail.workOrderId ? (
                  <Link href={`/operations/work-orders/${detail.workOrderId}`} className="underline">
                    {detail.workOrderCode}
                  </Link>
                ) : (
                  "—"
                )
              }
            />
            <Row
              label="Sales ticket"
              value={
                detail.ticketId ? (
                  <Link href={`/operations/sales-tickets/${detail.ticketId}`} className="underline">
                    {detail.ticketCode}
                  </Link>
                ) : (
                  list(detail.clientTicketNumbers)
                )
              }
            />
            {detail.ticketId && detail.clientTicketNumbers.length ? (
              <Row label="Ticket # on form" value={list(detail.clientTicketNumbers)} />
            ) : null}
            {detail.comments.length ? <Row label="Comments" value={list(detail.comments)} /> : null}
          </div>

          <div>
            <p className="mb-2 font-sans text-[12px] uppercase text-[#A1A1AA]">Lines</p>
            {detail.lines.length ? (
              <ul className="space-y-2">
                {detail.lines.map((l, i) => (
                  <li key={i} className="rounded-lg border-[0.5px] border-[#27272A] px-3 py-2 font-sans text-[13px] uppercase text-[#E4E4E7]">
                    <p>{dash(l.item)}</p>
                    <p className="text-[12px] text-[#A1A1AA]">
                      {[
                        l.section,
                        l.qty != null ? `QTY ${l.qty}` : null,
                        l.unitPrice != null ? `@ ${money(l.unitPrice)}` : null,
                        l.total != null ? `= ${money(l.total)}` : null,
                        l.billedBack ? `BILLED BACK: ${l.billedBack}` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">No priced lines on the form</p>
            )}
          </div>

          <div>
            <p className="mb-2 font-sans text-[12px] uppercase text-[#A1A1AA]">Photos</p>
            {detail.photos.length ? (
              <div className="grid grid-cols-3 gap-2">
                {detail.photos.map((url, i) => (
                  <a key={url} href={url} target="_blank" rel="noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={url} alt={`PO photo ${i + 1}`} className="h-24 w-full rounded object-cover" />
                  </a>
                ))}
              </div>
            ) : (
              <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">No photos</p>
            )}
          </div>
        </div>
      )}
    </DashboardDrawer>
  );
}
