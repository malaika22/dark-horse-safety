"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardPanel,
  DashboardToolbarButton,
  nameCase,
  personCase,
  plainText,
  sentenceCase,
  useConfirm,
  type DashboardMenuItem,
} from "@dark-horse-safety/ui";
import { ApiError } from "@dark-horse-safety/api-client";
import { crmApi, type CrmJobPacket, type CrmJobPacketExport, type CrmRecordEvent } from "@/lib/crm-api";
import { jobStatusBadge } from "@/lib/job-label";
import { NOT_LISTED, truckHref } from "@/lib/job-trucks";
import { formatYardDateTime } from "@/lib/yard-time";
import { releaseJob } from "./release-job";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { listBackHref } from "@/lib/use-url-search";
import { useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { formText } from "@/features/forms/form-text";
import { JobFormsTab, useJobFormProblems } from "@/features/forms/job-forms";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { useSession } from "@/features/app-shell/session-context";
import { LinkPicker, useQuoteLink } from "@/features/crm/quote-link";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { HistoryTimeline } from "@/features/records/history-timeline";
import { RecordHeader, RecordLink, RecordMenu } from "@/features/records/record-parts";
import { MissingParts } from "@/features/records/missing-parts";
import { RecordTabs, useRecordTab } from "@/features/records/record-tabs";
import {
  BillingTab,
  CrewTab,
  PhotosTab,
  billingRows,
  crewRows,
  isFinished,
  jobDays,
} from "@/features/operations/work-order-tabs";
import { OpenHelpCalls } from "@/features/operations/tech-messages-parts";
import { WorkOrderOverview } from "@/features/operations/work-order-overview";
import { AddPoModal, RequestPoModal } from "@/features/operations/work-order-po";
import {
  CancelWorkOrderModal,
  CloseRuleModal,
  ExportJobPacketModal,
  JobPacketPrintPreview,
  RequestDocumentModal,
} from "@/features/operations/work-order-modals";
import { RecordSkeleton } from "@/features/loading/skeletons";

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
  const [version, setVersion] = React.useState(0);
  const [modal, setModal] = React.useState<"quote" | "export" | "hold" | "cancel" | "po" | "ask-po" | null>(null);
  const [preview, setPreview] = React.useState<CrmJobPacketExport | null>(null);
  const [requested, setRequested] = React.useState<string | null>(null);
  const { askPrompt, dialogs } = useCrmDialogs();
  const formProblems = useJobFormProblems(workOrderId, version);

  useSetHeaderBreadcrumb(packet?.code ? `Operations / Work Order / ${packet.code}` : "Operations / Work Order");

  const reload = () => {
    setError(null);
    setVersion((v) => v + 1);
  };

  const { link, unlink } = useQuoteLink(askPrompt, reload);

  // A reload keeps the page (and the open tab) on screen until the new data is in.
  React.useEffect(() => {
    let live = true;
    crmApi
      .getWorkOrderPacket(workOrderId)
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
  }, [workOrderId, version]);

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
        skeleton={<RecordSkeleton what="the work order" facts={8} tabs={6} />}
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
  const hold = onHold ? history?.items.find((event) => event.action === "HOLD") : null;

  // A move of the job. The API refuses it when someone else changed the job since this page loaded.
  const move = async (send: () => Promise<unknown>, done: string) => {
    try {
      await send();
      toastSuccess(done);
    } catch (err) {
      toastApiError(err);
    }
    reload();
  };
  const release = () => move(() => releaseJob({ id: workOrderId, status: packet.status }, askPrompt), "Work order released");
  const allowStart = async () => {
    const reason = (await askPrompt({ title: "Allow the start without the forms", label: "Reason, kept in the job's history", confirmLabel: "Allow the start" }))?.trim();
    if (reason) await move(() => crmApi.allowWorkOrderStart(workOrderId, reason), "The technician can start this job");
  };
  /** Office people put fleet items on a job of the app, and take them off, while it is not finished. */
  const equipment = canWrite && !packet.imported ? {
    add: async (code: string) => {
      try {
        const { warnings } = (await crmApi.addWorkOrderEquipment(workOrderId, code)).data;
        toastSuccess([`${code} is on the job.`, ...warnings].join(" "));
        reload();
      } catch (err) {
        toastApiError(err);
      }
    },
    remove: async (code: string) => {
      if (await confirm(`Take ${code} off ${packet.code}?`, { confirmLabel: "Take off" })) await move(() => crmApi.removeWorkOrderEquipment(workOrderId, code), `${code} is off the job`);
    },
  } : undefined;
  const ready = () => move(() => crmApi.updateWorkOrder(workOrderId, { status: "OPEN", expectedStatus: packet.status }), "Work order ready to dispatch");

  // The API checks the forms are filed (and stamps crew / equipment only when they are on the job).
  const approve = async () => {
    if (!(await confirm(`Approve ${packet.code}? It becomes complete and read-only.`, { confirmLabel: "Approve" }))) return;
    await move(() => crmApi.updateWorkOrder(workOrderId, { status: "COMPLETE", expectedStatus: packet.status }), "Work order approved");
  };

  const assignAction: DashboardMenuItem = { id: "assign", label: "Assign technicians", onSelect: () => router.push(packet.assignHref) };
  const approveAction: DashboardMenuItem = { id: "approve", label: "Approve", onSelect: () => void approve() };
  const exportAction: DashboardMenuItem = { id: "export", label: "Export packet", onSelect: () => setModal("export") };
  const releaseAction: DashboardMenuItem = { id: "release", label: "Release", onSelect: () => void release() };
  const readyAction: DashboardMenuItem = { id: "ready", label: "Ready to dispatch", onSelect: () => void ready() };
  // A customer PO can still come in after the job is complete; never on a client or cancelled job.
  const canAddPo = canManage && !packet.imported && !cancelled;
  const addPo = () => setModal("po");
  // Only the link is stored, so client jobs and finished ones can be linked too; a cancelled one can only lose its link.
  const { quote } = packet;
  const linkQuote = canManage && !quote && !cancelled ? () => setModal("quote") : undefined;
  const unlinkQuote = canManage && quote ? () => void unlink(quote.id, { id: workOrderId, code: packet.code }) : undefined;
  const draft = packet.status === "DRAFT" || packet.status === "PENDING";
  const nobodyAssigned = !packet.crew.some((person) => person.dispatches.length);
  // Approving is the office's next step only when nothing else is left to open; before that it stays in the menu.
  const approveNext = packet.canApprove && packet.nextStep?.by === "OFFICE" && !packet.nextStep.href;
  // One main action for the step the job is at; while the technician acts next, there is none.
  const main = !canWrite ? exportAction : onHold ? releaseAction : draft ? readyAction : nobodyAssigned ? assignAction : approveNext ? approveAction : null;
  const menu = [
    ...(canWrite && packet.canApprove && !onHold && !draft ? [approveAction] : []),
    ...(canWrite && !packet.imported ? [{ id: "edit", label: "Edit work order", onSelect: () => router.push(`/operations/work-orders/${workOrderId}/edit`) }] : []),
    ...(canWrite && !onHold ? [assignAction] : []),
    ...(canAddPo ? [{ id: "po", label: packet.po.number ? "Change PO" : "Add PO", onSelect: addPo }] : []),
    ...(canAddPo && !packet.po.number ? [{ id: "ask-po", label: "Ask the customer for a PO", onSelect: () => setModal("ask-po") }] : []),
    ...(linkQuote ? [{ id: "quote", label: "Link a quote", onSelect: linkQuote }] : []),
    ...(quote && unlinkQuote ? [{ id: "quote", label: `Unlink from quote ${quote.quoteNumber ?? ""}`.trim(), onSelect: unlinkQuote }] : []),
    ...(canManage ? [{ id: "copy", label: "Create another like this", onSelect: () => router.push(`/operations/work-orders/new?from=${packet.id}`) }] : []),
    exportAction,
    { id: "refresh", label: "Refresh", onSelect: reload },
    ...(canWrite && !packet.imported
      ? [
          {
            id: "priority",
            label: packet.highPriority ? "Remove high priority" : "Mark as high priority",
            onSelect: () =>
              void move(
                () => crmApi.updateWorkOrder(workOrderId, { highPriority: !packet.highPriority }),
                packet.highPriority ? "No longer high priority" : "Marked as high priority",
              ),
          },
        ]
      : []),
    ...(canWrite && !onHold ? [{ id: "hold", label: "Put on hold", onSelect: () => setModal("hold") }] : []),
    ...(canWrite ? [{ id: "cancel", label: "Cancel work order", destructive: true, onSelect: () => setModal("cancel") }] : []),
  ].filter((item) => item.id !== main?.id);

  // Client jobs: every date on the client's record. App jobs: when it was made; the rest are events.
  // Its first line in the history says who made it; then the date alone is not said a second time.
  const madeInHistory = history?.items.some((event) => event.action === "CREATED" || event.action === "MADE_FROM_QUOTE");
  const recorded = packet.imported ? packet.audit : packet.audit.filter((entry) => entry.id === "created" && !madeInHistory);
  const people = packet.crew.slice(0, 3);

  return (
    <OpsDetailStateGate
      cancelled={cancelled}
      cancelledDescription={reasonFor("CANCEL") ? `Reason: ${reasonFor("CANCEL")}` : "This work order is read-only."}
    >
      <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
        <RecordHeader
          title={packet.code}
          status={jobStatusBadge(packet)}
          statusNote={
            packet.nextStep ? (
              <span className="text-[#E4E4E7]">
                Next: <RecordLink href={canManage ? packet.nextStep.href : null}>{packet.nextStep.text}</RecordLink>
                {packet.nextStep.completesOnce?.length ? <span className="text-[#A1A1AA]"> · Completes by itself once {new Intl.ListFormat("en").format(packet.nextStep.completesOnce)}</span> : null}
              </span>
            ) : null
          }
          code="Work order"
          clientRecord={packet.imported}
          problem={
            onHold
              ? {
                  tone: "warning",
                  text: [
                    `On hold${hold?.reason ? `: ${plainText(hold.reason)}` : ". No reason was written down"}`,
                    hold ? `Put on hold by ${personCase(hold.userName)}, ${formatYardDateTime(hold.createdAt)}` : null,
                    "Technicians can't accept or start it until it is released",
                  ]
                    .filter(Boolean)
                    .join(" · "),
                }
              : null
          }
          facts={[
            { label: "Customer", value: <RecordLink href={`/crm/accounts/${packet.customer.id}`}>{nameCase(packet.customer.name)}</RecordLink> },
            {
              label: "Site",
              value: packet.location ? (
                <RecordLink href={`/crm/locations/${packet.location.id}`}>{(packet.locationLabel ?? packet.location.name).split(" · ").map(nameCase).join(" · ")}</RecordLink>
              ) : (
                packet.siteText && nameCase(packet.siteText)
              ),
            },
            { label: packet.jobDays && packet.jobDays.span > 1 ? "Dates" : "Date", value: jobDays(packet.jobDays) },
            { label: "Priority", value: packet.highPriority ? "High" : null },
            { label: "Job type", value: packet.jobInfo.jobType === "—" ? null : sentenceCase(packet.jobInfo.jobType) },
            { label: "Recurring series", value: packet.series ? <RecordLink href={`/operations/recurring-series/${packet.series.id}`}>{packet.series.code}</RecordLink> : null },
            {
              label: packet.crew.length > 1 ? "Technicians" : "Technician",
              value: people.length ? (
                <>
                  {people.map((person, index) => (
                    <React.Fragment key={person.id ?? person.name}>
                      {index ? ", " : null}
                      <RecordLink href={person.id ? `/hr/employees/${person.id}` : null}>{personCase(person.name)}</RecordLink>
                    </React.Fragment>
                  ))}
                  {packet.crew.length > people.length ? ` +${packet.crew.length - people.length}` : null}
                </>
              ) : null,
            },
            {
              label: (packet.trucks?.length ?? 0) > 1 ? "Trucks" : "Truck",
              value: packet.trucks?.length
                ? packet.trucks.map((truck, index) => (
                    <React.Fragment key={truck.name}>
                      {index ? ", " : null}
                      <RecordLink href={truckHref(truck)}>{truck.name}</RecordLink>
                      {truck.old ? <span className="text-[#A1A1AA]"> ({NOT_LISTED.toLowerCase()})</span> : null}
                      {truck.people?.length ? <span className="text-[#A1A1AA]"> ({truck.people.map(personCase).join(", ")})</span> : null}
                    </React.Fragment>
                  ))
                : null,
            },
          ]}
          actions={
            <>
              {main ? (
                <DashboardToolbarButton variant={main === exportAction ? "glass" : "primary"} onClick={main.onSelect}>
                  {main.label}
                </DashboardToolbarButton>
              ) : null}
              <RecordMenu items={menu} />
            </>
          }
        />

        <OpenHelpCalls workOrderId={packet.id} />
        {packet.openItems.length ? (
          <DashboardPanel className="p-4">
            <h2 className="font-sans text-[14px] font-[510] leading-5 text-[#E4E4E7]">Still to do</h2>
            <ul className="mt-3 space-y-2 font-sans text-[14px] leading-5 text-[#E4E4E7]">
              {packet.openItems.map((item) => (
                <li key={item.label} className="flex gap-2">
                  <span aria-hidden className={item.blocks ? "text-[#FF6467]" : "text-[#FFB900]"}>
                    {item.blocks ? "✕" : "!"}
                  </span>
                  <span className="min-w-0 break-words">
                    <RecordLink href={item.href}>{packet.missingForms.reduce((label, name) => label.replace(name, () => formText(name)), item.label)}</RecordLink>
                    {item.blocks ? <span className="text-[#A1A1AA]"> · needed before the job can be approved</span> : null}
                  </span>
                </li>
              ))}
            </ul>
          </DashboardPanel>
        ) : null}
        <MissingParts of={packet} onRetry={reload} />
        <RecordTabs
          label={`Work order ${packet.code}`}
          value={tab}
          onChange={setTab}
          tabs={[
            { id: "overview", label: "Overview", render: () => <WorkOrderOverview packet={packet} formProblems={formProblems} openTab={setTab} onAddPo={canAddPo && addPo} onRequestPo={canAddPo && (() => setModal("ask-po"))} onLinkQuote={linkQuote} /> },
            {
              id: "crew",
              label: "Crew & equipment",
              count: crewRows(packet),
              // An app job can be given equipment before anybody is on it.
              empty: !crewRows(packet) && !equipment && {
                icon: "lightning",
                title: finished ? "No crew or equipment recorded" : "Nobody assigned yet",
                why: packet.imported ? "The client's records name no technician, asset or time for this job." : null,
                later: finished ? null : "The technicians, their hours and the equipment they take show here.",
                action: canWrite && { label: assignAction.label, onClick: assignAction.onSelect },
              },
              render: () => <CrewTab packet={packet} equipment={equipment} />,
            },
            {
              id: "forms",
              label: "Safety forms",
              count: packet.forms.length,
              empty: !packet.forms.length &&
                !packet.formsNeeded.length &&
                !packet.missingForms.length && {
                  icon: "clipboard",
                  title: "No safety forms filed for this job",
                  why: packet.imported ? "The client's records have no JSA, permit or inspection with this job number." : "No form is required for this job.",
                  later: finished ? null : "Forms sent from the phone app for this job show here.",
                  action: canWrite && { label: "Request a form", onClick: () => setRequested("Job safety analysis (JSA)") },
                  link: packet.location
                    ? { label: "Other jobs at this site", href: `/operations/work-orders?locationId=${packet.location.id}` }
                    : { label: `Other jobs for ${nameCase(packet.customer.name)}`, href: `/crm/accounts/${packet.customer.id}?tab=jobs` },
                },
              render: () => <JobFormsTab packet={packet} problems={formProblems} onRequest={canWrite ? setRequested : undefined} onAllowStart={canWrite ? () => void allowStart() : undefined} onDecided={reload} />,
            },
            {
              id: "billing",
              label: "Billing",
              count: billingRows(packet),
              render: () => <BillingTab packet={packet} onLinkQuote={linkQuote} />,
            },
            {
              id: "photos",
              label: "Photos",
              count: packet.photos.count,
              empty: !packet.photos.count && {
                title: "No photos for this job",
                why: packet.imported ? "No form with this job number in the client's records has a picture." : null,
                later: finished ? null : "Pictures taken on the job's forms show here.",
              },
              render: () => <PhotosTab packet={packet} />,
            },
            {
              id: "history",
              label: "History",
              // Unknown while the changes could not be loaded; the tab says so.
              count: history ? recorded.length + history.total : undefined,
              render: () => (
                <HistoryTimeline
                  history={history}
                  recorded={recorded}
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
      {dialogs}
      {modal === "quote" ? <LinkPicker of={{ workOrderId }} onClose={() => setModal(null)} onLink={(quoteId) => link(quoteId, workOrderId)} /> : null}
      {modal === "ask-po" ? <RequestPoModal packet={packet} onClose={() => setModal(null)} onDone={reload} /> : null}
      {modal === "po" ? <AddPoModal packet={packet} onClose={() => setModal(null)} onDone={reload} /> : null}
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
