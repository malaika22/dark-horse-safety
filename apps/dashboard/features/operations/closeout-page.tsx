"use client";

import * as React from "react";
import { ApiError } from "@dark-horse-safety/api-client";
import { DashboardToolbarButton, nameCase, personCase, plainText, sentenceCase, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import { assetUrl } from "@/lib/api";
import { hrApi, type HrCloseoutDetail } from "@/lib/hr-api";
import { refreshReviewCount } from "@/lib/review-count";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { listBackHref } from "@/lib/use-url-search";
import { formatYardDate, formatYardDateTime } from "@/lib/yard-time";
import { useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { useCanManage } from "@/features/app-shell/managers-only";
import { ReasonDialog, ReviewPanel } from "@/features/forms/form-review";
import { useRecordData } from "@/features/records/record-list";
import { EmptyLine, RecordHeader, RecordLink, RecordPanel, RecordRows, RelatedRow, money } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { RecordSkeleton } from "@/features/loading/skeletons";
import { OpsDetailStateGate } from "./operations-states";
import { REVIEW_PATH } from "./review-page";

type Decision = "ACCEPT" | "RETURN" | "HOLD";
const STATUS: Record<HrCloseoutDetail["status"], { label: string; variant: DashboardBadgeVariant }> = {
  PENDING: { label: "Waiting for review", variant: "warning" },
  HELD: { label: "On hold", variant: "neutral" },
  RETURNED: { label: "Returned to the technician", variant: "operations" },
  ACCEPTED: { label: "Accepted", variant: "success" },
};
const ASK: Record<Decision, { title: string; label: string; hint: string; confirm: string; done: string }> = {
  ACCEPT: { title: "Accept this closeout", label: "Note (optional)", hint: "It keeps what you see here now, except the sales ticket, which can still change until it is approved. It can't be returned after that.", confirm: "Accept", done: "Closeout accepted" },
  RETURN: { title: "Return this closeout", label: "What has to be corrected?", hint: "The technician reads this on the phone, corrects the closeout and sends it again.", confirm: "Return to the technician", done: "Closeout returned to the technician" },
  HOLD: { title: "Put this closeout on hold", label: "Why does it wait?", hint: "The technician reads this on the phone, and has nothing to do. It leaves the waiting list until someone accepts or returns it.", confirm: "Put on hold", done: "Closeout is on hold" },
};
const ROUND_WORDS: Record<string, string> = {
  CLOSEOUT_SENT: "Sent",
  CLOSEOUT_ADDED: "Added to by another technician",
  CLOSEOUT_ACCEPTED: "Accepted",
  CLOSEOUT_RETURNED: "Returned",
  CLOSEOUT_HELD: "Put on hold",
};
const hours = (n: number | null) => (n === null ? null : `${n.toLocaleString("en-US")} h`);

const TIME: RecordColumn<HrCloseoutDetail["timeRows"][number]>[] = [
  { id: "who", header: "Technician", cell: (row) => personCase(row.technician) },
  { id: "clocked", header: "Clocked", align: "right", cell: (row) => hours(row.clocked) },
  { id: "billable", header: "Billable", align: "right", cell: (row) => hours(row.billable) },
  { id: "other", header: "Not billable", align: "right", cell: (row) => hours(row.nonBillable) },
];
const LINES: RecordColumn<HrCloseoutDetail["salesLines"][number]>[] = [
  { id: "item", header: "Line", cell: (line) => sentenceCase(plainText(line.item)) },
  { id: "hours", header: "Hours or quantity", align: "right", cell: (line) => line.hours?.toLocaleString("en-US") },
  { id: "total", header: "Total", align: "right", strong: true, cell: (line) => money(line.total) },
];

/** Operations → Review → a closeout: what the technician sent, what the job's records say, and the decision. */
export function CloseoutPage({ id }: { id: string }) {
  const canManage = useCanManage();
  const { data: closeout, error, reload } = useRecordData(id, () => hrApi.getCloseout(id));
  const [asking, setAsking] = React.useState<Decision | null>(null);
  const [busy, setBusy] = React.useState(false);
  useSetHeaderBreadcrumb(closeout ? `Operations / Review / Closeout ${closeout.workOrderCode}` : "Operations / Review / Closeout");

  async function decide(decision: Decision, note: string) {
    setBusy(true);
    try {
      await hrApi.decideCloseout(id, { decision, note: note || undefined });
      toastSuccess(ASK[decision].done);
    } catch (err) {
      toastApiError(err);
      // Someone else was first: show what they did. Anything else can be tried again.
      if (!(err instanceof ApiError && err.code === "ALREADY_ACTIONED")) return;
    } finally {
      setBusy(false);
    }
    setAsking(null);
    void refreshReviewCount();
    reload();
  }

  return (
    <OpsDetailStateGate loading={!closeout && !error} skeleton={<RecordSkeleton what="the closeout" facts={7} />} error={error} backHref={listBackHref(REVIEW_PATH)} onRetry={reload}>
      {closeout ? (
        <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
          <RecordHeader
            title={`Closeout of ${closeout.workOrderCode}`}
            status={STATUS[closeout.status]}
            problem={closeout.flags.length ? { tone: "warning", text: closeout.flags.map((flag) => <p key={`${flag.code}${flag.message}`}>{flag.message}</p>) } : null}
            facts={[
              { label: "Job", value: <RecordLink href={`/operations/work-orders/${closeout.workOrderId}`}>{closeout.workOrderCode}</RecordLink> },
              { label: "Customer", value: <RecordLink href={`/crm/accounts/${closeout.customerId}`}>{nameCase(closeout.customerName)}</RecordLink> },
              { label: "Site", value: closeout.location },
              { label: "Service date", value: closeout.serviceDate ? formatYardDate(closeout.serviceDate) : null },
              { label: "Sent by", value: closeout.submittedBy ? <RecordLink href={closeout.submittedById && `/hr/employees/${closeout.submittedById}`}>{personCase(closeout.submittedBy)}</RecordLink> : null },
              { label: "Sent", value: formatYardDateTime(closeout.submittedAt) },
              { label: "Clocked in", value: closeout.avgDistanceMi === null ? null : `${closeout.avgDistanceMi.toLocaleString("en-US")} mi from the job` },
            ]}
          />
          <Decide closeout={closeout} busy={busy} canManage={canManage} onAsk={setAsking} />
          <CloseoutBody closeout={closeout} />
          {asking ? <ReasonDialog key={asking} {...ASK[asking]} optional={asking === "ACCEPT"} busy={busy} onClose={() => setAsking(null)} onSend={(note) => void decide(asking, note)} /> : null}
        </div>
      ) : null}
    </OpsDetailStateGate>
  );
}

function Decide({ closeout, busy, canManage, onAsk }: { closeout: HrCloseoutDetail; busy: boolean; canManage: boolean; onAsk: (decision: Decision) => void }) {
  const { status, decisionNote, decidedByName, decidedAt } = closeout;
  const open = status === "PENDING" || status === "HELD";
  const decided = status !== "PENDING" && (decidedByName || decidedAt) ? `${[personCase(decidedByName ?? ""), decidedAt && formatYardDateTime(decidedAt)].filter(Boolean).join(", ")}${decisionNote ? `: ${decisionNote}` : ""}` : decisionNote || null;
  return (
    <ReviewPanel
      title={STATUS[status].label}
      lines={[decided, status === "RETURNED" ? "The technician corrects it and sends it again." : null]}
      actions={
        <>
          <RecordLink href={listBackHref(REVIEW_PATH)} className="text-[14px] text-[#E4E4E7]">
            Review list
          </RecordLink>
          {open && canManage ? (
            <>
              <DashboardToolbarButton disabled={busy} onClick={() => onAsk("RETURN")}>
                Return closeout
              </DashboardToolbarButton>
              {status === "PENDING" ? (
                <DashboardToolbarButton disabled={busy} onClick={() => onAsk("HOLD")}>
                  Put on hold
                </DashboardToolbarButton>
              ) : null}
              <DashboardToolbarButton variant="primary" disabled={busy} onClick={() => onAsk("ACCEPT")}>
                Accept closeout
              </DashboardToolbarButton>
            </>
          ) : null}
        </>
      }
    />
  );
}

function Pictures({ title, photos, empty }: { title: string; photos: HrCloseoutDetail["photos"]; empty: string }) {
  return (
    <RecordPanel title={photos.length ? `${title} · ${photos.length}` : title}>
      {photos.length ? (
        <ul className="grid grid-cols-2 gap-3 font-sans text-[13px] leading-5 text-[#A1A1AA] sm:grid-cols-3">
          {photos.map((photo, index) => (
            <li key={index} className="min-w-0 break-words">
              {photo.url ? (
                <a href={assetUrl(photo.url)} target="_blank" rel="noreferrer" className="block hover:text-[#E4E4E7]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={assetUrl(photo.url)} alt={photo.label} className="mb-1 aspect-square w-full rounded-md bg-[#18181B] object-contain" />
                  {photo.label}
                </a>
              ) : (
                `${photo.label}: not uploaded`
              )}
            </li>
          ))}
        </ul>
      ) : (
        <EmptyLine>{empty}</EmptyLine>
      )}
    </RecordPanel>
  );
}

/** Everything the decision is about. An open closeout shows the job's records as they are now, an accepted one what the office saw. */
function CloseoutBody({ closeout }: { closeout: HrCloseoutDetail }) {
  const rounds = closeout.rounds ?? [];
  const travel = closeout.travel ?? [];
  return (
    <>
      <RecordPanel title="What the technician wrote">
        {closeout.submissionNote ? <p className="whitespace-pre-line break-words font-sans text-[14px] leading-5 text-[#E4E4E7]">{closeout.submissionNote}</p> : <EmptyLine>No notes with this closeout</EmptyLine>}
      </RecordPanel>
      {closeout.recordsKept ? (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <RecordPanel title="Time">{closeout.timeRows.length ? <RecordTable label="Time on this job" columns={TIME} rows={closeout.timeRows} getKey={(_, index) => String(index)} /> : <EmptyLine>No time entries on this job</EmptyLine>}</RecordPanel>
          <RecordPanel title="Required forms">
            {closeout.forms.length ? (
              <RecordRows
                items={closeout.forms}
                getKey={(_, index) => String(index)}
                render={(form) => <RelatedRow title={nameCase(form.name)} trailing={form.status === "SUBMITTED" ? <span className="text-[#00C950]">Filed</span> : <span className="text-[#FF6467]">Missing</span>} />}
              />
            ) : (
              <EmptyLine>This job needs no forms</EmptyLine>
            )}
          </RecordPanel>
          <RecordPanel title="Sales ticket" trailing={closeout.salesTicketId ? <RecordLink href={`/operations/sales-tickets/${closeout.salesTicketId}`} className="font-sans text-[14px]">Open the ticket</RecordLink> : null}>
            {closeout.salesLines.length ? (
              <>
                <RecordTable label="Lines of the sales ticket" columns={LINES} rows={closeout.salesLines} getKey={(_, index) => String(index)} />
                <p className="mt-3 text-right font-sans text-[14px] font-[590] text-[#E4E4E7]">Total {money(closeout.salesTotal)}</p>
              </>
            ) : (
              <EmptyLine>No sales ticket on this job</EmptyLine>
            )}
          </RecordPanel>
          <RecordPanel title="Purchase orders">
            {closeout.purchaseOrders.length ? (
              <RecordRows
                items={closeout.purchaseOrders}
                getKey={(_, index) => String(index)}
                render={(po) => <RelatedRow title={po.code} meta={[<span key="label" className={po.overThreshold ? "text-[#FFB900]" : undefined}>{sentenceCase(po.label)}</span>]} trailing={money(po.amount)} />}
              />
            ) : (
              <EmptyLine>No purchase orders on this job</EmptyLine>
            )}
          </RecordPanel>
          <Pictures title="Photos" photos={closeout.photos.filter((photo) => !photo.locked)} empty="No photos on this job" />
          <Pictures title="Signatures" photos={closeout.photos.filter((photo) => photo.locked)} empty="No signatures" />
        </div>
      ) : (
        <RecordPanel title="What the office saw">
          <EmptyLine>This closeout was accepted before the app kept a copy. The job&apos;s own page has its time, forms and ticket.</EmptyLine>
        </RecordPanel>
      )}
      {travel.length ? (
        <RecordPanel title="Mileage and extra costs">
          <RecordRows
            items={travel}
            getKey={(person) => person.id}
            render={(person) => (
              <RelatedRow
                title={personCase(person.technician)}
                meta={(person.extraCosts ?? []).map((cost) => `${cost.item} ${money(cost.amount)}`)}
                trailing={person.mileage === null ? "Miles not entered" : `${person.mileage.toLocaleString("en-US")} mi`}
              />
            )}
          />
          <p className="mt-3 font-sans text-[13px] leading-5 text-[#A1A1AA]">Entered on the phone. Not billed by itself: add it to the sales ticket to bill it.</p>
        </RecordPanel>
      ) : null}
      {rounds.length ? (
        <RecordPanel title="History" icon="activity">
          <RecordRows
            items={[...rounds].reverse()}
            getKey={(step) => step.id}
            render={(step) => (
              <RelatedRow
                title={`${ROUND_WORDS[step.action] ?? "Changed"}${step.round ? `, round ${step.round}` : ""}`}
                meta={[personCase(step.by), formatYardDateTime(step.at), step.note && <span key="note" className="whitespace-pre-line">{step.note}</span>]}
              />
            )}
          />
        </RecordPanel>
      ) : null}
    </>
  );
}
