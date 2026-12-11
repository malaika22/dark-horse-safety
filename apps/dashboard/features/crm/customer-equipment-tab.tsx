"use client";

import * as React from "react";
import {
  DashboardBadge,
  DashboardDataTable,
  DashboardSearchInput,
  type DashboardBadgeVariant,
  type DashboardDataTableColumn,
} from "@dark-horse-safety/ui";
import { fleetApi, type FleetCustomerOwned } from "@/lib/fleet-api";
import { toastApiError } from "@/lib/toast";
import { CrmEmptyTabState } from "@/features/crm/crm-states";

function toneToVariant(tone: string): DashboardBadgeVariant {
  if (tone === "danger" || tone === "error") return "error";
  if (tone === "warning") return "warning";
  if (tone === "success") return "success";
  return "neutral";
}

function resultVariant(result: string | null): DashboardBadgeVariant {
  const v = (result ?? "").toLowerCase();
  if (v.includes("pass")) return "success";
  if (v.includes("fail")) return "error";
  if (v) return "warning";
  return "neutral";
}

/**
 * Customer Detail → Equipment tab (Figma "CRM · Customer Detail · Equipment").
 * Customer-owned equipment for this customer: location/well, last inspected,
 * next due, result and status.
 */
export function CustomerEquipmentTab({
  customerId,
  customerName,
}: {
  customerId: string;
  customerName: string;
}) {
  const [rows, setRows] = React.useState<FleetCustomerOwned[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [query, setQuery] = React.useState("");

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const res = await fleetApi.listCustomerOwned({ pageSize: 200 });
        if (cancelled) return;
        const name = customerName.trim().toLowerCase();
        setRows(
          (res.data?.items ?? []).filter(
            (r) =>
              r.customerId === customerId ||
              (name && r.customerName.trim().toLowerCase() === name),
          ),
        );
      } catch (err) {
        if (!cancelled) toastApiError(err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [customerId, customerName]);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      [r.code, r.description, r.wellSite, r.type, r.model, r.serial]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q)),
    );
  }, [rows, query]);

  const columns: DashboardDataTableColumn<FleetCustomerOwned>[] = [
    {
      id: "equipment",
      header: "Equipment",
      className: "min-w-[180px]",
      cell: (r) => (
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-[#E4E4E7]">{r.description || r.code}</span>
          <span className="truncate text-[12px] leading-4 text-[#71717B]">{r.code}</span>
        </div>
      ),
    },
    { id: "type", header: "Type", className: "min-w-[110px]", cell: (r) => r.type ?? "—" },
    {
      id: "location",
      header: "Location / Well",
      className: "min-w-[160px]",
      cell: (r) => r.wellSite || "—",
    },
    {
      id: "last",
      header: "Last Inspected",
      className: "min-w-[120px] whitespace-nowrap",
      cell: (r) => r.dateLabel ?? "—",
    },
    {
      id: "next",
      header: "Next Due",
      className: "min-w-[110px] whitespace-nowrap",
      cell: (r) => r.dueLabel ?? "—",
    },
    {
      id: "result",
      header: "Result",
      className: "min-w-[100px]",
      cell: (r) =>
        r.lastInspectionResult ? (
          <DashboardBadge variant={resultVariant(r.lastInspectionResult)} pill>
            {r.lastInspectionResult}
          </DashboardBadge>
        ) : (
          "—"
        ),
    },
    {
      id: "status",
      header: "Status",
      className: "min-w-[110px]",
      cell: (r) => (
        <DashboardBadge variant={toneToVariant(r.statusTone)} pill>
          {r.statusLabel}
        </DashboardBadge>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="w-full sm:w-[258px]">
          <DashboardSearchInput
            placeholder="Search equipment or well"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>
      {loading ? (
        <p className="font-sans text-[13px] uppercase text-[#71717B]">Loading…</p>
      ) : (
        <DashboardDataTable
          columns={columns}
          rows={filtered}
          getRowId={(r) => r.id}
          emptyMessage={
            <CrmEmptyTabState
              description="No customer-owned equipment is on file for this customer."
              addLabel=""
            />
          }
        />
      )}
    </div>
  );
}
