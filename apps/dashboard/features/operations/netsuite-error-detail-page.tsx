"use client";

import * as React from "react";
import Link from "next/link";
import { DashboardToolbarButton, cn } from "@dark-horse-safety/ui";
import {
  operationsApi,
  type NetsuiteErrorDetail,
} from "@/lib/operations-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import {
  useSetHeaderActions,
  useSetHeaderBreadcrumb,
} from "@/features/app-shell/header-actions-context";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { useSession } from "@/features/app-shell/session-context";
import { RecordLink } from "@/features/records/record-parts";

function Card({
  title,
  children,
  className,
}: {
  title: string;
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
      <div className="mb-3 flex items-center gap-2">
        <h2 className="font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">
          {title}
        </h2>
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

export function NetsuiteErrorDetailPage({ id }: { id: string }) {
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [detail, setDetail] = React.useState<NetsuiteErrorDetail | null>(null);
  const [busy, setBusy] = React.useState(false);
  const { user } = useSession();
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");

  useSetHeaderBreadcrumb("Operations / NetSuite Handoff / Send Detail");

  const reload = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await operationsApi.getNetsuiteError(id);
      setDetail(res.data);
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

  // Follow-up and retry only exist for a recorded send failure; retry stays disabled while NetSuite is not connected.
  useSetHeaderActions(
    detail?.hasError ? (
      <div className="flex flex-wrap gap-2">
        <DashboardToolbarButton
          disabled={busy || detail.followUp || !canManage}
          title={canManage ? undefined : "Only admins and supervisors can do this"}
          onClick={() => {
            void (async () => {
              setBusy(true);
              try {
                await operationsApi.markNetsuiteFollowUp(detail.id);
                toastSuccess("Marked for follow-up");
                await reload();
              } catch (err) {
                toastApiError(err);
              } finally {
                setBusy(false);
              }
            })();
          }}
        >
          {detail.followUp ? "Follow-Up Marked" : "Mark For Follow-Up"}
        </DashboardToolbarButton>
        <Link href="/settings/integrations">
          <DashboardToolbarButton>Open NetSuite Settings</DashboardToolbarButton>
        </Link>
        <DashboardToolbarButton
          variant="primary"
          disabled={detail.connected !== true}
          title={detail.notConnected}
        >
          Retry Send
        </DashboardToolbarButton>
      </div>
    ) : null,
    [detail, busy, reload, canManage],
  );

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
                <span
                  className={cn(
                    "rounded-md px-2.5 py-1 font-sans text-[12px] uppercase",
                    detail.hasError ? "bg-[#3A1C1C] text-[#E86A6A]" : "bg-[#27272A] text-[#A1A1AA]",
                  )}
                >
                  {detail.status}
                </span>
              </div>
              <p className="mt-2 font-sans text-[13px] uppercase text-[#71717B]">
                {detail.occurredLabel}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Link
              href="/operations/netsuite"
              className="font-sans text-[12px] uppercase text-[#71717B] hover:text-[#E4E4E7]"
            >
              ← NetSuite Handoff
            </Link>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Error Details">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="ST" value={detail.salesTicket} />
                <Field label="Client ST #" value={detail.stNumbers ?? "—"} />
                <Field
                  label="WO"
                  value={
                    detail.workOrderId ? (
                      <Link
                        href={`/operations/work-orders/${detail.workOrderId}`}
                        className="text-[#A1A1AA] underline"
                      >
                        {detail.workOrder}
                      </Link>
                    ) : (
                      detail.workOrder
                    )
                  }
                />
                <Field label="Customer" value={<RecordLink href={detail.customerId && `/crm/accounts/${detail.customerId}`}>{detail.customer}</RecordLink>} />
                <Field label="Error Code" value={detail.errorCode} />
              </div>
              <div className="mt-4">
                <p className="font-sans text-[12px] uppercase text-[#71717B]">
                  Message
                </p>
                <p
                  className={cn(
                    "mt-1 font-sans text-[13px] uppercase leading-relaxed",
                    detail.hasError ? "text-[#E86A6A]" : "text-[#A1A1AA]",
                  )}
                >
                  {detail.message}
                </p>
                {detail.notConnected ? (
                  <p className="mt-2 font-sans text-[12px] uppercase text-[#71717B]">{detail.notConnected}</p>
                ) : null}
              </div>
            </Card>

            <Card title="Sync Log">
              {detail.syncLog.length === 0 ? (
                <p className="font-sans text-[12px] uppercase text-[#71717B]">No sync attempts</p>
              ) : null}
              <ul className="space-y-3">
                {detail.syncLog.map((entry, i) => (
                  <li key={i} className="flex gap-3">
                    <span className="shrink-0 font-sans text-[12px] uppercase text-[#71717B]">
                      {entry.when}
                    </span>
                    <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">
                      {entry.text}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>

            <Card title="Affected Records">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Invoice" value={detail.affected.invoice} />
                <Field label="Amount" value={detail.affected.amountLabel ?? "—"} />
                <Field
                  label="Line Items"
                  value={String(detail.affected.lineItems)}
                />
                <Field
                  label="NetSuite Result"
                  value={
                    <span className="rounded bg-[#27272A] px-2 py-0.5 text-[#A1A1AA]">
                      {detail.affected.netsuiteResult}
                    </span>
                  }
                />
              </div>
            </Card>

            <Card title="Resolution Steps">
              {detail.resolution.length === 0 ? (
                <p className="font-sans text-[12px] uppercase text-[#71717B]">No resolution steps recorded</p>
              ) : null}
              <ol className="list-decimal space-y-2 pl-4">
                {detail.resolution.map((step, i) => (
                  <li
                    key={i}
                    className="font-sans text-[13px] uppercase leading-relaxed text-[#C8C8C8]"
                  >
                    {step}
                  </li>
                ))}
              </ol>
            </Card>
          </div>
        </div>
      ) : null}
    </OpsDetailStateGate>
  );
}
