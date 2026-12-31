"use client";

import * as React from "react";
import {
  DashboardModal,
  DashboardToolbarButton,
  cn,
} from "@dark-horse-safety/ui";
import {
  hrApi,
  type HrTimeOffRequest,
  type HrTimeOffReview,
} from "@/lib/hr-api";
import { toastApiError } from "@/lib/toast";
import { BrandLoader } from "@/features/loading/brand-loader";
import { formatYardDate, formatYardDateTime } from "@/lib/yard-time";

/** A "YYYY-MM-DD" day as "Jun 6, 2024" ("—" when empty). */
export function formatDay(ymd?: string | null) {
  return formatYardDate(ymd ? `${ymd.slice(0, 10)}T00:00:00.000Z` : null);
}

/** An old client form without an approval on it is history: it reads as that, never as pending. */
export function timeOffStatusLabel(status: string) {
  return status === "NO_APPROVAL_RECORDED" ? "No approval recorded" : status;
}

/** What the client's form says about its approval, in words. */
const FORM_APPROVAL: Record<string, string> = {
  NO_APPROVAL_FIELD: "the form had no approval field",
  NOT_SIGNED: "the form was not signed",
  APPROVER_SIGNED: "signed on the form",
};

function requestedAmount(hours: number, days: number) {
  return hours > 0 ? `${hours.toFixed(1)}h` : `${days} day${days === 1 ? "" : "s"}`;
}

function Fact({ label, value }: { label: string; value?: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="font-sans text-[12px] uppercase text-[#71717B]">{label}</p>
      <p className="mt-1 break-words font-sans text-[13px] font-normal text-[#E4E4E7]">
        {value === null || value === undefined || value === "" ? "—" : value}
      </p>
    </div>
  );
}

/** What the request (or the client's form) says: shown on every request, pending or not. */
export function TimeOffRequestFacts({ req }: { req: HrTimeOffRequest }) {
  const files = (req.attachments ?? []).filter((a) => a.url || a.name);
  // Leave type, notes and reason come back for admins and supervisors only.
  const full = req.type !== undefined;
  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
      <Fact label="Employee" value={`${req.employee.name} (${req.employee.code})`} />
      {full ? <Fact label="Type" value={req.formType && req.formType !== req.type ? `${req.type} (form: ${req.formType})` : req.type} /> : null}
      <Fact label="Status" value={`${timeOffStatusLabel(req.status)}${req.formStatus && req.imported ? ` (${FORM_APPROVAL[req.formStatus] ?? req.formStatus})` : ""}`} />
      <Fact label="From" value={formatDay(req.startDate)} />
      <Fact label="To" value={formatDay(req.endDate)} />
      <Fact label="Return Date" value={req.returnDate ? formatDay(req.returnDate) : null} />
      <Fact label="Days" value={req.dayCount} />
      <Fact label="Requested" value={formatDay(req.requestedAt)} />
      <Fact label="Submission No." value={req.submissionNumber} />
      <Fact
        label="All Day / Part Day"
        value={
          req.durationMode === "PARTIAL"
            ? `Part day${req.partialHours ? ` · ${Number(req.partialHours).toFixed(1)}h` : ""}`
            : "All day"
        }
      />
      {/* Some all-day forms still carry part-day notes, so they show whatever the mode. */}
      {full ? <Fact label="Part-Day Notes" value={req.partDayDetail} /> : null}
      <Fact label="Coverage" value={req.coveragePersonName || (req.coverage === "NEEDED" ? "Needed" : null)} />
      <Fact label="Form Flags" value={req.formFlags.length ? req.formFlags.join(", ").replace(/_/g, " ") : null} />
      {full ? (
        <div className="col-span-2 sm:col-span-3">
          <Fact label="Comments / Reason" value={req.reason} />
        </div>
      ) : null}
      {req.decidedAt || req.decisionNote ? (
        <div className="col-span-2 sm:col-span-3">
          <Fact
            label="Decision"
            value={`${req.status}${req.decidedAt ? ` · ${formatYardDateTime(req.decidedAt)}` : ""}${req.decisionNote ? ` · ${req.decisionNote}` : ""}`}
          />
        </div>
      ) : null}
      {files.length ? (
        <div className="col-span-2 sm:col-span-3">
          <Fact
            label="Attachments"
            value={files.map((a, i) =>
              a.url ? (
                <a key={i} href={a.url} target="_blank" rel="noreferrer" className="mr-3 text-[#6B9EFF] underline">
                  {a.name || a.kind || "File"}
                </a>
              ) : (
                <span key={i} className="mr-3">
                  {a.name} (file not stored)
                </span>
              ),
            )}
          />
        </div>
      ) : null}
    </div>
  );
}

/** Read-only view of any request; pending ones can go on to approve or deny. */
export function TimeOffDetailModal({
  open,
  requestId,
  canDecide,
  onClose,
  onReview,
}: {
  open: boolean;
  requestId: string | null;
  canDecide: boolean;
  onClose: () => void;
  onReview: (id: string) => void;
}) {
  const [req, setReq] = React.useState<HrTimeOffRequest | null>(null);

  React.useEffect(() => {
    if (!open || !requestId) return;
    let cancelled = false;
    setReq(null);
    void (async () => {
      try {
        const res = await hrApi.getTimeOff(requestId);
        if (!cancelled) setReq(res.data);
      } catch (err) {
        if (!cancelled) {
          toastApiError(err);
          onClose();
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, requestId, onClose]);

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Time Off Request"
      widthClassName="max-w-xl"
      footer={
        <>
          <DashboardToolbarButton onClick={onClose}>Close</DashboardToolbarButton>
          {req && req.status === "PENDING" && canDecide ? (
            <DashboardToolbarButton variant="primary" onClick={() => onReview(req.id)}>
              Review
            </DashboardToolbarButton>
          ) : null}
        </>
      }
    >
      {req ? (
        <div className="space-y-4">
          {req.status === "NO_APPROVAL_RECORDED" ? (
            <p className="font-sans text-[13px] text-[#A1A1AA]">
              This request comes from your old forms, so there is nothing to approve or deny.
            </p>
          ) : null}
          <TimeOffRequestFacts req={req} />
        </div>
      ) : (
        <div className="flex justify-center py-8">
          <BrandLoader />
        </div>
      )}
    </DashboardModal>
  );
}

function WarningIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M12 3l10 18H2L12 3z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path
        d="M12 10v4M12 17.5h.01"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function DenyTimeOffModal({
  open,
  requestId,
  busy,
  onClose,
  onConfirm,
}: {
  open: boolean;
  requestId: string | null;
  busy?: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [loading, setLoading] = React.useState(false);
  const [review, setReview] = React.useState<HrTimeOffReview | null>(null);
  const [reason, setReason] = React.useState("");

  React.useEffect(() => {
    if (!open || !requestId) return;
    let cancelled = false;
    setLoading(true);
    setReason("");
    setReview(null);
    void (async () => {
      try {
        const res = await hrApi.reviewTimeOff(requestId);
        if (!cancelled) setReview(res.data);
      } catch (err) {
        if (!cancelled) {
          toastApiError(err);
          onClose();
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, requestId, onClose]);

  const req = review?.request;

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Deny Time Off Request"
      widthClassName="max-w-xl"
      footer={
        <>
          <DashboardToolbarButton disabled={busy || loading} onClick={onClose}>
            Cancel
          </DashboardToolbarButton>
          <button
            type="button"
            disabled={busy || loading || !reason.trim()}
            onClick={() => onConfirm(reason.trim())}
            className="inline-flex h-9 items-center justify-center rounded-lg bg-[#DC2626] px-4 font-sans text-[12px] font-[590] uppercase text-white transition-opacity disabled:opacity-50"
          >
            Deny Request
          </button>
        </>
      }
    >
      {loading || !req ? (
        <div className="flex justify-center py-8">
          <BrandLoader />
        </div>
      ) : (
        <div className="space-y-5">
          <p className="font-sans text-[12px] uppercase text-[#71717B]">
            {review?.summary}
          </p>

          <div className="grid grid-cols-3 gap-4">
            <div>
              <p className="font-sans text-[12px] uppercase text-[#71717B]">
                Requested
              </p>
              <p className="mt-1 font-sans text-[16px] font-normal uppercase text-[#E4E4E7]">
                {requestedAmount(Number(req.hoursRequested), req.dayCount)}
              </p>
            </div>
            <div>
              <p className="font-sans text-[12px] uppercase text-[#71717B]">
                Current Balance
              </p>
              <p className="mt-1 font-sans text-[16px] font-normal uppercase text-[#E4E4E7]">
                {review?.balance.current == null ? "—" : `${Number(review.balance.current).toFixed(1)}h`}
              </p>
            </div>
            <div>
              <p className="font-sans text-[12px] uppercase text-[#71717B]">
                Coverage
              </p>
              <p className="mt-1 font-sans text-[16px] font-normal uppercase text-[#E4E4E7]">
                {req.coverage === "COVERED" ? "Covered" : req.coverage === "NEEDED" ? "Needed" : "—"}
              </p>
            </div>
          </div>

          <div>
            <p className="mb-1.5 font-sans text-[12px] uppercase text-[#71717B]">
              Reason for Denial (Required)
            </p>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={4}
              placeholder="EXPLAIN WHY THIS TIME OFF REQUEST IS BEING DENIED..."
              className="w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2.5 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none placeholder:text-[#6B6B6B]"
            />
          </div>
        </div>
      )}
    </DashboardModal>
  );
}

export function ApproveTimeOffModal({
  open,
  requestId,
  busy,
  onClose,
  onConfirm,
  onDeny,
}: {
  open: boolean;
  requestId: string | null;
  busy?: boolean;
  onClose: () => void;
  onConfirm: (adminNote: string) => void;
  onDeny?: () => void;
}) {
  const [loading, setLoading] = React.useState(false);
  const [review, setReview] = React.useState<HrTimeOffReview | null>(null);
  const [note, setNote] = React.useState("");

  React.useEffect(() => {
    if (!open || !requestId) return;
    let cancelled = false;
    setLoading(true);
    setNote("");
    setReview(null);
    void (async () => {
      try {
        const res = await hrApi.reviewTimeOff(requestId);
        if (!cancelled) setReview(res.data);
      } catch (err) {
        if (!cancelled) {
          toastApiError(err);
          onClose();
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, requestId, onClose]);

  const conflicts = review?.conflictCount ?? 0;
  const approveLabel =
    conflicts > 0 ? "Approve Anyway" : "Approve Request";

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Approve Time Off Request"
      widthClassName="max-w-xl"
      footer={
        <>
          <DashboardToolbarButton disabled={busy || loading} onClick={onClose}>
            Cancel
          </DashboardToolbarButton>
          {onDeny ? (
            <DashboardToolbarButton
              disabled={busy || loading}
              onClick={onDeny}
            >
              Deny
            </DashboardToolbarButton>
          ) : null}
          <DashboardToolbarButton
            variant="primary"
            disabled={busy || loading || !review}
            onClick={() => onConfirm(note.trim())}
          >
            {approveLabel}
          </DashboardToolbarButton>
        </>
      }
    >
      {loading || !review ? (
        <div className="flex justify-center py-8">
          <BrandLoader />
        </div>
      ) : (
        <div className="space-y-5">
          <p className="font-sans text-[12px] uppercase text-[#71717B]">
            {review.summary}
          </p>

          <TimeOffRequestFacts req={review.request} />

          {conflicts > 0 ? (
            <div className="flex items-start gap-2 rounded-lg border-[0.5px] border-[#7F1D1D] bg-[#2A1212] px-3 py-3 text-[#F87171]">
              <span className="mt-0.5 shrink-0">
                <WarningIcon />
              </span>
              <p className="font-sans text-[12px] font-normal uppercase">
                {conflicts} conflict{conflicts === 1 ? "" : "s"} found — review
                before approving
              </p>
            </div>
          ) : null}

          <div>
            <p className="mb-2 font-sans text-[12px] uppercase text-[#71717B]">
              Coverage Check
            </p>
            {review.coverageChecks.length === 0 ? (
              <div className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-3">
                <p className="font-sans text-[12px] uppercase text-[#34D399]">
                  No coverage conflicts detected
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {review.coverageChecks.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-start justify-between gap-3 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-3"
                  >
                    <div className="min-w-0">
                      <p className="font-sans text-[12px] uppercase text-[#71717B]">
                        {c.label}
                      </p>
                      <p className="mt-1 font-sans text-[12px] uppercase leading-snug text-[#E4E4E7]">
                        {c.detail}
                      </p>
                    </div>
                    <span
                      className={cn(
                        "shrink-0 rounded-full border-[0.5px] px-2 py-0.5 font-sans text-[12px] font-normal uppercase",
                        c.tone === "danger"
                          ? "border-[#7F1D1D] text-[#F87171]"
                          : "border-[#854D0E] text-[#FBBF24]",
                      )}
                    >
                      {c.kind}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <p className="mb-2 font-sans text-[12px] uppercase text-[#71717B]">
              Balance Validation
            </p>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-3">
              <div className="grid min-w-0 flex-1 grid-cols-3 gap-3">
                <div>
                  <p className="font-sans text-[12px] uppercase text-[#71717B]">
                    Current Balance
                  </p>
                  <p className="mt-1 font-sans text-[14px] font-normal uppercase text-[#E4E4E7]">
                    {review.balance.current == null ? "—" : `${Number(review.balance.current).toFixed(1)}h`}
                  </p>
                </div>
                <div>
                  <p className="font-sans text-[12px] uppercase text-[#71717B]">
                    Requested
                  </p>
                  <p className="mt-1 font-sans text-[14px] font-normal uppercase text-[#E4E4E7]">
                    {requestedAmount(Number(review.balance.requested), review.balance.requestedDays)}
                  </p>
                </div>
                <div>
                  <p className="font-sans text-[12px] uppercase text-[#71717B]">
                    Balance After
                  </p>
                  <p className="mt-1 font-sans text-[14px] font-normal uppercase text-[#E4E4E7]">
                    {review.balance.after == null ? "—" : `${Number(review.balance.after).toFixed(1)}h`}
                  </p>
                </div>
              </div>
              <span
                className={cn(
                  "rounded-full border-[0.5px] px-2.5 py-1 font-sans text-[12px] font-normal uppercase",
                  review.balance.status === "SUFFICIENT"
                    ? "border-[#065F46] text-[#34D399]"
                    : review.balance.status === "INSUFFICIENT"
                      ? "border-[#7F1D1D] text-[#F87171]"
                      : "border-[#3F3F46] text-[#A1A1AA]",
                )}
              >
                {review.balance.status.replace("_", " ")}
              </span>
              {review.balance.note ? (
                <p className="w-full font-sans text-[12px] uppercase text-[#71717B]">
                  Not checked: {review.balance.note}
                </p>
              ) : null}
            </div>
          </div>

          <div>
            <p className="mb-1.5 font-sans text-[12px] uppercase text-[#71717B]">
              Note to the Employee (Optional)
            </p>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              placeholder="E.G. COORDINATED BACKUP COVERAGE WITH SUPERVISOR..."
              className="w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2.5 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none placeholder:text-[#6B6B6B]"
            />
          </div>
        </div>
      )}
    </DashboardModal>
  );
}
