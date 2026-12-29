"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  DashboardBadge,
  DashboardMenuPopover,
  DashboardModal,
  DashboardToolbarButton,
  useConfirm,
} from "@dark-horse-safety/ui";
import { useSession } from "@/features/app-shell/session-context";
import { formatYardDate, formatYardDateTime } from "@/lib/yard-time";
import { fleetBadgeTone } from "./fleet-ui";
import {
  fleetApi,
  type FleetCalibrationDetail,
} from "@/lib/fleet-api";
import { toastApiError, toastSuccess } from "@/lib/toast";

const fieldClass =
  "h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[13px] uppercase text-[#E4E4E7]";
const textareaClass =
  "min-h-[96px] w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 font-sans text-[13px] text-[#E4E4E7]";

export function CalibrationDetailPage({ code }: { code: string }) {
  const router = useRouter();
  const menuRef = React.useRef<HTMLButtonElement>(null);
  const [row, setRow] = React.useState<FleetCalibrationDetail | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [menu, setMenu] = React.useState(false);
  const [freqOpen, setFreqOpen] = React.useState(false);
  const [editOpen, setEditOpen] = React.useState(false);
  const [noteOpen, setNoteOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [confirm, confirmDialog] = useConfirm();
  const { user } = useSession();
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");

  const load = React.useCallback(() => {
    setError(null);
    fleetApi
      .getCalibration(code)
      .then((res) => setRow(res.data))
      .catch((err) => setError(err instanceof Error ? err.message : "Calibration could not be loaded"));
  }, [code]);

  React.useEffect(() => {
    load();
  }, [load]);

  function downloadCertificate() {
    if (!row) return;
    const lines = [
      `Calibration ${row.code}`,
      `Asset ${row.assetLabel} (${row.assetCode})`,
      row.serial ? `Serial ${row.serial}` : null,
      row.parentTruck ? `Truck ${row.parentTruck}` : null,
      `Result ${row.resultLabel}`,
      `Status ${row.statusLabel}`,
      row.dateLabel ? `Calibrated ${row.dateLabel}` : null,
      row.dueLabel ? `Next due ${row.dueLabel}` : null,
      row.method ? `Method ${row.method}` : null,
      row.technician ? `Technician ${row.technician}` : null,
      row.lot ? `Lot ${row.lot}` : null,
      row.lotExpiry ? `Lot expiry ${row.lotExpiry}` : null,
      ...row.readings.map((reading) =>
        `${reading.gas}: ${reading.reading || "—"} / ${reading.expected || "—"}${reading.result ? ` ${reading.result}` : ""}`,
      ),
    ].filter(Boolean);
    const blob = new Blob([lines.join("\n")], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${row.code}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  }

  if (error) return <p className="font-sans text-[13px] text-[#FF8A9A]">{error}</p>;
  if (!row) return <p className="font-sans text-[13px] uppercase text-[#71717B]">Loading calibration…</p>;

  const readings = row.readings.length
    ? row.readings.map((reading) => ({
        gas: reading.gas,
        text: [reading.reading, reading.expected].filter(Boolean).join(" / "),
        result: reading.result || "",
        calGas: Boolean(reading.expected && !reading.reading),
        sensor: row.sensors.find((sensor) => sensor.gas.toUpperCase() === reading.gas.toUpperCase()) ?? null,
      }))
    : row.sensors.map((sensor) => ({
        gas: sensor.gas,
        text: sensor.range || "No reading stored",
        result: "",
        calGas: false,
        sensor,
      }));

  return (
    <div className="space-y-4 p-5">
      {confirmDialog}
      {row.newer ? (
        <p className="rounded-lg border-[0.5px] border-[#27272A] bg-[#141414] px-4 py-2 font-sans text-[12px] uppercase text-[#E8C547]">
          A newer calibration of {row.assetCode} was recorded{row.newer.dateLabel ? ` on ${row.newer.dateLabel}` : ""}.{" "}
          <button type="button" className="underline underline-offset-2" onClick={() => router.push(`/fleet/calibration/${row.newer?.code}`)}>
            Open {row.newer.code}
          </button>
        </p>
      ) : null}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-[360px]">
          <h1 className="truncate font-sans text-[22px] uppercase leading-7 text-[#E4E4E7]" title={`${row.code} · ${row.assetLabel}`}>{row.code} · {row.assetLabel}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DashboardToolbarButton
            disabled={!row.nav.prevCode}
            onClick={() => row.nav.prevCode && router.push(`/fleet/calibration/${row.nav.prevCode}`)}
          >
            Previous
          </DashboardToolbarButton>
          <span className="font-sans text-[12px] uppercase text-[#71717B]">
            {row.nav.index ? `${row.nav.index} of ${row.nav.total} · ordered by next due` : "Earlier record · not in the list"}
          </span>
          <DashboardToolbarButton
            disabled={!row.nav.nextCode}
            onClick={() => row.nav.nextCode && router.push(`/fleet/calibration/${row.nav.nextCode}`)}
          >
            Next
          </DashboardToolbarButton>
          <DashboardToolbarButton ref={menuRef} onClick={() => setMenu((open) => !open)}>Actions</DashboardToolbarButton>
          <DashboardToolbarButton onClick={downloadCertificate}>Print certificate</DashboardToolbarButton>
          <DashboardToolbarButton onClick={() => setNoteOpen(true)}>Add note</DashboardToolbarButton>
          {canManage ? (
            <DashboardToolbarButton variant="primary" onClick={() => router.push(`/fleet/calibration/new?asset=${encodeURIComponent(row.assetCode)}`)}>
              Add new calibration
            </DashboardToolbarButton>
          ) : null}
        </div>
      </div>
      <DashboardMenuPopover
        open={menu}
        onClose={() => setMenu(false)}
        anchorRef={menuRef}
        align="right"
        items={[
          ...(canManage ? [{ id: "add", label: "Add new calibration", onSelect: () => router.push(`/fleet/calibration/new?asset=${encodeURIComponent(row.assetCode)}`) }] : []),
          { id: "cert", label: "Download certificate", onSelect: downloadCertificate },
          { id: "asset", label: `View asset · ${row.assetCode}`, onSelect: () => router.push(`/fleet/assets/${encodeURIComponent(row.assetCode)}`) },
          ...(canManage
            ? [
                { id: "freq", label: "Adjust frequency", onSelect: () => setFreqOpen(true) },
                {
                  id: "oos",
                  label: "Mark out of service",
                  destructive: true,
                  onSelect: () => {
                    void (async () => {
                      if (!(await confirm(`Mark ${row.assetCode} · ${row.assetLabel} out of service? Asset cannot deploy until cleared.`, { confirmLabel: "Mark out of service", destructive: true }))) return;
                      setBusy(true);
                      fleetApi.markCalibrationOutOfService(row.id)
                        .then(() => { toastSuccess(`${row.code} marked out of service`); load(); })
                        .catch(toastApiError)
                        .finally(() => setBusy(false));
                    })();
                  },
                },
                { id: "edit", label: "Edit record", hint: "Admins and supervisors · reason required · logged", onSelect: () => setEditOpen(true) },
              ]
            : []),
        ]}
      />

      <section className="rounded-lg border-[0.5px] border-[#27272A] bg-[#141414] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-sans text-[16px] text-[#E4E4E7]">{row.code} · {row.assetLabel}</p>
            <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">
              {[row.parentTruck, row.technician ? `Calibrated by ${row.technician}` : null, row.dateLabel].filter(Boolean).join(" · ") || "No technician or date stored"}
            </p>
          </div>
          <div className="flex gap-2">
            <DashboardBadge pill variant={fleetBadgeTone(row.resultTone)}>{row.resultLabel}</DashboardBadge>
            <DashboardBadge pill variant={fleetBadgeTone(row.statusTone)}>{row.statusLabel}</DashboardBadge>
          </div>
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-[1.4fr_0.8fr]">
        <section className="rounded-lg border-[0.5px] border-[#27272A] bg-[#141414] p-4">
          <h2 className="mb-3 font-sans text-[13px] uppercase text-[#71717B]">Calibration info</h2>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Info label="Asset" value={row.assetLabel} />
            <Info label="Serial" value={row.serial || "—"} />
            <Info label="Type" value={row.calType || "—"} />
            <Info label="Method" value={row.method || "—"} />
            <Info label="Technician" value={row.technician || "—"} />
            <Info label="Cal gas lot" value={row.lot || "—"} />
            <Info label="Cal gas expiry" value={row.lotExpiry ? formatYardDate(row.lotExpiry) : "—"} />
            <Info label="Client form" value={row.sourceForm || "—"} />
            <Info label="Submission no." value={row.submissionNumber || "—"} />
            <Info label="Work order" value={row.woNumber || "—"} />
            <Info label="Customer" value={row.customer || "—"} />
          </dl>
        </section>
        <section className="rounded-lg border-[0.5px] border-[#27272A] bg-[#141414] p-4">
          <h2 className="mb-3 font-sans text-[13px] uppercase text-[#71717B]">Dates</h2>
          <dl className="grid grid-cols-2 gap-3">
            <Info label="Last calibration" value={row.dateLabel || "—"} />
            <Info label="Next due" value={row.dueLabel || "—"} />
            <Info label="Frequency" value={row.frequencyLabel} />
            <Info label="Days left" value={row.daysLeft == null ? "—" : String(row.daysLeft)} />
          </dl>
        </section>
      </div>

      <section className="rounded-lg border-[0.5px] border-[#27272A] bg-[#141414] p-4">
        <h2 className="font-sans text-[13px] uppercase text-[#71717B]">Sensor results</h2>
        <p className="mb-3 mt-1 font-sans text-[12px] uppercase text-[#6B6B6E]">
          Cal gas = the bottle concentration on the client calibration form (the device readings were not recorded). The one pass / fail on that form is the result above. Alarm thresholds come from the asset sensor record.
        </p>
        {readings.length ? readings.map((reading) => (
          <div key={reading.gas} className="flex items-center justify-between gap-3 border-t-[0.5px] border-[#27272A] py-3">
            <div>
              <p className="font-sans text-[13px] text-[#E4E4E7]">
                {reading.gas}
                {reading.sensor && (reading.sensor.alarmLow || reading.sensor.alarmHigh) ? (
                  <span
                    className="ml-2 cursor-help text-[#8EB4FF]"
                    title={`Low alarm ${reading.sensor.alarmLow || "—"} · High alarm ${reading.sensor.alarmHigh || "—"} · From asset record · Sensors · ${row.assetCode}`}
                  >
                    info
                  </span>
                ) : null}
              </p>
              <p className="font-sans text-[12px] uppercase text-[#71717B]">{reading.calGas ? `Cal gas ${reading.text}` : reading.text}</p>
            </div>
            {reading.result ? (
              <DashboardBadge pill variant={reading.result === "FAIL" || reading.result === "FAILED" ? "error" : "success"}>
                {reading.result}
              </DashboardBadge>
            ) : reading.calGas ? null : (
              <span className="font-sans text-[12px] uppercase text-[#71717B]">Not recorded</span>
            )}
          </div>
        )) : (
          <p className="font-sans text-[13px] uppercase text-[#71717B]">No sensor readings or thresholds are stored for this asset.</p>
        )}
      </section>

      <section className="rounded-lg border-[0.5px] border-[#27272A] bg-[#141414] p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-sans text-[13px] uppercase text-[#71717B]">Certificate & history</h2>
          <DashboardToolbarButton onClick={downloadCertificate}>Download</DashboardToolbarButton>
        </div>
        {row.photoUrl ? (
          <a href={row.photoUrl} target="_blank" rel="noreferrer" className="mb-3 inline-block font-sans text-[13px] uppercase text-[#8EB4FF]">
            Readings photo
          </a>
        ) : null}
        <p className="font-sans text-[13px] text-[#E4E4E7]">Certificate {row.code}</p>
        {row.notes ? <p className="mt-2 font-sans text-[13px] uppercase text-[#C8C8C8]">{row.notes}</p> : null}
        <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">
          {[row.lot ? `Gas lot ${row.lot}` : null, row.dateLabel ? `Issued ${row.dateLabel}` : null].filter(Boolean).join(" · ") || "No lot or issue date stored"}
        </p>
        <div className="mt-4 space-y-2">
          {row.previous ? (
            <History
              label="Previous calibration"
              value={`${row.previous.dateLabel ?? "—"} · ${row.previous.resultLabel}`}
              onOpen={() => router.push(`/fleet/calibration/${row.previous?.code}`)}
            />
          ) : null}
          {row.bump ? (
            <History
              label="Bump test"
              value={`${row.bump.dateLabel ?? "—"} · ${row.bump.resultLabel}`}
              onOpen={() => router.push(`/fleet/inspections/${row.bump?.code}`)}
            />
          ) : null}
          {row.linkedInspection ? (
            <History
              label="Linked inspection"
              value={`${row.linkedInspection.code} · ${row.linkedInspection.resultLabel} ${row.linkedInspection.dateLabel ?? ""}`}
              onOpen={() => router.push(`/fleet/inspections/${row.linkedInspection?.code}`)}
            />
          ) : null}
          {row.linkedInspection?.afterCalibration ? (
            <p className="font-sans text-[12px] uppercase text-[#E8C547]">
              This calibration was current when {row.linkedInspection.code} failed on {row.linkedInspection.dateLabel}.
            </p>
          ) : null}
          {row.history?.length ? (
            <div className="rounded-lg border-[0.5px] border-[#27272A] px-3 py-2">
              <p className="mb-1 font-sans text-[12px] uppercase text-[#71717B]">Calibration history · {row.history.length}</p>
              {row.history.map((item, index) => (
                <p key={`${item.date}-${index}`} className="font-sans text-[12px] uppercase text-[#C8C8C8]">
                  {[item.date ? formatYardDate(item.date) : null, item.result, item.technician, item.customer].filter(Boolean).join(" · ")}
                </p>
              ))}
            </div>
          ) : null}
          {row.edits.map((edit, index) => (
            <p key={`${edit.at}-${index}`} className="font-sans text-[12px] uppercase text-[#71717B]">
              Logged {formatYardDateTime(edit.at)}{edit.by ? ` · ${edit.by}` : ""} · {edit.reason}
            </p>
          ))}
        </div>
      </section>

      <FrequencyModal
        open={freqOpen}
        days={row.frequencyDays}
        busy={busy}
        onClose={() => setFreqOpen(false)}
        onSave={(days) => {
          setBusy(true);
          fleetApi.adjustCalibrationFrequency(row.id, days)
            .then(() => { toastSuccess(`${row.code} frequency updated`); setFreqOpen(false); load(); })
            .catch(toastApiError)
            .finally(() => setBusy(false));
        }}
      />
      <EditModal
        open={editOpen}
        row={row}
        busy={busy}
        onClose={() => setEditOpen(false)}
        setBusy={setBusy}
        onSaved={() => { setEditOpen(false); load(); }}
      />
      <NoteModal
        open={noteOpen}
        busy={busy}
        onClose={() => setNoteOpen(false)}
        onSave={(note) => {
          setBusy(true);
          fleetApi.addCalibrationNote(row.id, note)
            .then(() => { toastSuccess(`Note logged on ${row.code}`); setNoteOpen(false); load(); })
            .catch(toastApiError)
            .finally(() => setBusy(false));
        }}
      />
    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="font-sans text-[12px] uppercase text-[#71717B]">{label}</dt>
      <dd className="mt-1 font-sans text-[13px] uppercase text-[#E4E4E7]">{value}</dd>
    </div>
  );
}

function History({ label, value, onOpen }: { label: string; value: string; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="flex w-full items-center justify-between rounded-lg border-[0.5px] border-[#27272A] px-3 py-2 text-left">
      <span className="font-sans text-[12px] uppercase text-[#71717B]">{label}</span>
      <span className="font-sans text-[13px] uppercase text-[#8EB4FF]">{value}</span>
    </button>
  );
}

function FrequencyModal({
  open, days, busy, onClose, onSave,
}: {
  open: boolean;
  days: number | null;
  busy: boolean;
  onClose: () => void;
  onSave: (days: number) => void;
}) {
  const [value, setValue] = React.useState(days == null ? "" : String(days));
  React.useEffect(() => setValue(days == null ? "" : String(days)), [days, open]);
  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Adjust frequency"
      footer={
        <div className="flex justify-end gap-2">
          <DashboardToolbarButton onClick={onClose}>Cancel</DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" disabled={busy || !(Number(value) >= 1)} onClick={() => onSave(Number(value))}>Save</DashboardToolbarButton>
        </div>
      }
    >
      <label className="font-sans text-[12px] uppercase text-[#71717B]">Frequency in days
        <input className={fieldClass} type="number" min={1} value={value} onChange={(e) => setValue(e.target.value)} />
      </label>
    </DashboardModal>
  );
}

function EditModal({
  open, row, busy, setBusy, onClose, onSaved,
}: {
  open: boolean;
  row: FleetCalibrationDetail;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [reason, setReason] = React.useState("");
  const [method, setMethod] = React.useState(row.method);
  const [technician, setTechnician] = React.useState(row.technician);
  const [lot, setLot] = React.useState(row.lot);
  React.useEffect(() => {
    setReason("");
    setMethod(row.method);
    setTechnician(row.technician);
    setLot(row.lot);
  }, [row, open]);
  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title={`Edit ${row.code}`}
      footer={
        <div className="flex justify-end gap-2">
          <DashboardToolbarButton onClick={onClose}>Cancel</DashboardToolbarButton>
          <DashboardToolbarButton
            variant="primary"
            disabled={busy || !reason.trim()}
            onClick={() => {
              setBusy(true);
              fleetApi.updateCalibration(row.id, {
                assetCode: row.assetCode,
                method,
                technician,
                lot,
                reason: reason.trim(),
              }).then(() => { toastSuccess(`${row.code} updated`); onSaved(); }).catch(toastApiError).finally(() => setBusy(false));
            }}
          >
            Save record
          </DashboardToolbarButton>
        </div>
      }
    >
      <div className="space-y-3">
        <label className="block font-sans text-[12px] uppercase text-[#71717B]">Reason
          <input className={fieldClass} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Required · this is logged" />
        </label>
        <label className="block font-sans text-[12px] uppercase text-[#71717B]">Method
          <input className={fieldClass} value={method} onChange={(e) => setMethod(e.target.value)} />
        </label>
        <label className="block font-sans text-[12px] uppercase text-[#71717B]">Technician
          <input className={fieldClass} value={technician} onChange={(e) => setTechnician(e.target.value)} />
        </label>
        <label className="block font-sans text-[12px] uppercase text-[#71717B]">Cal gas lot
          <input className={fieldClass} value={lot} onChange={(e) => setLot(e.target.value)} />
        </label>
      </div>
    </DashboardModal>
  );
}

function NoteModal({
  open, busy, onClose, onSave,
}: {
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onSave: (note: string) => void;
}) {
  const [note, setNote] = React.useState("");
  React.useEffect(() => { if (open) setNote(""); }, [open]);
  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="Add note"
      footer={
        <div className="flex justify-end gap-2">
          <DashboardToolbarButton onClick={onClose}>Cancel</DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" disabled={busy || !note.trim()} onClick={() => onSave(note.trim())}>Log note</DashboardToolbarButton>
        </div>
      }
    >
      <label className="block font-sans text-[12px] uppercase text-[#71717B]">Note
        <textarea className={textareaClass} rows={4} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
    </DashboardModal>
  );
}
