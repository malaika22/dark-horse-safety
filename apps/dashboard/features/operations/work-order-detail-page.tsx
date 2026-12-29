"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardMenuPopover,
  DashboardPanel,
  DashboardToolbarButton,
  useConfirm,
  type DashboardBadgeVariant,
  type DashboardMenuItem,
} from "@dark-horse-safety/ui";
import { ApiError } from "@dark-horse-safety/api-client";
import { crmApi, type CrmJobPacket, type CrmJobPacketExport, type CrmRecordEvent } from "@/lib/crm-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { listBackHref } from "@/lib/use-url-search";
import { useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { useSession } from "@/features/app-shell/session-context";
import { HistoryTimeline } from "@/features/records/history-timeline";
import { EmptyLine, RecordHeader, RecordLink } from "@/features/records/record-parts";
import { RecordTabs, useRecordTab } from "@/features/records/record-tabs";
import {
  BillingTab,
  CrewTab,
  FormsTab,
  OverviewTab,
  PhotosTab,
  isFinished,
  jobDays,
} from "@/features/operations/work-order-tabs";
import {
  CancelWorkOrderModal,
  CloseRuleModal,
  ExportJobPacketModal,
  JobPacketPrintPreview,
  RequestDocumentModal,
} from "@/features/operations/work-order-modals";

const STATUS: Record<string, { label: string; variant: DashboardBadgeVariant }> = {
  COMPLETE: { label: "Complete", variant: "success" },
  IN_PROGRESS: { label: "In progress", variant: "offline" },
  ON_HOLD: { label: "On hold", variant: "warning" },
  ARCHIVED: { label: "Cancelled", variant: "neutral" },
};

type History = { items: CrmRecordEvent[]; total: number };

export function WorkOrderDetailPage({ workOrderId }: { workOrderId: string }) {
  const router = useRouter();
  const { user } = useSession();
  // Writes are for admins and supervisors (the API refuses others); completed and cancelled jobs are read-only.
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [tab, setTab] = useRecordTab();
  const [confirm, confirmDialog] = useConfirm();
  const [packet, setPacket] = React.useState<CrmJobPacket | null>(null);
  const [error, setError] = React.useState<{ message: string; missing: boolean } | null>(null);
  /** Null when it could not be loaded; the rest of the page still shows. */
  const [history, setHistory] = React.useState<History | null>(null);
  const [reveal, setReveal] = React.useState(false);
  const [version, setVersion] = React.useState(0);
  const [modal, setModal] = React.useState<"export" | "hold" | "cancel" | null>(null);
  const [preview, setPreview] = React.useState<CrmJobPacketExport | null>(null);
  const [requested, setRequested] = React.useState<string | null>(null);

  useSetHeaderBreadcrumb(packet?.code ? `Operations / Work Order / ${packet.code}` : "Operations / Work Order");

  const reload = () => {
    setError(null);
    setVersion((v) => v + 1);
  };

  // A reload keeps the page (and the open tab) on screen until the new data is in.
  React.useEffect(() => {
    let live = true;
    crmApi
      .getWorkOrderPacket(workOrderId, reveal)
      .then((res) => live && setPacket(res.data))
      .catch((err: unknown) => {
        if (!live) return;
        toastApiError(err);
        setError({
          message: err instanceof Error ? err.message : "Failed to load this work order",
          missing: err instanceof ApiError && err.status === 404,
        });
      });
    return () => {
      live = false;
    };
  }, [workOrderId, reveal, version]);

  React.useEffect(() => {
    let live = true;
    crmApi
      .getWorkOrderHistory(workOrderId)
      .then((res) => live && setHistory(res.data))
      .catch(() => live && setHistory(null));
    return () => {
      live = false;
    };
  }, [workOrderId, version]);

  if (!packet) {
    return (
      <OpsDetailStateGate
        loading={!error}
        error={error?.message}
        errorTitle={error?.missing ? "Work order not found" : undefined}
        backHref={error?.missing ? listBackHref("/operations/work-orders") : undefined}
        onRetry={error?.missing ? undefined : reload}
      >
        {null}
      </OpsDetailStateGate>
    );
  }

  const finished = isFinished(packet);
  const cancelled = packet.status === "ARCHIVED";
  const onHold = packet.status === "ON_HOLD";
  const canWrite = canManage && !finished;
  const reasonFor = (action: string) => history?.items.find((event) => event.action === action)?.reason;

  // The API checks the forms are filed (and stamps crew / equipment only when they are on the job).
  const approve = async () => {
    if (!(await confirm(`Approve ${packet.code}? It becomes complete and read-only.`, { confirmLabel: "Approve" }))) return;
    try {
      await crmApi.updateWorkOrder(workOrderId, { status: "COMPLETE" });
      toastSuccess("Work order approved");
      reload();
    } catch (err) {
      toastApiError(err);
    }
  };
  const toggleReveal = () => {
    setReveal(!packet.revealed);
    reload();
  };

  const assignAction: DashboardMenuItem = { id: "assign", label: "Assign technicians", onSelect: () => router.push("/operations/dispatch") };
  const approveAction: DashboardMenuItem = { id: "approve", label: "Approve", onSelect: () => void approve() };
  const exportAction: DashboardMenuItem = { id: "export", label: "Export packet", onSelect: () => setModal("export") };
  const nobodyAssigned = !packet.crew.some((person) => person.dispatches.length);
  // One main action for the state; on hold, or while the technician acts next, there is none.
  const main = !canWrite ? exportAction : onHold ? null : nobodyAssigned ? assignAction : packet.canApprove ? approveAction : null;
  const menu = [
    ...(canWrite && packet.canApprove ? [approveAction] : []),
    ...(canWrite ? [assignAction] : []),
    exportAction,
    ...(packet.canReveal ? [{ id: "reveal", label: packet.revealed ? "Hide phone and pay" : "Reveal phone and pay", onSelect: toggleReveal }] : []),
    { id: "refresh", label: "Refresh", onSelect: reload },
    ...(canWrite && !onHold ? [{ id: "hold", label: "Put on hold", onSelect: () => setModal("hold") }] : []),
    ...(canWrite ? [{ id: "cancel", label: "Cancel work order", destructive: true, onSelect: () => setModal("cancel") }] : []),
  ].filter((item) => item.id !== main?.id);

  const gaps = [
    !packet.charges.documents.length && packet.charges.billed == null ? "Not billed" : null,
    packet.forms.length ? null : "No forms filed",
  ].filter(Boolean);
  const people = packet.crew.slice(0, 3);

  return (
    <OpsDetailStateGate
      cancelled={cancelled}
      cancelledDescription={reasonFor("CANCEL") ? `Reason: ${reasonFor("CANCEL")}` : "This work order is read-only."}
    >
      <div className="space-y-4 bg-shell p-3 sm:p-5">
        <RecordHeader
          title={packet.code}
          status={STATUS[packet.status] ?? { label: packet.status.replace(/_/g, " "), variant: "warning" }}
          clientRecord={packet.imported}
          facts={[
            { label: "Customer", value: <RecordLink href={`/crm/accounts/${packet.customer.id}`}>{packet.customer.name}</RecordLink> },
            {
              label: "Site",
              value: packet.location ? (
                <RecordLink href={`/crm/locations/${packet.location.id}`}>{packet.locationLabel ?? packet.location.name}</RecordLink>
              ) : (
                (packet.siteText ?? <span className="text-[#71717B]">No site on this job</span>)
              ),
            },
            { label: packet.jobDays && packet.jobDays.span > 1 ? "Dates" : "Date", value: jobDays(packet.jobDays) },
            { label: "Job type", value: packet.jobInfo.jobType === "—" ? null : packet.jobInfo.jobType },
            {
              label: packet.crew.length > 1 ? "Technicians" : "Technician",
              value: people.length ? (
                <>
                  {people.map((person, index) => (
                    <React.Fragment key={person.id ?? person.name}>
                      {index ? ", " : null}
                      <RecordLink href={person.id ? `/hr/employees/${person.id}` : null}>{person.name}</RecordLink>
                    </React.Fragment>
                  ))}
                  {packet.crew.length > people.length ? ` +${packet.crew.length - people.length}` : null}
                </>
              ) : (
                <span className="text-[#71717B]">None assigned</span>
              ),
            },
          ]}
          actions={
            <>
              {main ? (
                <DashboardToolbarButton variant={main === exportAction ? "glass" : "primary"} onClick={main.onSelect}>
                  {main.label}
                </DashboardToolbarButton>
              ) : null}
              <MoreMenu items={menu} />
            </>
          }
        />

        {onHold ? (
          <DashboardPanel className="p-4">
            <EmptyLine>On hold{reasonFor("HOLD") ? `. Reason: ${reasonFor("HOLD")}` : ""}</EmptyLine>
          </DashboardPanel>
        ) : null}
        {packet.openItems.length ? (
          <DashboardPanel className="p-4">
            <h2 className="font-sans text-[13px] uppercase leading-5 text-[#E4E4E7]">Still to do</h2>
            <ul className="mt-3 space-y-2 font-sans text-[13px] uppercase leading-5 text-[#E4E4E7]">
              {packet.openItems.map((item) => (
                <li key={item.label} className="flex gap-2">
                  <span aria-hidden className={item.blocks ? "text-[#FF6467]" : "text-[#FFB900]"}>
                    {item.blocks ? "✕" : "!"}
                  </span>
                  <span className="min-w-0 break-words">
                    <RecordLink href={item.href}>{item.label}</RecordLink>
                    {item.blocks ? <span className="text-[#71717B]"> · needed before the job can be approved</span> : null}
                  </span>
                </li>
              ))}
            </ul>
          </DashboardPanel>
        ) : null}
        {finished && !cancelled && gaps.length ? <EmptyLine>{gaps.join(" · ")}</EmptyLine> : null}

        <RecordTabs
          label={`Work order ${packet.code}`}
          value={tab}
          onChange={setTab}
          tabs={[
            { id: "overview", label: "Overview", render: () => <OverviewTab packet={packet} openTab={setTab} /> },
            {
              id: "crew",
              label: "Crew & equipment",
              show: Boolean(packet.crew.length || packet.fleetAssets?.length || packet.timeEntries.length || packet.timeSummary.total || packet.timeCorrections?.length),
              render: () => <CrewTab packet={packet} />,
            },
            {
              id: "forms",
              label: "Forms",
              count: packet.forms.length,
              show: Boolean(packet.forms.length || packet.missingForms.length),
              render: () => <FormsTab packet={packet} onRequest={canWrite ? setRequested : undefined} />,
            },
            {
              id: "billing",
              label: "Billing",
              show: Boolean(packet.charges.documents.length || packet.charges.billed != null || packet.quote || packet.vendorPos.length || (packet.payrollSummary && packet.canReveal)),
              render: () => <BillingTab packet={packet} onReveal={toggleReveal} />,
            },
            {
              id: "photos",
              label: "Photos",
              count: packet.photos.count,
              show: packet.photos.count > 0,
              render: () => <PhotosTab packet={packet} />,
            },
            {
              id: "history",
              label: "History",
              render: () => (
                <HistoryTimeline
                  history={history}
                  // Client jobs: every date on the client's record. App jobs: when it was made; the rest are events.
                  recorded={packet.imported ? packet.audit : packet.audit.filter((entry) => entry.id === "created")}
                  recordedBy={packet.imported ? "From the client's record" : undefined}
                  onRetry={reload}
                />
              ),
            },
          ]}
        />
      </div>

      {confirmDialog}
      <ExportJobPacketModal
        open={modal === "export"}
        workOrderId={workOrderId}
        formCount={packet.complianceForms.length}
        photoCount={packet.photos.count}
        onClose={() => setModal(null)}
        onPreview={setPreview}
      />
      <JobPacketPrintPreview open={preview !== null} payload={preview} onClose={() => setPreview(null)} />
      <CloseRuleModal open={modal === "hold"} workOrderId={workOrderId} onClose={() => setModal(null)} onDone={reload} />
      <CancelWorkOrderModal open={modal === "cancel"} workOrderId={workOrderId} onClose={() => setModal(null)} onDone={reload} />
      <RequestDocumentModal
        open={requested !== null}
        workOrderId={workOrderId}
        documentName={requested ?? ""}
        onClose={() => setRequested(null)}
        onSent={reload}
      />
    </OpsDetailStateGate>
  );
}

function MoreMenu({ items }: { items: DashboardMenuItem[] }) {
  const [open, setOpen] = React.useState(false);
  const anchor = React.useRef<HTMLButtonElement>(null);
  return (
    <>
      <DashboardToolbarButton ref={anchor} showChevron aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        More
      </DashboardToolbarButton>
      <DashboardMenuPopover open={open} onClose={() => setOpen(false)} anchorRef={anchor} items={items} className="min-w-[200px]" />
    </>
  );
}
