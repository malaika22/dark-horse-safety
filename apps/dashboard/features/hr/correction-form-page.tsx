"use client";

import * as React from "react";
import { nameCase, personCase, plainText } from "@dark-horse-safety/ui";
import { ApiError } from "@dark-horse-safety/api-client";
import { hrApi, type HrCorrectionForm, type HrCorrectionFormDetail } from "@/lib/hr-api";
import { formatYardDate } from "@/lib/yard-time";
import { useSetHeaderActions, useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { MissingParts } from "@/features/records/missing-parts";
import { useRecordData } from "@/features/records/record-list";
import { EmptyLine, Facts, RecordHeader, RecordLink, RecordMissing, RecordPanel, RelatedList, RelatedRow } from "@/features/records/record-parts";
import { RecordSkeleton } from "@/features/loading/skeletons";
import { formHref } from "./correction-form-list";
import { clockRange, clockTime, hours } from "./time-words";

const dayOf = (form: HrCorrectionForm) => (form.day ? formatYardDate(form.day) : "No date on the form");

/** One of the client's old time correction forms, next to the time the person has on that day. */
export function CorrectionFormPage({ formId }: { formId: string }) {
  const [missing, setMissing] = React.useState(false);
  const { data: form, error, reload } = useRecordData(formId, () =>
    hrApi.correctionForm(formId).catch((err: unknown) => {
      setMissing(err instanceof ApiError && err.status === 404);
      throw err;
    }),
  );
  const name = form ? personCase(form.person.name) : "";
  useSetHeaderBreadcrumb(form ? `Employees & HR / Time Entries / Edit requests / ${name}` : "Employees & HR / Time Entries / Edit requests");
  useSetHeaderActions(null, [formId]);
  if (!form) {
    return (
      <OpsDetailStateGate
        loading={!error}
        skeleton={<RecordSkeleton what="the correction form" left={[2]} right={[3]} />}
        error={error ?? undefined}
        errorTitle={missing ? "Correction form not found" : undefined}
        backHref={missing ? "/hr/time-entries?tab=edit-requests&status=HISTORY" : undefined}
        onRetry={missing ? undefined : reload}
      >
        {null}
      </OpsDetailStateGate>
    );
  }
  const theirs = form.person.id ?? `name:${form.person.name.trim().toLowerCase()}`;
  return (
    <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
      <RecordHeader
        code="Time correction form"
        title={`${name}, ${dayOf(form)}`}
        clientRecord="From the client's old forms: read-only"
        facts={[
          { label: "Person", value: <RecordLink href={form.person.id ? `/hr/employees/${form.person.id}` : null}>{name}</RecordLink> },
          { label: "Clock-in asked for", value: form.clockIn ? clockTime(form.clockIn) : null },
          { label: "Clock-out asked for", value: form.clockOut ? clockTime(form.clockOut) : null },
          { label: "Submission", value: form.number },
          {
            label: "Sent from",
            value: form.gps ? (
              <a href={`https://www.google.com/maps?q=${form.gps.lat},${form.gps.lon}`} target="_blank" rel="noreferrer" className="underline decoration-[#52525B] underline-offset-2 hover:decoration-current">
                Open the map
              </a>
            ) : null,
          },
        ]}
      />
      <MissingParts of={form} onRetry={reload} />
      <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
        <div className="min-w-0 space-y-4">
          <RecordPanel title="Reason" icon="document">
            {form.reason ? <p className="whitespace-pre-line break-words font-sans text-[14px] leading-6 text-[#E4E4E7]">{plainText(form.reason)}</p> : <EmptyLine>No reason written on the form</EmptyLine>}
          </RecordPanel>
          <RelatedList title="Also asked for on this form" icon="cycle" items={form.sameForm} getKey={(other) => other.id} render={(other) => <FormRow form={other} />} />
        </div>
        <div className="min-w-0 space-y-4">
          <SameDay form={form} />
          {form.personForms > 1 ? (
            <p className="font-sans text-[14px] leading-5 text-[#E4E4E7]">
              <RecordLink href={`/hr/time-entries?tab=edit-requests&status=HISTORY&tech=${encodeURIComponent(theirs)}`}>All {form.personForms.toLocaleString("en-US")} correction forms by {name}</RecordLink>
            </p>
          ) : null}
        </div>
      </div>
      <RecordMissing
        openTab={() => undefined}
        items={[
          { text: "The form does not say what was decided" },
          !form.person.id && { text: "This name is not in the staff list" },
          Boolean(form.person.id) && !form.entries.length && { text: "No time entry on file for that day" },
          !form.gps && { text: "No position sent with it" },
        ]}
      />
    </div>
  );
}

function FormRow({ form }: { form: HrCorrectionForm }) {
  return <RelatedRow title={<RecordLink href={formHref(form.id)}>{dayOf(form)}</RecordLink>} meta={[form.reason ? plainText(form.reason) : null]} trailing={clockRange(form.clockIn, form.clockOut) || null} />;
}

/** The time on file that day beside what was asked, as facts: nothing tells whether one led to the other. */
function SameDay({ form }: { form: HrCorrectionFormDetail }) {
  if (!form.entries.length) return null;
  return (
    <RecordPanel title="Time on file that day" icon="cycle">
      <Facts items={[{ label: "Asked for on the form", value: clockRange(form.clockIn, form.clockOut) || null }]} className="mb-4" />
      <div className="space-y-3 font-sans text-[14px] leading-5 text-[#E4E4E7]">
        {form.entries.map((entry) => (
          <RelatedRow
            key={entry.id}
            title={<RecordLink href={`/hr/time-entries/${entry.id}`}>{clockRange(entry.clockIn, entry.clockOut) || "Only hours given"}</RecordLink>}
            meta={[entry.customerName ? nameCase(entry.customerName) : null, entry.repeated ? "Repeated, not counted" : null]}
            trailing={hours(entry.hours)}
          />
        ))}
      </div>
    </RecordPanel>
  );
}
