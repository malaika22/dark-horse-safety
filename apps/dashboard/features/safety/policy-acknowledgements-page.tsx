"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ApiError } from "@dark-horse-safety/api-client";
import { DashboardBadge, DashboardDataTable, DashboardDrawer, DashboardSearchInput, DashboardSelectField, DashboardSortMenu, DashboardToolbarButton, type DashboardDataTableColumn, type DashboardSortDirection } from "@dark-horse-safety/ui";
import { useSetHeaderActions, useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { FigureRow, onlyFilter } from "@/features/records/figures";
import { safetyRecordsApi, type AckLog } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
import { LoadPage, useLoadFailure } from "@/features/records/load-failed";
import { listBackHref, useUrlParams, useUrlReady, useUrlSearch } from "@/lib/use-url-search";
import { ListSkeleton } from "@/features/loading/skeletons";

const SORTS = [
  { id: "outstanding", label: "Outstanding first" },
  { id: "employee", label: "Employee" },
  { id: "sent", label: "Sent" },
  { id: "acked", label: "Acknowledged" },
];

const URL_DEFAULTS = { sort: "outstanding", direction: "asc", chip: "", status: "" };
// No email, SMS or push service is connected, so the API refuses to "send" one.
const NO_REMINDERS = "No reminder service is connected, so the app can't send reminders. Remind employees directly.";

export function PolicyAcknowledgementsPage() {
  const params = useParams<{ id: string }>();
  const id = params.id ? decodeURIComponent(params.id) : "";
  const ready = useUrlReady();
  const [log, setLog] = React.useState<AckLog | null>(null);
  const [notFound, setNotFound] = React.useState(false);
  const failure = useLoadFailure();
  const [q, setQ] = useUrlSearch();
  const [url, update] = useUrlParams(URL_DEFAULTS);
  const [open, setOpen] = React.useState(false);
  const [status, setStatus] = React.useState("");
  const latest = React.useRef(0);

  React.useEffect(() => {
    if (!id || !ready) return;
    const request = ++latest.current;
    safetyRecordsApi
      .acknowledgements(id, { q: q || undefined, sort: url.sort, direction: url.direction, chip: url.chip || undefined, status: url.status || undefined })
      .then((res) => {
        if (request === latest.current) setLog(res.data);
      })
      .catch((error) => {
        if (request !== latest.current) return;
        if (error instanceof ApiError && error.status === 404) setNotFound(true);
        else failure.fail(error);
      });
  }, [id, ready, q, url.sort, url.direction, url.chip, url.status, failure.tries, failure.fail]);
  useSetHeaderBreadcrumb(log ? `Safety & Compliance / Safety Policies / ${log.policy}` : null);
  useSetHeaderActions(
    log ? <DashboardToolbarButton variant="muted" disabled title={NO_REMINDERS}>Send reminder · not available</DashboardToolbarButton> : null,
    [log],
  );

  if (notFound) {
    return (
      <div className="space-y-3 overflow-x-hidden bg-[#09090B] p-5">
        <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">Policy {id} doesn&apos;t exist.</p>
        <Link href={listBackHref("/safety/policies")} className="page-link text-[13px] uppercase text-[#C8C8C8]">Back to safety policies</Link>
      </div>
    );
  }

  if (!log) {
    return <LoadPage what="acknowledgements" failure={failure} skeleton={<ListSkeleton what="acknowledgements" heading tiles={7} filters={2} cols={5} />} />;
  }
  const columns: DashboardDataTableColumn<(typeof log.items)[number]>[] = [
    { id: "name", header: "Employee", cell: (row) => row.name },
    { id: "sent", header: "Sent", cell: (row) => row.sent },
    { id: "viewed", header: "Viewed", cell: (row) => row.viewed },
    { id: "acked", header: "Acknowledged", cell: (row) => row.acknowledged },
    { id: "days", header: "Outstanding days", cell: (row) => row.outstandingDays ? <DashboardBadge variant="error">{row.outstandingDays} days outstanding</DashboardBadge> : "—" },
  ];
  const only = onlyFilter({ chip: "", status: "" }, url, q, (next) => {
    update(next);
    setQ("");
  });
  const filtered = Boolean(q || url.chip || url.status);
  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div className="min-w-0">
        <h1 className="break-words font-sans text-[22px] uppercase leading-7 text-[#E4E4E7]">{log.policy}</h1>
        <p className="text-xs uppercase text-[#A1A1AA]">Effective {log.published} · deadline {log.deadline}</p>
      </div>
      <FigureRow
        figures={[
          { label: "All sent", value: String(log.summary.sent), ...only({}) },
          { kind: "done", label: "Acknowledged", value: String(log.summary.acknowledged), note: log.summary.sent ? `${Math.round((log.summary.acknowledged / log.summary.sent) * 100)}%` : null, ...only({ chip: "acked" }) },
          { kind: "waiting", label: "Not signed", value: String(log.summary.unsigned), tone: "act", ...only({ chip: "outstanding" }) },
          { kind: "form", label: "Viewed, not signed", value: String(log.summary.viewedOnly), ...only({ chip: "viewed" }) },
          { kind: "email", label: "Not viewed", value: String(log.summary.notViewed), ...only({ chip: "unopened" }) },
          { kind: "person", label: "Viewed", value: String(log.summary.viewed) },
          { kind: "date", label: "Outstanding", value: String(log.summary.outstanding), about: "With outstanding days" },
        ]}
      />
      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search employee..." className="min-w-0 flex-1 sm:min-w-[240px]" />
        <DashboardToolbarButton onClick={() => { setStatus(url.status); setOpen(true); }}>Filter</DashboardToolbarButton>
        <div className="ml-auto"><DashboardSortMenu options={SORTS} field={url.sort} direction={url.direction as DashboardSortDirection} onFieldChange={(sort) => update({ sort })} onDirectionChange={(direction) => update({ direction })} showDirectionInTrigger={false} /></div>
      </div>
      <DashboardDataTable
        columns={columns}
        rows={log.items}
        getRowId={(row) => row.name}
        emptyMessage={filtered ? "No acknowledgements match this search or filter." : "No acknowledgements recorded. The app doesn't collect policy sign-offs yet."}
      />
      <DashboardDrawer open={open} onClose={() => setOpen(false)} title="FILTERS" footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={() => setOpen(false)}>Close</DashboardToolbarButton><DashboardToolbarButton onClick={() => setStatus("")}>Clear all</DashboardToolbarButton><DashboardToolbarButton variant="primary" onClick={() => { update({ status }); setOpen(false); }}>Apply</DashboardToolbarButton></div>}>
        <DashboardSelectField label="Status" value={status} onChange={(event) => setStatus(event.target.value)} placeholder="ALL" hint="Acknowledged · viewed, not signed · not viewed." options={["ACKNOWLEDGED", "VIEWED", "NOT VIEWED", "OUTSTANDING"].map((value) => ({ value, label: value }))} />
      </DashboardDrawer>
    </div>
  );
}
