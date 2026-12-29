"use client";

import * as React from "react";
import {
  DashboardBadge,
  DashboardSelectField,
  DashboardTextAreaField,
  DashboardTextField,
  DashboardToolbarButton,
  personCase,
  sentenceCase,
} from "@dark-horse-safety/ui";
import { assetUrl } from "@/lib/api";
import { hrApi, type HrTimeEntry, type HrTimeEntryDetail } from "@/lib/hr-api";
import { formatYardDateTime, formatYardTime } from "@/lib/yard-time";
import { Facts, RecordLink, RecordPanel, RecordRows, RelatedRow } from "@/features/records/record-parts";
import { clockTime, hours } from "./time-words";

// What only an entry made in the app has: breaks, positions, forms asked for, and what the office can change.

/** Runs one change, says how it went and reads the entry again. False when it failed. */
export type RunChange = (change: () => Promise<unknown>, done: string) => Promise<boolean>;
type Props = { entry: HrTimeEntryDetail; busy: boolean; run: RunChange };

/** Change the hours: the reason is required, and the old hours stay in the history. */
export function EditHours({ entry, busy, run, onClose }: Props & { onClose: () => void }) {
  const [typed, setTyped] = React.useState(String(entry.hours));
  const [reason, setReason] = React.useState("");
  const wanted = Number(typed);
  const valid = typed.trim() !== "" && wanted >= 0 && wanted <= 24;
  return (
    <RecordPanel title="Edit hours" icon="cycle">
      <div className="grid gap-3 sm:grid-cols-[160px_minmax(0,1fr)]">
        <DashboardTextField label="Hours" inputMode="decimal" value={typed} onChange={(event) => setTyped(event.target.value)} error={valid ? undefined : "0 to 24"} />
        <DashboardTextField label="Reason (required)" value={reason} onChange={(event) => setReason(event.target.value)} hint="The technician reads this. Kept in the history with the old hours" />
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <DashboardToolbarButton onClick={onClose}>Cancel</DashboardToolbarButton>
        <DashboardToolbarButton
          variant="primary"
          disabled={busy || !valid || !reason.trim()}
          onClick={() =>
            void run(() => hrApi.updateTimeEntryAdmin(entry.id, { hours: wanted, payrollHours: wanted, correctionApplied: true, correctionReason: reason.trim() }), "Hours changed").then((ok) => ok && onClose())
          }
        >
          Save hours
        </DashboardToolbarButton>
      </div>
    </RecordPanel>
  );
}

export function Breaks({ pauses }: { pauses: HrTimeEntryDetail["pauses"] }) {
  if (!pauses.length) return null;
  return (
    <div className="mt-4 border-t-[0.5px] border-[#27272A] pt-4">
      <h3 className="mb-3 font-sans text-[13px] leading-4 text-[#A1A1AA]">Breaks</h3>
      <RecordRows
        items={pauses}
        getKey={(pause) => pause.id}
        render={(pause) => (
          <RelatedRow
            title={`${formatYardTime(pause.startedAt)} – ${pause.endedAt ? formatYardTime(pause.endedAt) : "not ended"}`}
            meta={[pause.reason ? sentenceCase(pause.reason.replace(/_/g, " ")) : null, pause.note, pause.photoUrl ? <RecordLink key="photo" href={assetUrl(pause.photoUrl)}>Photo</RecordLink> : null]}
          />
        )}
      />
    </div>
  );
}

const mapUrl = (lat: number, lng: number) => `https://www.google.com/maps?q=${lat},${lng}`;

/** Where the phone was at clock-in and clock-out, against the job. Left out when no position was sent. */
export function Location({ entry }: { entry: HrTimeEntry }) {
  const spot = (lat?: number | null, lng?: number | null, miles?: number | null) =>
    lat == null || lng == null ? null : (
      <>
        <a href={mapUrl(lat, lng)} target="_blank" rel="noreferrer" className="underline decoration-[#52525B] underline-offset-2 hover:decoration-current">
          Open the map
        </a>
        {miles == null ? null : <span className="block text-[13px] text-[#A1A1AA]">{miles} mi from the job</span>}
      </>
    );
  const facts = [
    { label: entry.clockIn ? `Clock-in, ${clockTime(entry.clockIn)}` : "Clock-in", value: spot(entry.clockInLat, entry.clockInLng, entry.clockInDistanceMi) },
    { label: entry.clockOut ? `Clock-out, ${clockTime(entry.clockOut)}` : "Clock-out", value: spot(entry.clockOutLat, entry.clockOutLng, entry.clockOutDistanceMi) },
    { label: "Job site", value: spot(entry.jobLat, entry.jobLng) },
    {
      label: "Positions on the way",
      value: entry.gpsTrail?.length
        ? entry.gpsTrail.map((point) => (
            <a key={point.at} href={mapUrl(point.lat, point.lng)} target="_blank" rel="noreferrer" className="block underline decoration-[#52525B] underline-offset-2 hover:decoration-current">
              {formatYardDateTime(point.at)}
            </a>
          ))
        : null,
    },
  ];
  if (!facts.some((fact) => fact.value)) return null;
  return (
    <RecordPanel title="Location" icon="document" trailing={<DashboardBadge variant={entry.gpsFlagged ? "warning" : "offline"}>{sentenceCase(entry.gpsStatusLabel ?? entry.gpsLabel)}</DashboardBadge>}>
      <Facts items={facts} />
    </RecordPanel>
  );
}

export function FormsAskedFor({ entry }: { entry: HrTimeEntry }) {
  const forms = entry.requiredDocuments ?? [];
  if (!forms.length) return null;
  return (
    <RecordPanel title={`Forms asked for · ${entry.docsSubmitted ?? 0} of ${entry.docsRequired ?? forms.length} sent in`} icon="clipboard">
      <RecordRows
        items={forms}
        getKey={(form) => form.id}
        render={(form) => (
          <RelatedRow
            title={sentenceCase(form.name)}
            meta={[sentenceCase(form.impact.replace(/_/g, " "))]}
            trailing={<DashboardBadge variant={form.status.toUpperCase() === "SUBMITTED" ? "success" : "warning"}>{sentenceCase(form.status)}</DashboardBadge>}
          />
        )}
      />
    </RecordPanel>
  );
}

/** Only when what is paid and what is billed differ; the same hours twice say nothing. */
export function PaidAndBilled({ entry }: { entry: HrTimeEntry }) {
  const [paid, billed] = [entry.payrollHours ?? entry.hours, entry.billableHours ?? entry.hours];
  const suggested = entry.systemSuggestedHours;
  if (paid === billed && (suggested == null || suggested === entry.hours)) return null;
  return (
    <RecordPanel title="Paid and billed" icon="cycle">
      <Facts
        items={[
          { label: "Paid to the person", value: hours(paid) },
          { label: "Billed to the customer", value: hours(billed) },
          { label: "Worked out from the clock", value: suggested == null ? null : hours(suggested) },
          { label: "Why it was changed", value: entry.correctionReason },
        ]}
      />
    </RecordPanel>
  );
}

const REASONS = ["TRAVEL", "TRAINING", "STANDBY", "WEATHER", "OTHER"];
const HOURS = [0.5, 1, 1.5, 2, 2.5, 3, 4];

/** Ask the technician to correct the entry, naming the part that is not billable if there is one. */
export function AskForCorrection({ entry, busy, run }: Props) {
  const saved = entry.nonBillableReason ?? "";
  const [reason, setReason] = React.useState(saved);
  const [part, setPart] = React.useState(entry.nonBillableHours == null ? "" : String(entry.nonBillableHours));
  const [context, setContext] = React.useState(entry.nonBillableContext ?? "");
  const asked = context.trim() || (reason ? sentenceCase(reason) : "");
  return (
    <RecordPanel title="Ask for a correction" icon="clipboard">
      <div className="space-y-3">
        <DashboardTextAreaField label="What is wrong" rows={3} value={context} onChange={(event) => setContext(event.target.value)} />
        <div className="grid gap-3 sm:grid-cols-2">
          <DashboardSelectField
            label="Not billable because"
            placeholder="It is all billable"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            options={[...new Set([...(saved ? [saved] : []), ...REASONS])].map((value) => ({ value, label: sentenceCase(value.replace(/_/g, " ")) }))}
          />
          <DashboardSelectField
            label="Hours not billable"
            placeholder="Not given"
            value={part}
            onChange={(event) => setPart(event.target.value)}
            options={[...new Set([...(entry.nonBillableHours == null ? [] : [entry.nonBillableHours]), ...HOURS])].map((value) => ({ value: String(value), label: hours(value) }))}
          />
        </div>
        <DashboardToolbarButton
          disabled={busy || !asked || entry.locked}
          onClick={() =>
            void run(
              () => hrApi.requestTimeEntryCorrection(entry.id, { reason: asked, nonBillableReason: reason || undefined, nonBillableHours: part ? Number(part) : undefined, nonBillableContext: context.trim() || undefined }),
              "Asked for a correction. It shows when the phone app is opened.",
            )
          }
        >
          Send to {personCase(entry.technician.name)}
        </DashboardToolbarButton>
      </div>
    </RecordPanel>
  );
}

export function OfficeNote({ entry, busy, run }: Props) {
  const [note, setNote] = React.useState(entry.adminNote ?? "");
  return (
    <RecordPanel title="Office note" icon="document">
      {entry.notes?.length ? (
        <div className="mb-4">
          <RecordRows items={entry.notes} getKey={(item) => item.id} render={(item) => <RelatedRow title={item.text} meta={[formatYardDateTime(item.createdAt)]} />} />
        </div>
      ) : null}
      <div className="space-y-3">
        <DashboardTextAreaField label="Only the office sees this" rows={3} value={note} onChange={(event) => setNote(event.target.value)} />
        <DashboardToolbarButton disabled={busy || note === (entry.adminNote ?? "")} onClick={() => void run(() => hrApi.saveTimeEntryAdminNote(entry.id, note), "Note saved")}>
          Save note
        </DashboardToolbarButton>
      </div>
    </RecordPanel>
  );
}

/** Who did what and when, newest first. Older lines were kept without a name. */
export function EntryHistory({ entry }: { entry: HrTimeEntry }) {
  const lines = entry.editHistory ?? [];
  if (!lines.length) return null;
  return (
    <RecordPanel title={`History · ${lines.length}`} icon="activity">
      <RecordRows
        items={lines}
        getKey={(line) => line.id}
        render={(line) => <RelatedRow title={sentenceCase(line.label)} meta={[line.actor ? `By ${personCase(line.actor)}` : null, formatYardDateTime(line.at), line.detail]} />}
      />
    </RecordPanel>
  );
}
