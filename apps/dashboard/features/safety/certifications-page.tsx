"use client";

import * as React from "react";
import {
  DashboardDataTable,
  DashboardPagination,
  DashboardSearchInput,
  type DashboardDataTableColumn,
} from "@dark-horse-safety/ui";
import { hrApi, type HrTrainingRecord } from "@/lib/hr-api";
import { toastApiError } from "@/lib/toast";

const cell = "font-sans text-[12px] uppercase text-[#C8C8C8]";

const columns: DashboardDataTableColumn<HrTrainingRecord>[] = [
  { id: "employee", header: "Employee", cell: (row) => <span className={cell}>{row.employee}</span> },
  { id: "topic", header: "Certification", cell: (row) => <span className={cell}>{row.topic}</span> },
  { id: "date", header: "Completed", cell: (row) => <span className={cell}>{row.date ?? "—"}</span> },
  // The client's training file has no expiry dates, so most rows show "—".
  { id: "expiry", header: "Expires", cell: (row) => <span className={cell}>{row.expiry ?? "—"}</span> },
  { id: "verification", header: "Verification", cell: (row) => <span className={cell}>{row.verification}</span> },
];

/** Certificates and training on file for every person, from the training records (also on Employees & HR / Training). */
export function CertificationsPage() {
  const [q, setQ] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [rows, setRows] = React.useState<HrTrainingRecord[]>([]);
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(25);
  const [total, setTotal] = React.useState(0);

  React.useEffect(() => {
    const t = setTimeout(() => {
      setSearch(q.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  React.useEffect(() => {
    let cancelled = false;
    hrApi
      .listTrainingRecords({ page, pageSize, q: search || undefined })
      .then((res) => {
        if (cancelled) return;
        setRows(res.data.items ?? []);
        setTotal(res.data.total ?? 0);
      })
      .catch((err) => toastApiError(err));
    return () => {
      cancelled = true;
    };
  }, [page, pageSize, search]);

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <p className="font-sans text-[13px] uppercase text-[#71717B]">
        Certifications on file · {total.toLocaleString("en-US")} · expiry dates are not in the training file
      </p>
      <DashboardSearchInput value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search certification or employee..." />
      <section className="overflow-hidden rounded-lg border-[0.5px] border-[#18181B]">
        <DashboardDataTable columns={columns} rows={rows} getRowId={(r) => r.id} emptyMessage="No certifications on file" embedded />
        <DashboardPagination
          page={page}
          pageSize={pageSize}
          total={total}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
        />
      </section>
    </div>
  );
}
