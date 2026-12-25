"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  DashboardToolbarButton,
  cn,
} from "@dark-horse-safety/ui";
import {
  operationsApi,
  type BillingDetail,
} from "@/lib/operations-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import {
  useSetHeaderActions,
  useSetHeaderBreadcrumb,
} from "@/features/app-shell/header-actions-context";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";
import { OpsDetailStateGate } from "@/features/operations/operations-states";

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
        "rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] p-4",
        className,
      )}
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]">
            <span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]">
              <Icon icon={FlashIcon} size={14} />
            </span>
            {title}
          </h2>
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] items-start gap-3">
      <p className="font-sans text-[12px] uppercase leading-5 text-[#71717B]">
        {label}
      </p>
      <p className="font-sans text-[13px] uppercase leading-5 text-[#E4E4E7]">
        {value ?? "—"}
      </p>
    </div>
  );
}

function docTone(status: string) {
  const s = status.toUpperCase();
  if (s === "SUBMITTED") return "bg-[#1C3A2A] text-[#5ECF8E]";
  if (s === "DUE") return "bg-[#3A3218] text-[#E8C547]";
  if (s === "EXPIRING") return "bg-[#3A2818] text-[#E8A05C]";
  return "bg-[#3A1C1C] text-[#E86A6A]";
}

export function BillingReconciliationDetailPage({ id }: { id: string }) {
  const router = useRouter();
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [detail, setDetail] = React.useState<BillingDetail | null>(null);
  const [nsRef, setNsRef] = React.useState("");
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  useSetHeaderBreadcrumb(
    detail?.headerBreadcrumb ?? "Reconciliation / Detail",
  );

  const reload = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await operationsApi.getBillingDetail(id);
      setDetail(res.data);
      setNsRef(res.data.netsuiteCorrection.reference ?? "NS-CORR-");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load");
      setDetail(null);
      toastApiError(err);
    } finally {
      setLoading(false);
    }
  }, [id]);

  React.useEffect(() => {
    void reload();
  }, [reload]);

  useSetHeaderActions(
    detail ? (
      <div className="flex flex-wrap gap-2">
        <DashboardToolbarButton
          disabled={busy}
          onClick={() => {
            void (async () => {
              setBusy(true);
              try {
                await operationsApi.markBillingReviewed(detail.id, {
                  note: note || undefined,
                });
                toastSuccess("Marked reviewed");
                await reload();
              } catch (err) {
                toastApiError(err);
              } finally {
                setBusy(false);
              }
            })();
          }}
        >
          Mark Reviewed
        </DashboardToolbarButton>
        <DashboardToolbarButton
          variant="primary"
          disabled={busy}
          onClick={() => {
            void (async () => {
              setBusy(true);
              try {
                await operationsApi.markBillingReviewed(detail.id, {
                  netsuiteRef: nsRef,
                  markNetsuiteUpdated: true,
                  note: note || undefined,
                });
                toastSuccess("Marked updated in NetSuite");
                await reload();
              } catch (err) {
                toastApiError(err);
              } finally {
                setBusy(false);
              }
            })();
          }}
        >
          Mark Updated In NetSuite
        </DashboardToolbarButton>
      </div>
    ) : null,
    [detail, busy, nsRef, note, reload],
  );

  function goException(dir: -1 | 1) {
    if (!detail?.exceptionIds?.length) return;
    // exceptionIndex 0 = this ticket is not an exception: step to the first / last one.
    const base = detail.exceptionIndex ? detail.exceptionIndex - 1 : dir > 0 ? -1 : 0;
    const next =
      detail.exceptionIds[
        (base + dir + detail.exceptionIds.length) % detail.exceptionIds.length
      ];
    if (next) router.push(`/operations/billing/${next}`);
  }

  return (
    <OpsDetailStateGate
      loading={loading}
      error={error}
      onRetry={() => void reload()}
    >
      {detail ? (
        <div className="space-y-5 bg-[#09090B] p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-sans text-[22px] font-[590] uppercase text-[#E4E4E7]">
                  {detail.title}
                </h1>
                <span className="rounded-md bg-[#3A1C1C] px-2.5 py-1 font-sans text-[12px] uppercase text-[#E86A6A]">
                  {detail.statusLabel}
                </span>
              </div>
              <p className="mt-2 font-sans text-[13px] uppercase text-[#71717B]">
                {detail.subtitle}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <Link
                href="/operations/billing"
                className="font-sans text-[12px] uppercase text-[#71717B] hover:text-[#E4E4E7]"
              >
                ← Billing Reconciliation
              </Link>
              <span className="rounded-lg border-[0.5px] border-[#27272A] px-3 py-1.5 font-sans text-[12px] uppercase text-[#E4E4E7]">
                {detail.workOrder.code} ⌄
              </span>
            </div>
            <div className="flex items-center gap-2 font-sans text-[12px] uppercase text-[#71717B]">
              <button type="button" onClick={() => goException(-1)}>
                &lt;
              </button>
              <span>
                {detail.exceptionIndex
                  ? `${detail.exceptionIndex} Of ${detail.exceptionTotal} Exceptions`
                  : `Not An Exception · ${detail.exceptionTotal} Exceptions`}
              </span>
              <button type="button" onClick={() => goException(1)}>
                &gt;
              </button>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-[1.2fr_1.2fr_1fr]">
            <Card title="Work Order">
              <p className="font-sans text-[14px] uppercase text-[#E4E4E7]">
                {detail.workOrder.code}
              </p>
              <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">
                {detail.workOrder.location}
              </p>
              <div className="mt-4 space-y-2.5 border-t-[0.5px] border-[#27272A] pt-4">
                <Field label="Service Date" value={detail.workOrder.serviceDate} />
                <Field label="Customer" value={detail.workOrder.customer} />
                <Field
                  label="Assigned"
                  value={detail.workOrder.assigned.join(" · ")}
                />
                <Field label="Job Start" value={detail.workOrder.jobStart} />
                <Field label="Job End" value={detail.workOrder.jobEnd} />
              </div>
            </Card>

            <Card title="Sales Ticket">
              <p className="font-sans text-[14px] uppercase text-[#E4E4E7]">
                {detail.salesTicket.linkedLabel}
              </p>
              <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">
                {detail.salesTicket.hoursLabel}
              </p>
              <div className="mt-4 space-y-2.5 border-t-[0.5px] border-[#27272A] pt-4">
                <Field label="ST #" value={detail.salesTicket.code} />
                <Field label="Source" value={detail.salesTicket.source} />
                <Field label="PO #" value={detail.salesTicket.poNumber} />
                <Field
                  label="Status"
                  value={
                    <span className="rounded bg-[#3A1C1C] px-2 py-0.5 text-[#E86A6A]">
                      {detail.salesTicket.status}
                    </span>
                  }
                />
              </div>
              <Link
                href={`/operations/sales-tickets/${detail.salesTicket.id}`}
                className="mt-4 inline-flex rounded-lg border-[0.5px] border-[#27272A] px-3 py-2 font-sans text-[12px] uppercase text-[#E4E4E7] hover:bg-[#18181B]"
              >
                Review ST
              </Link>
            </Card>

            <Card title="NetSuite Correction">
              <div className="space-y-3">
                <Field
                  label="Status"
                  value={
                    <span className="rounded bg-[#3A1C1C] px-2 py-0.5 text-[#E86A6A]">
                      {detail.netsuiteCorrection.status}
                    </span>
                  }
                />
                <Field label="Type" value={detail.netsuiteCorrection.type} />
                <Field label="Action" value={detail.netsuiteCorrection.action} />
                <div>
                  <p className="font-sans text-[12px] uppercase text-[#71717B]">
                    Correction Reason
                  </p>
                  <p className="mt-1 font-sans text-[12px] uppercase leading-relaxed text-[#C8C8C8]">
                    {detail.netsuiteCorrection.reason}
                  </p>
                </div>
                <label className="block space-y-1">
                  <span className="font-sans text-[12px] uppercase text-[#71717B]">
                    NetSuite Reference
                  </span>
                  <input
                    className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[13px] uppercase text-[#E4E4E7] outline-none"
                    value={nsRef}
                    onChange={(e) => setNsRef(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    void (async () => {
                      setBusy(true);
                      try {
                        await operationsApi.markBillingReviewed(detail.id, {
                          netsuiteRef: nsRef,
                          markNetsuiteUpdated: true,
                        });
                        toastSuccess("Marked updated in NetSuite");
                        await reload();
                      } catch (err) {
                        toastApiError(err);
                      } finally {
                        setBusy(false);
                      }
                    })();
                  }}
                  className="w-full rounded-lg border-[0.5px] border-[#27272A] px-3 py-2.5 font-sans text-[12px] uppercase text-[#E4E4E7] hover:bg-[#18181B]"
                >
                  Mark Updated In NetSuite
                </button>
              </div>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
            <div className="space-y-4">
              <Card
                title="Site Safety Comparison"
                right={
                  <span className="font-sans text-[12px] uppercase text-[#E86A6A]">
                    {detail.comparison.deltaLabel}
                  </span>
                }
              >
                <div className="grid gap-4 sm:grid-cols-3">
                  <div>
                    <p className="font-sans text-[12px] uppercase text-[#71717B]">
                      Worked Hours
                    </p>
                    <p className="mt-1 font-sans text-[18px] uppercase text-[#E4E4E7]">
                      {detail.comparison.workedLabel}
                    </p>
                    <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">
                      {detail.comparison.workedMeta}
                    </p>
                  </div>
                  <div>
                    <p className="font-sans text-[12px] uppercase text-[#71717B]">
                      Billed Hours
                    </p>
                    <p className="mt-1 font-sans text-[18px] uppercase text-[#E4E4E7]">
                      {detail.comparison.billedLabel}
                    </p>
                    <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">
                      {detail.comparison.billedMeta}
                    </p>
                  </div>
                  <div>
                    <p className="font-sans text-[12px] uppercase text-[#71717B]">
                      Variance
                    </p>
                    <p className="mt-1 font-sans text-[18px] uppercase text-[#E86A6A]">
                      {detail.comparison.varianceLabel}
                    </p>
                    <p className="mt-1 font-sans text-[12px] uppercase text-[#E86A6A]">
                      {detail.comparison.varianceMeta}
                    </p>
                  </div>
                </div>

                <p className="mt-5 mb-2 font-sans text-[12px] uppercase text-[#71717B]">
                  Selected Linked Technician Time
                </p>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[520px] text-left">
                    <thead>
                      <tr className="border-b-[0.5px] border-[#18181B] text-[12px] uppercase text-[#71717B]">
                        <th className="py-2 pr-2">Tech</th>
                        <th className="py-2 pr-2">Date</th>
                        <th className="py-2 pr-2">Clock In</th>
                        <th className="py-2 pr-2">Clock Out</th>
                        <th className="py-2 pr-2">Billable</th>
                        <th className="py-2">Category</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.techTime.map((t, i) => (
                        <tr
                          key={`${t.name}-${i}`}
                          className="border-b-[0.5px] border-[#18181B] text-[13px] uppercase text-[#E4E4E7]"
                        >
                          <td className="py-2 pr-2">{t.name}</td>
                          <td className="py-2 pr-2">{t.date ?? "—"}</td>
                          <td className="py-2 pr-2">{t.clockIn ?? "—"}</td>
                          <td className="py-2 pr-2">{t.clockOut ?? "—"}</td>
                          <td className="py-2 pr-2">
                            {t.billable ??
                              (t.hours != null ? `${t.hours}H` : "—")}
                          </td>
                          <td className="py-2">{t.category ?? "REGULAR"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>

              <Card
                title="Compliance Documents"
                right={
                  <span className="font-sans text-[12px] uppercase text-[#71717B]">
                    {detail.compliance.submittedLabel}
                  </span>
                }
              >
                <ul className="space-y-2">
                  {detail.compliance.items.map((d, i) => (
                    <li
                      key={`${d.name}-${i}`}
                      className="flex items-center justify-between gap-3"
                    >
                      <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">
                        {d.name}
                      </span>
                      <span
                        className={cn(
                          "rounded-md px-2 py-1 font-sans text-[12px] uppercase",
                          docTone(d.status),
                        )}
                      >
                        {d.status}
                      </span>
                    </li>
                  ))}
                </ul>
              </Card>
            </div>

            <div className="space-y-4">
              <Card title="Admin Notes">
                {detail.adminNotes.map((n, i) => (
                  <div key={i} className="mb-3">
                    <p className="font-sans text-[12px] uppercase text-[#71717B]">
                      Previous Note · {n.when}
                    </p>
                    <p className="mt-1 font-sans text-[12px] uppercase leading-relaxed text-[#C8C8C8]">
                      {n.text}
                    </p>
                  </div>
                ))}
                <label className="mt-2 block space-y-1">
                  <span className="font-sans text-[12px] uppercase text-[#71717B]">
                    Add Note
                  </span>
                  <input
                    className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[13px] uppercase text-[#E4E4E7] outline-none placeholder:text-[#71717B]"
                    placeholder="Add a new note"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
                </label>
              </Card>

              <Card title="Audit History">
                <ul className="space-y-3">
                  {detail.auditHistory.map((a, i) => (
                    <li key={i}>
                      <p className="font-sans text-[12px] uppercase text-[#71717B]">
                        {a.when}
                      </p>
                      <p className="mt-0.5 font-sans text-[13px] uppercase text-[#E4E4E7]">
                        {a.title}
                      </p>
                      <p className="font-sans text-[12px] uppercase text-[#71717B]">
                        {a.detail}
                      </p>
                    </li>
                  ))}
                </ul>
              </Card>
            </div>
          </div>
        </div>
      ) : null}
    </OpsDetailStateGate>
  );
}
