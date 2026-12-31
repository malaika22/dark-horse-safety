"use client";

import * as React from "react";
import {
  DashboardBadge,
  DashboardPagination,
  DashboardPanel,
  DashboardSearchInput,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardTextAreaField,
  DashboardToolbarButton,
  cn,
  nameCase,
  personCase,
  sentenceCase,
} from "@dark-horse-safety/ui";
import { downloadCsv, hrApi, type HrTimeEditRequest, type HrTimeEditRequestKpi } from "@/lib/hr-api";
import { assetUrl } from "@/lib/api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { useDebouncedValue, useRememberListUrl, useUrlParams, useUrlSearch } from "@/lib/use-url-search";
import { formatYardDate, formatYardDateTime } from "@/lib/yard-time";
import { useSession } from "@/features/app-shell/session-context";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { FilterChip, useRecordData } from "@/features/records/record-list";
import { RecordEmpty, RecordLink } from "@/features/records/record-parts";
import { ListAndPanelBones, Skeleton, ToolbarBones } from "@/features/loading/skeletons";
import { CorrectionFormList } from "./correction-form-list";
import { ApproveRequestModal, ClarifyRequestModal, OverrideConfirmModal, RejectRequestModal, formatRange, hoursLabel, isLockedOverride } from "./time-edit-request-modals";

const PAGE_SIZE = 50;
/** Which list, page, the open request and the filters of the history, kept in the URL so refresh and shared links keep them. */
const URL_DEFAULTS = { status: "", page: "1", id: "", tech: "", year: "" };
type Url = typeof URL_DEFAULTS;

const count = (n: number) => n.toLocaleString("en-US");
const muted = "text-[13px] leading-5 text-[#A1A1AA]";
const isOpen = (request: HrTimeEditRequest) => ["PENDING", "NEEDS_CLARIFICATION"].includes(request.status);

/**
 * Time Entries, Edit requests: what technicians asked for from the phone (`sent`: how many, decided or not) and the
 * client's old forms (`forms`: how many).
 */
export function TimeEditRequests({ sent, forms, onChanged }: { sent?: number; forms?: number; onChanged: () => void }) {
  const [url, setUrl] = useUrlParams(URL_DEFAULTS);
  const [typed, setTyped] = useUrlSearch();
  useRememberListUrl();
  const kpi = useRecordData("kpi", () => hrApi.timeEditRequestsKpi());

  if (!kpi.data) {
    return (
      <OpsDetailStateGate loading={!kpi.error} skeleton={<Skeleton what="the edit requests"><ToolbarBones search={false} filters={3} /><ListAndPanelBones /></Skeleton>} error={kpi.error ?? undefined} onRetry={kpi.reload}>
        {null}
      </OpsDetailStateGate>
    );
  }
  // Nothing waits: open on what there is to read. Older links name one decision, or all.
  const tab = url.status === "HISTORY" || url.status === "OPEN" ? url.status : url.status ? "DECIDED" : url.id || kpi.data.pending ? "OPEN" : "HISTORY";
  const changed = () => {
    kpi.reload();
    onChanged();
  };
  const openTab = (status: string) => {
    setTyped("");
    setUrl({ ...URL_DEFAULTS, status });
  };
  const lists = [
    { id: "OPEN", label: "To decide", n: kpi.data.pending },
    { id: "DECIDED", label: "Decided", n: sent === undefined ? undefined : Math.max(0, sent - kpi.data.pending) },
    { id: "HISTORY", label: "Client's old forms", n: forms },
  ];
  return (
    <div className="space-y-4">
      <Figures kpi={kpi.data} />
      <div className="flex flex-wrap items-center gap-2">
        {lists.map(({ id, label, n }) => (
          <FilterChip key={id} on={tab === id} onClick={() => openTab(id)}>
            {label}
            {n === undefined ? "" : ` (${count(n)})`}
          </FilterChip>
        ))}
      </div>
      {tab === "HISTORY" ? (
        <CorrectionFormList url={url} setUrl={setUrl} typed={typed} setTyped={setTyped} />
      ) : (
        <RequestList key={tab} tab={tab} url={url} setUrl={setUrl} typed={typed} setTyped={setTyped} onChanged={changed} onHistory={() => openTab("HISTORY")} />
      )}
    </div>
  );
}

/** Only figures that are more than 0; none at all while no request was ever sent from a phone. */
function Figures({ kpi }: { kpi: HrTimeEditRequestKpi }) {
  const cycle = kpi.cycleLabel ? `Pay cycle ${kpi.cycleLabel}` : "This pay cycle";
  const cells = [
    { title: "To decide", n: kpi.pending, meta: kpi.needsClarification ? `${count(kpi.needsClarification)} waiting for an answer` : "Sent from the phone" },
    { title: "Approved", n: kpi.approvedCycle, meta: kpi.avgTurnaroundHours == null ? cycle : `${cycle}, after ${kpi.avgTurnaroundHours} h on average` },
    { title: "Rejected", n: kpi.rejectedCycle, meta: cycle },
  ].filter((cell) => cell.n);
  if (!cells.length) return null;
  return (
    <DashboardStatGrid>
      <DashboardStatRow columns={3}>
        {cells.map((cell) => (
          <DashboardStatCell key={cell.title} title={cell.title} value={count(cell.n)} meta={cell.meta} />
        ))}
      </DashboardStatRow>
    </DashboardStatGrid>
  );
}

function RequestList({
  tab,
  url,
  setUrl,
  typed,
  setTyped,
  onChanged,
  onHistory,
}: {
  tab: "OPEN" | "DECIDED";
  url: Url;
  setUrl: (patch: Partial<Url>) => void;
  typed: string;
  setTyped: (next: string) => void;
  onChanged: () => void;
  onHistory: () => void;
}) {
  const q = useDebouncedValue(typed.trim());
  const page = Math.max(1, Number(url.page) || 1);
  const list = useRecordData(JSON.stringify([tab, q, page]), () =>
    hrApi.listTimeEditRequests({ page, pageSize: PAGE_SIZE, q: q || undefined, status: tab === "OPEN" ? undefined : tab }),
  );
  const rows = list.data?.items ?? [];
  const listed = rows.find((row) => row.id === url.id);
  // A link can name a request that is on another page or tab.
  const elsewhere = list.data && !listed ? url.id : "";
  const linked = useRecordData(elsewhere, () => (elsewhere ? hrApi.getTimeEditRequest(elsewhere) : Promise.resolve({ data: null })));

  if (!list.data) {
    return (
      <OpsDetailStateGate loading={!list.error} skeleton={<Skeleton what="the edit requests"><ListAndPanelBones /></Skeleton>} error={list.error ?? undefined} onRetry={list.reload}>
        {null}
      </OpsDetailStateGate>
    );
  }
  const found = linked.data?.id === elsewhere ? linked.data : null;
  const selected = listed ?? found ?? (elsewhere && linked.busy ? null : rows[0]) ?? null;
  const search = (
    <DashboardSearchInput
      containerClassName="w-full"
      aria-label="Search person, work order or customer"
      placeholder="Search person, work order or customer"
      value={typed}
      onChange={(event) => {
        setTyped(event.target.value);
        setUrl({ page: "1", id: "" });
      }}
    />
  );
  if (!rows.length && !selected) {
    if (list.data.total) return <RecordEmpty title="Nothing on this page" action={{ label: "First page", onClick: () => setUrl({ page: "1" }) }} />;
    if (q) {
      return (
        <div className="space-y-4">
          <div className="sm:w-[300px]">{search}</div>
          <RecordEmpty icon="cycle" title="No request matches" why={`Nothing found for “${q}”.`} action={{ label: "Clear search", onClick: () => setTyped("") }} />
        </div>
      );
    }
    return (
      <RecordEmpty
        icon="cycle"
        title={tab === "OPEN" ? "No request waits for a decision" : "No request was decided yet"}
        later="Technicians send these from the phone app when their clock-in or clock-out is wrong."
        action={{ label: "See the client's old forms", onClick: onHistory }}
      />
    );
  }
  const changed = () => {
    list.reload();
    linked.reload();
    onChanged();
  };
  return (
    <div className="grid gap-4 xl:grid-cols-[320px_minmax(0,1fr)] xl:items-start">
      <DashboardPanel className="min-w-0 space-y-2 p-3">
        {search}
        <ul className="space-y-1">
          {rows.map((row) => (
            <li key={row.id}>
              <button
                type="button"
                aria-pressed={selected?.id === row.id}
                onClick={() => setUrl({ id: row.id })}
                className={cn("w-full rounded-lg border-[0.5px] px-3 py-2.5 text-left font-sans text-[14px] leading-5 text-[#E4E4E7]", selected?.id === row.id ? "border-[#3B82F6] bg-[#18181B]" : "border-transparent hover:bg-white/[0.03]")}
              >
                <span className="flex justify-between gap-2">
                  <span className="min-w-0 break-words">{personCase(row.technician.name)}</span>
                  <span className="shrink-0">{isLockedOverride(row) ? "Locked cycle" : row.deltaLabel}</span>
                </span>
                <span className={cn("flex justify-between gap-2", muted)}>
                  <span>
                    {formatYardDate(row.workDate)}, {sentenceCase(row.typeLabel).toLowerCase()}
                  </span>
                  {row.relativeTime ? <span className="shrink-0">{row.relativeTime.toLowerCase()}</span> : null}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {list.data.total > PAGE_SIZE ? <DashboardPagination page={page} pageSize={PAGE_SIZE} total={list.data.total} onPageChange={(next) => setUrl({ page: String(next), id: "" })} /> : null}
      </DashboardPanel>
      {selected ? <RequestPanel key={selected.id} request={selected} onChanged={changed} /> : null}
    </div>
  );
}

/** What the office asked and the technician answered, oldest first. */
function Conversation({ messages }: { messages: NonNullable<HrTimeEditRequest["messages"]> }) {
  return (
    <div>
      <h3 className={cn("mb-1", muted)}>Questions and answers</h3>
      <ul className="divide-y-[0.5px] divide-[#27272A] rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3">
        {messages.map((message, index) => (
          <li key={index} className="py-2.5 text-[14px] leading-5 text-[#E4E4E7]">
            <p className="break-words">{message.text}</p>
            {message.attachmentUrl ? (
              <a href={assetUrl(message.attachmentUrl)} target="_blank" rel="noreferrer" className="break-all underline underline-offset-2">
                {message.attachmentName || "Open the file"}
              </a>
            ) : null}
            <p className={muted}>
              {message.from === "OFFICE" ? "Asked" : "Answered"}
              {message.name ? ` by ${personCase(message.name)}` : ""}, {formatYardDateTime(message.at)}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}

function RequestPanel({ request, onChanged }: { request: HrTimeEditRequest; onChanged: () => void }) {
  const { user } = useSession();
  // The locked-cycle override is admin-only (the API refuses anyone else).
  const isAdmin = user?.role?.toUpperCase() === "ADMIN";
  const { askPrompt, dialogs } = useCrmDialogs();
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState(request.adminNote ?? "");
  const [modal, setModal] = React.useState<"clarify" | "approve" | "reject" | "override" | null>(null);
  const locked = isLockedOverride(request);
  const open = isOpen(request);

  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await work();
      toastSuccess(done);
      setModal(null);
      onChanged();
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  };
  const saveNote = async () => {
    if (note !== (request.adminNote ?? "")) await hrApi.saveTimeEditAdminNote(request.id, note);
  };
  const addNote = async () => {
    const text = (await askPrompt({ title: "Add note", label: "Note", placeholder: "Only the office sees this", confirmLabel: "Add note" }))?.trim();
    if (text) await run(() => hrApi.addTimeEditNote(text, request.id), "Note added");
  };
  const exportLog = async () => {
    setBusy(true);
    try {
      const { data } = await hrApi.exportTimeEditRequests();
      downloadCsv(data.csv, data.filename);
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  };
  const figure = (label: string, value: React.ReactNode, under?: React.ReactNode) => (
    <div className="min-w-0">
      <p className={muted}>{label}</p>
      <p className="mt-1 break-words text-[16px] leading-6 text-[#E4E4E7]">{value}</p>
      {under ? <p className={muted}>{under}</p> : null}
    </div>
  );
  const block = (label: string, value: React.ReactNode, tone?: string) =>
    value ? (
      <div>
        <h3 className={cn("mb-1", muted)}>{label}</h3>
        <p className={cn("break-words rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2.5 text-[14px] leading-5 text-[#E4E4E7]", tone)}>{value}</p>
      </div>
    ) : null;

  return (
    <DashboardPanel className="min-w-0 space-y-4 p-4 font-sans">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[18px] font-[590] leading-6 text-[#E4E4E7]">
            <RecordLink href={`/hr/employees/${request.employeeId}`}>{personCase(request.technician.name)}</RecordLink>
          </h2>
          <p className={muted}>
            {[formatYardDate(request.workDate), sentenceCase(request.typeLabel), request.workOrderCode && `Work order ${request.workOrderCode}`, request.customerName && nameCase(request.customerName)].filter(Boolean).join(" · ")}
          </p>
          {request.timeEntryId ? (
            <p className="mt-1 text-[14px] leading-5 text-[#E4E4E7]">
              <RecordLink href={`/hr/time-entries/${request.timeEntryId}`}>Open the time entry</RecordLink>
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {open ? null : <DashboardBadge variant={request.status === "APPROVED" ? "success" : "offline"}>{sentenceCase(request.status)}</DashboardBadge>}
          <DashboardToolbarButton disabled={busy} onClick={() => void addNote()}>
            Add note
          </DashboardToolbarButton>
          <DashboardToolbarButton disabled={busy} onClick={() => void exportLog()}>
            Export all requests
          </DashboardToolbarButton>
        </div>
      </div>

      <div className="grid gap-4 border-y-[0.5px] border-[#27272A] py-4 sm:grid-cols-3">
        {locked ? (
          <>
            {figure(open ? "Hours now" : "Hours before", hoursLabel(request.originalHours), request.payrollCycleLabel)}
            {figure("Hours asked for", hoursLabel(request.requestedHours), request.cycleClosedLabel)}
            {figure("Difference", request.deltaLabel, request.dollarDeltaLabel)}
          </>
        ) : (
          <>
            {figure(open ? "Time now" : "Time before", formatRange(request.originalClockIn, request.originalClockOut), request.originalHours == null ? null : hoursLabel(request.originalHours))}
            {figure("Asked for", formatRange(request.requestedClockIn, request.requestedClockOut), request.requestedHours == null ? null : hoursLabel(request.requestedHours))}
            {figure("Difference", request.deltaLabel, sentenceCase(request.differenceKind))}
          </>
        )}
      </div>

      {block("Reason from the technician", request.technicianReason ?? "No reason was given")}
      {request.messages?.length ? <Conversation messages={request.messages} /> : null}
      {locked ? block("Before you change a locked cycle", request.auditWarning, "border-[#7F1D1D] bg-[#2A1212] text-[#FCA5A5]") : block("Phone position", request.gpsContext)}
      {open ? (
        <DashboardTextAreaField label={locked ? "Reason for changing a locked cycle (required)" : "Office note (optional)"} rows={3} placeholder="Only the office sees this" value={note} onChange={(event) => setNote(event.target.value)} />
      ) : (
        <>
          {block(request.status === "APPROVED" ? "Note for the technician" : "Reason given to the technician", request.decisionNote)}
          {block("Office note", request.adminNote)}
        </>
      )}
      {open ? null : (
        <p className={muted}>
          {[request.resolvedAt ? `Decided ${formatYardDateTime(request.resolvedAt)}` : null, request.decidedByName ? `by ${personCase(request.decidedByName)}` : null].filter(Boolean).join(" ")}
        </p>
      )}

      {open ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <DashboardToolbarButton disabled={busy} onClick={() => setModal("clarify")}>
              Ask a question
            </DashboardToolbarButton>
            <DashboardToolbarButton disabled={busy} onClick={() => setModal("reject")}>
              Reject
            </DashboardToolbarButton>
          </div>
          {locked ? (
            <button
              type="button"
              disabled={busy || !isAdmin || !note.trim()}
              title={!isAdmin ? "Only an admin can override a locked cycle" : note.trim() ? undefined : "Write down the reason first"}
              onClick={() => setModal("override")}
              className="inline-flex h-8 items-center justify-center rounded-lg bg-[#DC2626] px-4 text-[13px] leading-none text-white disabled:opacity-50"
            >
              Admin override
            </button>
          ) : (
            <DashboardToolbarButton variant="primary" disabled={busy} onClick={() => setModal("approve")}>
              Approve {request.deltaLabel}
            </DashboardToolbarButton>
          )}
        </div>
      ) : null}

      <ClarifyRequestModal
        open={modal === "clarify"}
        request={request}
        busy={busy}
        onClose={() => setModal(null)}
        onConfirm={(question) => void run(() => saveNote().then(() => hrApi.clarifyTimeEditRequest(request.id, question)), "Question sent")}
      />
      <ApproveRequestModal
        open={modal === "approve"}
        request={request}
        busy={busy}
        onClose={() => setModal(null)}
        onConfirm={(text) => void run(() => hrApi.approveTimeEditRequest(request.id, { note: text || undefined, adminNote: note }), "Request approved")}
      />
      <RejectRequestModal
        open={modal === "reject"}
        request={request}
        busy={busy}
        onClose={() => setModal(null)}
        onConfirm={(reason) => void run(() => saveNote().then(() => hrApi.rejectTimeEditRequest(request.id, reason)), "Request rejected")}
      />
      <OverrideConfirmModal
        open={modal === "override"}
        request={request}
        busy={busy}
        onClose={() => setModal(null)}
        // The API records the signed-in admin as the approver.
        onConfirm={() => void run(() => hrApi.adminOverrideTimeEditRequest(request.id, { adminNote: note.trim() }), "Override confirmed")}
      />
      {dialogs}
    </DashboardPanel>
  );
}
