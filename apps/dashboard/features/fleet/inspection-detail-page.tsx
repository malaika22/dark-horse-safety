"use client";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardModal,
  DashboardPanel,
  DashboardPanelTitle,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  cn,
  useConfirm,
  DashboardDateInput,
} from "@dark-horse-safety/ui";
import {
  fleetApi,
  type FleetInspectionDetail,
} from "@/lib/fleet-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { addDaysYmd, formatYardDateTime, yardTodayYmd } from "@/lib/yard-time";
import { useSession } from "@/features/app-shell/session-context";
import { PageLoader } from "@/features/loading/brand-loader";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { fleetBadgeTone } from "./fleet-ui";
import { CorrectiveActionModal } from "./corrective-action-modal";

function KebabIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="5" r="1.5" fill="currentColor" />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" />
      <circle cx="12" cy="19" r="1.5" fill="currentColor" />
    </svg>
  );
}

export function InspectionDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id ?? "";
  const router = useRouter();
  const { user } = useSession();
  // Edit, review, repair, corrective action and re-inspect are for admins and supervisors (the API refuses others).
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [confirm, confirmDialog] = useConfirm();
  const [loading, setLoading] = React.useState(true);
  const [data, setData] = React.useState<FleetInspectionDetail | null>(null);
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [caOpen, setCaOpen] = React.useState(false);
  const [reinspectOpen, setReinspectOpen] = React.useState(false);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [errorBanner, setErrorBanner] = React.useState<string | null>(null);
  const [successMsg, setSuccessMsg] = React.useState<string | null>(null);
  const [createdId, setCreatedId] = React.useState<string | null>(null);
  const [createdCode, setCreatedCode] = React.useState<string | null>(null);

  const [recheck, setRecheck] = React.useState<string[]>([]);
  const [includeAll, setIncludeAll] = React.useState(false);
  const [inspector, setInspector] = React.useState("");
  const [dueAt, setDueAt] = React.useState("");
  const [source, setSource] = React.useState("WEB");
  const [notes, setNotes] = React.useState("");

  const reload = React.useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const res = await fleetApi.getInspection(id);
      setData(res.data);
      const fails = (res.data.checklistItems ?? [])
        .filter((c) => c.result === "FAIL")
        .map((c) => c.label);
      setRecheck(fails);
      setInspector(res.data.inspectorName);
      setIncludeAll(false);
      setNotes("");
      setSource("WEB");
      // A yard day a week out; the user can change it.
      setDueAt(addDaysYmd(yardTodayYmd(), 7));
    } catch (err) {
      toastApiError(err);
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [id]);

  React.useEffect(() => {
    void reload();
  }, [reload]);

  useSetHeaderActions(null, []);

  async function createRepair() {
    if (!data) return;
    setMenuOpen(false);
    const ok = await confirm(`Raise a repair request for ${data.assetCode} from ${data.code}?`, {
      confirmLabel: "Raise Repair",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await fleetApi.createRepairFromInspection(data.id);
      toastSuccess(res.data.message);
      setMenuOpen(false);
      void reload();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function submitReinspect() {
    if (!data) return;
    setBusy(true);
    setErrorBanner(null);
    try {
      const res = await fleetApi.reinspect(data.id, {
        recheckLabels: includeAll ? undefined : recheck,
        includeAll,
        inspectorName: inspector,
        dueAt: dueAt || undefined,
        source,
        notes: notes.trim() || undefined,
      });
      setCreatedId(res.data.id);
      setCreatedCode(res.data.code);
      setSuccessMsg(res.data.message);
      setConfirmOpen(false);
      setReinspectOpen(false);
      toastSuccess(res.data.message);
      void reload();
    } catch (err) {
      setErrorBanner("COULDN'T CREATE THE RE-INSPECTION. YOUR ENTRIES ARE SAVED.");
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  if (loading && !data) {
    return (
      <PageLoader label="Loading inspection" />
    );
  }

  if (!data) {
    return (
      <div className="bg-shell p-5">
        <p className="font-sans text-[13px] uppercase text-[#71717B]">
          Inspection not found.
        </p>
        <DashboardToolbarButton
          className="mt-3"
          onClick={() => router.push("/fleet/inspections")}
        >
          Back to Inspections
        </DashboardToolbarButton>
      </div>
    );
  }

  const checklist = data.checklistItems ?? [];
  const passed = data.itemsPassed ?? checklist.filter((c) => c.result === "PASS").length;
  const failed = data.itemsFailed ?? checklist.filter((c) => c.result === "FAIL").length;
  const totalItems = data.checklistTotal ?? checklist.length;
  const failItems = checklist.filter((c) => c.result === "FAIL");
  const canRaiseRepair = data.result === "FAILED" || data.result === "PASS_WITH_FINDINGS";
  const resultColor =
    data.result === "FAILED"
      ? "text-[#FF8A9A]"
      : data.result === "PASS"
        ? "text-[#7DCEA0]"
        : data.result === "PASS_WITH_FINDINGS"
          ? "text-[#E8C547]"
          : "text-[#A1A1AA]";
  const findingsText =
    data.findingsSummary ?? (failItems.map((f) => f.detail).join(" ") || null);

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-sans text-[18px] font-[590] uppercase text-[#E4E4E7] md:text-[22px]">
              {data.code} · {data.assetLabel}
            </h1>
            <DashboardBadge pill variant={fleetBadgeTone(data.resultTone)}>
              {data.resultLabel}
            </DashboardBadge>
          </div>
          <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">
            {data.parentTruck ?? "—"} · {data.inspectorName} ·{" "}
            {data.dateLabel ?? "—"}
          </p>
          {data.nav ? (
            <div className="mt-2 flex flex-wrap items-center gap-2 font-sans text-[12px] uppercase text-[#71717B]">
              <button
                type="button"
                disabled={!data.nav.prevId}
                className="disabled:opacity-40"
                onClick={() =>
                  data.nav.prevId &&
                  router.push(`/fleet/inspections/${data.nav.prevId}`)
                }
              >
                ←
              </button>
              <span>
                {data.nav.index} OF {data.nav.total}
              </span>
              <button
                type="button"
                disabled={!data.nav.nextId}
                className="disabled:opacity-40"
                onClick={() =>
                  data.nav.nextId &&
                  router.push(`/fleet/inspections/${data.nav.nextId}`)
                }
              >
                →
              </button>
              <span className="text-[#6B6B6D]">{data.nav.orderLabel}</span>
            </div>
          ) : null}
        </div>

        <div className="relative flex flex-wrap items-center gap-2">
          <div className="relative">
            <DashboardToolbarButton
              onClick={() => setMenuOpen((o) => !o)}
              aria-label="More actions"
            >
              <KebabIcon />
            </DashboardToolbarButton>
            {menuOpen ? (
              <div className="absolute right-0 z-40 mt-2 w-64 rounded-lg border-[0.5px] border-[#18181B] bg-[#09090B] py-2 shadow-xl">
                {[
                  ...(canManage && canRaiseRepair
                    ? [{ label: "Create Repair Request", onClick: () => void createRepair() }]
                    : []),
                  // Same rule as the list page: only failed inspections raise one.
                  ...(canManage && data.result === "FAILED"
                    ? [
                        {
                          label: "Create Corrective Action",
                          onClick: () => {
                            setMenuOpen(false);
                            setCaOpen(true);
                          },
                        },
                      ]
                    : []),
                  {
                    label: "Download record",
                    onClick: () => {
                      setMenuOpen(false);
                      const blob = new Blob(
                        [[
                          data.code,
                          data.assetLabel,
                          data.assetCode,
                          data.result,
                          data.clientResult ?? "",
                          data.inspectorName,
                          data.dateLabel ?? "",
                          data.findingsSummary ?? "",
                        ].join("\n")],
                        { type: "text/plain" },
                      );
                      const url = URL.createObjectURL(blob);
                      const link = document.createElement("a");
                      link.href = url;
                      link.download = `${data.code}.txt`;
                      link.click();
                      URL.revokeObjectURL(url);
                    },
                  },
                  {
                    label: "View Asset",
                    onClick: () => {
                      setMenuOpen(false);
                      router.push(`/fleet/assets/${encodeURIComponent(data.assetCode)}`);
                    },
                  },
                  ...(data.linkedRepair
                    ? [
                        {
                          label: "View Linked Repair",
                          onClick: () => {
                            setMenuOpen(false);
                            router.push(`/fleet/repair-requests/${data.linkedRepair!.code}`);
                          },
                        },
                      ]
                    : []),
                ].map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    className="block w-full px-4 py-2.5 text-left font-sans text-[12px] font-normal uppercase text-[#E4E4E7] hover:bg-[#18181B]"
                    onClick={item.onClick}
                  >
                    {item.label}
                  </button>
                ))}
                {canManage ? (
                  <>
                    <div className="my-2 border-t-[0.5px] border-[#18181B]" />
                    <button
                      type="button"
                      className="block w-full px-4 py-2.5 text-left font-sans text-[12px] font-normal uppercase text-[#E8C547] hover:bg-[#18181B]"
                      onClick={() => {
                        setMenuOpen(false);
                        router.push(`/fleet/inspections/${data.id}/edit`);
                      }}
                    >
                      Edit Inspection
                      <span className="mt-1 block text-[12px] text-[#71717B]">
                        Admins and supervisors · Reason required · Logged
                      </span>
                    </button>
                  </>
                ) : null}
              </div>
            ) : null}
          </div>
          <DashboardToolbarButton onClick={() => window.print()}>
            Print Report
          </DashboardToolbarButton>
          <DashboardToolbarButton
            onClick={() => {
              const note = window.prompt("Add a note");
              if (!note?.trim() || !data) return;
              // Its own append-only note: never an edit, so the result and earlier notes stay as they are.
              void fleetApi
                .addInspectionNote(data.id, note.trim())
                .then((res) => {
                  toastSuccess(res.data.message || "Note saved");
                  return reload();
                })
                .catch(toastApiError);
            }}
          >
            Add Note
          </DashboardToolbarButton>
          {canManage ? (
          <DashboardToolbarButton
            variant="primary"
            disabled={data.result !== "FAILED"}
            title={data.result !== "FAILED" ? "Only a failed inspection is re-inspected" : undefined}
            className="disabled:cursor-not-allowed disabled:opacity-40"
            onClick={() => {
              setErrorBanner(null);
              setReinspectOpen(true);
            }}
          >
            Re-Inspect
          </DashboardToolbarButton>
          ) : null}
        </div>
      </div>

      <DashboardStatGrid>
        <DashboardStatRow columns={4}>
          <DashboardStatCell
            icon="alert"
            title="Result"
            value={data.resultLabel}
            valueClassName={resultColor}
            meta={data.clientResult ? `CLIENT: ${data.clientResult}` : (data.dateLabel ?? "—")}
          />
          <DashboardStatCell
            icon="safety"
            title="Items Passed"
            value={totalItems ? `${passed}/${totalItems}` : "—"}
            meta={totalItems ? `OF ${totalItems} CHECKLIST ITEMS` : "NO CHECKLIST ON FILE"}
          />
          <DashboardStatCell
            icon="lightning"
            title="Items Failed"
            value={totalItems || failed ? String(failed) : "—"}
            meta={totalItems ? `OF ${totalItems} · SEE CHECKLIST` : "NO CHECKLIST ON FILE"}
          />
          <DashboardStatCell
            icon="document"
            title="Re-Inspection"
            value={
              data.reInspection?.code ??
              (data.reInspectionDueLabel ? "PENDING" : "—")
            }
            valueClassName={
              data.reInspection ? "text-[#8EB4FF] underline" : undefined
            }
            meta={
              data.reInspection
                ? `DUE ${data.reInspection.dueLabel ?? "—"} · ${data.reInspection.inspectorName}`
                : data.reInspectionDueLabel
                  ? `DUE ${data.reInspectionDueLabel}`
                  : data.linkedRepair
                    ? `AFTER ${data.linkedRepair.code} CLOSES`
                    : "NOT SCHEDULED"
            }
          />
        </DashboardStatRow>
      </DashboardStatGrid>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3 lg:gap-5">
        <DashboardPanel className="p-4 sm:p-5 lg:col-span-2">
          <DashboardPanelTitle icon="clipboard" title={checklist.length ? "Checklist Results" : "Recorded on the Form"} />
          {!checklist.length ? (
            data.recordedAnswers?.length ? (
              <dl className="mt-4 space-y-0">
                {data.recordedAnswers.map((row) => (
                  <div key={row.label} className="flex items-start justify-between gap-3 border-b-[0.5px] border-[#18181B] py-3 last:border-b-0">
                    <dt className="font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">{row.label}</dt>
                    <dd className="text-right font-sans text-[12px] uppercase text-[#C8C8C8]">{row.value}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="mt-4 font-sans text-[12px] uppercase text-[#71717B]">
                No checklist was recorded for this inspection.
              </p>
            )
          ) : null}
          {data.formPhotos?.length ? (
            <div className="mt-4">
              <p className="font-sans text-[12px] uppercase text-[#71717B]">Pictures on the form · {data.formPhotos.length}</p>
              <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                {data.formPhotos.map((photo) => (
                  <a key={photo.url} href={photo.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border-[0.5px] border-[#27272A] bg-[#141414]">
                    {/* eslint-disable-next-line @next/next/no-img-element -- R2 photos, not optimised by next/image */}
                    <img src={photo.url} alt={photo.caption} loading="lazy" className="h-28 w-full object-cover" />
                    <span className="block truncate px-2 py-1 font-sans text-[11px] uppercase text-[#71717B]" title={photo.caption}>{photo.caption}</span>
                  </a>
                ))}
              </div>
            </div>
          ) : null}
          <ul className="mt-4 list-none space-y-0">
            {checklist.map((item) => {
              const fail = item.result === "FAIL";
              return (
                <li
                  key={item.label}
                  className="border-b-[0.5px] border-[#18181B] py-3 last:border-b-0"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">
                        {item.label}
                      </p>
                      <p
                        className={cn(
                          "mt-1 font-sans text-[12px] uppercase leading-relaxed",
                          fail ? "text-[#FF6B6B]" : "text-[#71717B]",
                        )}
                      >
                        {item.note || item.detail}
                      </p>
                    </div>
                    <DashboardBadge pill
                      variant={
                        item.result === "FAIL"
                          ? "error"
                          : item.result === "N/A"
                            ? "neutral"
                            : "success"
                      }
                    >
                      {item.result}
                    </DashboardBadge>
                  </div>
                </li>
              );
            })}
          </ul>
        </DashboardPanel>

        <div className="space-y-4">
          <DashboardPanel className="p-4 sm:p-5">
            <DashboardPanelTitle icon="document" title="Inspection Info" />
            <dl className="mt-4 space-y-3 font-sans text-[12px] uppercase">
              <div>
                <dt className="text-[#71717B]">Asset</dt>
                <dd className="mt-0.5 text-[#E4E4E7]">
                  {data.assetLabel} - {data.assetCode}
                </dd>
              </div>
              <div>
                <dt className="text-[#71717B]">Serial</dt>
                <dd className="mt-0.5 text-[#E4E4E7]">{data.serial ?? "—"}</dd>
                {data.serialFlag ? (
                  <dd className="mt-0.5 text-[#E8C547]">{data.serialFlag}</dd>
                ) : null}
              </div>
              <div>
                <dt className="text-[#71717B]">Truck at Inspection</dt>
                <dd className="mt-0.5 text-[#E4E4E7]">{data.parentTruck ?? "—"}</dd>
              </div>
              {data.mileage != null ? (
                <div>
                  <dt className="text-[#71717B]">Mileage</dt>
                  <dd className="mt-0.5 text-[#E4E4E7]">{data.mileage.toLocaleString("en-US")}</dd>
                </div>
              ) : null}
              <div>
                <dt className="text-[#71717B]">Work Order</dt>
                <dd className="mt-0.5">
                  {data.workOrderCode && data.workOrderId ? (
                    <button
                      type="button"
                      className="text-[#8EB4FF]"
                      onClick={() => router.push(`/operations/work-orders/${data.workOrderId}`)}
                    >
                      {data.workOrderCode} →
                    </button>
                  ) : (
                    <span className="text-[#E4E4E7]">{data.workOrderCode ?? "—"}</span>
                  )}
                </dd>
              </div>
              {data.submissionNumber ? (
                <div>
                  <dt className="text-[#71717B]">Client Submission</dt>
                  <dd className="mt-0.5 text-[#E4E4E7]">{data.submissionNumber}</dd>
                </div>
              ) : null}
              <div>
                <dt className="text-[#71717B]">Source</dt>
                <dd className="mt-0.5 text-[#E4E4E7]">
                  {data.sourceLabel ?? data.source ?? "—"}
                </dd>
              </div>
              <div>
                <dt className="text-[#71717B]">Inspection Type</dt>
                <dd className="mt-0.5 text-[#E4E4E7]">{data.type ?? "—"}</dd>
              </div>
            </dl>
          </DashboardPanel>

          <DashboardPanel className="p-4 sm:p-5">
            <DashboardPanelTitle icon="activity" title="Findings & Linked Records" />
            {data.clientResult ? (
              <p className="mt-4 font-sans text-[12px] uppercase leading-relaxed">
                <span className="text-[#71717B]">Client result: </span>
                <span className={resultColor}>{data.clientResult}</span>
              </p>
            ) : null}
            {findingsText && findingsText !== data.clientResult ? (
              <p className="mt-3 font-sans text-[12px] uppercase leading-relaxed text-[#FF6B6B]">
                {findingsText}
              </p>
            ) : !data.clientResult ? (
              <p className="mt-4 font-sans text-[12px] uppercase leading-relaxed text-[#71717B]">
                No findings recorded.
              </p>
            ) : null}
            {data.actionsTaken?.length ? (
              <ul className="mt-3 list-none space-y-1 font-sans text-[12px] uppercase text-[#71717B]">
                {data.actionsTaken.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            ) : null}
            <dl className="mt-4 space-y-3 font-sans text-[12px] uppercase">
              <div className="flex items-start justify-between gap-3">
                <dt className="text-[#71717B]">Linked Repair Request</dt>
                <dd>
                  {data.linkedRepair ? (
                    <button
                      type="button"
                      className="text-[#8EB4FF]"
                      onClick={() => router.push(`/fleet/repair-requests/${data.linkedRepair!.code}`)}
                    >
                      {data.linkedRepair.code} →
                    </button>
                  ) : (
                    <span className="text-[#6B6B6D]">NONE</span>
                  )}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="text-[#71717B]">Re-Inspection</dt>
                <dd>
                  {data.reInspection ? (
                    <button
                      type="button"
                      className="text-[#8EB4FF]"
                      onClick={() =>
                        router.push(`/fleet/inspections/${data.reInspection!.id}`)
                      }
                    >
                      {data.reInspection.code} · DUE {data.reInspection.dueLabel ?? "—"} →
                    </button>
                  ) : (
                    <span className="text-[#6B6B6D]">NOT SCHEDULED</span>
                  )}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="text-[#71717B]">Corrective Action</dt>
                <dd className="text-right text-[#E8C547]">
                  {data.correctiveActionRaised
                    ? data.correctiveActions.map((a) => a.code).join(" · ")
                    : "NOT RAISED YET"}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="text-[#71717B]">Asset</dt>
                <dd>
                  <button
                    type="button"
                    className="text-[#8EB4FF]"
                    onClick={() => router.push(`/fleet/assets/${encodeURIComponent(data.assetCode)}`)}
                  >
                    {data.assetCode}
                    {data.parentTruck ? ` · ${data.parentTruck}` : ""} →
                  </button>
                </dd>
              </div>
            </dl>
          </DashboardPanel>

          <DashboardPanel className="p-4 sm:p-5">
            <DashboardPanelTitle icon="document" title="Notes" />
            {data.notes?.length ? (
              <ul className="mt-4 list-none space-y-3 font-sans text-[12px] uppercase">
                {data.notes.map((note) => (
                  <li key={`${note.at}-${note.text}`}>
                    <p className="text-[#E4E4E7]">{note.text}</p>
                    <p className="mt-0.5 text-[#71717B]">
                      {note.by} · {formatYardDateTime(note.at)}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-4 font-sans text-[12px] uppercase text-[#71717B]">No notes yet.</p>
            )}
            {data.editedAt ? (
              <p className="mt-4 font-sans text-[12px] uppercase text-[#71717B]">
                Edited by {data.editedBy ?? "—"} · {formatYardDateTime(data.editedAt)}
                {data.editReason ? ` · ${data.editReason}` : ""}
              </p>
            ) : null}
          </DashboardPanel>
        </div>
      </div>

      {successMsg ? (
        <div className="fixed bottom-6 right-6 z-50 max-w-md rounded-lg border-[0.5px] border-[#22C55E]/40 bg-[#14201A] p-4 shadow-xl">
          <p className="font-sans text-[12px] uppercase text-[#ACEBCE]">
            {successMsg}
          </p>
          <div className="mt-3 flex gap-2">
            {createdId ? (
              <DashboardToolbarButton
                variant="primary"
                onClick={() => router.push(`/fleet/inspections/${createdId}`)}
              >
                View {createdCode ?? data.reInspection?.code ?? "New"}
              </DashboardToolbarButton>
            ) : null}
            <DashboardToolbarButton onClick={() => setSuccessMsg(null)}>
              Stay Here
            </DashboardToolbarButton>
          </div>
        </div>
      ) : null}

      <DashboardModal
        open={reinspectOpen}
        onClose={() => setReinspectOpen(false)}
        title="Re-Inspect"
        footer={
          <>
            <DashboardToolbarButton onClick={() => setReinspectOpen(false)}>
              Cancel
            </DashboardToolbarButton>
            <DashboardToolbarButton
              variant="primary"
              disabled={busy || !dueAt || (checklist.length > 0 && !includeAll && recheck.length === 0)}
              onClick={() => {
                setConfirmOpen(true);
                setReinspectOpen(false);
              }}
            >
              Create Re-Inspection
            </DashboardToolbarButton>
          </>
        }
      >
        <div className="space-y-4">
          <p className="font-sans text-[12px] uppercase text-[#71717B]">
            Creating a new inspection for: {data.assetLabel} · {data.assetCode}{" "}
            · SN {data.serial ?? "—"} · {data.parentTruck ?? "—"}
          </p>
          <p className="font-sans text-[12px] uppercase text-[#C8C8C8]">
            Based on {data.code}{" "}
            <DashboardBadge pill variant="error">{data.resultLabel}</DashboardBadge>{" "}
            {data.dateLabel}
            {data.clientResult ? ` · ${data.clientResult}` : ""}
          </p>

          {!checklist.length ? (
            <p className="font-sans text-[12px] uppercase text-[#71717B]">
              {data.code} has no checklist on file, so the re-inspection starts without one. Say what to re-check in the notes.
            </p>
          ) : (
          <div>
            <p className="mb-2 font-sans text-[12px] uppercase text-[#71717B]">
              Failed Items Being Re-Checked
            </p>
            <div className="space-y-2">
              {failItems.map((item) => (
                <label key={item.label} className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    checked={includeAll || recheck.includes(item.label)}
                    disabled={includeAll}
                    onChange={(e) => {
                      setRecheck((prev) =>
                        e.target.checked
                          ? [...prev, item.label]
                          : prev.filter((x) => x !== item.label),
                      );
                    }}
                    className="mt-0.5 h-4 w-4"
                  />
                  <span>
                    <span className="block font-sans text-[12px] uppercase text-[#E4E4E7]">
                      {item.label}
                    </span>
                    <span className="block font-sans text-[12px] uppercase text-[#71717B]">
                      From failed item
                    </span>
                  </span>
                </label>
              ))}
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  checked={includeAll}
                  onChange={(e) => setIncludeAll(e.target.checked)}
                  className="mt-0.5 h-4 w-4"
                />
                <span>
                  <span className="block font-sans text-[12px] uppercase text-[#E4E4E7]">
                    Include All Items
                  </span>
                  <span className="block font-sans text-[12px] uppercase text-[#71717B]">
                    Optional
                  </span>
                </span>
              </label>
            </div>
          </div>
          )}

          <label className="block">
            <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#71717B]">
              Inspector *
            </span>
            <input
              value={inspector}
              onChange={(e) => setInspector(e.target.value)}
              className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none"
            />
            <span className="mt-1 block font-sans text-[12px] uppercase text-[#6B6B6D]">
              Same as {data.code}
            </span>
          </label>

          <label className="block">
            <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#71717B]">
              Due *
            </span>
            <DashboardDateInput
              required
              value={dueAt}
              onChange={(e) => setDueAt(e.target.value)}
              className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] text-[#E4E4E7] outline-none"
            />
          </label>

          <div>
            <p className="mb-1.5 font-sans text-[12px] uppercase text-[#71717B]">
              Source
            </p>
            <div className="inline-flex rounded-lg border-[0.5px] border-[#27272A] p-0.5">
              {["MOBILE_APP", "WEB"].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSource(s)}
                  className={cn(
                    "rounded-md px-3 py-1.5 font-sans text-[12px] uppercase",
                    source === s
                      ? "bg-[#E4E4E7] text-[#111]"
                      : "text-[#71717B]",
                  )}
                >
                  {s.replace("_", " ")}
                </button>
              ))}
            </div>
          </div>

          <label className="block">
            <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#71717B]">
              Notes
            </span>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
              placeholder="Optional note for the inspector"
              className="w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none"
            />
          </label>

          {errorBanner ? (
            <div className="flex items-center justify-between gap-3 rounded-lg border-[0.5px] border-[#FF4D4D]/50 bg-[#3A1515] px-3 py-2">
              <p className="font-sans text-[12px] uppercase text-[#FFBBCA]">
                {errorBanner}
              </p>
              <DashboardToolbarButton
                disabled={busy}
                onClick={() => void submitReinspect()}
              >
                Retry
              </DashboardToolbarButton>
            </div>
          ) : null}
        </div>
      </DashboardModal>

      <DashboardModal
        open={confirmOpen}
        onClose={() => {
          setConfirmOpen(false);
          setReinspectOpen(true);
        }}
        title="Confirm Re-Inspection"
        footer={
          <>
            <DashboardToolbarButton
              onClick={() => {
                setConfirmOpen(false);
                setReinspectOpen(true);
              }}
            >
              Back
            </DashboardToolbarButton>
            <DashboardToolbarButton
              variant="primary"
              disabled={busy}
              onClick={() => void submitReinspect()}
            >
              Confirm & Create {data.nextCode ?? ""}
            </DashboardToolbarButton>
          </>
        }
      >
        <div className="space-y-2 rounded-lg border-[0.5px] border-[#18181B] bg-[#141820] p-4 font-sans text-[12px] uppercase text-[#C8C8C8]">
          <p>
            <span className="text-[#71717B]">Asset:</span> {data.assetLabel} ·{" "}
            {data.assetCode} · {data.parentTruck}
          </p>
          <p>
            <span className="text-[#71717B]">Type:</span> RE-INSPECTION
          </p>
          <p>
            <span className="text-[#71717B]">Based on:</span> {data.code} ·{" "}
            {data.resultLabel} {data.dateLabel}
          </p>
          <p>
            <span className="text-[#71717B]">Re-checks:</span>{" "}
            {(includeAll ? checklist.map((c) => c.label) : recheck).join(" · ") || "—"}
          </p>
          <p>
            <span className="text-[#71717B]">Due:</span> {dueAt || "—"}
          </p>
          <p>
            <span className="text-[#71717B]">Inspector:</span> {inspector}
          </p>
          <p>
            <span className="text-[#71717B]">Source:</span>{" "}
            {source.replace("_", " ")}
          </p>
          <p className="pt-2 text-[12px] text-[#6B6B6D]">
            Draft opens on the mobile app for {inspector}, or complete it here
            on web.
          </p>
        </div>
      </DashboardModal>
      <CorrectiveActionModal
        key={caOpen ? data.id : "closed"}
        inspection={caOpen ? data : null}
        onClose={() => setCaOpen(false)}
        onCreated={() => void reload()}
      />
      {confirmDialog}
    </div>
  );
}
