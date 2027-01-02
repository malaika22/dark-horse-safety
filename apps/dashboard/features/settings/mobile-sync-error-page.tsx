"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { cn, DashboardDataTable, Dialog, DialogContent, type DashboardDataTableColumn } from "@dark-horse-safety/ui";
import { toastApiError, toastError, toastSuccess } from "@/lib/toast";
import { LoadPage, useLoadFailure } from "@/features/records/load-failed";
import { settingsApi, type SyncIncident } from "@/lib/settings-api";
import { AdminOnlyNote, fieldClass, settingsPageClass, SettingsPanel, useIsAdmin } from "./settings-frame";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";
import { RecordSkeleton } from "@/features/loading/skeletons";

export function MobileSyncErrorPage({ code }: { code: string }) {
  const isAdmin = useIsAdmin();
  const router = useRouter();
  const [incident, setIncident] = React.useState<SyncIncident | null>(null);
  const [advanced, setAdvanced] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [contactOpen, setContactOpen] = React.useState(false);

  const failure = useLoadFailure();
  const load = React.useCallback(() => {
    void settingsApi.syncIncident(code).then((res) => setIncident(res.data)).catch(failure.fail);
  }, [code, failure.fail]);

  React.useEffect(() => {
    load();
  }, [load, failure.tries]);

  async function toggleStep(stepId: string, done: boolean) {
    try {
      const res = await settingsApi.setIncidentStep(code, stepId, done);
      setIncident(res.data);
    } catch (error) {
      toastApiError(error);
    }
  }

  async function retry() {
    try {
      const res = await settingsApi.retryIncident(code);
      setIncident(res.data);
      toastSuccess(res.data.device.status === "OFFLINE" ? "Retry queued until the device reconnects" : "Retry requested");
    } catch (error) {
      toastApiError(error);
    }
  }

  async function discard() {
    if (!reason.trim()) {
      toastError("A reason is required to discard this item");
      return;
    }
    try {
      const res = await settingsApi.discardIncident(code, reason.trim());
      setIncident(res.data);
      setAdvanced(false);
      toastSuccess("Item discarded");
    } catch (error) {
      toastApiError(error);
    }
  }

  if (!incident) return <LoadPage what="sync error" failure={failure} skeleton={<RecordSkeleton what="the sync error" look="page" facts={0} left={[6, 4]} right={[4, 4]} columns="lg:grid-cols-[1.4fr_0.8fr]" />} />;
  const device = incident.device;
  const waiting = incident.retryMode === "WAITING";

  return (
    <div className={settingsPageClass}>
      <AdminOnlyNote />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>
            {device.technician} · {device.deviceId}
          </h3>
          <p className="mt-2 font-sans text-[12px] uppercase text-[#FB2C36]">
            <span className="mr-2 rounded-full bg-[#3B0A0D] px-2 py-1">{incident.discarded ? "DISCARDED" : "FAILED"}</span>
            {incident.occurredLabel} · {incident.statusNote}
          </p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => setContactOpen(true)} className="rounded-lg border-[0.5px] border-[#27272A] px-3 py-2 text-[12px] uppercase text-[#E4E4E7]">Contact technician</button>
          {isAdmin ? (
            <>
              <button
                type="button"
                onClick={() => void settingsApi.forceSyncDevice(device.id).then((res) => {
                  toastSuccess(res.data.deferred ? `Force sync queued for ${res.data.deviceId}` : `Sync started · ${res.data.technician} · ${res.data.deviceId}`);
                }).catch(toastApiError)}
                className="rounded-lg border-[0.5px] border-[#27272A] px-3 py-2 text-[12px] uppercase text-[#E4E4E7]"
              >
                Retry sync
              </button>
              <button
                type="button"
                disabled={waiting || incident.discarded}
                onClick={() => void retry()}
                className="rounded-lg bg-white px-3 py-2 text-[12px] font-[590] uppercase text-black disabled:bg-[#18181B] disabled:text-[#71717B]"
              >
                {waiting ? "Waiting for sign-in" : "Retry this item"}
              </button>
            </>
          ) : null}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.4fr_0.8fr]">
        <div className="flex flex-col gap-4">
          <SettingsPanel className="p-5">
            <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Error details</h3>
            <Detail label="Error code" value={`${incident.code} · ${incident.cases.find((item) => item.code === incident.code)?.title ?? ""}`} danger />
            <Detail label="Message" value={incident.message} />
            <Detail label="Technician" value={`${device.technician} · ${device.truck}`} />
            <Detail label="Device" value={incident.deviceLine} />
            <p className="mt-4 font-sans text-[12px] uppercase tracking-[0.08em] text-[#A1A1AA]">Affected items</p>
            {incident.items.map((item) => (
              <div key={item.id} className="mt-2 flex items-center justify-between rounded-lg border-[0.5px] border-[#3B0A0D]/60 bg-[#2A1618] px-3 py-2">
                <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">{item.itemType} <span className="text-[#E4E4E7]">{item.detail}</span></p>
                <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">{item.createdLabel} · {item.sizeLabel}</p>
              </div>
            ))}
          </SettingsPanel>

          <SettingsPanel className="p-5">
            <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Resolution steps</h3>
            <div className="mt-3 flex flex-col gap-2">
              {incident.steps.map((step) => (
                <label key={step.id} className={cn("flex gap-3 rounded-lg border-[0.5px] border-[#27272A] px-3 py-3", step.done && "border-[#032E15]")}>
                  <input type="checkbox" checked={step.done} disabled={!isAdmin} onChange={(event) => void toggleStep(step.id, event.target.checked)} className="mt-1" />
                  <span className="font-sans text-[13px] uppercase leading-relaxed text-[#E4E4E7]"><span className="mr-2 text-[#A1A1AA]">{step.number}</span>{step.text}</span>
                </label>
              ))}
            </div>
          </SettingsPanel>

          <SettingsPanel className="p-5">
            <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Error cases · mobile sync</h3>
            <div className="mt-3">
              <DashboardDataTable
                embedded
                packed
                columns={caseColumns(incident.code)}
                rows={incident.cases}
                getRowId={(item) => item.code}
                onRowClick={(item) => router.push(`/settings/mobile-sync/errors/${item.code}`)} rowHref={(item) => `/settings/mobile-sync/errors/${item.code}`}
              />
            </div>
          </SettingsPanel>
        </div>

        <div className="flex flex-col gap-4">
          <SettingsPanel className="p-5">
            <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Attempt log</h3>
            <div className="mt-3 flex flex-col gap-3">
              {incident.attempts.map((attempt) => (
                <div key={attempt.id}>
                  <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">{attempt.timeLabel}</p>
                  <p className={cn("font-sans text-[13px] uppercase", attempt.tone === "danger" ? "text-[#FB2C36]" : "text-[#E4E4E7]")}>{attempt.message}</p>
                </div>
              ))}
            </div>
          </SettingsPanel>

          <SettingsPanel className="p-5">
            <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Related records</h3>
            <Detail label="Work order" value={`${incident.workOrder}${incident.workOrderNote ? ` · ${incident.workOrderNote}` : ""}`} href="/operations/work-orders" />
            <Detail label="Queued with it" value={incident.queuedWith} />
            <Detail label="Device" value={`${device.deviceId} · view queue`} href={`/settings/integrations?tab=mobile-sync&open=${device.id}`} />
            <Detail label="Technician" value={`${device.technician} · contact`} onClick={() => setContactOpen(true)} />
          </SettingsPanel>

          {isAdmin ? (
            <SettingsPanel className="p-5">
              <button type="button" onClick={() => setAdvanced((open) => !open)} className="font-sans text-[13px] uppercase text-[#E4E4E7]">▸ Advanced · admin only</button>
              <p className="mt-2 font-sans text-[12px] uppercase text-[#A1A1AA]">Discard item · reason required · collapsed by default</p>
              {advanced ? (
                <div className="mt-3">
                  <textarea className={`${fieldClass} h-20 py-2 normal-case`} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Reason" />
                  <button type="button" onClick={() => void discard()} className="mt-3 rounded-lg bg-[#8F2D2D] px-3 py-2 text-[12px] uppercase text-white">Discard item</button>
                  {incident.discardReason ? <p className="mt-2 font-sans text-[12px] uppercase text-[#FB2C36]">Last reason · {incident.discardReason}</p> : null}
                </div>
              ) : null}
            </SettingsPanel>
          ) : null}
        </div>
      </div>

      {contactOpen ? (
        <Dialog open onOpenChange={(open) => !open && setContactOpen(false)}>
          <DialogContent label={`${device.technician} · ${device.truck}`} className="max-w-sm rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] p-4">
            <p className="font-sans text-[14px] font-[590] uppercase text-[#E4E4E7]">{device.technician} · {device.truck}</p>
            <p className="mt-3 font-sans text-[12px] uppercase text-[#A1A1AA]">Call</p>
            <a href={device.phone ? `tel:${device.phone}` : undefined} className={cn("font-sans text-[13px] uppercase", device.phone ? "action-link" : "text-[#E4E4E7]")}>{device.phone ?? "—"}</a>
            <p className="mt-3 font-sans text-[12px] uppercase text-[#A1A1AA]">Email</p>
            <a href={device.email ? `mailto:${device.email}` : undefined} className={cn("font-sans text-[13px] uppercase", device.email ? "action-link" : "text-[#E4E4E7]")}>{device.email ?? "—"}</a>
            <p className="mt-3 font-sans text-[12px] uppercase text-[#A1A1AA]">Last location</p>
            <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">{device.lastLocation ?? "—"}</p>
            {device.phone ? (
              <a href={`sms:${device.phone}`} className="mt-4 inline-block rounded-lg bg-white px-3 py-2 text-[12px] font-[590] uppercase text-black">
                Message
              </a>
            ) : null}
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}

const caseColumns = (currentCode: string): DashboardDataTableColumn<{ code: string; title: string; guidance: string }>[] => [
  { id: "code", header: "Code", width: "120px", cell: (item) => item.code },
  { id: "title", header: "Title", width: "220px", cell: (item) => item.title },
  { id: "guidance", header: "Guidance", width: "420px", cell: (item) => item.guidance },
  { id: "current", header: "", width: "120px", align: "right", cell: (item) => item.code === currentCode ? <span className="text-[#7DD3FC]">This error</span> : "" },
];

function Detail({ label, value, danger, href, onClick }: { label: string; value: string; danger?: boolean; href?: string; onClick?: () => void }) {
  const text = href ? (
    <Link href={href} className="action-link">{value} →</Link>
  ) : onClick ? (
    <button type="button" onClick={onClick} className="action-link">{value} →</button>
  ) : (
    <span className={danger ? "text-[#FB2C36]" : "text-[#E4E4E7]"}>{value}</span>
  );
  return (
    <div className="mt-3 grid grid-cols-[120px_1fr] gap-3">
      <p className="font-sans text-[12px] uppercase tracking-[0.08em] text-[#A1A1AA]">{label}</p>
      <p className="font-sans text-[13px] uppercase">{text}</p>
    </div>
  );
}
