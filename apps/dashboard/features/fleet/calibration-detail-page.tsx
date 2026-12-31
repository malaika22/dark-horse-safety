"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ApiError } from "@dark-horse-safety/api-client";
import { DashboardModal, DashboardToolbarButton, personCase, sentenceCase, useConfirm, type DashboardMenuItem } from "@dark-horse-safety/ui";
import { fleetApi, type FleetCalibrationDetail } from "@/lib/fleet-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { listBackHref } from "@/lib/use-url-search";
import { dueWords, formatYardDate, formatYardDateTime } from "@/lib/yard-time";
import { useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { useCanManage } from "@/features/app-shell/managers-only";
import { FormBody } from "@/features/forms/form-parts";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { RecordLoad, RecordPager, useRecordData } from "@/features/records/record-list";
import { EmptyLine, Facts, RecordHeader, RecordLink, RecordMenu, RecordNeighbors, RecordPanel, RecordRows, RelatedList, RelatedRow } from "@/features/records/record-parts";
import { RecordSkeleton } from "@/features/loading/skeletons";
import { fieldClass, labelClass } from "./asset-actions";
import { dueText, itemName } from "./asset-form";
import { CalibrationRow, CustomerLink, PersonLink, STATE, calibrationResult } from "./asset-tabs";
import { FormWaiting, OpenForm, useFiledForm } from "./filed-form";
import { NoteDialog } from "./note-dialog";

/** "25 PPM" from the form, as gas values are written. */
export const gasValue = (value: string) => value.replace(/PPM/g, "ppm").replace(/ % VOL/g, "% volume").replace(/ % LEL/g, "% LEL");
/** A number of its own: some lines repeat the asset number as the serial number. */
export const serialOf = (row: { serial: string | null; assetCode: string }) => (row.serial && row.serial.toUpperCase() !== row.assetCode.toUpperCase() ? row.serial : null);
export const dueLine = (row: { nextDueAt: string | null }) => (row.nextDueAt ? dueText(formatYardDate(row.nextDueAt), dueWords(row.nextDueAt)) : null);

type Dialog = "note" | "interval" | "edit";

/** Previous / Next opens another calibration in the same place: a new key starts it clean. */
export function CalibrationDetailPage({ code }: { code: string }) {
  return <CalibrationPage key={code} code={code} />;
}

function CalibrationPage({ code }: { code: string }) {
  const [version, setVersion] = React.useState(0);
  const [row, setRow] = React.useState<FleetCalibrationDetail | null>(null);
  const [error, setError] = React.useState<{ message: string; missing: boolean } | null>(null);
  useSetHeaderBreadcrumb(`Fleet / Calibration${row ? ` / ${row.assetCode}` : ""}`);

  // A reload keeps the page on screen until the new data is in.
  React.useEffect(() => {
    let live = true;
    fleetApi
      .getCalibration(code)
      .then((res) => live && setRow(res.data))
      .catch(
        (err: unknown) =>
          live && setError({ message: err instanceof Error ? err.message : "Could not load this calibration", missing: err instanceof ApiError && err.status === 404 }),
      );
    return () => {
      live = false;
    };
  }, [code, version]);
  const reload = () => {
    setError(null);
    setVersion((v) => v + 1);
  };

  if (!row) {
    return (
      <OpsDetailStateGate
        loading={!error}
        skeleton={<RecordSkeleton what="the calibration" facts={6} left={[5, 6, 3]} right={[]} />}
        error={error?.message}
        errorTitle={error?.missing ? "This calibration does not exist" : undefined}
        backHref={error?.missing ? listBackHref("/fleet/calibration") : undefined}
        onRetry={reload}
      >
        {null}
      </OpsDetailStateGate>
    );
  }
  return <Calibration row={row} version={version} reload={reload} />;
}

function problemOf(row: FleetCalibrationDetail) {
  const due = dueLine(row);
  if (row.newer) {
    return {
      tone: "warning" as const,
      text: (
        <>
          This is not the latest one.{" "}
          <RecordLink href={`/fleet/calibration/${encodeURIComponent(row.newer.code)}`}>Open the newer calibration</RecordLink>
        </>
      ),
    };
  }
  if (row.result === "FAILED") return { tone: "error" as const, text: <><strong className="font-[590]">It did not pass.</strong> It stays off until a newer calibration passes it.</> };
  if (row.status === "OUT_OF_SERVICE") return { tone: "error" as const, text: <><strong className="font-[590]">Marked out of service in the app.</strong> The form says it passed. A newer calibration puts it back.</> };
  if (row.status === "OVERDUE" && due) return { tone: "warning" as const, text: <><strong className="font-[590]">{due}.</strong> It can still be checked out, with a warning.</> };
  return null;
}

function Calibration({ row, version, reload }: { row: FleetCalibrationDetail; version: number; reload: () => void }) {
  const router = useRouter();
  const canManage = useCanManage();
  const [confirm, confirmDialog] = useConfirm();
  const [dialog, setDialog] = React.useState<Dialog | null>(null);
  const filed = useFiledForm(row.submissionNumber ? `calibration~${row.submissionNumber}` : null);
  const { name, kind } = itemName(row.assetLabel, row.assetCode);
  const result = calibrationResult(row.result);
  const { workOrder } = filed.form?.links ?? { workOrder: null };
  const job = workOrder ?? (row.woNumber ? { id: null, code: row.woNumber } : null);
  const open = (path: string) => () => router.push(path);
  const own = `/fleet/calibration/${encodeURIComponent(row.code)}`;

  async function markOut() {
    if (!(await confirm(`Mark ${row.assetCode} out of service? It can't go out until a newer calibration is recorded.`, { confirmLabel: "Mark out of service", destructive: true }))) return;
    try {
      await fleetApi.markCalibrationOutOfService(row.id);
      toastSuccess(`${row.assetCode} marked out of service`);
      reload();
    } catch (err) {
      toastApiError(err);
    }
  }

  const menu: DashboardMenuItem[] = [
    { id: "note", label: "Add a note", onSelect: () => setDialog("note") },
    ...(canManage
      ? [
          { id: "interval", label: "Change how often it is due", onSelect: () => setDialog("interval") },
          // The client's forms are read-only; a calibration recorded here can be put right, with a reason.
          ...(row.clientRecord ? [] : [{ id: "edit", label: "Edit this calibration", hint: "Changes the method, the technician and the gas lot. Needs a reason", onSelect: () => setDialog("edit") }]),
          ...(row.status === "OUT_OF_SERVICE" ? [] : [{ id: "out", label: "Mark out of service", destructive: true, onSelect: () => void markOut() }]),
        ]
      : []),
  ];

  return (
    <div data-readable className="@container/form space-y-4 bg-shell p-3 sm:p-5">
      <RecordHeader
        title={[sentenceCase(name), row.lastCalAt ? `calibrated ${formatYardDate(row.lastCalAt)}` : null].filter(Boolean).join(" · ")}
        code={row.submissionNumber ? `${sentenceCase(row.sourceForm || "Calibration form")} ${row.submissionNumber}` : row.code}
        status={{ label: result.label, variant: STATE[result.state].variant }}
        statusNote={row.status === "OVERDUE" ? null : dueLine(row)}
        clientRecord={row.clientRecord ? "From the client's form: read-only. Notes and how often it is due are kept beside it" : false}
        problem={problemOf(row)}
        neighbors={
          row.nav.index ? (
            <RecordNeighbors
              what="calibration"
              position={row.nav.index}
              total={row.nav.total}
              onPrevious={Boolean(row.nav.prevCode) && open(`/fleet/calibration/${row.nav.prevCode}`)}
              onNext={Boolean(row.nav.nextCode) && open(`/fleet/calibration/${row.nav.nextCode}`)}
            />
          ) : null
        }
        actions={
          <>
            <OpenForm id={filed.id} />
            <DashboardToolbarButton onClick={open(`${own}/certificate`)}>Certificate</DashboardToolbarButton>
            {canManage ? (
              <DashboardToolbarButton variant="primary" onClick={open(`/fleet/calibration/new?asset=${encodeURIComponent(row.assetCode)}`)}>
                New calibration
              </DashboardToolbarButton>
            ) : null}
            <RecordMenu items={menu} />
          </>
        }
        facts={[
          { label: "Asset", value: <><RecordLink href={`/fleet/assets/${encodeURIComponent(row.assetCode)}`}>{row.assetCode}</RecordLink>{kind ? `, ${sentenceCase(kind).toLowerCase()}` : ""}</> },
          { label: "Serial number", value: serialOf(row) },
          { label: "Listed on", value: row.parentTruck ? <RecordLink href={row.truckHref}>{row.parentTruck}</RecordLink> : null },
          { label: "Calibrated by", value: row.person ? <PersonLink person={row.person} /> : null },
          { label: "Job", value: job ? <RecordLink href={job.id ? `/operations/work-orders/${job.id}` : null}>{job.code}</RecordLink> : null },
          { label: "Customer", value: row.customerLink ? <CustomerLink customer={row.customerLink} /> : null },
        ]}
      />
      <Gas row={row} />
      <FormWaiting filed={filed} />
      {/* The gas bottle is said above; what is left of the form is every device it was used on. */}
      {filed.form ? <FormBody form={row.lot && !filed.form.problems.length ? { ...filed.form, sections: filed.form.sections.filter(({ title }) => title !== "Calibration gas") } : filed.form} /> : null}
      <History row={row} version={version} />
      <RelatedList
        title="Notes and changes made in the app"
        icon="activity"
        items={row.edits}
        getKey={(edit) => `${edit.at}${edit.reason}`}
        render={(edit) => <RelatedRow title={sentenceCase(edit.reason.replace(/^NOTE - /, "")).replace("->", "to")} meta={[edit.by && personCase(edit.by), formatYardDateTime(edit.at)]} />}
      />

      {dialog === "note" ? (
        <NoteDialog
          about={`Kept beside this calibration of ${row.assetCode}`}
          save={(note) => fleetApi.addCalibrationNote(row.id, note)}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            reload();
          }}
        />
      ) : null}
      {dialog === "interval" ? <IntervalDialog row={row} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); reload(); }} /> : null}
      {dialog === "edit" ? <EditDialog row={row} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); reload(); }} /> : null}
      {confirmDialog}
    </div>
  );
}

const link = "font-sans text-[14px] text-[#D4D4D8] underline decoration-[#52525B] underline-offset-2 hover:decoration-current";

/** The gas it was checked with, this device's result and the next date; the form with every device on it is below. */
function Gas({ row }: { row: FleetCalibrationDetail }) {
  const read = row.readings.some(({ reading }) => reading);
  return (
    <RecordPanel title="This device" icon="cycle">
      <div className="space-y-4">
        <Facts
          className="sm:grid-cols-4"
          items={[
            { label: "Result", value: calibrationResult(row.result).label },
            { label: "Date on the form", value: row.formDate ? `${formatYardDate(row.formDate)}. It was put right on the asset page` : null },
            { label: "Next due", value: dueLine(row) ?? "No due date: how often it is due is not set" },
            { label: "Due every", value: row.frequencyDays ? count(row.frequencyDays) : null },
            { label: "Kind of calibration", value: row.calType ? sentenceCase(row.calType) : null },
            { label: "How", value: row.method ? sentenceCase(row.method) : null },
            ...row.readings.map(({ gas, reading, expected, result }) => ({
              label: read ? gas : `${gas} in the bottle`,
              value: [reading && `Read ${gasValue(reading)}`, expected && (read ? `bottle ${gasValue(expected)}` : gasValue(expected)), result && sentenceCase(result)].filter(Boolean).join(", "),
            })),
            { label: "Gas bottle lot", value: row.lot },
            { label: "Gas bottle expires", value: row.lotExpiry ? formatYardDate(row.lotExpiry) : null },
            { label: "Bump test", value: [row.bumpGas, row.bumpResponse, row.bumpResult].filter(Boolean).map(sentenceCase).join(", ") },
            { label: "Notes", value: row.notes },
          ]}
        />
        {row.readings.length && !read ? <EmptyLine>The gas values are those printed on the calibration gas bottle. The form does not ask what the device itself read.</EmptyLine> : null}
        {row.photoUrl || row.certificateUrl ? (
          <p className="flex flex-wrap gap-4">
            {row.photoUrl ? <a href={row.photoUrl} target="_blank" rel="noreferrer" className={link}>Picture of the readings</a> : null}
            {row.certificateUrl ? <a href={row.certificateUrl} target="_blank" rel="noreferrer" className={link}>Certificate file</a> : null}
          </p>
        ) : null}
      </div>
    </RecordPanel>
  );
}
const count = (days: number) => (days === 1 ? "1 day" : `${days} days`);

/** Every calibration of this asset on the client's forms and in the app, and the inspection it failed, if any. */
function History({ row, version }: { row: FleetCalibrationDetail; version: number }) {
  const [page, setPage] = React.useState(1);
  const { data, error, reload } = useRecordData(`${row.assetCode}|${version}|${page}`, () => fleetApi.listAssetCalibrations(row.assetCode, { page, pageSize: 25 }));
  const failed = row.linkedInspection;
  return (
    <RecordPanel title={data ? `Every calibration of ${row.assetCode} · ${data.total}` : `Every calibration of ${row.assetCode}`} icon="document">
      {data ? (
        <div className="space-y-4">
          <RecordRows items={data.items} getKey={(line) => line.id} render={(line) => <CalibrationRow line={line} open={line.code === row.code} />} />
          <RecordPager page={page} total={data.total} onPage={setPage} />
          {data.current?.due ? <EmptyLine>{data.current.basis}</EmptyLine> : null}
          {failed ? (
            <p className="font-sans text-[14px] leading-5 text-[#E4E4E7]">
              It failed <RecordLink href={`/fleet/inspections/${encodeURIComponent(failed.code)}`}>an inspection{failed.dateLabel ? ` on ${sentenceCase(failed.dateLabel)}` : ""}</RecordLink>
              {failed.afterCalibration ? ", after this calibration." : ", before this calibration."}
            </p>
          ) : null}
        </div>
      ) : (
        <RecordLoad what="its calibrations" error={error} onRetry={reload} />
      )}
    </RecordPanel>
  );
}

function useSaving(onSaved: () => void) {
  const [busy, setBusy] = React.useState(false);
  const save = async (run: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await run();
      toastSuccess(done);
      onSaved();
    } catch (err) {
      toastApiError(err);
      setBusy(false);
    }
  };
  return { busy, save };
}

function IntervalDialog({ row, onClose, onSaved }: { row: FleetCalibrationDetail; onClose: () => void; onSaved: () => void }) {
  const [days, setDays] = React.useState(row.frequencyDays ? String(row.frequencyDays) : "");
  const { busy, save } = useSaving(onSaved);
  const valid = Number.isInteger(Number(days)) && Number(days) >= 1;
  return (
    <DashboardModal
      open
      onClose={onClose}
      title="Change how often it is due"
      widthClassName="max-w-xl"
      footer={
        <div className="flex justify-end gap-2">
          <DashboardToolbarButton onClick={onClose}>Cancel</DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" disabled={busy || !valid} onClick={() => void save(() => fleetApi.adjustCalibrationFrequency(row.id, Number(days)), "The next due date is updated")}>
            Save
          </DashboardToolbarButton>
        </div>
      }
    >
      <div className="space-y-3">
        <label className={labelClass}>
          Days between calibrations
          <input className={fieldClass} type="number" min={1} value={days} onChange={(event) => setDays(event.target.value)} />
        </label>
        <p className="font-sans text-[14px] leading-5 text-[#E4E4E7]">This moves the next due date of {row.assetCode}. The calibration itself does not change.</p>
      </div>
    </DashboardModal>
  );
}

function EditDialog({ row, onClose, onSaved }: { row: FleetCalibrationDetail; onClose: () => void; onSaved: () => void }) {
  const [reason, setReason] = React.useState("");
  const [method, setMethod] = React.useState(row.method);
  const [technician, setTechnician] = React.useState(row.technician);
  const [lot, setLot] = React.useState(row.lot);
  const { busy, save } = useSaving(onSaved);
  const fields = [
    ["Method", method, setMethod],
    ["Calibrated by", technician, setTechnician],
    ["Gas bottle lot", lot, setLot],
    ["Why it changes (required)", reason, setReason],
  ] as const;
  return (
    <DashboardModal
      open
      onClose={onClose}
      title="Edit this calibration"
      widthClassName="max-w-xl"
      footer={
        <div className="flex justify-end gap-2">
          <DashboardToolbarButton onClick={onClose}>Cancel</DashboardToolbarButton>
          <DashboardToolbarButton
            variant="primary"
            disabled={busy || !reason.trim()}
            onClick={() => void save(() => fleetApi.updateCalibration(row.id, { assetCode: row.assetCode, method, technician, lot, reason: reason.trim() }), "Calibration updated")}
          >
            Save
          </DashboardToolbarButton>
        </div>
      }
    >
      <div className="space-y-3">
        <p className="font-sans text-[14px] leading-5 text-[#E4E4E7]">
          This changes the calibration {row.code} of {row.assetCode}, which was recorded in the app. No client form changes. Your name and the reason are kept with it.
        </p>
        {fields.map(([label, value, set]) => (
          <label key={label} className={labelClass}>
            {label}
            <input className={fieldClass} value={value} onChange={(event) => set(event.target.value)} />
          </label>
        ))}
      </div>
    </DashboardModal>
  );
}
