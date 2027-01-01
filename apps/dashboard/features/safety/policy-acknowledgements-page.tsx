"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ApiError } from "@dark-horse-safety/api-client";
import { DashboardBadge, DashboardDataTable, DashboardDrawer, DashboardSearchInput, DashboardSelectField, DashboardSortMenu, DashboardStatCell, DashboardStatGrid, DashboardStatRow, DashboardToolbarButton, type DashboardDataTableColumn, type DashboardSortDirection } from "@dark-horse-safety/ui";
import { useSetHeaderActions, useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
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
        <Link href={listBackHref("/safety/policies")} className="text-[13px] uppercase text-[#C8C8C8] underline">Back to safety policies</Link>
      </div>
    );
  }

  if (!log) {
    return <LoadPage what="acknowledgements" failure={failure} skeleton={<ListSkeleton what="acknowledgements" heading tiles={4} icons filters={2} cols={5} />} />;
  }
  const columns: DashboardDataTableColumn<(typeof log.items)[number]>[] = [
    { id: "name", header: "Employee", cell: (row) => row.name },
    { id: "sent", header: "Sent", cell: (row) => row.sent },
    { id: "viewed", header: "Viewed", cell: (row) => row.viewed },
    { id: "acked", header: "Acknowledged", cell: (row) => row.acknowledged },
    { id: "days", header: "Outstanding days", cell: (row) => row.outstandingDays ? <DashboardBadge variant="error">{row.outstandingDays} days outstanding</DashboardBadge> : "—" },
  ];
  const filtered = Boolean(q || url.chip || url.status);
  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div className="min-w-0">
        <h1 className="break-words font-sans text-[22px] uppercase leading-7 text-[#E4E4E7]">{log.policy}</h1>
        <p className="text-xs uppercase text-[#A1A1AA]">Effective {log.published} · deadline {log.deadline}</p>
      </div>
      <DashboardStatGrid>
        <DashboardStatRow columns={4}>
          <DashboardStatCell icon="document" title="Sent" value={String(log.summary.sent)} />
          <DashboardStatCell icon="time" title="Viewed" value={String(log.summary.viewed)} />
          <DashboardStatCell icon="alert" title="Acknowledged" value={String(log.summary.acknowledged)} meta={log.summary.sent ? `${Math.round((log.summary.acknowledged / log.summary.sent) * 100)}%` : undefined} />
          <DashboardStatCell icon="folder" title="Outstanding" value={String(log.summary.outstanding)} />
        </DashboardStatRow>
      </DashboardStatGrid>
      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search employee..." className="min-w-0 flex-1 sm:min-w-[240px]" />
        <DashboardToolbarButton onClick={() => { setStatus(url.status); setOpen(true); }}>Filter</DashboardToolbarButton>
        <div className="ml-auto"><DashboardSortMenu options={SORTS} field={url.sort} direction={url.direction as DashboardSortDirection} onFieldChange={(sort) => update({ sort })} onDirectionChange={(direction) => update({ direction })} showDirectionInTrigger={false} /></div>
      </div>
      <div className="flex flex-wrap gap-2">
        {[["", "All"], ["outstanding", `Outstanding · ${log.summary.unsigned}`], ["viewed", `Viewed, not signed · ${log.summary.viewedOnly}`], ["unopened", `Not viewed · ${log.summary.notViewed}`], ["acked", `Acknowledged · ${log.summary.acknowledged}`]].map(([chip, label]) => (
          <button key={label} type="button" onClick={() => update({ chip })} className={`rounded-full px-3 py-1 text-[12px] uppercase ${url.chip === chip ? "bg-white text-black" : "bg-[#18181B] text-[#E4E4E7]"}`}>{label}</button>
        ))}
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
