"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  DashboardBadge,
  DashboardMenuPopover,
  DashboardStatCell,
  DashboardStatGrid,
  DashboardStatRow,
  DashboardToolbarButton,
  cn,
} from "@dark-horse-safety/ui";
import {
  hrApi,
  type HrEmployeeDetail,
  type HrEmployeeExpense,
  type HrEmployeeSseForm,
  type HrPayCheck,
  type HrRestrictedFields,
} from "@/lib/hr-api";
import { ApiError } from "@dark-horse-safety/api-client";
import { toastApiError, toastSuccess } from "@/lib/toast";
import {
  useSetHeaderActions,
  useSetHeaderBreadcrumb,
} from "@/features/app-shell/header-actions-context";
import { CrmDetailStateGate } from "@/features/crm/crm-states";
import { useCrmDialogs } from "@/features/crm/use-crm-dialogs";
import { useSession } from "@/features/app-shell/session-context";
import {
  OffboardingChecklistModal,
  TerminationConfirmModal,
} from "@/features/hr/employee-offboarding-modals";
import { EmployeeAccess } from "@/features/hr/employee-access";
import { employeeListParams } from "@/features/hr/employees-page";
import { listBackHref } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";

/** Date-only values ("2026-10-09") are yard days: "Oct 9, 2026", or "—". */
function dayLabel(ymd?: string | null) {
  return ymd && /^\d{4}-\d{2}-\d{2}/.test(ymd) ? formatYardDate(`${ymd.slice(0, 10)}T00:00:00.000Z`) : ymd || "—";
}

/** The list the user came from (its filters and sort), for Previous / Next: up to 200 rows. */
export function neighborListParams() {
  const back = listBackHref("/hr/employees");
  const search = back.includes("?") ? back.slice(back.indexOf("?")) : "";
  return { ...employeeListParams(search), page: 1, pageSize: 200 };
}

function LightningIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M13 2L4 14h7l-1 8 10-14h-7l1-6z" fill="currentColor" />
    </svg>
  );
}

function PersonIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="8" r="3.25" stroke="currentColor" strokeWidth="1.75" />
      <path
        d="M5.5 19.25c1.6-3.1 3.9-4.5 6.5-4.5s4.9 1.4 6.5 4.5"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ChevronDownIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M6 9l6 6 6-6"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SectionPanel({
  icon,
  title,
  meta,
  children,
  className,
}: {
  icon?: React.ReactNode;
  title: string;
  meta?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "overflow-hidden rounded-lg bg-panel",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-3 px-4 pb-1 pt-3.5 sm:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          {icon ? (
            <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] bg-[#18181B] text-[#E4E4E7]">
              {icon}
            </span>
          ) : null}
          <span className="font-sans text-[12px] font-normal uppercase text-[#E4E4E7]">
            {title}
          </span>
        </div>
        {meta ? (
          <span className="shrink-0 font-sans text-[12px] uppercase tracking-[-0.01em] text-[#71717B]">
            {meta}
          </span>
        ) : null}
      </div>
      <div className="px-4 pb-4 pt-2 sm:px-5">{children}</div>
    </div>
  );
}

function Field({
  label,
  value,
  type = "text",
  className,
}: {
  label: string;
  value: string;
  type?: string;
  className?: string;
}) {
  return (
    <label className={cn("block min-w-0", className)}>
      <span className="mb-1.5 block font-sans text-[12px] uppercase tracking-[-0.01em] text-[#71717B]">
        {label}
      </span>
      <input
        type={type}
        value={value}
        readOnly
        className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none"
      />
    </label>
  );
}

/** Encrypted fields from the client's restricted supplement: masked by default, revealed for admins only. */
function RestrictedPanel({ employeeId }: { employeeId: string }) {
  const [state, setState] = React.useState<HrRestrictedFields | null>(null);
  const [busy, setBusy] = React.useState(false);
  // Draft values while an admin edits; null when not editing.
  const [draft, setDraft] = React.useState<Record<string, string> | null>(null);

  const load = React.useCallback(
    async (reveal: boolean) => {
      setBusy(true);
      try {
        setState((await hrApi.employeeRestricted(employeeId, reveal)).data);
      } catch (err) {
        toastApiError(err);
      } finally {
        setBusy(false);
      }
    },
    [employeeId],
  );

  React.useEffect(() => {
    void load(false);
  }, [load]);

  const editable = state?.fields.filter((field) => field.key) ?? [];
  // Masked or empty values start blank; an untouched field is not sent.
  const startValue = (field: HrRestrictedFields["fields"][number]) =>
    field.masked || field.value === "—" ? "" : field.value;

  const save = async () => {
    if (!draft) return;
    const changes: Record<string, string> = {};
    for (const field of editable)
      if (draft[field.key!] !== startValue(field)) changes[field.key!] = draft[field.key!].trim();
    if (!Object.keys(changes).length) return setDraft(null);
    setBusy(true);
    try {
      setState((await hrApi.updateEmployeeRestricted(employeeId, changes)).data);
      setDraft(null);
      toastSuccess("Restricted fields saved.");
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  };

  const action = !state?.canReveal || !state.available ? null : draft ? (
    <div className="flex gap-2">
      <DashboardToolbarButton disabled={busy} onClick={() => setDraft(null)}>
        Cancel
      </DashboardToolbarButton>
      <DashboardToolbarButton disabled={busy} onClick={() => void save()}>
        Save
      </DashboardToolbarButton>
    </div>
  ) : (
    <div className="flex gap-2">
      {state.revealed && editable.length ? (
        <DashboardToolbarButton
          disabled={busy}
          onClick={() => setDraft(Object.fromEntries(editable.map((field) => [field.key!, startValue(field)])))}
        >
          Edit
        </DashboardToolbarButton>
      ) : null}
      <DashboardToolbarButton disabled={busy} onClick={() => void load(!state.revealed)}>
        {state.revealed ? "Hide" : "Reveal"}
      </DashboardToolbarButton>
    </div>
  );

  return (
    <SectionPanel icon={<LightningIcon />} title="Restricted (Encrypted)" meta={state?.revealed ? "REVEALED" : "MASKED"}>
      {!state ? (
        <EmptyBlock label="Loading restricted fields." />
      ) : !state.available ? (
        <EmptyBlock label={state.reason || "Restricted fields are not available."} />
      ) : (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            {state.fields.map((field) => {
              const label = field.key && state.edited.includes(field.key) ? `${field.label} (Edited)` : field.label;
              return draft && field.key ? (
                <label key={field.label} className="block min-w-0">
                  <span className="mb-1.5 block font-sans text-[12px] uppercase tracking-[-0.01em] text-[#71717B]">
                    {label}
                  </span>
                  <input
                    value={draft[field.key] ?? ""}
                    placeholder={field.key === "ssn_last4" ? "Last 4 digits" : "Empty = delivered value"}
                    maxLength={field.key === "ssn_last4" ? 4 : 200}
                    onChange={(e) => setDraft({ ...draft, [field.key!]: e.target.value })}
                    className="h-10 w-full rounded-lg border-[0.5px] border-[#3F3F46] bg-[#18181B] px-3 font-sans text-[12px] text-[#E4E4E7] outline-none focus:border-[#71717B]"
                  />
                </label>
              ) : (
                <Field key={field.label} label={label} value={field.value} />
              );
            })}
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="font-sans text-[12px] uppercase text-[#71717B]">
              {state.reason || (state.canReveal ? "Admins can reveal full values." : "Only admins can reveal full values.")}
            </span>
            {action}
          </div>
        </div>
      )}
    </SectionPanel>
  );
}

function SelectField({
  label,
  value,
  options,
  className,
}: {
  label: string;
  value: string;
  options: string[];
  className?: string;
}) {
  return (
    <label className={cn("block min-w-0", className)}>
      <span className="mb-1.5 block font-sans text-[12px] uppercase tracking-[-0.01em] text-[#71717B]">
        {label}
      </span>
      <div className="relative">
        <select
          value={value}
          disabled
          className="h-10 w-full appearance-none rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 pr-8 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none disabled:opacity-100"
        >
          {options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
        <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-[#71717B]">
          <ChevronDownIcon />
        </span>
      </div>
    </label>
  );
}

function Toggle({ checked }: { checked: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled
      className={cn(
        "relative h-6 w-11 rounded-full transition-colors disabled:opacity-100",
        checked ? "bg-[#22C55E]" : "bg-[#27272A]",
      )}
    >
      <span
        className={cn(
          "absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white transition-transform",
          checked && "translate-x-5",
        )}
      />
    </button>
  );
}

function statusBadgeVariant(status: string) {
  const s = status.toUpperCase();
  if (s === "ACTIVE") return "success" as const;
  if (s === "NEED_REVIEW") return "warning" as const;
  return "offline" as const;
}

function StatusPill({ status }: { status: string }) {
  const s = status.toUpperCase().replaceAll("_", " ");
  const tone =
    s.includes("APPROVED") || s === "SUBMITTED"
      ? "bg-[#203B2C] text-[#ACEBCE]"
      : s.includes("DUE")
        ? "bg-[#C9A227] text-[#111111]"
        : s.includes("CHECKED OUT") || s.includes("PENDING")
          ? "bg-[#352E1B] text-[#CAC897]"
          : s.includes("MISSING") || s.includes("OPEN") || s.includes("REJECT")
            ? "bg-[#3A1515] text-[#FF6B6B]"
            : "bg-[#18181B] text-[#71717B]";
  return (
    <span
      className={cn(
        "inline-flex shrink-0 rounded-full px-2.5 py-1 font-sans text-[12px] font-normal uppercase tracking-[-0.01em]",
        tone,
      )}
    >
      {s}
    </span>
  );
}

function EmptyBlock({ label }: { label: string }) {
  return (
    <p className="py-5 text-center font-sans text-[12px] uppercase text-[#71717B]">
      {label}
    </p>
  );
}


function relativeWhen(when: string) {
  const raw = when.trim();
  if (/ago|today|yesterday/i.test(raw)) return raw.toUpperCase();
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw.toUpperCase();
  const diffMs = Date.now() - d.getTime();
  const days = Math.floor(diffMs / 86400000);
  if (days < 1) return "TODAY";
  if (days < 7) return `${days}D AGO`;
  const weeks = Math.floor(days / 7);
  if (weeks < 5) return `${weeks}W AGO`;
  const months = Math.floor(days / 30);
  return `${Math.max(1, months)}MO AGO`;
}

const EMPTY_LEAVE = {
  pto: { balance: 0, annual: 0, used: 0, scheduled: 0 },
  sick: { balance: 0, annual: 0, used: 0 },
  holiday: { balance: 0, observed: 0, taken: 0 },
};

const EMPTY_CYCLE = { rt: 0, ot: 0, pto: 0, total: 0 };

export function EmployeeDetailPage({ employeeId }: { employeeId: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { askPrompt, dialogs } = useCrmDialogs();
  const { user } = useSession();
  // Employee writes (edit, notes, offboarding, password reset) are admins and supervisors only; the API refuses others.
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [detail, setDetail] = React.useState<HrEmployeeDetail | null>(null);
  const [payChecks, setPayChecks] = React.useState<HrPayCheck[]>([]);
  const [sseForms, setSseForms] = React.useState<HrEmployeeSseForm[]>([]);
  const [expenses, setExpenses] = React.useState<{ items: HrEmployeeExpense[]; total: number; totalAmount: number; shared: boolean }>({ items: [], total: 0, totalAmount: 0, shared: false });
  // True when the API refused pay checks (non-admin login).
  const [payChecksBlocked, setPayChecksBlocked] = React.useState(false);
  const [payRevealed, setPayRevealed] = React.useState(false);
  const [payBusy, setPayBusy] = React.useState(false);
  const [neighborIds, setNeighborIds] = React.useState<string[]>([]);
  const [offboardOpen, setOffboardOpen] = React.useState(false);
  const [terminateOpen, setTerminateOpen] = React.useState(false);
  const [headerMenuOpen, setHeaderMenuOpen] = React.useState(false);
  const headerMenuRef = React.useRef<HTMLButtonElement>(null);
  const [reloadKey, setReloadKey] = React.useState(0);
  const printTriggeredRef = React.useRef(false);

  React.useEffect(() => {
    printTriggeredRef.current = false;
    let cancelled = false;
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const [one, list, checks, sse, spend] = await Promise.all([
          hrApi.getEmployee(employeeId),
          hrApi.listEmployees(neighborListParams()),
          // Pay checks are extra; the profile still loads if they fail.
          hrApi.employeePayChecks(employeeId).catch((err: unknown) => ({
            data: [] as HrPayCheck[],
            revealed: false,
            blocked: err instanceof ApiError && err.status === 403,
          })),
          hrApi.employeeSse(employeeId).catch(() => ({ data: [] as HrEmployeeSseForm[] })),
          hrApi.employeeExpenses(employeeId).catch(() => ({ data: [] as HrEmployeeExpense[], total: 0, totalAmount: 0, shared: false })),
        ]);
        if (cancelled) return;
        setDetail(one.data);
        setSseForms(sse.data);
        setExpenses({ items: spend.data, total: spend.total, totalAmount: spend.totalAmount, shared: spend.shared });
        setPayChecks(checks.data);
        setPayRevealed(false);
        setPayChecksBlocked("blocked" in checks && checks.blocked);
        setNeighborIds(list.data.items.map((i) => i.id));
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load");
          setDetail(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [employeeId, reloadKey]);

  const togglePayReveal = async () => {
    setPayBusy(true);
    try {
      const res = await hrApi.employeePayChecks(employeeId, !payRevealed);
      setPayChecks(res.data);
      setPayRevealed(res.revealed);
    } catch (err) {
      toastApiError(err);
    } finally {
      setPayBusy(false);
    }
  };

  const printProfile = React.useCallback(() => {
    window.print();
  }, []);

  React.useEffect(() => {
    const onAfterPrint = () => {
      if (searchParams.get("print") === "1") {
        router.replace(`/hr/employees/${employeeId}`);
      }
    };
    window.addEventListener("afterprint", onAfterPrint);
    return () => window.removeEventListener("afterprint", onAfterPrint);
  }, [employeeId, router, searchParams]);

  React.useEffect(() => {
    if (!detail || loading || searchParams.get("print") !== "1") return;
    if (printTriggeredRef.current) return;
    printTriggeredRef.current = true;
    const t = window.setTimeout(() => window.print(), 400);
    return () => window.clearTimeout(t);
  }, [detail, loading, searchParams]);

  const neighborIndex = neighborIds.indexOf(employeeId);
  const prevId =
    neighborIndex > 0 ? neighborIds[neighborIndex - 1] : null;
  const nextId =
    neighborIndex >= 0 && neighborIndex < neighborIds.length - 1
      ? neighborIds[neighborIndex + 1]
      : null;

  useSetHeaderBreadcrumb(
    detail?.name
      ? `Employees / ${detail.name}`
      : "Employees / Detail",
  );

  useSetHeaderActions(
    detail ? (
      <div
        className="flex flex-wrap items-center justify-end gap-2"
        data-print-hide
      >
        {canManage ? (
        <>
        <DashboardToolbarButton
          onClick={() => {
            void (async () => {
              const text = await askPrompt({
                title: "Add Note",
                label: "Note",
                placeholder: "Enter note…",
                confirmLabel: "Add",
              });
              if (text == null || !text.trim()) return;
              try {
                const res = await hrApi.addEmployeeNote(employeeId, text.trim());
                setDetail(res.data);
                toastSuccess("Note added");
              } catch (err) {
                toastApiError(err);
              }
            })();
          }}
        >
          Add Note
        </DashboardToolbarButton>
        <DashboardToolbarButton
          variant="primary"
          onClick={() => router.push(`/hr/employees/${employeeId}/edit`)}
        >
          Edit Employee
        </DashboardToolbarButton>
        </>
        ) : null}
        <DashboardToolbarButton onClick={printProfile}>
          Print Profile
        </DashboardToolbarButton>
      </div>
    ) : null,
    [detail?.id, employeeId, printProfile, askPrompt, canManage],
  );

  const d = detail;
  const leave = d?.leave ?? EMPTY_LEAVE;
  // No accrual or balance is in the import: show "—", not 0.0 H. Used / taken counts are days off this year.
  const balanceLabel = (balance: number, annual: number) => (balance || annual ? `${balance.toFixed(1)} H` : "—");
  const paid = d?.leave?.paid;
  const paidLabel = (h: number) =>
    paid ? ` · ${h}H paid ${paid.from?.slice(0, 4) ?? ""}–${paid.to?.slice(0, 4) ?? ""}` : "";
  const totals = d?.totals;
  // "50 Requests · Latest 10" when the list holds only the newest rows.
  // "1 Item", "2 Items", "1 Entry".
  const nounFor = (n: number, noun: string) => (n === 1 ? noun.replace(/ies$/, "y").replace(/s$/, "") : noun);
  const countMeta = (total: number | undefined, shown: number, noun: string) =>
    `${total ?? shown} ${nounFor(total ?? shown, noun)}${(total ?? shown) > shown ? ` · Latest ${shown}` : ""}`;
  const cycleTotals = d?.cycleTotals ?? EMPTY_CYCLE;
  const timeEntries = d?.timeEntries ?? [];
  const trainingCerts = d?.trainingCerts ?? [];
  const equipment = d?.equipment ?? [];
  const auditHistory = d?.auditHistory ?? [];
  const dash = (v: string | null | undefined) =>
    v && String(v).trim() ? v : "—";

  return (
    <>
      <CrmDetailStateGate
        loading={loading}
        error={error}
        missing={!loading && !detail}
        missingTitle="Employee Not Found"
        onRetry={() => setReloadKey((k) => k + 1)}
      >
        {d ? (
          <div className="space-y-5 bg-[#09090B] p-5" data-print-root>
            {/* Identity header */}
            <div className="flex flex-col gap-3 rounded-lg bg-panel px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
              <div className="flex min-w-0 items-start gap-3">
                <span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-[#18181B] text-[#E4E4E7]">
                  <PersonIcon />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h1 className="font-sans text-[16px] font-[590] uppercase text-[#E4E4E7] sm:text-[18px]">
                      {d.name}
                    </h1>
                    <DashboardBadge variant={statusBadgeVariant(d.status)} pill>
                      {d.status.replaceAll("_", " ")}
                    </DashboardBadge>
                  </div>
                  <p className="mt-1.5 truncate font-sans text-[12px] uppercase text-[#71717B]">
                    {[d.roleTitle, d.email, d.phone].filter(Boolean).join(" · ")}
                  </p>
                  {d.otherNames?.length ? (
                    <p className="mt-1 truncate font-sans text-[12px] uppercase text-[#71717B]" title={d.otherNames.join(", ")}>
                      Also written as: {d.otherNames.join(", ")}
                    </p>
                  ) : null}
                </div>
              </div>
              <div
                className="flex shrink-0 flex-wrap items-center gap-2"
                data-print-hide
              >
                <div className="relative">
                  <button
                    ref={headerMenuRef}
                    type="button"
                    aria-label="Employee actions"
                    onClick={() => setHeaderMenuOpen((o) => !o)}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] text-[#E4E4E7]"
                  >
                    <ChevronDownIcon />
                  </button>
                  <DashboardMenuPopover
                    open={headerMenuOpen}
                    onClose={() => setHeaderMenuOpen(false)}
                    anchorRef={headerMenuRef}
                    align="right"
                    className="min-w-[180px]"
                    items={[
                      ...(canManage ? [{
                        id: "edit",
                        label: "Edit Employee",
                        onSelect: () =>
                          router.push(`/hr/employees/${employeeId}/edit`),
                      },
                      {
                        id: "note",
                        label: "Add Note",
                        onSelect: () => {
                          void (async () => {
                            const text = await askPrompt({
                              title: "Add Note",
                              label: "Note",
                              placeholder: "Enter note…",
                              confirmLabel: "Add",
                            });
                            if (text == null || !text.trim()) return;
                            try {
                              const res = await hrApi.addEmployeeNote(
                                employeeId,
                                text.trim(),
                              );
                              setDetail(res.data);
                              toastSuccess("Note added");
                            } catch (err) {
                              toastApiError(err);
                            }
                          })();
                        },
                      }] : []),
                      {
                        id: "print",
                        label: "Print Profile",
                        onSelect: () => printProfile(),
                      },
                      ...(canManage ? [{
                        id: "offboard",
                        label: d.offboardingStartedAt
                          ? "Open Offboarding"
                          : "Start Offboarding",
                        onSelect: () => setOffboardOpen(true),
                      }] : []),
                    ]}
                  />
                </div>
                <DashboardToolbarButton
                  disabled={!prevId}
                  onClick={() => prevId && router.push(`/hr/employees/${prevId}`)}
                >
                  Previous
                </DashboardToolbarButton>
                <span className="px-1 font-sans text-[12px] uppercase text-[#71717B]">
                  {neighborIndex >= 0
                    ? `${neighborIndex + 1} of ${neighborIds.length}`
                    : "—"}
                </span>
                <DashboardToolbarButton
                  disabled={!nextId}
                  onClick={() => nextId && router.push(`/hr/employees/${nextId}`)}
                >
                  Next
                </DashboardToolbarButton>
              </div>
            </div>

            {/* Leave KPIs: the API sends them to admins and supervisors only */}
            {d.leave ? <DashboardStatGrid>
              <DashboardStatRow>
                <DashboardStatCell
                  title="PTO Balance"
                  value={balanceLabel(leave.pto.balance, leave.pto.annual)}
                  meta={`${leave.pto.used}D off this yr · ${leave.pto.scheduled}D sched.${paidLabel(paid?.pto ?? 0)}`}
                  icon="document"
                />
                <DashboardStatCell
                  title="Sick Balance"
                  value={balanceLabel(leave.sick.balance, leave.sick.annual)}
                  meta={`${leave.sick.used}D off this yr${paidLabel(paid?.sick ?? 0)}`}
                  icon="time"
                />
                <DashboardStatCell
                  title="Holiday"
                  value={balanceLabel(leave.holiday.balance, leave.holiday.observed)}
                  meta={`${leave.holiday.taken}D off this yr${paidLabel(paid?.holiday ?? 0)}`}
                  icon="lightning"
                />
              </DashboardStatRow>
            </DashboardStatGrid> : null}

            <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
              {/* Left column */}
              <div className="space-y-4">
                <SectionPanel icon={<LightningIcon />} title="Profile Details">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field label="First Name" value={dash(d.firstName)} />
                    <Field label="Last Name" value={dash(d.lastName)} />
                    <Field
                      label="Display"
                      value={dash(d.displayName || d.name)}
                    />
                    {/* Restricted: masked for everyone; admins reveal them on the restricted panel. */}
                    <Field label="Phone" value={dash(d.phone)} />
                    <Field label="Email" value={dash(d.email)} />
                    <Field label="Home Address" value={dash(d.homeAddress)} />
                  </div>
                </SectionPanel>

                <RestrictedPanel employeeId={employeeId} />

                {user?.role?.toUpperCase() === "ADMIN" ? (
                  <SectionPanel icon={<PersonIcon />} title="Access" meta="Admins Only">
                    <EmployeeAccess key={employeeId} employeeId={employeeId} />
                  </SectionPanel>
                ) : null}

                <SectionPanel icon={<LightningIcon />} title="Employment Lifecycle">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <SelectField
                      label="Role"
                      value={d.roleTitle || "—"}
                      options={[d.roleTitle || "—"]}
                    />
                    <SelectField
                      label="Supervisor"
                      value={d.supervisor?.name || "—"}
                      options={[d.supervisor?.name || "—"]}
                    />
                    <Field label="Hire Date" value={dayLabel(d.hireDate)} />
                    <Field
                      label="Employment Status"
                      value={d.status.replaceAll("_", " ")}
                    />
                    <SelectField
                      label="Employment Type"
                      value={d.employmentType ?? "FULL-TIME"}
                      options={["FULL-TIME", "PART-TIME", "CONTRACT"]}
                    />
                    <SelectField
                      label="Pay Type"
                      value={d.payType ?? "HOURLY"}
                      options={["HOURLY", "SALARY"]}
                    />
                    <SelectField
                      label="Crew"
                      value={d.crew || "—"}
                      options={[d.crew || "—"]}
                      className="sm:col-span-2"
                    />
                    <Field
                      label="Direct Reports"
                      value={String(d.directReportsCount ?? 0)}
                    />
                    {/* The client's payroll profile: first / last paycheck are a proxy, not hire / termination dates. */}
                    <Field label="Department (Payroll)" value={dash(d.payrollProfile?.department)} />
                    <Field label="First Paycheck" value={dayLabel(d.payrollProfile?.firstPaycheck)} />
                    <Field label="Last Paycheck" value={dayLabel(d.payrollProfile?.lastPaycheck)} />
                  </div>
                </SectionPanel>

                <SectionPanel icon={<LightningIcon />} title="Permissions">
                  <div className="flex items-center justify-between gap-3 rounded-lg bg-[#18181B] px-3 py-3">
                    <span className="font-sans text-[12px] uppercase text-[#E4E4E7]">
                      Max Clock-In Radius
                    </span>
                    <Toggle checked={Boolean(d.maxClockInRadiusEnabled)} />
                  </div>
                </SectionPanel>

                <SectionPanel icon={<LightningIcon />} title="Metrics">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field
                      label="Max Clock-in Radius"
                      value={dash(d.maxClockInRadius)}
                    />
                    <Field
                      label="Min Billable Block"
                      value={dash(d.minBillableBlock)}
                    />
                    <Field
                      label="Auto-Flag No-Show"
                      value={dash(d.autoFlagNoShow)}
                    />
                  </div>
                </SectionPanel>

                <SectionPanel
                  icon={<LightningIcon />}
                  title="Time"
                  meta={countMeta(totals?.timeEntries, timeEntries.length, "Entries")}
                >
                  {timeEntries.length === 0 ? (
                    <EmptyBlock label="No time entries yet." />
                  ) : (
                    <>
                    <div className="flex justify-end pb-2" data-print-hide>
                      <Link
                        href={`/hr/time-entries?q=${encodeURIComponent(d.code)}`}
                        className="font-sans text-[12px] uppercase text-[#60A5FA] hover:underline"
                      >
                        View all time entries →
                      </Link>
                    </div>
                    <ul className="divide-y divide-[#18181B]">
                      {timeEntries.map((te) => (
                        <li
                          key={te.id}
                          className="flex items-center gap-3 py-3 first:pt-1 last:pb-1"
                        >
                          <span className="min-w-0 flex-1 truncate font-sans text-[13px] uppercase text-[#C8C8C8]">
                            {dayLabel(te.date)} — {te.client}
                          </span>
                          <span className="shrink-0 font-sans text-[13px] uppercase tabular-nums text-[#E4E4E7]">
                            {Number(te.hours).toFixed(1)}H
                          </span>
                          <StatusPill status={te.status} />
                        </li>
                      ))}
                    </ul>
                    </>
                  )}
                </SectionPanel>

                <SectionPanel
                  icon={<LightningIcon />}
                  title="Pay Checks"
                  meta={payChecksBlocked ? "Admins Only" : `${payChecks.length} Checks`}
                >
                  {payChecksBlocked ? (
                    <EmptyBlock label="Only admins can see pay checks." />
                  ) : payChecks.length === 0 ? (
                    <EmptyBlock label="No pay checks on file." />
                  ) : (
                    <>
                    <div className="flex justify-end pb-2">
                      <DashboardToolbarButton disabled={payBusy} onClick={() => void togglePayReveal()}>
                        {payRevealed ? "Hide Pay" : "Reveal Pay, Rate & Payment"}
                      </DashboardToolbarButton>
                    </div>
                    <ul className="divide-y divide-[#18181B]">
                      {payChecks.slice(0, 12).map((pc) => (
                        <li
                          key={pc.id}
                          className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3 first:pt-1 last:pb-1"
                        >
                          <span className="min-w-0 flex-1 truncate font-sans text-[13px] uppercase text-[#C8C8C8]">
                            {dayLabel(pc.checkDate)}
                          </span>
                          <span className="shrink-0 font-sans text-[12px] uppercase tabular-nums text-[#71717B]">
                            RT {pc.regularHours.toFixed(1)}H · OT {pc.overtimeHours.toFixed(1)}H · PTO {pc.ptoHours.toFixed(1)}H
                          </span>
                          <span className="w-24 shrink-0 text-right font-sans text-[13px] tabular-nums text-[#E4E4E7]">
                            {pc.gross == null ? (payRevealed ? "Not available" : "••••••") : pc.gross.toLocaleString("en-US", { style: "currency", currency: "USD" })}
                          </span>
                          {pc.payRates || pc.payment ? (
                            <span className="basis-full font-sans text-[12px] uppercase text-[#71717B]">
                              {[pc.payRates && `Rate ${pc.payRates}`, pc.payment && `Paid ${pc.payment}`].filter(Boolean).join(" · ")}
                            </span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                    </>
                  )}
                </SectionPanel>

                <SectionPanel
                  icon={<LightningIcon />}
                  title="Time Off"
                  meta={countMeta(totals?.timeOff, d.timeOff?.length ?? 0, "Requests")}
                >
                  {!d.timeOff?.length ? (
                    <EmptyBlock label="No time off requests submitted." />
                  ) : (
                    <ul className="divide-y divide-[#18181B]">
                      {d.timeOff.map((t) => (
                        <li key={t.id} className="flex items-center gap-3 py-3 first:pt-1 last:pb-1">
                          <span className="min-w-0 flex-1 truncate font-sans text-[13px] uppercase text-[#C8C8C8]">
                            {t.type ? `${t.type.replaceAll("_", " ")} · ` : ""}{dayLabel(t.startLabel)}{t.endLabel && t.endLabel !== t.startLabel ? ` – ${dayLabel(t.endLabel)}` : ""} · {t.dayCount} {t.dayCount === 1 ? "day" : "days"}
                          </span>
                          <StatusPill status={t.status} />
                        </li>
                      ))}
                    </ul>
                  )}
                </SectionPanel>

                <SectionPanel
                  icon={<LightningIcon />}
                  title="Training & Certs"
                  meta={countMeta(totals?.trainingCerts, trainingCerts.length, "Items")}
                >
                  {trainingCerts.length === 0 ? (
                    <EmptyBlock label="No training records yet." />
                  ) : (
                    <ul className="divide-y divide-[#18181B]">
                      {trainingCerts.map((tr) => (
                        <li
                          key={tr.id}
                          className="flex items-center gap-3 py-3 first:pt-1 last:pb-1"
                        >
                          <span className="min-w-0 flex-1 truncate font-sans text-[13px] uppercase text-[#C8C8C8]">
                            {tr.name}
                            {tr.expiresAt
                              ? ` · Expires ${dayLabel(tr.expiresAt)}`
                              : ""}
                          </span>
                          <StatusPill status={tr.status} />
                        </li>
                      ))}
                    </ul>
                  )}
                </SectionPanel>

                <SectionPanel
                  icon={<LightningIcon />}
                  title="SSE"
                  meta={countMeta(sseForms.length, Math.min(10, sseForms.length), "Rating Forms")}
                >
                  {sseForms.length === 0 ? (
                    <EmptyBlock label="No SSE rating forms on file." />
                  ) : (
                    <ul className="divide-y divide-[#18181B]">
                      {sseForms.slice(0, 10).map((f) => (
                        <li key={f.id} className="flex items-center gap-3 py-3 first:pt-1 last:pb-1">
                          <span className="min-w-0 flex-1 truncate font-sans text-[13px] uppercase text-[#C8C8C8]">
                            {dayLabel(f.date)} · {f.role === "SSE" ? `SSE · mentor ${f.with}` : `Mentor to ${f.with}`}
                          </span>
                          <span className="shrink-0 font-sans text-[12px] uppercase text-[#71717B]">
                            {f.submitter ? `By ${f.submitter.toLowerCase()}` : ""}{f.rating != null ? ` · overall ${f.rating}` : ""}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </SectionPanel>

                <SectionPanel
                  icon={<LightningIcon />}
                  title="Time Corrections"
                  meta={countMeta(totals?.timeCorrections, Math.min(10, d?.timeCorrections?.length ?? 0), "Imported Forms")}
                >
                  {!d?.timeCorrections?.length ? (
                    <EmptyBlock label="No imported time corrections." />
                  ) : (
                    <ul className="divide-y divide-[#18181B]">
                      {d.timeCorrections.slice(0, 10).map((c) => (
                        <li key={`${c.submission}|${c.date}`} className="flex items-center gap-3 py-3 first:pt-1 last:pb-1">
                          <span className="min-w-0 flex-1 truncate font-sans text-[13px] uppercase text-[#C8C8C8]">
                            {dayLabel(c.date)} · {c.clockIn ?? "—"} – {c.clockOut ?? "—"}{c.reason ? ` · ${c.reason}` : ""}
                          </span>
                          <span className="shrink-0 font-sans text-[12px] uppercase text-[#71717B]" title={c.unmatched ?? undefined}>
                            {c.submission}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </SectionPanel>

                <SectionPanel
                  icon={<LightningIcon />}
                  title="Equipment"
                  meta={`${equipment.length} ${nounFor(equipment.length, "Items")}`}
                >
                  {equipment.length === 0 ? (
                    <EmptyBlock label="No equipment assigned." />
                  ) : (
                    <ul className="divide-y divide-[#18181B]">
                      {equipment.map((eq) => (
                        <li
                          key={eq.id}
                          className="flex flex-wrap items-center gap-2 py-3 first:pt-1 last:pb-1"
                        >
                          <span className="min-w-0 flex-1 font-sans text-[13px] uppercase text-[#C8C8C8]">
                            {eq.label}
                            {eq.value ? ` · ${eq.value}` : ""}
                          </span>
                          {eq.action && eq.href ? (
                            <Link
                              href={eq.href}
                              className="inline-flex items-center rounded-full bg-[#2563EB]/20 px-2.5 py-1 font-sans text-[12px] font-normal uppercase tracking-[-0.01em] text-[#60A5FA]"
                            >
                              {eq.action} →
                            </Link>
                          ) : null}
                          {eq.badge ? (
                            <StatusPill status={eq.badge} />
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </SectionPanel>

                <SectionPanel
                  icon={<LightningIcon />}
                  title="Performance"
                >
                  <EmptyBlock label="Performance reviews aren't tracked yet." />
                </SectionPanel>

                <div className="grid gap-4 sm:grid-cols-2">
                  <SectionPanel
                    icon={<LightningIcon />}
                    title="Expenses"
                    meta={`${expenses.total} Submitted${expenses.total ? ` · ${expenses.totalAmount.toLocaleString("en-US", { style: "currency", currency: "USD" })}` : ""}`}
                  >
                    {expenses.items.length === 0 ? (
                      <EmptyBlock label={expenses.shared ? "Another employee has the same name, so card expenses can't be matched." : "No expenses submitted."} />
                    ) : (
                      <ul className="divide-y divide-[#18181B]">
                        {expenses.items.map((x) => (
                          <li key={x.id} className="flex items-center gap-3 py-3 first:pt-1 last:pb-1">
                            <span className="min-w-0 flex-1 truncate font-sans text-[13px] uppercase text-[#C8C8C8]">
                              {dayLabel(x.expenseDate)} · {x.merchant}
                            </span>
                            <span className="shrink-0 font-sans text-[13px] tabular-nums text-[#E4E4E7]">
                              {x.amount.toLocaleString("en-US", { style: "currency", currency: "USD" })}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </SectionPanel>
                  <SectionPanel
                    icon={<LightningIcon />}
                    title="Documents"
                  >
                    <EmptyBlock label="Document uploads aren't tracked yet." />
                  </SectionPanel>
                </div>

                <div className="flex flex-wrap gap-2" data-print-hide>
                  {canManage ? (
                  <>
                  <DashboardToolbarButton
                    onClick={() => setOffboardOpen(true)}
                  >
                    {d.offboardingStartedAt
                      ? "Open Offboarding"
                      : "Start Offboarding"}
                  </DashboardToolbarButton>
                  <DashboardToolbarButton
                    onClick={() => {
                      void (async () => {
                        try {
                          const res = await hrApi.resetEmployeePassword(
                            employeeId,
                          );
                          toastSuccess(res.data.message);
                        } catch (err) {
                          toastApiError(err);
                        }
                      })();
                    }}
                  >
                    Email Reset Link
                  </DashboardToolbarButton>
                  </>
                  ) : null}
                  <DashboardToolbarButton onClick={printProfile}>
                    Print Profile
                  </DashboardToolbarButton>
                </div>
              </div>

              {/* Right column */}
              <div className="space-y-4">
                <SectionPanel icon={<LightningIcon />} title="Cycle Totals">
                  <div className="grid grid-cols-2 gap-x-4 gap-y-0">
                    {(
                      [
                        ["RT", cycleTotals.rt],
                        ["OT", cycleTotals.ot],
                        ["PTO", cycleTotals.pto],
                        ["Total", cycleTotals.total],
                      ] as const
                    ).map(([label, value], idx) => (
                      <div
                        key={label}
                        className={cn(
                          "min-w-0 py-3",
                          idx < 2 ? "border-b-[0.5px] border-[#18181B]" : "",
                        )}
                      >
                        <p className="font-sans text-[12px] uppercase text-[#71717B]">
                          {label}
                        </p>
                        <p className="mt-1 font-sans text-[16px] font-normal uppercase text-[#E4E4E7]">
                          {Number(value ?? 0).toFixed(1)}H
                        </p>
                      </div>
                    ))}
                  </div>
                </SectionPanel>

                <SectionPanel icon={<LightningIcon />} title="Training Status">
                  {trainingCerts.length === 0 ? (
                    <EmptyBlock label="No training." />
                  ) : (
                    <ul className="divide-y divide-[#18181B]">
                      {trainingCerts.map((tr) => {
                        const subtitle =
                          tr.subtitle?.replace(/\d{4}-\d{2}-\d{2}/, (day) => dayLabel(day)) ||
                          (tr.expiresAt
                            ? `Expires ${dayLabel(tr.expiresAt)}`
                            : "—");
                        return (
                          <li
                            key={tr.id}
                            className="flex items-start justify-between gap-3 py-3 first:pt-1 last:pb-1"
                          >
                            <div className="min-w-0">
                              <p className="truncate font-sans text-[12px] font-normal uppercase text-[#E4E4E7]">
                                {tr.name}
                              </p>
                              <p className="mt-0.5 font-sans text-[12px] uppercase text-[#71717B]">
                                {subtitle}
                              </p>
                            </div>
                            <StatusPill status={tr.status} />
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </SectionPanel>

                <SectionPanel icon={<LightningIcon />} title="Audit History">
                  {auditHistory.length === 0 ? (
                    <EmptyBlock label="No activity yet." />
                  ) : (
                    <ul className="divide-y divide-[#18181B]">
                      {auditHistory.map((a) => (
                        <li key={a.id} className="py-3 first:pt-1 last:pb-1">
                          <p className="font-sans text-[12px] uppercase tracking-[-0.01em] text-[#71717B]">
                            {relativeWhen(a.when)}
                          </p>
                          <p className="mt-1 font-sans text-[12px] font-normal uppercase text-[#E4E4E7]">
                            {a.label}
                          </p>
                          {a.detail ? (
                            <p className="mt-1 font-sans text-[12px] uppercase tracking-[-0.01em] text-[#6B6B6B]">
                              {a.detail}
                            </p>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </SectionPanel>
              </div>
            </div>
          </div>
        ) : null}
      </CrmDetailStateGate>

      <OffboardingChecklistModal
        open={offboardOpen}
        employeeId={employeeId}
        onClose={() => setOffboardOpen(false)}
        onProceed={() => {
          setOffboardOpen(false);
          setTerminateOpen(true);
        }}
        onSaved={() => setReloadKey((k) => k + 1)}
      />
      <TerminationConfirmModal
        open={terminateOpen}
        employeeId={employeeId}
        onClose={() => setTerminateOpen(false)}
        onBackToChecklist={() => {
          setTerminateOpen(false);
          setOffboardOpen(true);
        }}
        onTerminated={() => setReloadKey((k) => k + 1)}
      />
      {dialogs}
    </>
  );
}
