"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  DashboardDataTable,
  type DashboardDataTableColumn,
} from "@dark-horse-safety/ui";
import { safetyApi, type SafetyFormListItem } from "@/lib/safety-api";
import {
  OpsLoadFailedState,
} from "@/features/operations/operations-states";
import { CrmListSkeleton } from "@/features/crm/crm-list-skeleton";

const columns: DashboardDataTableColumn<SafetyFormListItem>[] = [
  {
    id: "code",
    header: "Code",
    cell: (row) => (
      <span className="font-sans text-[13px] uppercase text-[#71717B]">
        {row.code}
      </span>
    ),
  },
  {
    id: "title",
    header: "Form",
    cell: (row) => (
      <Link
        href={`/safety/forms/${row.id}`}
        className="font-sans text-[13px] uppercase text-[#E4E4E7] hover:text-[#3B82F6]"
      >
        {row.title}
      </Link>
    ),
  },
  {
    id: "version",
    header: "Version",
    cell: (row) => (
      <span className="font-sans text-[13px] uppercase text-[#71717B]">
        {row.version ?? "Not recorded"}
      </span>
    ),
  },
  {
    id: "status",
    header: "Status",
    cell: (row) => (
      <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">
        {row.status}
        {row.clientHistory ? " · Read-only" : ""}
      </span>
    ),
  },
  {
    id: "subs",
    header: "Submissions",
    cell: (row) => (
      <span className="font-sans text-[13px] uppercase text-[#71717B]">
        {row.submissionCount.toLocaleString("en-US")}
      </span>
    ),
  },
  {
    id: "actions",
    header: "",
    cell: (row) => (
      <div className="flex justify-end gap-2">
        <Link
          href={`/safety/forms/${row.id}`}
          className="rounded-md border-[0.5px] border-[#27272A] px-2.5 py-1 font-sans text-[12px] uppercase text-[#E4E4E7] hover:bg-[#18181B]"
        >
          {row.clientHistory ? "Submissions" : "Edit"}
        </Link>
        <Link
          href={`/safety/forms/${row.id}/preview`}
          className="rounded-md border-[0.5px] border-[#27272A] px-2.5 py-1 font-sans text-[12px] uppercase text-[#E4E4E7] hover:bg-[#18181B]"
        >
          Preview
        </Link>
      </div>
    ),
  },
];

export function SafetyFormsListPage() {
  const router = useRouter();
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [items, setItems] = React.useState<SafetyFormListItem[]>([]);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await safetyApi.listForms();
      setItems(res.data.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load forms");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <CrmListSkeleton kpiCount={0} />;
  if (error)
    return <OpsLoadFailedState className="m-5" description={error} onRetry={load} />;

  return (
    <div className="space-y-4 bg-shell p-5">
      <DashboardDataTable
        columns={columns}
        rows={items}
        getRowId={(r) => r.id}
        onRowClick={(r) => router.push(`/safety/forms/${r.id}`)}
        rowHref={(r) => `/safety/forms/${r.id}`}
      />
    </div>
  );
}
