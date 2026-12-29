"use client";

import * as React from "react";
import {
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  cn,
} from "@dark-horse-safety/ui";
import {
  downloadCsv,
  hrApi,
  type HrTimeEditRequest,
  type HrTimeEditRequestKpi,
} from "@/lib/hr-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { PageLoader } from "@/features/loading/brand-loader";
import {
  useSetHeaderActions,
  useSetHeaderBreadcrumb,
} from "@/features/app-shell/header-actions-context";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { useSession } from "@/features/app-shell/session-context";
import { useUrlParams, useUrlSearch, useDebouncedValue } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import {
  ApproveRequestModal,
  ClarifyRequestModal,
  OverrideConfirmModal,
  RejectRequestModal,
  formatRange,
  hoursLabel,
  isLockedOverride,
  typeBadgeClass,
} from "@/features/hr/time-edit-request-modals";

const EMPTY_KPI: HrTimeEditRequestKpi = {
  pending: 0,
  needsClarification: 0,
  approvedCycle: 0,
  avgTurnaroundHours: null,
  rejectedCycle: 0,
  lockedCycle: null,
  cycleLabel: null,
};

const PAGE_SIZE = 50;
/** Status tab, page and the open request, kept in the URL so refresh and shared links keep them. */
const URL_DEFAULTS = { status: "OPEN", page: "1", id: "" };
const STATUS_TABS = [
  { value: "OPEN", label: "Open" },
  { value: "APPROVED", label: "Approved" },
  { value: "REJECTED", label: "Rejected" },
  { value: "ALL", label: "All" },
];

type ModalKind = "clarify" | "approve" | "reject" | "override" | null;

function NoteIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.75" />
      <path
        d="M12 8v8M8 12h8"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ExportIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M4 4h7v7H4V4zm9 0h7v7h-7V4zM4 13h7v7H4v-7zm9 0h7v7h-7v-7z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function TimeEditRequestsPage() {
  const { askPrompt, dialogs } = useCrmDialogs();
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [kpi, setKpi] = React.useState<HrTimeEditRequestKpi>(EMPTY_KPI);
  const [rows, setRows] = React.useState<HrTimeEditRequest[]>([]);
  const [total, setTotal] = React.useState(0);
  const { user } = useSession();
  // the locked-cycle override is admin-only (the API refuses anyone else)
  const isAdmin = user?.role?.toUpperCase() === "ADMIN";
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const [search, setSearch] = useUrlSearch();
  const q = useDebouncedValue(search.trim());
  const page = Math.max(1, Number(url.page) || 1);
  const selectedId = url.id || null;
  const setSelectedId = (id: string | null) => setUrl({ id: id ?? "" });
  const [adminNote, setAdminNote] = React.useState("");
  const [reloadKey, setReloadKey] = React.useState(0);
  const [modal, setModal] = React.useState<ModalKind>(null);

  const selected = rows.find((r) => r.id === selectedId) ?? rows[0] ?? null;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const locked = selected ? isLockedOverride(selected) : false;

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const [kpiRes, openRes] = await Promise.all([
          hrApi.timeEditRequestsKpi(),
          hrApi.listTimeEditRequests({
            pageSize: PAGE_SIZE,
            page,
            q: q || undefined,
            status: url.status === "OPEN" ? undefined : url.status,
          }),
        ]);
        if (cancelled) return;
        setKpi(kpiRes.data);
        setRows(openRes.data.items);
        setTotal(openRes.data.total ?? openRes.data.items.length);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load");
          setRows([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadKey, page, q, url.status]);

  React.useEffect(() => {
    setAdminNote("");
  }, [selected?.id]);

  useSetHeaderBreadcrumb("Employees & HR / Time Entries / Time Edit Requests");

  const onAddNote = React.useCallback(() => {
    if (!selected) return;
    void (async () => {
      const text = await askPrompt({
        title: "Add note",
        label: "Note",
        placeholder: "Internal note…",
        confirmLabel: "Add Note",
      });
      if (text == null || !text.trim()) return;
      setBusy(true);
      try {
        await hrApi.addTimeEditNote(text.trim(), selected.id);
        toastSuccess("Note added");
        setReloadKey((k) => k + 1);
      } catch (err) {
        toastApiError(err);
      } finally {
        setBusy(false);
      }
    })();
  }, [askPrompt, selected]);

  const onExport = React.useCallback(() => {
    void (async () => {
      setBusy(true);
      try {
        const res = await hrApi.exportTimeEditRequests();
        downloadCsv(res.data.csv, res.data.filename);
        toastSuccess("Export downloaded");
      } catch (err) {
        toastApiError(err);
      } finally {
        setBusy(false);
      }
    })();
  }, []);

  useSetHeaderActions(
    <div className="flex items-center justify-end gap-2">
      <DashboardToolbarButton
        disabled={busy || !selected}
        onClick={onAddNote}
        leftIcon={<NoteIcon />}
        className="h-8 shrink-0 self-center"
      >
        Add Note
      </DashboardToolbarButton>
      <DashboardToolbarButton
        variant="primary"
        disabled={busy}
        onClick={onExport}
        leftIcon={<ExportIcon />}
        className="h-8 shrink-0 self-center"
      >
        Export Log
      </DashboardToolbarButton>
    </div>,
    [busy, selected, onAddNote, onExport],
  );

  async function togglePayEffect(req: HrTimeEditRequest) {
    setBusy(true);
    try {
      const res = await hrApi.getTimeEditRequest(req.id, !req.payRevealed);
      setRows((all) => all.map((r) => (r.id === req.id ? res.data : r)));
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function persistNoteIfNeeded(req: HrTimeEditRequest) {
    if (adminNote === (req.adminNote ?? "")) return;
    await hrApi.saveTimeEditAdminNote(req.id, adminNote);
  }

  // only the first load blanks the page; tab, search and page changes keep it (and the search box focus)
  if (loading && kpi === EMPTY_KPI) {
    return (
      <PageLoader />
    );
  }

  if (error) {
    return (
      <div className="space-y-5 bg-[#09090B] p-5">
        <p className="font-sans text-[13px] uppercase text-[#FF6B6B]">{error}</p>
        <DashboardToolbarButton onClick={() => setReloadKey((k) => k + 1)}>
          Retry
        </DashboardToolbarButton>
      </div>
    );
  }

  return (
    <>
      <div className="space-y-5 bg-[#09090B] p-5">
        <DashboardStatGrid>
          <DashboardStatRow columns={3}>
            <DashboardStatCell
              title="Pending"
              value={String(kpi.pending)}
              meta={`${kpi.needsClarification} need clarification`}
              icon="document"
            />
            <DashboardStatCell
              title={kpi.cycleLabel ? `Approved (Cycle ${kpi.cycleLabel})` : "Approved (Cycle)"}
              value={kpi.cycleLabel ? String(kpi.approvedCycle) : "—"}
              meta={kpi.avgTurnaroundHours != null ? `Avg turnaround ${kpi.avgTurnaroundHours}H` : "Avg turnaround —"}
              icon="time"
            />
            <DashboardStatCell
              title={kpi.cycleLabel ? `Rejected (Cycle ${kpi.cycleLabel})` : "Rejected (Cycle)"}
              value={kpi.cycleLabel ? String(kpi.rejectedCycle) : "—"}
              meta={
                kpi.lockedCycle == null
                  ? "No pay cycle set up for today"
                  : kpi.lockedCycle
                    ? "Locked cycle"
                    : "Open cycle"
              }
              icon="document"
            />
          </DashboardStatRow>
        </DashboardStatGrid>

        <div className="grid gap-4 xl:grid-cols-[320px_minmax(0,1fr)]">
          <div className="overflow-hidden rounded-lg bg-panel">
            <div className="space-y-2 px-4 pb-1 pt-4 sm:px-5">
              <p className="font-sans text-[12px] font-normal uppercase text-[#E4E4E7]">
                Requests ({total})
              </p>
              <div className="flex flex-wrap gap-1">
                {STATUS_TABS.map((t) => (
                  <button
                    key={t.value}
                    type="button"
                    aria-pressed={url.status === t.value}
                    onClick={() => setUrl({ status: t.value, page: "1", id: "" })}
                    className={cn(
                      "rounded-full px-2.5 py-1 font-sans text-[12px] uppercase",
                      url.status === t.value ? "bg-[#27272A] text-[#E4E4E7]" : "text-[#71717B] hover:text-[#E4E4E7]",
                    )}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setUrl({ page: "1" });
                }}
                placeholder="Search tech, WO, customer"
                aria-label="Search requests"
                className="h-8 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none placeholder:text-[#3F3F46]"
              />
            </div>
            <ul className="px-2 pb-3 sm:px-3">
              {rows.length === 0 ? (
                <li className="px-3 py-8 text-center font-sans text-[12px] uppercase text-[#71717B]">
                  {q ? "No requests match this search" : url.status === "OPEN" ? "No open requests" : "No requests"}
                </li>
              ) : (
                rows.map((row) => {
                  const active = selected?.id === row.id;
                  return (
                    <li key={row.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedId(row.id)}
                        className={cn(
                          "mt-2 w-full rounded-lg border-[0.5px] px-3 py-3 text-left transition-colors",
                          active
                            ? "border-[#3B82F6] bg-[#18181B]"
                            : "border-transparent bg-transparent hover:bg-[#18181B]",
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-sans text-[13px] font-normal uppercase text-[#E4E4E7]">
                              {row.technician.name}
                            </p>
                            <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">
                              {formatYardDate(row.workDate)}
                            </p>
                          </div>
                          <div className="shrink-0 text-right">
                            <p className="font-sans text-[12px] font-normal uppercase text-[#E4E4E7]">
                              {isLockedOverride(row)
                                ? "Override Req."
                                : row.deltaLabel}
                            </p>
                            <p className="mt-1 font-sans text-[12px] uppercase text-[#6B6B6B]">
                              {row.relativeTime ?? "—"}
                            </p>
                          </div>
                        </div>
                        <span
                          className={cn(
                            "mt-2 inline-flex rounded-full px-2 py-0.5 font-sans text-[12px] font-normal uppercase",
                            typeBadgeClass(row.type),
                          )}
                        >
                          {row.typeLabel}
                        </span>
                      </button>
                    </li>
                  );
                })
              )}
            </ul>
            {pages > 1 ? (
              <div className="flex items-center justify-between gap-2 px-4 pb-4 sm:px-5">
                <DashboardToolbarButton disabled={page <= 1} onClick={() => setUrl({ page: String(page - 1), id: "" })}>
                  Prev
                </DashboardToolbarButton>
                <span className="font-sans text-[12px] uppercase text-[#71717B]">
                  Page {page} of {pages}
                </span>
                <DashboardToolbarButton disabled={page >= pages} onClick={() => setUrl({ page: String(page + 1), id: "" })}>
                  Next
                </DashboardToolbarButton>
              </div>
            ) : null}
          </div>

          <div className="overflow-hidden rounded-lg bg-panel">
            {selected ? (
              <div className="flex h-full flex-col px-4 py-4 sm:px-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="font-sans text-[18px] font-[590] uppercase tracking-[-0.03em] text-[#E4E4E7]">
                      {selected.technician.name}
                    </h2>
                    <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">
                      {[
                        selected.workOrderCode,
                        formatYardDate(selected.workDate),
                        selected.customerName,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                  <span
                    className={cn(
                      "rounded-full px-2.5 py-1 font-sans text-[12px] font-normal uppercase",
                      typeBadgeClass(selected.type),
                    )}
                  >
                    {selected.typeLabel}
                  </span>
                </div>

                {locked ? (
                  <div className="mt-5 grid gap-4 border-y-[0.5px] border-[#27272A] py-4 sm:grid-cols-3">
                    <div>
                      <p className="font-sans text-[12px] uppercase text-[#71717B]">
                        Original Value
                      </p>
                      <p className="mt-1.5 font-sans text-[22px] font-[590] uppercase tracking-[-0.03em] text-[#E4E4E7]">
                        {hoursLabel(selected.originalHours)}
                      </p>
                      <p className="mt-1 font-sans text-[12px] uppercase text-[#6B6B6B]">
                        {selected.payrollCycleLabel ?? "—"}
                      </p>
                    </div>
                    <div>
                      <p className="font-sans text-[12px] uppercase text-[#71717B]">
                        Requested Value
                      </p>
                      <p className="mt-1.5 font-sans text-[22px] font-[590] uppercase tracking-[-0.03em] text-[#E4E4E7]">
                        {hoursLabel(selected.requestedHours)}
                      </p>
                      <p className="mt-1 font-sans text-[12px] uppercase text-[#6B6B6B]">
                        {selected.cycleClosedLabel ?? "—"}
                      </p>
                    </div>
                    <div>
                      <p className="font-sans text-[12px] uppercase text-[#71717B]">
                        Difference
                      </p>
                      <p className="mt-1.5 font-sans text-[22px] font-[590] uppercase tracking-[-0.03em] text-[#E4E4E7]">
                        {selected.deltaLabel}
                      </p>
                      <p className="mt-1 font-sans text-[12px] uppercase text-[#6B6B6B]">
                        {selected.dollarDeltaLabel ?? "—"}
                      </p>
                      {isAdmin && selected.dollarDeltaLabel ? (
                        <DashboardToolbarButton
                          disabled={busy}
                          onClick={() => void togglePayEffect(selected)}
                          className="mt-2"
                        >
                          {selected.payRevealed ? "Hide Pay" : "Reveal Pay"}
                        </DashboardToolbarButton>
                      ) : null}
                    </div>
                  </div>
                ) : (
                  <div className="mt-5 grid gap-4 border-y-[0.5px] border-[#27272A] py-4 sm:grid-cols-3">
                    <div>
                      <p className="font-sans text-[12px] uppercase text-[#71717B]">
                        Original Value
                      </p>
                      <p className="mt-1.5 font-sans text-[13px] font-normal uppercase text-[#E4E4E7]">
                        {formatRange(
                          selected.originalClockIn,
                          selected.originalClockOut,
                        )}
                      </p>
                      <p className="mt-1 font-sans text-[12px] uppercase text-[#6B6B6B]">
                        {hoursLabel(selected.originalHours)}
                      </p>
                    </div>
                    <div>
                      <p className="font-sans text-[12px] uppercase text-[#71717B]">
                        Requested Value
                      </p>
                      <p className="mt-1.5 font-sans text-[13px] font-normal uppercase text-[#E4E4E7]">
                        {formatRange(
                          selected.requestedClockIn,
                          selected.requestedClockOut,
                        )}
                      </p>
                      <p className="mt-1 font-sans text-[12px] uppercase text-[#6B6B6B]">
                        {hoursLabel(selected.requestedHours)}
                      </p>
                    </div>
                    <div>
                      <p className="font-sans text-[12px] uppercase text-[#71717B]">
                        Difference
                      </p>
                      <p className="mt-1.5 font-sans text-[20px] font-[590] uppercase tracking-[-0.03em] text-[#E4E4E7]">
                        {selected.deltaLabel}
                      </p>
                      <p className="mt-1 font-sans text-[12px] uppercase text-[#6B6B6B]">
                        {selected.differenceKind}
                      </p>
                    </div>
                  </div>
                )}

                <div className="mt-4 space-y-4">
                  <div>
                    <p className="mb-1.5 font-sans text-[12px] uppercase text-[#71717B]">
                      Reason from Technician
                    </p>
                    <div className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-3">
                      <p className="font-sans text-[12px] uppercase leading-relaxed text-[#E4E4E7]">
                        {selected.technicianReason ?? "—"}
                      </p>
                    </div>
                  </div>

                  {locked && selected.auditWarning ? (
                    <div>
                      <p className="mb-1.5 font-sans text-[12px] uppercase text-[#71717B]">
                        Audit Warning
                      </p>
                      <div className="rounded-lg border-[0.5px] border-[#7F1D1D] bg-[#2A1212] px-3 py-3">
                        <p className="font-sans text-[12px] uppercase leading-relaxed text-[#F87171]">
                          {selected.auditWarning}
                        </p>
                      </div>
                    </div>
                  ) : null}

                  {!locked && selected.gpsContext ? (
                    <div>
                      <p className="mb-1.5 font-sans text-[12px] uppercase text-[#71717B]">
                        GPS Context
                      </p>
                      <div className="rounded-lg border-[0.5px] border-[#1E3A5F] bg-[#0F1B2D] px-3 py-3">
                        <p className="font-sans text-[12px] uppercase leading-relaxed text-[#93C5FD]">
                          {selected.gpsContext}
                        </p>
                      </div>
                    </div>
                  ) : null}

                  <div>
                    <p className="mb-1.5 font-sans text-[12px] uppercase text-[#71717B]">
                      Admin Note (Optional)
                    </p>
                    <textarea
                      value={adminNote}
                      onChange={(e) => setAdminNote(e.target.value)}
                      rows={3}
                      placeholder="INTERNAL NOTE FOR THIS REQUEST..."
                      className="w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2.5 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none placeholder:text-[#6B6B6B]"
                    />
                  </div>
                </div>

                <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <DashboardToolbarButton
                      disabled={busy}
                      onClick={() => setModal("clarify")}
                      className="h-8 shrink-0"
                    >
                      Ask for Clarification
                    </DashboardToolbarButton>
                    <DashboardToolbarButton
                      disabled={busy}
                      onClick={() => setModal("reject")}
                      className="h-8 shrink-0"
                    >
                      Reject
                    </DashboardToolbarButton>
                  </div>
                  {locked ? (
                    <button
                      type="button"
                      disabled={busy || !isAdmin}
                      title={isAdmin ? undefined : "Only an admin can override a locked cycle"}
                      onClick={() => setModal("override")}
                      className="inline-flex h-8 min-h-8 w-full items-center justify-center rounded-lg bg-[#DC2626] px-4 font-sans text-[13px] font-normal uppercase leading-none text-white transition-opacity disabled:opacity-50 sm:ml-auto sm:w-[min(100%,45%)]"
                    >
                      Admin Override
                    </button>
                  ) : (
                    <DashboardToolbarButton
                      variant="primary"
                      disabled={busy}
                      className="h-8 w-full shrink-0 sm:ml-auto sm:w-[min(100%,45%)]"
                      onClick={() => setModal("approve")}
                    >
                      Approve {selected.deltaLabel}
                    </DashboardToolbarButton>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex min-h-[120px] items-center justify-center px-4 py-8 xl:min-h-[320px]">
                <p className="font-sans text-[12px] uppercase text-[#71717B]">
                  {total ? "Select a request to review" : "Nothing to review"}
                </p>
              </div>
            )}
          </div>
        </div>
      </div>

      <ClarifyRequestModal
        open={modal === "clarify"}
        request={selected}
        busy={busy}
        onClose={() => setModal(null)}
        onConfirm={(question) => {
          if (!selected) return;
          void (async () => {
            setBusy(true);
            try {
              await persistNoteIfNeeded(selected);
              await hrApi.clarifyTimeEditRequest(selected.id, question);
              toastSuccess("Clarification requested");
              setModal(null);
              setReloadKey((k) => k + 1);
            } catch (err) {
              toastApiError(err);
            } finally {
              setBusy(false);
            }
          })();
        }}
      />

      <ApproveRequestModal
        open={modal === "approve"}
        request={selected}
        busy={busy}
        onClose={() => setModal(null)}
        onConfirm={(note) => {
          if (!selected) return;
          void (async () => {
            setBusy(true);
            try {
              await hrApi.approveTimeEditRequest(
                selected.id,
                note || adminNote || undefined,
              );
              toastSuccess("Request approved");
              setModal(null);
              setReloadKey((k) => k + 1);
            } catch (err) {
              toastApiError(err);
            } finally {
              setBusy(false);
            }
          })();
        }}
      />

      <RejectRequestModal
        open={modal === "reject"}
        request={selected}
        busy={busy}
        onClose={() => setModal(null)}
        onConfirm={(reason) => {
          if (!selected) return;
          void (async () => {
            setBusy(true);
            try {
              await persistNoteIfNeeded(selected);
              await hrApi.rejectTimeEditRequest(selected.id, reason);
              toastSuccess("Request rejected");
              setModal(null);
              setReloadKey((k) => k + 1);
            } catch (err) {
              toastApiError(err);
            } finally {
              setBusy(false);
            }
          })();
        }}
      />

      <OverrideConfirmModal
        open={modal === "override"}
        request={selected}
        busy={busy}
        onClose={() => setModal(null)}
        onConfirm={() => {
          if (!selected) return;
          void (async () => {
            setBusy(true);
            try {
              // the API records the signed-in admin as the approver
              await hrApi.adminOverrideTimeEditRequest(selected.id, {
                adminNote: adminNote || undefined,
              });
              toastSuccess("Admin override confirmed");
              setModal(null);
              setReloadKey((k) => k + 1);
            } catch (err) {
              toastApiError(err);
            } finally {
              setBusy(false);
            }
          })();
        }}
      />

      {dialogs}
    </>
  );
}
