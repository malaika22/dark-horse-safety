"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ApiError } from "@dark-horse-safety/api-client";
import { DashboardToolbarButton, cn } from "@dark-horse-safety/ui";
import { assetUrl } from "@/lib/api";
import {
  operationsApi,
  type AdditionalFormDetail,
} from "@/lib/operations-api";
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
  ApproveAdditionalFormRequestModal,
  DenyAdditionalFormRequestModal,
  MoreInfoAdditionalFormRequestModal,
} from "@/features/operations/form-request-action-modals";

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

function statusTone(status: string) {
  const s = status.toUpperCase();
  if (s === "PENDING") return "border-[0.5px] border-[#E4E4E7] text-[#E4E4E7]";
  if (s === "APPROVED" || s === "FORM_ADDED")
    return "bg-[#1C3A2A] text-[#5ECF8E]";
  if (s === "DENIED") return "border-[0.5px] border-[#B84A4A] text-[#E86A6A]";
  if (s === "NEEDS_INFO") return "bg-[#3A3218] text-[#E8C547]";
  return "border-[0.5px] border-[#27272A] text-[#71717B]";
}

function urgencyTone(urgency: string) {
  const s = urgency.toUpperCase();
  if (s === "HIGH") return "bg-[#3A1C1C] text-[#E86A6A]";
  if (s === "MEDIUM") return "border-[0.5px] border-[#E4E4E7] text-[#E4E4E7]";
  if (s === "LOW") return "bg-[#18181B] text-[#71717B]";
  return "border-[0.5px] border-[#27272A] text-[#71717B]";
}

export function AdditionalFormRequestDetailPage({ id }: { id: string }) {
  const router = useRouter();
  const { user } = useSession();
  // Deciding is for admins and supervisors (the API refuses everyone else).
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [notFound, setNotFound] = React.useState(false);
  const [detail, setDetail] = React.useState<AdditionalFormDetail | null>(null);
  const [codeOpen, setCodeOpen] = React.useState(false);
  const [approveOpen, setApproveOpen] = React.useState(false);
  const [denyOpen, setDenyOpen] = React.useState(false);
  const [moreInfoOpen, setMoreInfoOpen] = React.useState(false);

  useSetHeaderBreadcrumb(
    detail
      ? `Additional Form Requests / ${detail.code}`
      : "Additional Form Requests / Detail",
  );

  const reload = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    setNotFound(false);
    try {
      const res = await operationsApi.getAdditionalFormRequest(id);
      setDetail(res.data);
    } catch (err) {
      const missing = err instanceof ApiError && err.status === 404;
      setNotFound(missing);
      setError(
        missing
          ? "This additional form request doesn't exist."
          : err instanceof Error
            ? err.message
            : "Failed to load",
      );
      setDetail(null);
      if (!missing) toastApiError(err);
    } finally {
      setLoading(false);
    }
  }, [id]);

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
      else if (action === "deny") setDenyOpen(true);
      else setMoreInfoOpen(true);
    },
    [detail, allowed],
  );

  useSetHeaderActions(
    detail && (allowed.approve || allowed.deny || allowed["more-info"]) ? (
      <div className="flex flex-wrap gap-2">
        {allowed.deny ? (
          <DashboardToolbarButton onClick={() => openAction("deny")}>
            Deny
          </DashboardToolbarButton>
        ) : null}
        {allowed["more-info"] ? (
          <DashboardToolbarButton onClick={() => openAction("more-info")}>
            Request More Info
          </DashboardToolbarButton>
        ) : null}
        {allowed.approve ? (
          <DashboardToolbarButton
            variant="primary"
            onClick={() => openAction("approve")}
          >
            Approve & Add Form
          </DashboardToolbarButton>
        ) : null}
      </div>
    ) : null,
    [detail, allowed, openAction],
  );

  React.useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!detail) return;
      if (approveOpen || denyOpen || moreInfoOpen) return;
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
  }, [detail, openAction, approveOpen, denyOpen, moreInfoOpen]);

  function go(dir: -1 | 1) {
    if (!detail?.ids?.length) return;
    const next =
      detail.ids[(detail.index - 1 + dir + detail.ids.length) % detail.ids.length];
    if (next) router.push(`/operations/additional-form-requests/${next}`);
  }

  return (
    <OpsDetailStateGate
      loading={loading}
      error={error}
      onRetry={notFound ? undefined : () => void reload()}
      errorTitle={notFound ? "Not Found" : undefined}
      backHref={notFound ? listBackHref("/operations/additional-form-requests") : undefined}
    >
      {detail ? (
        <div className="space-y-5 bg-[#09090B] p-5">
          <ApproveAdditionalFormRequestModal
            open={approveOpen}
            detail={detail}
            onClose={() => setApproveOpen(false)}
            onDone={() => {
              void reload();
            }}
          />
          <DenyAdditionalFormRequestModal
            open={denyOpen}
            detail={detail}
            onClose={() => setDenyOpen(false)}
            onDone={() => {
              void reload();
            }}
          />
          <MoreInfoAdditionalFormRequestModal
            open={moreInfoOpen}
            detail={detail}
            onClose={() => setMoreInfoOpen(false)}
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
                <span
                  className={cn(
                    "rounded-md px-2.5 py-1 font-sans text-[12px] uppercase",
                    urgencyTone(detail.urgency),
                  )}
                >
                  {detail.workStopped
                    ? `${detail.urgency} - WORK STOPPED`
                    : detail.urgency}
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
                href={listBackHref("/operations/additional-form-requests")}
                className="font-sans text-[12px] uppercase text-[#71717B] hover:text-[#E4E4E7]"
              >
                ← Additional Form Requests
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
                          router.push(
                            `/operations/additional-form-requests/${r.id}`,
                          );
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
                          router.push(
                            `/operations/additional-form-requests/${r.id}`,
                          )
                        }
                        className={cn(
                          "w-full rounded-lg px-3 py-2.5 text-left transition-colors",
                          active ? "bg-[#18181B]" : "hover:bg-[#27272A]",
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
              <Card title="Request Details">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <Field
                    label="Work Order"
                    value={
                      detail.details.workOrderId ? (
                        <Link
                          href={`/operations/work-orders/${detail.details.workOrderId}`}
                          className="underline hover:text-white"
                        >
                          {detail.details.workOrder}
                        </Link>
                      ) : (
                        detail.details.workOrder
                      )
                    }
                  />
                  <Field label="Customer" value={detail.details.customer} />
                  <Field label="Location" value={detail.details.location} />
                  <Field
                    label="Technician"
                    value={detail.details.technician}
                  />
                  <Field
                    label="Form Requested"
                    value={detail.details.formRequested}
                  />
                  <Field
                    label="Urgency"
                    value={
                      <span
                        className={cn(
                          "inline-flex rounded-md px-2 py-0.5",
                          urgencyTone(detail.details.urgency),
                        )}
                      >
                        {detail.details.urgency}
                      </span>
                    }
                  />
                  <Field
                    label="Reviewer"
                    value={detail.reviewer === "UNASSIGNED" ? "—" : detail.reviewer}
                  />
                </div>
              </Card>

              <Card title="Request History">
                {detail.history.length ? (
                  <ul className="space-y-3">
                    {detail.history.map((h, i) => (
                      <li key={i}>
                        <p className="font-sans text-[12px] uppercase text-[#71717B]">
                          {h.when ? formatYardDateTime(h.when) : "—"}
                        </p>
                        <p className="mt-0.5 font-sans text-[13px] uppercase text-[#E4E4E7]">
                          {h.text}
                        </p>
                        {h.url ? (
                          <a
                            href={assetUrl(h.url)}
                            target="_blank"
                            rel="noreferrer"
                            className="mt-1 inline-block font-sans text-[12px] uppercase text-[#A1A1AA] underline hover:text-white"
                          >
                            Open attachment
                          </a>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="font-sans text-[12px] uppercase text-[#71717B]">
                    No history yet
                  </p>
                )}
              </Card>

              <Card title="Reason">
                <p className="font-sans text-[12px] uppercase leading-relaxed text-[#C8C8C8]">
                  {detail.reason}
                </p>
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
