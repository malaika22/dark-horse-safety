"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { cn, DashboardToolbarButton } from "@dark-horse-safety/ui";
import {
  operationsApi,
  type SalesTicketCorrectionField,
  type SalesTicketDetail,
} from "@/lib/operations-api";
import { formatAddress } from "@/lib/crm-ui";
import { toastApiError, toastSuccess } from "@/lib/toast";
import {
  useSetHeaderActions,
  useSetHeaderBreadcrumb,
} from "@/features/app-shell/header-actions-context";
import { OpsDetailStateGate, OpsStatePanel } from "@/features/operations/operations-states";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";
import {
  AdjustRateModal,
  ReturnTicketForCorrectionModal,
} from "@/features/operations/sales-ticket-modals";
import { useSession } from "@/features/app-shell/session-context";
import { PinsMap } from "@/features/maps/site-maps";
import { formatYardDate, formatYardDateTime } from "@/lib/yard-time";
import { listBackHref } from "@/lib/use-url-search";
import { ApiError } from "@dark-horse-safety/api-client";


/** No linked time = worked hours unknown, shown as a dash rather than 0. */
const hoursLabel = (h?: number | null) => (h == null ? "—" : `${h.toFixed(1)}H`);
const signedHours = (h?: number | null) => (h == null ? "—" : `${h > 0 ? "+" : ""}${h.toFixed(1)}H`);
/** "2026-09-19" or an ISO time, in yard time; any other stored text as it is. */
const whenLabel = (v?: string | null) => {
  if (!v) return "—";
  const shown = formatYardDateTime(v);
  return shown === "—" ? v : shown;
};
/** Reconciliation tone, the same colours as the list. */
function reconTone(v?: string | null) {
  const s = (v ?? "").toUpperCase();
  if (s.includes("UNDER")) return "bg-[#3A3218] text-[#E8C547]";
  if (s.includes("OVER") || s.includes("MISSING") || s.includes("NOT BILL")) return "bg-[#3A1C1C] text-[#E86A6A]";
  if (s.includes("BILLED") || s.includes("MATCHED")) return "bg-[#1C3A2A] text-[#5ECF8E]";
  return "bg-[#27272A] text-[#A1A1AA]";
}
function Empty({ children }: { children: React.ReactNode }) {
  return <p className="font-sans text-[12px] uppercase text-[#71717B]">{children}</p>;
}
function money(n: number | undefined | null) {
  return (n ?? 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function Card({
  title,
  children,
  right,
  className,
}: {
  title?: string;
  children: React.ReactNode;
  right?: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] p-4",
        className,
      )}
    >
      {title ? (
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]">
            <span className="flex size-6 items-center justify-center rounded-md bg-[#27272A] text-[#E4E4E7]">
              <Icon icon={FlashIcon} size={14} />
            </span>
            {title}
          </h2>
          {right}
        </div>
      ) : null}
      {children}
    </section>
  );
}

function Field({ label, value, boxed = false }: { label: string; value: React.ReactNode; boxed?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="font-sans text-[12px] uppercase tracking-[0.04em] text-[#71717B]">
        {label}
      </p>
      <p className={cn("font-sans uppercase text-[#E4E4E7]", boxed ? "mt-1.5 truncate rounded-md bg-[#27272A] px-2.5 py-1.5 text-[12px]" : "mt-1 text-[13px]")}>
        {value ?? "—"}
      </p>
    </div>
  );
}

function Stepper({ steps, current }: { steps: string[]; current?: string | null }) {
  // An unknown step highlights nothing rather than the first one.
  const idx = steps.findIndex((s) => s === (current ?? "").toUpperCase());
  return (
    <div className="flex flex-wrap gap-1 overflow-x-auto pb-1">
      {steps.map((step, i) => {
        const active = i === idx;
        const done = i < idx;
        return (
          <div key={step} className="flex items-center gap-1">
            <span
              className={cn(
                "px-1.5 font-sans text-[11px] uppercase",
                active ? "text-[#E4E4E7]" : done ? "text-[#A1A1AA]" : "text-[#52525C]",
              )}
            >
              {step.replace(/_/g, " ")}
            </span>
            {i < steps.length - 1 ? (
              <span className="text-[#52525C]">›</span>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

export function SalesTicketDetailPage({ ticketId }: { ticketId: string }) {
  const router = useRouter();
  const { user } = useSession();
  // Same roles as the API's ManagerGuard on every sales ticket write.
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [detail, setDetail] = React.useState<SalesTicketDetail | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [notFound, setNotFound] = React.useState(false);
  const isAdminUser = user?.role?.toUpperCase() === "ADMIN";
  const [reveal, setReveal] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [nsReason, setNsReason] = React.useState("");
  const [nsRef, setNsRef] = React.useState("");
  const [fields, setFields] = React.useState<SalesTicketCorrectionField[]>([]);
  const [adjustOpen, setAdjustOpen] = React.useState(false);
  const [returnOpen, setReturnOpen] = React.useState(false);

  useSetHeaderBreadcrumb(
    detail
      ? `Sales Tickets / ${detail.code.replace(/^ST-/, "")}`
      : "Sales Tickets",
  );

  const reload = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    setNotFound(false);
    try {
      const [res, fieldsRes] = await Promise.all([
        operationsApi.getSalesTicket(ticketId, reveal),
        operationsApi.salesTicketCorrectionFields(),
      ]);
      setDetail(res.data);
      setFields(fieldsRes.data);
      setNsReason(res.data.detail?.netsuiteCorrection?.reason ?? "");
      setNsRef(res.data.detail?.netsuiteCorrection?.reference ?? "");
    } catch (err) {
      setDetail(null);
      if (err instanceof ApiError && err.status === 404) {
        setNotFound(true);
        return;
      }
      setError(err instanceof Error ? err.message : "Failed to load ticket");
      toastApiError(err);
    } finally {
      setLoading(false);
    }
  }, [ticketId, reveal]);

  React.useEffect(() => {
    void reload();
  }, [reload]);

  const locked = detail?.readOnly ?? false;
  // Why a write button is off: the ticket's state first, then the user's role.
  const lockReason = detail?.readOnlyReason ?? (canManage ? undefined : "Only admins and supervisors can change sales tickets.");
  const noHours = !(detail?.submittedHours && detail.submittedHours > 0);

  useSetHeaderActions(
    detail ? (
      <div className="flex flex-wrap gap-2">
        <DashboardToolbarButton
          onClick={() =>
            router.push(`/operations/invoices/${detail.id}`)
          }
        >
          Invoice Preview
        </DashboardToolbarButton>
        {canManage ? (
          <>
            <DashboardToolbarButton
              disabled={busy || locked}
              title={lockReason}
              onClick={() => {
                void (async () => {
                  setBusy(true);
                  try {
                    await operationsApi.saveSalesTicket(detail.id, {
                      netsuiteReason: nsReason,
                      netsuiteReference: nsRef,
                    });
                    toastSuccess("Saved");
                    await reload();
                  } catch (err) {
                    toastApiError(err);
                  } finally {
                    setBusy(false);
                  }
                })();
              }}
            >
              Save
            </DashboardToolbarButton>
            <DashboardToolbarButton
              disabled={locked || noHours}
              title={lockReason ?? (noHours ? "This ticket has no hourly line, so it has no hourly rate to adjust." : undefined)}
              onClick={() => setAdjustOpen(true)}
            >
              Adjust Rate
            </DashboardToolbarButton>
            <DashboardToolbarButton
              disabled={locked || !detail.employeeId}
              title={lockReason ?? (detail.employeeId ? undefined : "This ticket has no technician to return it to.")}
              onClick={() => setReturnOpen(true)}
            >
              Return for Correction
            </DashboardToolbarButton>
            <DashboardToolbarButton
              variant="primary"
              disabled={busy || locked}
              title={lockReason}
              onClick={() => {
                void (async () => {
                  setBusy(true);
                  try {
                    await operationsApi.acceptSalesTicket(detail.id);
                    toastSuccess("Ticket accepted");
                    await reload();
                  } catch (err) {
                    toastApiError(err);
                  } finally {
                    setBusy(false);
                  }
                })();
              }}
            >
              Accept
            </DashboardToolbarButton>
          </>
        ) : null}
      </div>
    ) : null,
    [detail?.id, detail?.readOnly, detail?.employeeId, noHours, lockReason, canManage, busy, nsReason, nsRef, router],
  );

  const d = detail?.detail;
  const stepper = d?.stepper ?? [
    "DRAFT",
    "SUBMITTED",
    "NEEDS_REVIEW",
    "APPROVED",
    "READY_FOR_NETSUITE",
    "SENT_TO_NETSUITE",
    "CORRECTION_NEEDED",
    "CLOSED",
  ];

  if (notFound) {
    return (
      <div className="bg-[#09090B] p-5">
        <OpsStatePanel
          icon={<Icon icon={FlashIcon} size={16} />}
          title="Sales ticket not found"
          description={`No sales ticket ${ticketId} exists, or it was archived.`}
          actions={
            <Link href={listBackHref("/operations/sales-tickets")} className="font-sans text-[12px] uppercase text-[#A1A1AA] underline">
              Back to Sales Tickets
            </Link>
          }
        />
      </div>
    );
  }

  return (
    <OpsDetailStateGate
      loading={loading}
      error={error}
      onRetry={() => void reload()}
    >
      {detail ? (
        <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-3 sm:p-5">
          <div>
            <h1 className="font-sans text-[22px] uppercase leading-7 text-[#E4E4E7]">
              Sales Ticket Detail
            </h1>
            <Link
              href={listBackHref("/operations/sales-tickets")}
              className="mt-2 inline-block font-sans text-[12px] uppercase text-[#71717B] hover:text-[#E4E4E7]"
            >
              ← Sales Tickets
            </Link>
          </div>

          <section className="space-y-3 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] p-5">
            <Stepper steps={stepper} current={detail.workflowStep} />
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-sans text-[20px] uppercase leading-7 text-[#E4E4E7]">
                {d?.summary?.ticketId ?? detail.code}
              </p>
              {detail.billingFlag ? (
                <span className="rounded-full bg-[#460809] px-2 py-0.5 font-sans text-[12px] uppercase text-[#FF6467]">
                  {detail.billingFlag}
                </span>
              ) : null}
            </div>
            <p className="font-sans text-[13px] uppercase text-[#71717B]">
              {[
                d?.summary?.customer ?? detail.customerName,
                d?.summary?.location ?? detail.locationLabel,
                (d?.summary?.date ?? detail.jobDateLabel) && formatYardDate(d?.summary?.date ?? detail.jobDateLabel),
              ].filter((x) => x && String(x).trim() && x !== "-" && x !== "—").join(" · ")}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border-[0.5px] border-[#3D8B6E] px-2.5 py-1 font-sans text-[12px] uppercase text-[#5ECF8E]">
                {detail.approvalLabel ?? detail.status}
              </span>
              <span className="rounded-md bg-[#27272A] px-2 py-1 font-sans text-[12px] uppercase text-[#A1A1AA]">
                NetSuite: {detail.netsuiteLabel ?? "Not sent"}
              </span>
            </div>
            <div className="grid gap-4 border-t-[0.5px] border-[#27272A] pt-3 sm:grid-cols-3">
              <Field label="Technicians" value={d?.technicians?.length ? d.technicians.join(", ") : detail.techName} />
              <Field label="Approved By" value={d?.summary?.approvedBy} />
              <Field label="Service Item" value={detail.serviceItem} />
            </div>
            {detail.readOnlyReason ? (
              <p className="font-sans text-[12px] uppercase text-[#71717B]">{detail.readOnlyReason}</p>
            ) : null}
          </section>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <div className="min-w-0 space-y-4">
              <Card
                title="Company Details"
                right={
                  isAdminUser && (d?.company?.masked || reveal) ? (
                    <DashboardToolbarButton onClick={() => setReveal((r) => !r)}>
                      {reveal ? "Hide" : "Reveal"}
                    </DashboardToolbarButton>
                  ) : undefined
                }
              >
                <div className="grid gap-4 border-t-[0.5px] border-[#27272A] pt-4 sm:grid-cols-3">
                  <Field boxed label="Company Name" value={d?.company?.name} />
                  <Field
                    label="Account Owner"
                    value={d?.company?.accountOwner}
                  />
                  <Field boxed label="Status" value={d?.company?.status} />
                  <Field boxed label="Phone" value={d?.company?.phone} />
                  <Field boxed label="Email" value={d?.company?.email} />
                  <Field boxed label="Industry" value={d?.company?.industry} />
                  <Field
                    label="Billing Address"
                    value={formatAddress(d?.company?.billingAddress)}
                  />
                  <Field
                    label="Site Contact"
                    value={d?.company?.primaryContact}
                  />
                  <Field
                    label="Customer Since"
                    value={d?.company?.customerSince}
                  />
                </div>
              </Card>

              <Card
                title="Line Items"
                right={
                  <span className="font-sans text-[12px] uppercase text-[#71717B]">
                    {d?.summary?.paymentTerms ? `${d.summary.paymentTerms} — ` : ""}$
                    {money(d?.summary?.subtotal ?? detail.amount)} Subtotal
                  </span>
                }
              >
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[480px] text-left">
                    <thead>
                      <tr className="border-b-[0.5px] border-[#18181B]">
                        {["Item", "Qty", "Rate", "Amount", "Sales Ticket"].map(
                          (h) => (
                            <th
                              key={h}
                              className="pb-2 font-sans text-[12px] font-normal uppercase text-[#71717B]"
                            >
                              {h}
                            </th>
                          ),
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {(d?.lineItems ?? []).map((line, i) => (
                        <tr
                          key={`${line.item}-${i}`}
                          className="border-b-[0.5px] border-[#27272A]"
                        >
                          <td className="py-2.5 font-sans text-[13px] uppercase text-[#E4E4E7]">
                            {line.item}
                          </td>
                          <td className="py-2.5 font-sans text-[13px] uppercase text-[#E4E4E7]">
                            {line.qty.toLocaleString("en-US", { maximumFractionDigits: 2 })}
                            {line.qtyDelta ? (
                              <span className="ml-1 text-[#E86A6A]">
                                ({line.qtyDelta > 0 ? "+" : ""}
                                {line.qtyDelta.toFixed(1)})
                              </span>
                            ) : null}
                          </td>
                          <td className="py-2.5 font-sans text-[13px] uppercase text-[#C8C8C8]">
                            {line.rateLabel ??
                              (line.rate != null
                                ? `$${money(line.rate)}`
                                : "—")}
                          </td>
                          <td className="py-2.5 font-sans text-[13px] uppercase text-[#E4E4E7]">
                            ${money(line.amount)}
                          </td>
                          <td className="py-2.5 font-sans text-[12px] uppercase text-[#A1A1AA]">
                            {line.salesTicket ?? "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {d?.lineItems?.length ? null : <Empty>No line items in the client data.</Empty>}
                </div>
                <div className="mt-3 flex justify-end">
                  <div className="space-y-1 text-right">
                    <p className="font-sans text-[12px] uppercase text-[#71717B]">
                      Subtotal · ${money(d?.totals?.subtotal)}
                    </p>
                    <p className="font-sans text-[12px] uppercase text-[#71717B]">
                      Tax ({d?.totals?.taxPct ?? 0}%) · $
                      {money(d?.totals?.tax)}
                    </p>
                    <p className="font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">
                      Total · ${money(d?.totals?.total ?? detail.amount)}
                    </p>
                  </div>
                </div>
              </Card>

              <Card
                title="Under Billed or Over Billed"
                right={
                  <span className={cn("rounded-md px-2 py-1 font-sans text-[12px] uppercase", reconTone(detail.reconciliationLabel))}>
                    {d?.variance?.deltaLabel ?? detail.reconciliationLabel ?? "—"}
                  </span>
                }
              >
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <p className="font-sans text-[12px] uppercase text-[#71717B]">
                      Worked Hours
                    </p>
                    <p className="mt-1 font-sans text-[20px] font-[590] uppercase text-[#E4E4E7]">
                      {hoursLabel(d?.variance?.workedHours ?? detail.hours)}
                    </p>
                  </div>
                  <div>
                    <p className="font-sans text-[12px] uppercase text-[#71717B]">
                      Billed Hours
                    </p>
                    <p className="mt-1 font-sans text-[20px] font-[590] uppercase text-[#E4E4E7]">
                      {hoursLabel(d?.variance?.billedHours ?? detail.billedHours)}
                    </p>
                  </div>
                  <div>
                    <p className="font-sans text-[12px] uppercase text-[#71717B]">
                      Variance
                    </p>
                    <p
                      className={cn(
                        "mt-1 font-sans text-[20px] font-[590] uppercase",
                        (d?.variance?.varianceHours ?? detail.deltaHours) ? "text-[#E86A6A]" : "text-[#E4E4E7]",
                      )}
                    >
                      {signedHours(d?.variance?.varianceHours ?? detail.deltaHours)}
                    </p>
                    <p className="font-sans text-[12px] uppercase text-[#71717B]">
                      {d?.variance?.unbilledLabel}
                    </p>
                  </div>
                </div>

                <div className="mt-4 overflow-x-auto">
                  <p className="mb-2 font-sans text-[12px] uppercase text-[#71717B]">
                    Linked Technician Time
                  </p>
                  <table className="w-full min-w-[480px]">
                    <thead>
                      <tr className="border-b-[0.5px] border-[#18181B]">
                        {["Date", "Tech", "In", "Out", "Hours", "Status"].map((h) => (
                          <th
                            key={h}
                            className="pb-2 text-left font-sans text-[12px] font-normal uppercase text-[#71717B]"
                          >
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {(d?.techTime ?? []).map((t, i) => (
                        <tr key={t.id ?? `${t.name}-${i}`} className="border-b-[0.5px] border-[#27272A]">
                          <td className="py-2 font-sans text-[13px] uppercase text-[#C8C8C8]">
                            {t.date ? formatYardDate(t.date) : "—"}
                          </td>
                          <td className="py-2 font-sans text-[13px] uppercase text-[#E4E4E7]">
                            {t.name}
                          </td>
                          <td className="py-2 font-sans text-[13px] text-[#C8C8C8]">
                            {t.clockIn}
                          </td>
                          <td className="py-2 font-sans text-[13px] text-[#C8C8C8]">
                            {t.clockOut}
                            {/* "HH:MM" compares as text; an earlier clock-out is the next morning */}
                            {/^\d{1,2}:\d{2}/.test(t.clockOut) && /^\d{1,2}:\d{2}/.test(t.clockIn) && t.clockOut.padStart(5, "0") < t.clockIn.padStart(5, "0") ? (
                              <span className="text-[#71717B]"> (+1 day)</span>
                            ) : null}
                          </td>
                          <td className="py-2 font-sans text-[13px] text-[#E4E4E7]">
                            {t.hours.toFixed(2)}
                          </td>
                          <td className="py-2">
                            <span
                              className={cn(
                                "rounded-md px-2 py-0.5 font-sans text-[12px] uppercase",
                                t.status === "APPROVED"
                                  ? "bg-[#1C3A2A] text-[#5ECF8E]"
                                  : "bg-[#3A3218] text-[#E8C547]",
                              )}
                            >
                              {t.status.replace(/_/g, " ")}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {d?.techTime?.length ? null : <Empty>No technician time is linked to this ticket.</Empty>}
                </div>
              </Card>

              <Card title="Customer Route / Mileage Check">
                <div className="space-y-2">
                  {d?.routeCheck?.length ? null : <Empty>No mileage lines on this ticket.</Empty>}
                  {(d?.routeCheck ?? []).map((r) => (
                    <div
                      key={r.label}
                      className="flex flex-wrap items-center justify-between gap-2 border-b-[0.5px] border-[#27272A] py-2 last:border-0"
                    >
                      <p className="font-sans text-[12px] uppercase text-[#71717B]">
                        {r.label}
                      </p>
                      <span
                        className={cn(
                          "font-sans text-[12px] uppercase",
                          r.tone === "success"
                            ? "text-[#5ECF8E]"
                            : r.tone === "warning"
                              ? "text-[#E8C547]"
                              : "text-[#E4E4E7]",
                          r.action ? "cursor-pointer underline" : "",
                        )}
                      >
                        {r.value}
                      </span>
                    </div>
                  ))}
                </div>
              </Card>

              <Card title="Vendor PO / Bill-Back Check">
                <div className="space-y-2">
                  {d?.vendorPos?.items?.length ? null : <Empty>No vendor POs on this ticket or its work order.</Empty>}
                  {(d?.vendorPos?.items ?? []).map((po) => (
                    <div
                      key={`${po.code}-${po.status}`}
                      className="flex flex-wrap items-center justify-between gap-2 border-b-[0.5px] border-[#27272A] py-2 last:border-0"
                    >
                      <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">
                        {po.code}
                      </span>
                      <span className="min-w-0 font-sans text-[12px] uppercase text-[#71717B]">
                        {po.status}
                      </span>
                    </div>
                  ))}
                </div>
                {d?.vendorPos?.alert ? (
                  <div className="mt-3 rounded-lg border-[0.5px] border-[#3A3218] bg-[#2A2410] px-3 py-2 font-sans text-[12px] leading-relaxed text-[#E8C547]">
                    {d.vendorPos.alert}
                  </div>
                ) : null}
              </Card>
            </div>

            <div className="min-w-0 space-y-4">
              <Card title="Customer & Location">
                <div className="space-y-3">
                  <Field
                    label="Location"
                    value={d?.locationCard?.location ?? d?.locationCard?.address}
                  />
                  <Field
                    label="Service Date"
                    value={d?.locationCard?.serviceDate ? formatYardDate(d.locationCard.serviceDate) : undefined}
                  />
                  <Field label="Rig Number" value={d?.locationCard?.rigNumber} />
                  <Field
                    label="WO Number"
                    value={d?.locationCard?.woNumber}
                  />
                  <Field label="Source" value={d?.locationCard?.source} />
                  <Field
                    label="PO Number"
                    value={d?.locationCard?.poNumber}
                  />
                  {d?.locationCard?.lat != null && d.locationCard.lng != null ? (
                    <div className="space-y-1.5 pt-1">
                      <PinsMap
                        pins={[{ id: detail.id, lat: d.locationCard.lat, lng: d.locationCard.lng, label: d.locationCard.location ?? detail.code, color: "#6EA8FE" }]}
                        className="h-44 w-full rounded-lg"
                      />
                      <a
                        href={`https://www.google.com/maps?q=${d.locationCard.lat},${d.locationCard.lng}`}
                        target="_blank"
                        rel="noreferrer"
                        className="font-sans text-[12px] text-[#A1A1AA] underline"
                      >
                        {d.locationCard.lat.toFixed(5)}, {d.locationCard.lng.toFixed(5)}
                      </a>
                    </div>
                  ) : (
                    <Field label="Map" value="No GPS in the client data" />
                  )}
                  {d?.photos?.length ? (
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      {d.photos.map((photo) => (
                        <a key={photo.url} href={photo.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border-[0.5px] border-[#27272A] bg-[#141414]">
                          {/* eslint-disable-next-line @next/next/no-img-element -- R2 photos, not optimised by next/image */}
                          <img src={photo.url} alt={[photo.formName, photo.columnName].filter(Boolean).join(" · ") || "Ticket photo"} loading="lazy" className="h-20 w-full object-cover" />
                          <span className="block truncate px-2 py-1 font-sans text-[11px] uppercase text-[#71717B]">{photo.columnName ?? photo.kind ?? "Photo"}</span>
                        </a>
                      ))}
                    </div>
                  ) : (
                    <Empty>No ticket photos.</Empty>
                  )}
                </div>
              </Card>

              <Card
                title="NetSuite Correction"
                right={
                  d?.netsuiteCorrection?.status ? (
                    <span className="rounded-md bg-[#3A1C1C] px-2 py-1 font-sans text-[12px] uppercase text-[#E86A6A]">
                      {d.netsuiteCorrection.status}
                      {d.netsuiteCorrection.valueLabel ? ` · ${d.netsuiteCorrection.valueLabel}` : ""}
                    </span>
                  ) : undefined
                }
              >
                <label className="block space-y-1.5">
                  <span className="font-sans text-[12px] uppercase text-[#71717B]">
                    Correction Reason
                  </span>
                  <textarea
                    className="min-h-[88px] w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#141414] px-3 py-2 font-sans text-[13px] text-[#E4E4E7] outline-none disabled:opacity-60"
                    disabled={locked || !canManage}
                    value={nsReason}
                    onChange={(e) => setNsReason(e.target.value)}
                  />
                </label>
                <label className="mt-3 block space-y-1.5">
                  <span className="font-sans text-[12px] uppercase text-[#71717B]">
                    NetSuite Reference
                  </span>
                  <input
                    className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#141414] px-3 font-sans text-[13px] uppercase text-[#E4E4E7] outline-none disabled:opacity-60"
                    disabled={locked || !canManage}
                    value={nsRef}
                    onChange={(e) => setNsRef(e.target.value)}
                  />
                </label>
                {/* No NetSuite connection: nothing can be confirmed as updated there (the API refuses it too). */}
                <button
                  type="button"
                  disabled
                  title="NetSuite isn't connected yet."
                  className="mt-3 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] py-2.5 font-sans text-[12px] uppercase text-[#71717B] opacity-60"
                >
                  Mark Updated in NetSuite
                </button>
                <p className="mt-1.5 font-sans text-[12px] uppercase text-[#71717B]">NetSuite isn&apos;t connected yet.</p>
              </Card>

              <Card title="Audit Notes">
                <div className="space-y-3">
                  {(d?.auditNotes ?? []).map((n, i) => (
                    <div
                      key={`${n.title}-${i}`}
                      className="border-l-2 border-[#27272A] pl-3"
                    >
                      <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">
                        {n.title}
                      </p>
                      <p className="font-sans text-[12px] uppercase text-[#71717B]">
                        {whenLabel(n.when)}
                        {n.detail ? ` · ${n.detail}` : ""}
                      </p>
                    </div>
                  ))}
                </div>
              </Card>
            </div>
          </div>

          <AdjustRateModal
            open={adjustOpen}
            ticket={detail}
            onClose={() => setAdjustOpen(false)}
            onApplied={() => void reload()}
          />
          <ReturnTicketForCorrectionModal
            open={returnOpen}
            ticket={detail}
            fields={fields}
            onClose={() => setReturnOpen(false)}
            onReturned={() => void reload()}
          />
        </div>
      ) : null}
    </OpsDetailStateGate>
  );
}
