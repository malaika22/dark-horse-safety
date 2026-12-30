"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardDataTable,
  DashboardModal,
  DashboardPanel,
  DashboardPanelTitle,
  DashboardTextAreaField,
  DashboardToolbarButton,
  cn,
  type DashboardDataTableColumn,
} from "@dark-horse-safety/ui";
import {
  operationsApi,
  type RecurringSeriesDetail,
  type RecurringSeriesFrequency,
  type RecurringSeriesOccurrence,
} from "@/lib/operations-api";
import { jobStatusBadge } from "@/lib/job-label";
import { toastApiError, toastSuccess } from "@/lib/toast";
import {
  useSetHeaderActions,
  useSetHeaderBreadcrumb,
} from "@/features/app-shell/header-actions-context";
import { useSession } from "@/features/app-shell/session-context";
import { RecordLink } from "@/features/records/record-parts";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { PayrollPrimaryButton } from "@/features/hr/payroll-resolve-modals";

const FREQUENCIES: RecurringSeriesFrequency[] = [
  "WEEKLY",
  "FORTNIGHTLY",
  "MONTHLY",
  "QUARTERLY",
  "ANNUALLY",
];

const frequencyLabel = (f: string) =>
  f === "FORTNIGHTLY" ? "EVERY 2 WEEKS" : f;

const inputClass =
  "w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 font-sans text-[13px] uppercase text-[#E4E4E7]";

function FieldBox({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1.5">
      <p className="font-sans text-[12px] uppercase text-[#71717B]">{label}</p>
      <div className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2.5 font-sans text-[13px] uppercase text-[#E4E4E7]">
        {value}
      </div>
    </div>
  );
}

function TemplateRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1 border-b-[0.5px] border-[#18181B] py-3 last:border-0 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
      <p className="shrink-0 font-sans text-[12px] uppercase text-[#71717B]">
        {label}
      </p>
      <p className="font-sans text-[13px] uppercase text-[#E4E4E7] sm:text-right">
        {value}
      </p>
    </div>
  );
}

function EditSeriesModal({
  open,
  detail,
  onClose,
  onSaved,
}: {
  open: boolean;
  detail: RecurringSeriesDetail | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [frequency, setFrequency] = React.useState<RecurringSeriesFrequency>("");
  const [endsAfter, setEndsAfter] = React.useState("");
  const [crewTemplate, setCrewTemplate] = React.useState("");
  const [duration, setDuration] = React.useState("");
  const [forms, setForms] = React.useState("");
  const [equipment, setEquipment] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  // Prefill from the series; blank stays blank.
  React.useEffect(() => {
    if (!open || !detail) return;
    setFrequency(detail.frequency);
    setEndsAfter(String(detail.endsAfterOccurrences ?? ""));
    setCrewTemplate(detail.crewTemplate ?? "");
    setDuration(
      detail.estimatedDurationHours != null
        ? String(detail.estimatedDurationHours)
        : "",
    );
    setForms(detail.requiredForms ?? "");
    setEquipment(detail.requiredEquipment ?? "");
  }, [open, detail]);

  if (!detail) return null;

  const made = detail.generatedCount;
  const ends = Number(endsAfter);
  const hours = duration.trim() === "" ? null : Number(duration);
  const problem =
    !Number.isInteger(ends) || ends < Math.max(1, made)
      ? `Ends after must be a whole number, at least ${Math.max(1, made)}`
      : hours != null && !(hours >= 0)
        ? "Estimated hours must be a number"
        : null;

  async function save() {
    if (!detail || problem) return;
    setBusy(true);
    try {
      const res = await operationsApi.updateRecurringSeries(detail.id, {
        frequency: frequency as
          | "WEEKLY"
          | "FORTNIGHTLY"
          | "MONTHLY"
          | "QUARTERLY"
          | "ANNUALLY",
        endsAfterOccurrences: ends,
        crewTemplate: crewTemplate.trim() || null,
        estimatedDurationHours: hours,
        requiredForms: forms.trim() || null,
        requiredEquipment: equipment.trim() || null,
      });
      toastSuccess(res.data.lastUpdate?.message ?? "Series saved");
      onSaved();
      onClose();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title={`Edit Series · ${detail.code}`}
      widthClassName="max-w-[560px]"
      footer={
        <div className="flex justify-end gap-2">
          <DashboardToolbarButton disabled={busy} onClick={onClose}>
            Cancel
          </DashboardToolbarButton>
          <PayrollPrimaryButton
            disabled={busy || !!problem}
            onClick={() => void save()}
          >
            Save Changes
          </PayrollPrimaryButton>
        </div>
      }
    >
      <div className="space-y-4 px-1">
        <p className="font-sans text-[12px] uppercase text-[#71717B]">
          Changes apply to this series only. Work orders already made are not
          changed.
        </p>
        <div>
          <p className="mb-2 font-sans text-[12px] uppercase text-[#71717B]">
            Frequency
          </p>
          <div className="flex flex-wrap gap-1">
            {FREQUENCIES.map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={frequency === f}
                onClick={() => setFrequency(f)}
                className={cn(
                  "rounded-md px-2.5 py-1.5 font-sans text-[12px] uppercase",
                  frequency === f
                    ? "bg-[#E4E4E7] text-[#111]"
                    : "border-[0.5px] border-[#27272A] text-[#C8C8C8]",
                )}
              >
                {frequencyLabel(f)}
              </button>
            ))}
          </div>
        </div>
        <label className="block space-y-1">
          <span className="font-sans text-[12px] uppercase text-[#71717B]">
            Ends after (occurrences)
          </span>
          <input
            type="number"
            min={Math.max(1, made)}
            max={500}
            className={inputClass}
            value={endsAfter}
            onChange={(e) => setEndsAfter(e.target.value)}
          />
          <span className="block font-sans text-[12px] uppercase text-[#71717B]">
            {problem ??
              `${made} made · ${ends - made} remaining after saving`}
          </span>
        </label>
        <label className="block space-y-1">
          <span className="font-sans text-[12px] uppercase text-[#71717B]">
            Crew template
          </span>
          <input
            className={inputClass}
            value={crewTemplate}
            onChange={(e) => setCrewTemplate(e.target.value)}
          />
        </label>
        <label className="block space-y-1">
          <span className="font-sans text-[12px] uppercase text-[#71717B]">
            Estimated hours
          </span>
          <input
            type="number"
            min={0}
            step="0.5"
            className={inputClass}
            value={duration}
            placeholder="Not set"
            onChange={(e) => setDuration(e.target.value)}
          />
        </label>
        <label className="block space-y-1">
          <span className="font-sans text-[12px] uppercase text-[#71717B]">
            Required forms
          </span>
          <input
            className={inputClass}
            value={forms}
            onChange={(e) => setForms(e.target.value)}
          />
        </label>
        <label className="block space-y-1">
          <span className="font-sans text-[12px] uppercase text-[#71717B]">
            Required equipment
          </span>
          <input
            className={inputClass}
            value={equipment}
            onChange={(e) => setEquipment(e.target.value)}
          />
        </label>
      </div>
    </DashboardModal>
  );
}

function CancelSeriesModal({
  open,
  detail,
  busy,
  onClose,
  onConfirm,
}: {
  open: boolean;
  detail: RecurringSeriesDetail | null;
  busy?: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = React.useState("");

  if (!detail) return null;
  const preview = detail.cancelPreview;

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title={`Cancel Series · ${detail.code}`}
      widthClassName="max-w-[480px]"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <DashboardToolbarButton disabled={busy} onClick={onClose}>
            {preview.keepLabel}
          </DashboardToolbarButton>
          <button
            type="button"
            disabled={busy || !reason.trim()}
            onClick={() => onConfirm(reason.trim())}
            className="btn-base inline-flex h-8 items-center justify-center rounded-lg bg-[#DC2626] px-3 font-sans text-[12px] font-normal uppercase text-white transition-colors hover:bg-[#B91C1C] disabled:opacity-50"
          >
            {preview.confirmLabel}
          </button>
        </div>
      }
    >
      <div className="space-y-4 px-1">
        <p className="font-sans text-[13px] font-normal uppercase text-[#E4E4E7]">
          {preview.question}
        </p>
        <div className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 py-3.5">
          <p className="font-sans text-[13px] font-normal uppercase text-[#E4E4E7]">
            {preview.remainingHeadline}
          </p>
          <p className="mt-2 font-sans text-[12px] uppercase leading-relaxed text-[#71717B]">
            {preview.intactNote}
          </p>
        </div>
        <DashboardTextAreaField
          label="Reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
        />
      </div>
    </DashboardModal>
  );
}

export function RecurringSeriesDetailPage({ seriesId }: { seriesId: string }) {
  const router = useRouter();
  const { user } = useSession();
  const canManage = ["ADMIN", "SUPERVISOR"].includes(
    user?.role?.toUpperCase() ?? "",
  );
  const [detail, setDetail] = React.useState<RecurringSeriesDetail | null>(
    null,
  );
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [editOpen, setEditOpen] = React.useState(false);
  const [cancelOpen, setCancelOpen] = React.useState(false);
  const [cancelBusy, setCancelBusy] = React.useState(false);

  useSetHeaderBreadcrumb(
    detail?.code
      ? `Operations / Recurring Series / ${detail.code}`
      : "Operations / Recurring Series",
  );

  const reload = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await operationsApi.getRecurringSeries(seriesId);
      setDetail(res.data);
    } catch (err) {
      toastApiError(err);
      setDetail(null);
      setError(
        err instanceof Error ? err.message : "Failed to load series detail",
      );
    } finally {
      setLoading(false);
    }
  }, [seriesId]);

  React.useEffect(() => {
    void reload();
  }, [reload]);

  async function confirmCancelSeries(reason: string) {
    if (!detail) return;
    setCancelBusy(true);
    try {
      const res = await operationsApi.cancelRecurringSeries(detail.id, {
        reason,
      });
      toastSuccess(res.data.cancelResult?.message ?? "Series ended");
      setCancelOpen(false);
      void reload();
    } catch (err) {
      toastApiError(err);
    } finally {
      setCancelBusy(false);
    }
  }

  const ended = detail?.status === "ENDED" || !!detail?.isEnded;
  const actions = !detail ? null : ended ? (
    <p className="font-sans text-[12px] uppercase text-[#71717B]">
      {detail.statusHeadline ?? "Ended"}
    </p>
  ) : canManage ? (
    <div className="flex flex-wrap gap-2">
      <DashboardToolbarButton variant="primary" onClick={() => setEditOpen(true)}>
        Edit Series
      </DashboardToolbarButton>
      <DashboardToolbarButton
        disabled={cancelBusy}
        onClick={() => setCancelOpen(true)}
      >
        Cancel Series
      </DashboardToolbarButton>
    </div>
  ) : null;

  useSetHeaderActions(actions, [
    detail?.id,
    ended,
    detail?.statusHeadline,
    cancelBusy,
    canManage,
  ]);

  const occurrenceColumns = React.useMemo<
    DashboardDataTableColumn<RecurringSeriesOccurrence>[]
  >(
    () => [
      {
        id: "occ",
        header: "Occurrence",
        className: "min-w-[90px]",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#C8C8C8]">
            {row.occurrenceLabel}
          </span>
        ),
      },
      {
        id: "wo",
        header: "Work Order",
        className: "min-w-[140px]",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">
            <RecordLink href={row.workOrderId && `/operations/work-orders/${row.workOrderId}`}>{row.workOrderCode}</RecordLink>
          </span>
        ),
      },
      {
        id: "date",
        header: "Service Date",
        className: "min-w-[120px]",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#C8C8C8]">
            {row.serviceDateLabel ?? "—"}
          </span>
        ),
      },
      {
        id: "crew",
        header: "Crew",
        className: "min-w-[90px]",
        cell: (row) => (
          <span className="font-sans text-[13px] uppercase text-[#C8C8C8]">
            {row.crewLabel || "—"}
          </span>
        ),
      },
      {
        id: "status",
        header: "Status",
        className: "min-w-[90px]",
        cell: (row) => (
          <span
            className={cn(
              "font-sans text-[13px] uppercase",
              row.status.toUpperCase() === "CLOSED" ||
                row.status.toUpperCase() === "COMPLETE"
                ? "text-[#3D8B6E]"
                : "text-[#C8C8C8]",
            )}
          >
            {/* A job made for this visit: its status in the words of its own page. */}
            {row.shownStatus ? jobStatusBadge({ status: row.status, shownStatus: row.shownStatus }).label : row.status}
          </span>
        ),
      },
      {
        id: "detail",
        header: "Detail",
        className: "min-w-[140px]",
        cell: (row) =>
          row.workOrderId ? (
            <button
              type="button"
              className="font-sans text-[12px] uppercase text-[#A1A1AA] hover:text-[#E4E4E7]"
              onClick={(e) => {
                e.stopPropagation();
                router.push(`/operations/work-orders/${row.workOrderId}`);
              }}
            >
              View Work Order ›
            </button>
          ) : (
            <span className="font-sans text-[12px] uppercase text-[#71717B]">
              —
            </span>
          ),
      },
    ],
    [router],
  );

  return (
    <OpsDetailStateGate
      loading={loading}
      error={error}
      cancelled={false}
      onRetry={() => void reload()}
    >
      {detail ? (
        <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h1 className="font-sans text-[22px] font-[590] uppercase text-[#E4E4E7]">
              {detail.code} · {detail.jobType}
            </h1>
            <div className="lg:hidden">{actions}</div>
          </div>

          <div className="grid grid-cols-2 gap-3 rounded-lg border-[0.5px] border-[#27272A] bg-[#1C1C1C] p-4 sm:grid-cols-3 lg:grid-cols-5">
            {(
              [
                { label: "Customer", value: <RecordLink href={`/crm/accounts/${detail.customerId}`}>{detail.customerName}</RecordLink> },
                {
                  label: "Next Occurrence",
                  value: detail.nextOccurrenceLongLabel ?? "—",
                },
                { label: "Made", value: String(detail.generatedCount) },
                { label: "Remaining", value: String(detail.remainingCount) },
                {
                  label: "Status",
                  value: detail.status,
                  green: detail.status === "ACTIVE",
                  muted: ended,
                },
              ] as const
            ).map((item) => (
              <div key={item.label}>
                <p className="font-sans text-[12px] uppercase text-[#71717B]">
                  {item.label}
                </p>
                <p
                  className={cn(
                    "mt-1 font-sans text-[13px] uppercase",
                    "green" in item && item.green
                      ? "text-[#3D8B6E]"
                      : "muted" in item && item.muted
                        ? "text-[#71717B]"
                        : "text-[#E4E4E7]",
                  )}
                >
                  {item.value}
                </p>
              </div>
            ))}
          </div>

          <DashboardPanel className="p-4 sm:p-5">
            <DashboardPanelTitle icon="cycle" title="Series Settings" />
            <div className="mt-4">
              <p className="mb-2 font-sans text-[12px] uppercase text-[#71717B]">
                Frequency
              </p>
              <div className="flex flex-wrap gap-1">
                {FREQUENCIES.map((f) => {
                  const selected = detail.frequency === f;
                  return (
                    <span
                      key={f}
                      className={cn(
                        "rounded-md px-2.5 py-1.5 font-sans text-[12px] uppercase",
                        selected
                          ? "bg-[#18181B] text-[#E4E4E7] ring-1 ring-[#27272A]"
                          : "text-[#71717B]",
                      )}
                    >
                      {frequencyLabel(f)}
                    </span>
                  );
                })}
              </div>
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <FieldBox label="First Service Day" value={detail.settings.startLabel} />
              <FieldBox label="Day" value={detail.settings.dayRule} />
              <FieldBox label="Ends" value={detail.settings.endsLabel} />
              <FieldBox
                label="Automatic Work Orders"
                value={detail.settings.generateLabel}
              />
            </div>
            <p
              className={cn(
                "mt-4 font-sans text-[12px] uppercase",
                detail.settings.footerTone === "muted" || ended
                  ? "text-[#71717B]"
                  : "text-[#CAC897]",
              )}
            >
              {detail.settings.footerNote}
            </p>
          </DashboardPanel>

          <DashboardPanel className="p-4 sm:p-5">
            <DashboardPanelTitle icon="clipboard" title="Work Order Template" />
            <div className="mt-2">
              <TemplateRow
                label="Crew Template"
                value={detail.template.crewTemplate}
              />
              <TemplateRow
                label="Estimated Duration"
                value={detail.template.estimatedDuration}
              />
              <TemplateRow
                label="Required Forms"
                value={detail.template.requiredForms}
              />
              <TemplateRow
                label="Required Equipment"
                value={detail.template.requiredEquipment}
              />
            </div>
          </DashboardPanel>

          <DashboardPanel className="p-4 sm:p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <DashboardPanelTitle
                icon="document"
                title="Work Orders in This Series"
              />
              <p className="font-sans text-[12px] uppercase text-[#71717B]">
                {detail.generatedOfLabel}
              </p>
            </div>
            <DashboardDataTable
              columns={occurrenceColumns}
              rows={detail.occurrences}
              getRowId={(r) => r.id}
              onRowClick={(r) => {
                if (r.workOrderId)
                  router.push(`/operations/work-orders/${r.workOrderId}`);
              }}
              rowHref={(r) =>
                r.workOrderId
                  ? `/operations/work-orders/${r.workOrderId}`
                  : undefined
              }
              embedded
              emptyMessage="No work orders made for this series yet."
            />
          </DashboardPanel>

          <EditSeriesModal
            open={editOpen}
            detail={detail}
            onClose={() => setEditOpen(false)}
            onSaved={() => void reload()}
          />
          <CancelSeriesModal
            // A fresh dialog (empty reason) each time it opens.
            key={cancelOpen ? "open" : "closed"}
            open={cancelOpen}
            detail={detail}
            busy={cancelBusy}
            onClose={() => setCancelOpen(false)}
            onConfirm={(reason) => void confirmCancelSeries(reason)}
          />
        </div>
      ) : null}
    </OpsDetailStateGate>
  );
}
