"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardToolbarButton, nameCase, sentenceCase, useConfirm } from "@dark-horse-safety/ui";
import { fleetApi } from "@/lib/fleet-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { formatYardDate, formatYardDateTime } from "@/lib/yard-time";
import { listBackHref } from "@/lib/use-url-search";
import { useSession } from "@/features/app-shell/session-context";
import { RecordLoad, useRecordData } from "@/features/records/record-list";
import { EmptyLine, Facts, RecordHeader, RecordLink, RecordMenu, RecordPanel } from "@/features/records/record-parts";
import { fleetBadgeTone } from "./fleet-ui";

const LIST = "/fleet/customer-owned-equipment";
const words = (text?: string | null) => (text?.trim() && text.trim() !== "—" ? sentenceCase(text.trim()) : null);

/** One piece of a customer's equipment: whose it is, where it is, its last inspection and who reviewed it. */
export function CustomerOwnedDetailPage({ id }: { id: string }) {
  const router = useRouter();
  const { user } = useSession();
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const { data: item, error, reload } = useRecordData(id, () => fleetApi.getCustomerOwned(id));
  const [confirm, confirmDialog] = useConfirm();
  const [busy, setBusy] = React.useState(false);

  if (!item) {
    return (
      <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
        <RecordPanel title="Customer-owned equipment">
          <RecordLoad what="this equipment" error={error} onRetry={reload} />
        </RecordPanel>
        <DashboardToolbarButton onClick={() => router.push(listBackHref(LIST))}>Back to list</DashboardToolbarButton>
      </div>
    );
  }

  const out = item.operationalStatus === "OUT OF SERVICE";
  const editHref = `${LIST}/${item.id}/edit`;

  async function change(question: string, button: string, destructive: boolean, send: () => Promise<unknown>, done: string) {
    if (busy || !(await confirm(question, { confirmLabel: button, destructive }))) return;
    setBusy(true);
    try {
      await send();
      toastSuccess(done);
      reload();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }
  const review = () =>
    change(`Mark ${item.code} reviewed? Your name and the time are recorded.`, "Mark reviewed", false, () => fleetApi.markCustomerOwnedReviewed([item.id]), `${item.code} marked reviewed`);
  const takeOut = () =>
    change(`Mark ${item.code} out of service?`, "Mark out of service", true, () => fleetApi.markCustomerOwnedOutOfService(item.id), `${item.code} marked out of service`);

  return (
    <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
      {confirmDialog}
      <RecordHeader
        code={`${item.code} · Customer-owned equipment`}
        title={words(item.description) ?? item.code}
        status={{ label: sentenceCase(item.statusLabel), variant: fleetBadgeTone(item.statusTone) }}
        facts={[
          { label: "Customer", value: item.customerName ? <RecordLink href={item.customerId && `/crm/accounts/${item.customerId}`}>{nameCase(item.customerName)}</RecordLink> : null },
          { label: "Well or site", value: words(item.wellSite) ? <RecordLink href={item.locationId && `/crm/locations/${item.locationId}`}>{nameCase(item.wellSite)}</RecordLink> : null },
          { label: "Last inspected", value: item.lastInspectionAt ? formatYardDate(item.lastInspectionAt) : null },
          { label: "Next due", value: item.nextDueAt ? formatYardDate(item.nextDueAt) : "No due date" },
        ]}
        actions={
          canManage ? (
            <>
              <DashboardToolbarButton variant="primary" onClick={() => router.push(editHref)}>Edit equipment</DashboardToolbarButton>
              <RecordMenu
                items={[
                  { id: "review", label: "Mark reviewed", onSelect: () => void review() },
                  { id: "print", label: "Print this page", onSelect: () => window.print() },
                  ...(out ? [] : [{ id: "oos", label: "Mark out of service", destructive: true, onSelect: () => void takeOut() }]),
                ]}
              />
            </>
          ) : undefined
        }
      />
      <p className="font-sans text-[13px] leading-5 text-[#A1A1AA]">
        The customer owns this equipment. Dark Horse keeps track of its inspections only.
      </p>
      <div className="grid gap-4 lg:grid-cols-2">
        <RecordPanel title="Equipment" icon="document">
          <Facts
            items={[
              { label: "Type", value: words(item.type) },
              { label: "Model or brand", value: words(item.model) },
              { label: "Serial number", value: item.serial },
              { label: "Number of devices", value: item.deviceCount },
              { label: "County", value: words(item.county) },
              { label: "In service", value: out ? "No, out of service" : "Yes" },
              { label: "Customer as written on the form", value: item.formCustomerName && item.formCustomerName !== item.customerName ? item.formCustomerName : null },
            ]}
          />
        </RecordPanel>
        <RecordPanel title="Inspection" icon="document">
          <div className="space-y-4">
            {item.lastInspectionAt || item.lastInspectionResult ? null : <EmptyLine>No inspection is recorded.</EmptyLine>}
            <Facts
              items={[
                { label: "Last result", value: words(item.lastInspectionResult) },
                { label: "How often", value: words(item.frequency) },
                { label: "Form", value: words(item.formName) },
                {
                  label: "Submission number",
                  value: item.submissionNumber ? <RecordLink href={`/safety/forms?tab=filed&q=${encodeURIComponent(item.submissionNumber)}`}>{item.submissionNumber}</RecordLink> : null,
                },
                { label: "Reviewed", value: item.reviewedAt ? `${formatYardDateTime(item.reviewedAt)}${item.reviewedBy ? ` by ${nameCase(item.reviewedBy)}` : ""}` : "Not reviewed yet" },
              ]}
            />
          </div>
        </RecordPanel>
        {item.notes ? (
          <RecordPanel title="Notes" icon="document">
            <p className="whitespace-pre-wrap break-words font-sans text-[14px] leading-5 text-[#E4E4E7]">{item.notes}</p>
          </RecordPanel>
        ) : null}
        {item.photoUrl ? (
          <RecordPanel title="Photo" icon="document">
            <a href={item.photoUrl} target="_blank" rel="noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={item.photoUrl} alt={`Photo of ${item.code}`} className="max-h-80 w-full rounded-lg object-contain" />
            </a>
          </RecordPanel>
        ) : null}
      </div>
    </div>
  );
}
