"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardPanel,
  DashboardPanelTitle,
  DashboardToolbarButton,
  cn,
  type DashboardBadgeVariant,
} from "@dark-horse-safety/ui";
import {
  crmApi,
  type CrmJobPacket,
  type CrmJobPacketExport,
  type CrmRecordEvent,
} from "@/lib/crm-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import {
  useSetHeaderActions,
  useSetHeaderBreadcrumb,
} from "@/features/app-shell/header-actions-context";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { useSession } from "@/features/app-shell/session-context";
import { formatYardDateTime } from "@/lib/yard-time";
import {
  CloseRuleModal,
  CancelWorkOrderModal,
  ExportJobPacketModal,
  JobPacketPrintPreview,
  RequestDocumentModal,
} from "@/features/operations/work-order-modals";

function formVariant(status: string): DashboardBadgeVariant {
  const s = status.toUpperCase();
  if (s.includes("SUBMIT") || s === "APPROVED") return "success";
  if (s.includes("WARN") || s.includes("PENDING")) return "warning";
  if (s.includes("MISS") || s.includes("NOT")) return "error";
  return "operations";
}

/** "Sep 25, 2026, 1:57 PM CT · 95d ago": the date, then how long ago. */
function relative(iso: string) {
  const ms = Date.now() - new Date(iso).getTime();
  const hrs = Math.floor(ms / 3_600_000);
  const ago = hrs < 1 ? "Just now" : hrs < 48 ? `${hrs}h ago` : `${Math.floor(hrs / 24)}d ago`;
  return `${formatYardDateTime(iso)} · ${ago}`;
}

const HISTORY_ACTIONS: Record<string, string> = {
  HOLD: "Put on hold",
  CANCEL: "Cancelled",
  COMPLETE: "Approved",
  OVERRIDE: "Dispatch override",
};

function historyLabel(event: CrmRecordEvent) {
  const what = HISTORY_ACTIONS[event.action] ?? event.action.replace(/_/g, " ");
  if (event.action === "STATUS" && typeof event.new?.status === "string") {
    return `Status changed to ${event.new.status.replace(/_/g, " ")}`;
  }
  return typeof event.new?.technician === "string" ? `${what} · ${event.new.technician}` : what;
}

const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function WorkOrderDetailPage({ workOrderId }: { workOrderId: string }) {
  const router = useRouter();
  const { user } = useSession();
  // Writes are for admins and supervisors (the API refuses others); completed / cancelled jobs are read-only.
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [reveal, setReveal] = React.useState(false);
  const [packet, setPacket] = React.useState<CrmJobPacket | null>(null);
  /** Null when it could not be loaded; the rest of the page still shows. */
  const [history, setHistory] = React.useState<{ items: CrmRecordEvent[]; total: number } | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [exportOpen, setExportOpen] = React.useState(false);
  const [preview, setPreview] = React.useState<CrmJobPacketExport | null>(null);
  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [closeOpen, setCloseOpen] = React.useState(false);
  const [cancelOpen, setCancelOpen] = React.useState(false);
  const [docOpen, setDocOpen] = React.useState(false);
  const [docName, setDocName] = React.useState("");
  const readOnly = packet?.status === "COMPLETE" || packet?.status === "ARCHIVED";
  const canWrite = canManage && Boolean(packet) && !readOnly;

  useSetHeaderBreadcrumb(
    packet?.code ? `Operations / Work Order / ${packet.code}` : "Operations / Work Order",
  );
  useSetHeaderActions(
    <div className="flex flex-wrap gap-2">
      <DashboardToolbarButton onClick={() => setExportOpen(true)}>
        Export Packet
      </DashboardToolbarButton>
      {canWrite ? (
        <>
          <DashboardToolbarButton onClick={() => setCloseOpen(true)}>
            Hold / Cancel
          </DashboardToolbarButton>
          <DashboardToolbarButton
            variant="primary"
            onClick={() => void approve()}
          >
            Approve
          </DashboardToolbarButton>
        </>
      ) : null}
    </div>,
    [packet?.id, canWrite],
  );

  const reload = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [res, events] = await Promise.all([
        crmApi.getWorkOrderPacket(workOrderId, reveal),
        crmApi.getWorkOrderHistory(workOrderId).catch(() => null),
      ]);
      setPacket(res.data);
      setHistory(events?.data ?? null);
    } catch (err) {
      toastApiError(err);
      setPacket(null);
      setError(
        err instanceof Error ? err.message : "Failed to load job packet",
      );
    } finally {
      setLoading(false);
    }
  }, [workOrderId, reveal]);

  React.useEffect(() => {
    void reload();
  }, [reload]);

  // The API checks the forms are filed (and stamps crew / equipment only when they are on the job).
  async function approve() {
    try {
      await crmApi.updateWorkOrder(workOrderId, { status: "COMPLETE" });
      toastSuccess("Work order approved");
      void reload();
    } catch (err) {
      toastApiError(err);
    }
  }

  return (
    <OpsDetailStateGate
      loading={loading}
      error={error}
      cancelled={
        packet?.status === "ARCHIVED" || packet?.status === "CANCELLED"
      }
      onRetry={() => void reload()}
    >
      {packet ? (
        <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-sans text-[22px] font-[590] uppercase text-[#E4E4E7]">
                  Job Packet
                </h1>
                <DashboardBadge
                  variant={
                    packet.status === "IN_PROGRESS"
                      ? "offline"
                      : packet.status === "COMPLETE"
                        ? "success"
                        : "warning"
                  }
                  pill
                >
                  {packet.status === "ARCHIVED" ? "CANCELLED" : packet.status.replace(/_/g, " ")}
                </DashboardBadge>
                {readOnly ? (
                  <span className="font-sans text-[12px] uppercase text-[#71717B]">Read-only</span>
                ) : null}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <DashboardToolbarButton
                onClick={() =>
                  router.push(`/operations/netsuite?q=${encodeURIComponent(packet.code)}`)
                }
              >
                View in NetSuite queue
              </DashboardToolbarButton>
              <DashboardToolbarButton onClick={() => void reload()}>
                Refresh
              </DashboardToolbarButton>
              {packet.canReveal ? (
                <DashboardToolbarButton onClick={() => setReveal((v) => !v)}>
                  {packet.revealed ? "Hide Restricted" : "Reveal Restricted"}
                </DashboardToolbarButton>
              ) : null}
              {packet.salesTickets[0] ? (
                <DashboardToolbarButton
                  onClick={() =>
                    router.push(`/operations/sales-tickets/${packet.salesTickets[0].id}`)
                  }
                >
                  View Linked Ticket
                </DashboardToolbarButton>
              ) : null}
            </div>
          </div>

          <div className="space-y-5 rounded-lg border-[0.5px] border-[#27272A] bg-panel p-5">
            <div className="overflow-x-auto">
            <div className="flex min-w-[640px] items-center gap-1">
              {packet.lifecycle.map((step, i) => {
                const active = i === packet.lifecycleIndex;
                // A finished legacy job lights only the steps it has evidence for.
                const done = i < packet.lifecycleIndex && (packet.lifecycleReached?.[i] ?? true);
                return (
                  <React.Fragment key={step}>
                    <div className="flex flex-col items-center gap-1 px-1">
                      <span
                        className={cn(
                          "h-2.5 w-2.5 rounded-full",
                          active
                            ? "bg-[#E4E4E7]"
                            : done
                              ? "bg-[#3D8B6E]"
                              : "bg-[#27272A]",
                        )}
                      />
                      <span
                        className={cn(
                          "whitespace-nowrap font-sans text-[12px] uppercase",
                          active ? "text-[#E4E4E7]" : "text-[#71717B]",
                        )}
                      >
                        {step.replace(/_/g, " ")}
                      </span>
                    </div>
                    {i < packet.lifecycle.length - 1 ? (
                      <div
                        className={cn(
                          "mb-4 h-px flex-1",
                          done ? "bg-[#3D8B6E]" : "bg-[#18181B]",
                        )}
                      />
                    ) : null}
                  </React.Fragment>
                );
              })}
            </div>
            </div>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-sans text-[20px] leading-7 uppercase text-[#E4E4E7]">{packet.code}</p>
                  {packet.tags.map((t) => (
                    <DashboardBadge key={t} variant={t.includes("PENDING") ? "error" : "review"} pill>
                      {t}
                    </DashboardBadge>
                  ))}
                </div>
                <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">
                  {packet.customer.name}
                  {packet.locationLabel ? ` · ${packet.locationLabel}` : ""}
                </p>
                <div className="mt-3 flex flex-wrap gap-x-8 gap-y-2 font-sans uppercase">
                  <div><p className="text-[12px] text-[#71717B]">Scheduled</p><p className="text-[13px] text-[#E4E4E7]">{packet.scheduledStart ?? "—"}</p></div>
                  {packet.submissionNumber ? <div><p className="text-[12px] text-[#71717B]">Submission</p><p className="text-[13px] text-[#E4E4E7]">{packet.submissionNumber}</p></div> : null}
                  {packet.revenueSource ? <div><p className="text-[12px] text-[#71717B]">Source</p><p className="text-[13px] text-[#E4E4E7]">{packet.revenueSource.replace(/_/g, " ").replace(/\+/g, " + ")}</p></div> : null}
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="space-y-4">
              <DashboardPanel className="p-4">
                <DashboardPanelTitle icon="lightning" title="Job Information" />
                <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-4 font-sans uppercase">
                  <Row label="Job Type" value={packet.jobInfo.jobType} />
                  <Row label="Subcategory" value={packet.jobInfo.subcategory} />
                  <Row
                    label="Schedule"
                    value={`${packet.scheduledStart ?? "—"} – ${packet.scheduledEnd ?? "—"}`}
                  />
                  <Row label="PO / AFE" value={packet.jobInfo.poAfe ?? "—"} />
                  <Row
                    label="Contact"
                    value={`${packet.jobInfo.contact}${packet.jobInfo.phone ? ` · ${packet.jobInfo.phone}` : ""}`}
                  />
                  {packet.jobInfo.phoneMasked ? (
                    <p className="col-span-2 -mt-2 text-[11px] normal-case text-[#71717B]">
                      Phone masked{packet.canReveal ? " · Reveal Restricted shows it" : " · only admins can reveal it"}
                    </p>
                  ) : null}
                  {packet.revenueSource ? (
                    <Row
                      label="Revenue source"
                      value={packet.revenueSource.replace(/_/g, " ").replace(/\+/g, " + ").toUpperCase()}
                    />
                  ) : null}
                  {packet.submissionNumber ? <Row label="Submission #" value={packet.submissionNumber} /> : null}
                </dl>
              </DashboardPanel>

              {packet.fleetAssets?.length ? (
                <DashboardPanel className="p-4">
                  <DashboardPanelTitle icon="document" title={`Fleet Assets on This Job · ${packet.fleetAssets.length}`} />
                  <div className="mt-3 flex max-h-[180px] flex-wrap gap-2 overflow-y-auto pr-2 [scrollbar-width:thin]">
                    {packet.fleetAssets.map((code) => (
                      <button
                        key={code}
                        type="button"
                        className="rounded-md border-[0.5px] border-[#27272A] px-2 py-1 font-sans text-[12px] uppercase text-[#E4E4E7] hover:bg-[#18181B]"
                        onClick={() => router.push(`/fleet/assets/${encodeURIComponent(code)}`)}
                      >
                        {code}
                      </button>
                    ))}
                  </div>
                </DashboardPanel>
              ) : null}

              {packet.otherRevenue?.length ? (
                <DashboardPanel className="p-4">
                  <DashboardPanelTitle icon="chart" title={`Other Revenue Documents · ${packet.otherRevenue.length}`} />
                  <ul className="mt-3 max-h-[280px] space-y-2 overflow-y-auto pr-2 [scrollbar-width:thin]">
                    {packet.otherRevenue.map((doc, index) => (
                      <li key={`${doc.submission ?? "doc"}-${index}`} className="flex items-center justify-between gap-2 font-sans text-[12px] uppercase">
                        <span className="text-[#E4E4E7]">
                          {doc.form ?? "Document"}
                          <span className="text-[#71717B]"> · {doc.submission ?? "—"} · {doc.date ?? "—"}</span>
                        </span>
                        <span className="text-[#C8C8C8]">
                          {doc.amount != null ? `$${doc.amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </DashboardPanel>
              ) : null}

              {packet.payrollSummary ? (
                <DashboardPanel className="p-4">
                  <DashboardPanelTitle icon="chart" title="Payroll for This Job" />
                  <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-4 font-sans uppercase">
                    <Row label="Checks matched" value={String(packet.payrollSummary.checks)} />
                    <Row
                      label="Hours on this job"
                      value={
                        packet.payrollSummary.jobHours?.length
                          ? packet.payrollSummary.jobHours.map((h) => `${h.hours} ${h.type}`).join(" · ")
                          : "—"
                      }
                    />
                    <Row
                      label="Hours on matched checks"
                      value={
                        [
                          [packet.payrollSummary.regularHours, "reg"],
                          [packet.payrollSummary.overtimeHours, "OT"],
                          [packet.payrollSummary.ptoHours, "PTO"],
                          [packet.payrollSummary.otherHours, "other"],
                          [packet.payrollSummary.unclassifiedHours ?? 0, "not split by type"],
                        ]
                          .filter(([h]) => Number(h) > 0)
                          .map(([h, label]) => `${Math.round(Number(h) * 10) / 10} ${label}`)
                          .join(" · ") || "—"
                      }
                    />
                    <Row
                      label="Gross pay"
                      value={
                        packet.payrollSummary.grossPayUnavailable
                          ? "Not available"
                          : packet.payrollSummary.grossPay === null
                          ? packet.canReveal
                            ? "•••••• · Reveal Restricted"
                            : "•••••• · admins only"
                          : money(packet.payrollSummary.grossPay)
                      }
                    />
                  </dl>
                  <p className="mt-2 font-sans text-[11px] text-[#71717B]">
                    Paychecks whose pay period covers this job. One check can cover several jobs, so don&apos;t add these across jobs.
                    {packet.payrollSummary.viaAlias ? " Matched through a payroll name alias." : ""}
                  </p>
                </DashboardPanel>
              ) : null}

              {packet.timeCorrections?.length ? (
                <DashboardPanel className="p-4">
                  <DashboardPanelTitle icon="document" title={`Time Corrections · ${packet.timeCorrections.length}`} />
                  <ul className="mt-3 max-h-[280px] space-y-2 overflow-y-auto pr-2 [scrollbar-width:thin]">
                    {packet.timeCorrections.map((row, index) => (
                      <li key={`${row.submission ?? "tc"}-${index}`} className="font-sans text-[12px] uppercase">
                        <span className="text-[#E4E4E7]">
                          {row.date ?? "—"} · {row.clockIn ?? "—"} – {row.clockOut ?? "—"}
                        </span>
                        <span className="text-[#71717B]"> · {row.submission ?? "—"}</span>
                        {row.reason ? <p className="mt-0.5 normal-case text-[#A1A1AA]">{row.reason}</p> : null}
                      </li>
                    ))}
                  </ul>
                </DashboardPanel>
              ) : null}

              <DashboardPanel className="p-4">
                <DashboardPanelTitle
                  icon="document"
                  title={`Compliance Documents · ${packet.complianceForms.length}`}
                />
                {packet.complianceForms.length === 0 ? (
                  <p className="mt-3 font-sans text-[12px] uppercase text-[#71717B]">
                    No forms filed
                  </p>
                ) : null}
                <ul className="mt-3 max-h-[320px] divide-y-[0.5px] divide-[#27272A] overflow-y-auto pr-2 [scrollbar-width:thin]">
                  {packet.complianceForms.map((f) => (
                    <li
                      key={f.id}
                      className="flex items-center justify-between gap-2 py-2.5"
                    >
                      <button
                        type="button"
                        className="text-left font-sans text-[12px] uppercase text-[#E4E4E7] underline-offset-2 hover:underline"
                        onClick={() => {
                          if (
                            canWrite &&
                            (f.status.includes("NOT") || f.status.includes("MISS"))
                          ) {
                            setDocName(f.name);
                            setDocOpen(true);
                          } else if (f.href) {
                            router.push(f.href);
                          }
                        }}
                      >
                        {f.name}
                      </button>
                      <DashboardBadge variant={formVariant(f.status)} pill>
                        {f.status}
                      </DashboardBadge>
                    </li>
                  ))}
                </ul>
              </DashboardPanel>

              <DashboardPanel className="p-4">
                <DashboardPanelTitle icon="chart" title="Billing Status" />
                <p className="mt-3 font-sans text-[22px] font-[590] uppercase text-[#E4E4E7]">
                  {packet.billing.totalHours.toFixed(1)} H
                </p>
                <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">
                  Clocked hours · billed {packet.billing.billedHours.toFixed(1)} h
                  on the sales ticket
                </p>
                {packet.billing.exception ? (
                  <p className="mt-3 inline-flex rounded-md bg-[#3A1515] px-2 py-1 font-sans text-[12px] uppercase text-[#FF6B6B]">
                    {packet.billing.exception}
                  </p>
                ) : null}
              </DashboardPanel>

              <DashboardPanel className="p-4">
                <DashboardPanelTitle icon="cycle" title="Time Summary" />
                <p className="mt-3 font-sans text-[12px] uppercase text-[#C8C8C8]">
                  Total {packet.timeSummary.total.toFixed(1)} h · Billable{" "}
                  {packet.timeSummary.billable.toFixed(1)} h · Non-billable{" "}
                  {packet.timeSummary.nonBillable.toFixed(1)} h
                </p>
                {packet.timeSummary.total === 0 ? (
                  <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">
                    No timesheet entries on this job
                    {packet.billing.billedHours ? ` · ${packet.billing.billedHours.toFixed(1)} h billed on the ticket` : ""}
                  </p>
                ) : null}
                <p className="mt-2 font-sans text-[12px] uppercase text-[#71717B]">
                  {packet.timeSummary.technicians}
                </p>
              </DashboardPanel>

              <DashboardPanel className="p-4">
                <DashboardPanelTitle icon="activity" title="Photos & Signatures" />
                <p className="mt-3 font-sans text-[12px] uppercase text-[#C8C8C8]">
                  {packet.photos.label}
                </p>
                {packet.photos.items?.length ? (
                  <div className="mt-3 grid grid-cols-3 gap-2">
                    {packet.photos.items.slice(0, 12).map((photo, index) => (
                      <a
                        key={`${photo.url}-${index}`}
                        href={photo.url}
                        target="_blank"
                        rel="noreferrer"
                        className="block overflow-hidden rounded-md border-[0.5px] border-[#18181B] bg-[#161616]"
                      >
                        <img
                          src={photo.url}
                          alt={photo.formName || photo.kind || "Job photo"}
                          className="aspect-square w-full object-cover"
                        />
                      </a>
                    ))}
                  </div>
                ) : null}
                <p className="mt-2 font-sans text-[12px] uppercase text-[#71717B]">
                  Tech {packet.signatures.technician} · Customer{" "}
                  {packet.signatures.customer}
                  {packet.signatures.captured ? " · both captured" : ""}
                </p>
              </DashboardPanel>

              {packet.hoursByPayCycle?.cycles?.length ? (
                <DashboardPanel className="p-4">
                  {packet.hoursByPayCycle.cycles.length > 1 ? (
                    <p className="flex items-center gap-2 font-sans text-[14px] uppercase leading-5 text-[#FFB900]"><span aria-hidden>⚠</span>This job spans {packet.hoursByPayCycle.cycles.length} pay cycles</p>
                  ) : (
                    <DashboardPanelTitle icon="cycle" title="Hours by Pay Cycle" />
                  )}
                  <div className="mt-3 space-y-3">
                    {packet.hoursByPayCycle.cycles.map((c) => (
                      <div key={c.id} className="rounded-lg border-[0.5px] border-[#27272A] p-3">
                        <div className="flex justify-between gap-2">
                          <span className="font-sans text-[12px] uppercase text-[#C8C8C8]">
                            {c.label}
                          </span>
                          <span className="font-sans text-[12px] uppercase text-[#E4E4E7]">
                            {c.totalHours.toFixed(1)} HRS
                          </span>
                        </div>
                        <ul className="mt-1 space-y-0.5">
                          {c.days.map((d, i) => (
                            <li
                              key={`${c.id}-${d.date}-${i}`}
                              className="font-sans text-[12px] uppercase text-[#71717B]"
                            >
                              {d.date} — {d.hours.toFixed(1)} hrs
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </DashboardPanel>
              ) : null}
            </div>

            <div className="space-y-4">
              <DashboardPanel className="p-4">
                <div className="flex items-center justify-between gap-2">
                  <DashboardPanelTitle
                    icon="lightning"
                    title="Assigned Technicians"
                  />
                  {canWrite ? (
                    <DashboardToolbarButton
                      onClick={() => router.push("/operations/dispatch")}
                    >
                      Assign Technicians
                    </DashboardToolbarButton>
                  ) : null}
                </div>
                <ul className="mt-3 space-y-2">
                  {packet.technicians.length === 0 ? (
                    <li className="font-sans text-[12px] uppercase text-[#71717B]">
                      No technicians assigned
                    </li>
                  ) : (
                    packet.technicians.map((t) => (
                      <li
                        key={t.id}
                        className="flex items-center justify-between gap-2"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[#27272A] font-sans text-[11px] uppercase text-[#E4E4E7]">
                            {t.name.split(/\s+/).map((p) => p[0]).join("").slice(0, 2)}
                          </span>
                          <div className="min-w-0">
                          <p className="font-sans text-[12px] uppercase text-[#E4E4E7]">
                            {t.name}
                          </p>
                          <p className="font-sans text-[12px] uppercase text-[#71717B]">
                            {t.role}
                          </p>
                          </div>
                        </div>
                        <DashboardBadge variant={t.status === "NAME_NOT_CONFIRMED" ? "neutral" : "success"} pill>
                          {t.status.replace(/_/g, " ")}
                        </DashboardBadge>
                      </li>
                    ))
                  )}
                </ul>
              </DashboardPanel>

              <DashboardPanel className="p-4">
                <DashboardPanelTitle icon="document" title="Linked Sales Tickets" />
                <ul className="mt-3 space-y-2">
                  {packet.salesTickets.length === 0 ? (
                    <li className="font-sans text-[12px] uppercase text-[#71717B]">
                      No sales tickets linked
                    </li>
                  ) : (
                    packet.salesTickets.map((st) => (
                      <li
                        key={st.id}
                        className="flex items-center justify-between gap-2"
                      >
                        <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">
                          {st.code} · {st.hours.toFixed(1)}h · {money(st.value)}
                        </span>
                        <DashboardBadge variant="operations" pill>
                          {st.status.replace(/_/g, " ")}
                        </DashboardBadge>
                      </li>
                    ))
                  )}
                </ul>
              </DashboardPanel>

              <DashboardPanel className="p-4">
                <DashboardPanelTitle icon="activity" title="History" />
                <ul className="mt-3 space-y-2">
                  {history?.items.map((event) => (
                    <li key={event.id}>
                      <p className="font-sans text-[12px] uppercase text-[#E4E4E7]">
                        {historyLabel(event)}
                      </p>
                      <p className="font-sans text-[12px] uppercase text-[#71717B]">
                        {event.userName} · {relative(event.createdAt)}
                      </p>
                      {event.reason ? (
                        <p className="break-words font-sans text-[12px] uppercase text-[#A1A1AA]">
                          Reason: {event.reason}
                        </p>
                      ) : null}
                    </li>
                  ))}
                  {/* Client jobs: the dates on the client's own record, under anything changed in the app. */}
                  {packet.imported
                    ? packet.audit.map((a) => (
                        <li key={a.id}>
                          <p className="font-sans text-[12px] uppercase text-[#E4E4E7]">
                            {a.label}
                          </p>
                          <p className="font-sans text-[12px] uppercase text-[#71717B]">
                            From the client&apos;s record · {relative(a.at)}
                          </p>
                        </li>
                      ))
                    : null}
                </ul>
                {!history ? (
                  <p className="font-sans text-[12px] uppercase text-[#71717B]">History could not be loaded</p>
                ) : history.items.length === 0 && !packet.imported ? (
                  <p className="font-sans text-[12px] uppercase text-[#71717B]">No changes recorded yet</p>
                ) : history.total > history.items.length ? (
                  <p className="mt-2 font-sans text-[12px] uppercase text-[#71717B]">
                    Latest {history.items.length} of {history.total}
                  </p>
                ) : null}
              </DashboardPanel>

              <DashboardPanel className="p-4">
                <DashboardPanelTitle icon="sync" title="NetSuite Status" />
                <p className="mt-3 font-sans text-[13px] uppercase text-[#CAC897]">
                  {packet.netsuiteStatus}
                </p>
              </DashboardPanel>

              <DashboardPanel className="p-4">
                <DashboardPanelTitle icon="clipboard" title="Close Rule" />
                <p className="mt-3 font-sans text-[12px] uppercase leading-relaxed text-[#71717B]">
                  {packet.closeRule}
                </p>
                {canWrite ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <DashboardToolbarButton onClick={() => setCloseOpen(true)}>
                      Hold…
                    </DashboardToolbarButton>
                    <DashboardToolbarButton onClick={() => setCancelOpen(true)}>
                      Cancel Work Order
                    </DashboardToolbarButton>
                  </div>
                ) : (
                  <p className="mt-3 font-sans text-[12px] uppercase text-[#71717B]">
                    {readOnly
                      ? "Completed and cancelled work orders are read-only."
                      : "Only admins and supervisors can hold or cancel work orders."}
                  </p>
                )}
              </DashboardPanel>
            </div>
          </div>
        </div>
      ) : null}

      <ExportJobPacketModal
        open={exportOpen}
        workOrderId={workOrderId}
        formCount={packet?.complianceForms.length ?? 0}
        photoCount={packet?.photos.count ?? 0}
        onClose={() => setExportOpen(false)}
        onPreview={(payload) => {
          setPreview(payload);
          setPreviewOpen(true);
        }}
      />
      <JobPacketPrintPreview
        open={previewOpen}
        payload={preview}
        onClose={() => setPreviewOpen(false)}
      />
      <CloseRuleModal
        open={closeOpen}
        workOrderId={workOrderId}
        onClose={() => setCloseOpen(false)}
        onDone={() => void reload()}
      />
      <CancelWorkOrderModal
        open={cancelOpen}
        workOrderId={workOrderId}
        onClose={() => setCancelOpen(false)}
        onDone={() => void reload()}
      />
      <RequestDocumentModal
        open={docOpen}
        workOrderId={workOrderId}
        documentName={docName}
        onClose={() => setDocOpen(false)}
        onSent={() => void reload()}
      />
    </OpsDetailStateGate>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[12px] leading-4 text-[#71717B]">{label}</dt>
      <dd className="mt-1 break-words text-[13px] leading-5 text-[#E4E4E7]">{value}</dd>
    </div>
  );
}
