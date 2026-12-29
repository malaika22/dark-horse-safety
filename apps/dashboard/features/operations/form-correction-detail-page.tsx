"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ApiError } from "@dark-horse-safety/api-client";
import { DashboardToolbarButton, cn } from "@dark-horse-safety/ui";
import {
  operationsApi,
  type FormCorrectionAnswer,
  type FormCorrectionDetail,
} from "@/lib/operations-api";
import { assetUrl } from "@/lib/api";
import { toastApiError } from "@/lib/toast";
import { listBackHref } from "@/lib/use-url-search";
import { formatYardDateTime } from "@/lib/yard-time";
import { useSession } from "@/features/app-shell/session-context";
import {
  useSetHeaderActions,
  useSetHeaderBreadcrumb,
} from "@/features/app-shell/header-actions-context";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import {
  ApproveFormCorrectionModal,
  RejectFormCorrectionModal,
  RequestFormCorrectionModal,
} from "@/features/operations/form-correction-action-modals";

function Card({
  title,
  right,
  children,
  className,
}: {
  title: string;
  right?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "rounded-lg border-[0.5px] border-[#18181B] bg-[#18181B] p-4",
        className,
      )}
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">
          {title}
        </h2>
        {right}
      </div>
      {children}
    </section>
  );
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="font-sans text-[12px] uppercase tracking-[0.04em] text-[#71717B]">
        {label}
      </p>
      <p className="mt-1 font-sans text-[13px] uppercase text-[#E4E4E7]">
        {value ?? "—"}
      </p>
    </div>
  );
}

/** A technician's answer as sent (not upper-cased); stored photos and signatures open in a new tab. */
function Answer({ value, empty = "—" }: { value: string | null; empty?: string }) {
  if (value === null) return <>{empty}</>;
  if (!/^(\/uploads\/|https?:\/\/)/.test(value)) return <>{value}</>;
  return (
    <a
      href={assetUrl(value)}
      target="_blank"
      rel="noreferrer"
      className="underline hover:text-white"
    >
      Open file
    </a>
  );
}

const correctedEmpty = (a: FormCorrectionAnswer) =>
  a.changed ? "Cleared" : "Not sent again";

function statusTone(status: string) {
  const s = status.toUpperCase();
  if (s === "OPEN") return "border-[0.5px] border-[#E4E4E7] text-[#E4E4E7]";
  if (s === "RESUBMITTED") return "bg-[#3A1C1C] text-[#E86A6A]";
  if (s === "APPROVED") return "bg-[#1C3A2A] text-[#5ECF8E]";
  if (s === "REJECTED") return "border-[0.5px] border-[#B84A4A] text-[#E86A6A]";
  if (s === "NEEDS_INFO") return "bg-[#3A3218] text-[#E8C547]";
  return "border-[0.5px] border-[#27272A] text-[#71717B]";
}

export function FormCorrectionDetailPage({ id }: { id: string }) {
  const router = useRouter();
  const { user } = useSession();
  // Deciding is for admins and supervisors (the API refuses everyone else).
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [notFound, setNotFound] = React.useState(false);
  const [detail, setDetail] = React.useState<FormCorrectionDetail | null>(null);
  const [reveal, setReveal] = React.useState(false);
  const [codeOpen, setCodeOpen] = React.useState(false);
  const [approveOpen, setApproveOpen] = React.useState(false);
  const [rejectOpen, setRejectOpen] = React.useState(false);
  const [requestOpen, setRequestOpen] = React.useState(false);

  useSetHeaderBreadcrumb(
    detail ? `Form Corrections / ${detail.code}` : "Form Corrections / Detail",
  );

  const reload = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    setNotFound(false);
    try {
      const res = await operationsApi.getFormCorrection(id, reveal);
      setDetail(res.data);
    } catch (err) {
      const missing = err instanceof ApiError && err.status === 404;
      setNotFound(missing);
      setError(
        missing
          ? "This form correction request doesn't exist."
          : err instanceof Error
            ? err.message
            : "Failed to load",
      );
      setDetail(null);
      if (!missing) toastApiError(err);
    } finally {
      setLoading(false);
    }
  }, [id, reveal]);

  React.useEffect(() => {
    void reload();
  }, [reload]);

  const allowed = React.useMemo(
    () => ({
      approve: canManage && Boolean(detail?.allowedActions.approve),
      deny: canManage && Boolean(detail?.allowedActions.deny),
      "more-info": canManage && Boolean(detail?.allowedActions.moreInfo),
    }),
    [canManage, detail],
  );

  const openAction = React.useCallback(
    (action: "approve" | "deny" | "more-info") => {
      if (!detail || !allowed[action]) return;
      if (action === "approve") setApproveOpen(true);
      else if (action === "deny") setRejectOpen(true);
      else setRequestOpen(true);
    },
    [detail, allowed],
  );

  useSetHeaderActions(
    detail && (allowed.approve || allowed.deny || allowed["more-info"]) ? (
      <div className="flex flex-wrap gap-2">
        {allowed.deny ? (
          <DashboardToolbarButton onClick={() => openAction("deny")}>
            Reject
          </DashboardToolbarButton>
        ) : null}
        {allowed["more-info"] ? (
          <DashboardToolbarButton onClick={() => openAction("more-info")}>
            Request Correction
          </DashboardToolbarButton>
        ) : null}
        {allowed.approve ? (
          <DashboardToolbarButton
            variant="primary"
            onClick={() => openAction("approve")}
          >
            Approve Correction
          </DashboardToolbarButton>
        ) : null}
      </div>
    ) : null,
    [detail, allowed, openAction],
  );

  React.useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!detail) return;
      if (approveOpen || rejectOpen || requestOpen) return;
      // Cmd+A / Ctrl+D etc. are browser shortcuts, not ours.
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const key = e.key.toLowerCase();
      if (key === "a") openAction("approve");
      if (key === "d") openAction("deny");
      if (key === "i") openAction("more-info");
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [detail, openAction, approveOpen, rejectOpen, requestOpen]);

  function go(dir: -1 | 1) {
    if (!detail?.ids?.length) return;
    const next =
      detail.ids[(detail.index - 1 + dir + detail.ids.length) % detail.ids.length];
    if (next) router.push(`/operations/form-corrections/${next}`);
  }

  return (
    <OpsDetailStateGate
      loading={loading}
      error={error}
      onRetry={notFound ? undefined : () => void reload()}
      errorTitle={notFound ? "Not Found" : undefined}
      backHref={notFound ? listBackHref("/operations/form-corrections") : undefined}
    >
      {detail ? (
        <div className="space-y-5 bg-[#09090B] p-5">
          <ApproveFormCorrectionModal
            open={approveOpen}
            detail={detail}
            onClose={() => setApproveOpen(false)}
            onDone={() => {
              void reload();
            }}
          />
          <RejectFormCorrectionModal
            open={rejectOpen}
            detail={detail}
            onClose={() => setRejectOpen(false)}
            onDone={() => {
              void reload();
            }}
          />
          <RequestFormCorrectionModal
            open={requestOpen}
            detail={detail}
            onClose={() => setRequestOpen(false)}
            onDone={() => {
              void reload();
            }}
          />
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-sans text-[22px] font-[590] uppercase text-[#E4E4E7]">
                  {detail.title}
                </h1>
                <span
                  className={cn(
                    "rounded-md px-2.5 py-1 font-sans text-[12px] uppercase",
                    statusTone(detail.status),
                  )}
                >
                  {detail.statusLabel}
                </span>
              </div>
              <p className="mt-2 font-sans text-[13px] uppercase text-[#71717B]">
                {detail.metaLabel}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <Link
                href={listBackHref("/operations/form-corrections")}
                className="font-sans text-[12px] uppercase text-[#71717B] hover:text-[#E4E4E7]"
              >
                ← Form Corrections
              </Link>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setCodeOpen((v) => !v)}
                  className="rounded-lg border-[0.5px] border-[#27272A] px-3 py-1.5 font-sans text-[12px] uppercase text-[#E4E4E7]"
                >
                  {detail.code} ⌄
                </button>
                {codeOpen ? (
                  <div className="absolute left-0 z-20 mt-1 max-h-56 min-w-[200px] overflow-y-auto rounded-lg border-[0.5px] border-[#18181B] bg-[#18181B] py-1 shadow-lg">
                    {detail.requests.map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => {
                          setCodeOpen(false);
                          router.push(`/operations/form-corrections/${r.id}`);
                        }}
                        className={cn(
                          "block w-full px-3 py-2 text-left font-sans text-[12px] uppercase hover:bg-[#18181B]",
                          r.id === detail.id
                            ? "text-[#E4E4E7]"
                            : "text-[#71717B]",
                        )}
                      >
                        {r.code}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
            <div className="flex items-center gap-2 font-sans text-[12px] uppercase text-[#71717B]">
              <button type="button" onClick={() => go(-1)}>
                &lt;
              </button>
              <span>
                {detail.index} Of {detail.total}
              </span>
              <button type="button" onClick={() => go(1)}>
                &gt;
              </button>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
            <Card title="Requests">
              <ul className="space-y-1">
                {detail.requests.map((r) => {
                  const active = r.id === detail.id;
                  return (
                    <li key={r.id}>
                      <button
                        type="button"
                        onClick={() =>
                          router.push(`/operations/form-corrections/${r.id}`)
                        }
                        className={cn(
                          "w-full rounded-lg px-3 py-2.5 text-left transition-colors",
                          active
                            ? "bg-[#18181B]"
                            : "hover:bg-[#27272A]",
                        )}
                      >
                        <p className="font-sans text-[12px] uppercase text-[#E4E4E7]">
                          {r.label}
                        </p>
                        <p className="mt-0.5 font-sans text-[12px] uppercase text-[#71717B]">
                          {r.pendingLabel}
                        </p>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </Card>

            <div className="space-y-4">
              <Card
                title="Original Form"
                right={
                  <span className="font-sans text-[12px] uppercase text-[#E8A05C]">
                    {detail.original.lockedLabel}
                  </span>
                }
              >
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <Field label="Form" value={detail.original.form} />
                  <Field
                    label="Work Order"
                    value={
                      detail.workOrderId && detail.workOrderCode ? (
                        <Link
                          href={`/operations/work-orders/${detail.workOrderId}`}
                          className="underline hover:text-white"
                        >
                          {detail.workOrderCode}
                        </Link>
                      ) : (
                        detail.workOrderCode || "—"
                      )
                    }
                  />
                  <Field
                    label="Submitted By"
                    value={detail.original.submittedBy}
                  />
                  <Field label="Submitted" value={detail.original.submitted} />
                </div>
                <p className="mt-4 font-sans text-[12px] uppercase leading-relaxed text-[#C8C8C8]">
                  Issue Flagged: {detail.issueFlagged}
                </p>
              </Card>

              <Card title="Correction Requested">
                <Field
                  label="Requested By"
                  value={detail.correction.requestedBy}
                />
                <p className="mt-3 font-sans text-[12px] uppercase leading-relaxed text-[#C8C8C8]">
                  {detail.correction.instruction}
                </p>
              </Card>

              <Card title="Resubmission">
                {detail.resubmission ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field
                      label="Version"
                      value={detail.resubmission.version}
                    />
                    <Field
                      label="Resubmitted By"
                      value={detail.resubmission.resubmittedBy}
                    />
                    <Field
                      label="Submitted"
                      value={detail.resubmission.submitted}
                    />
                    <Field label="Status" value={detail.resubmission.status} />
                  </div>
                ) : (
                  <p className="font-sans text-[12px] uppercase text-[#71717B]">
                    No Resubmission Yet
                  </p>
                )}
              </Card>

              <Card
                title="Answers"
                right={
                  <span className="font-sans text-[12px] uppercase text-[#E8A05C]">
                    {detail.original.lockedLabel}
                  </span>
                }
              >
                {detail.canReveal ? (
                  <div className="mb-3">
                    <DashboardToolbarButton onClick={() => setReveal((r) => !r)}>
                      {reveal ? "Hide Phones" : "Reveal Phones"}
                    </DashboardToolbarButton>
                  </div>
                ) : null}
                {detail.answers.length ? (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[480px] text-left font-sans text-[13px]">
                      <thead>
                        <tr>
                          {["Question", "Original Answer", "Corrected Answer"].map(
                            (h) => (
                              <th
                                key={h}
                                scope="col"
                                className="pb-2 pr-4 text-[12px] font-normal uppercase text-[#71717B]"
                              >
                                {h}
                              </th>
                            ),
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {detail.answers.map((a) => (
                          <tr
                            key={a.key}
                            className="border-t-[0.5px] border-[#27272A] align-top"
                          >
                            <td className="py-2.5 pr-4 uppercase text-[#A1A1AA]">
                              {a.question}
                            </td>
                            <td className="whitespace-pre-wrap break-words py-2.5 pr-4 text-[#C8C8C8]">
                              <Answer value={a.original} />
                            </td>
                            <td
                              className={cn(
                                "whitespace-pre-wrap break-words py-2.5",
                                a.changed
                                  ? "font-[590] text-[#E8C547]"
                                  : "text-[#71717B]",
                              )}
                            >
                              <Answer
                                value={a.corrected}
                                empty={
                                  detail.resubmission ? correctedEmpty(a) : "—"
                                }
                              />
                              {a.changed ? (
                                <span className="ml-2 text-[12px] font-normal uppercase">
                                  (Changed)
                                </span>
                              ) : null}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="font-sans text-[12px] uppercase text-[#71717B]">
                    No answers on file
                  </p>
                )}
              </Card>

              {detail.decision.reviewedBy ? (
                <Card title="Decision">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Status" value={detail.statusLabel} />
                    <Field label="By" value={detail.decision.reviewedBy} />
                  </div>
                  {detail.decision.rejectReason ? (
                    <p className="mt-3 font-sans text-[12px] uppercase leading-relaxed text-[#C8C8C8]">
                      Reason: {detail.decision.rejectReason}
                    </p>
                  ) : null}
                </Card>
              ) : null}

              <Card title="History">
                <ul className="space-y-3">
                  {detail.history.map((h, i) => (
                    <li key={i}>
                      <p className="font-sans text-[12px] uppercase text-[#71717B]">
                        {h.when ? formatYardDateTime(h.when) : "—"}
                      </p>
                      <p className="mt-0.5 font-sans text-[13px] uppercase text-[#E4E4E7]">
                        {h.label}
                        {h.version ? ` (${h.version})` : ""} - {h.by || "—"}
                      </p>
                      {h.note ? (
                        <p className="mt-0.5 font-sans text-[12px] text-[#C8C8C8]">
                          {h.note}
                        </p>
                      ) : null}
                      {h.answers ? (
                        <ul className="mt-1 space-y-0.5 font-sans text-[12px] text-[#A1A1AA]">
                          {h.answers
                            .filter((a) => a.changed || a.original === null)
                            .map((a) => (
                              <li key={a.key}>
                                {a.question}: <Answer value={a.original} /> →{" "}
                                <Answer value={a.corrected} empty={correctedEmpty(a)} />
                              </li>
                            ))}
                        </ul>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </Card>

              <Card title="Rule">
                <p className="font-sans text-[12px] uppercase leading-relaxed text-[#C8C8C8]">
                  {detail.rule}
                </p>
              </Card>
            </div>
          </div>
        </div>
      ) : null}
    </OpsDetailStateGate>
  );
}
