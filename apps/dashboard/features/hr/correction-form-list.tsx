"use client";

import * as React from "react";
import { DashboardPagination, DashboardSearchInput, DashboardToolbarButton, cn, personCase, plainText } from "@dark-horse-safety/ui";
import { hrApi, type HrCorrectionForm } from "@/lib/hr-api";
import { useDebouncedValue } from "@/lib/use-url-search";
import { formatYardDate } from "@/lib/yard-time";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { MissingParts } from "@/features/records/missing-parts";
import { FilterChoice, useRecordData } from "@/features/records/record-list";
import { EmptyLine, RecordEmpty, RecordLink } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { ListSkeleton } from "@/features/loading/skeletons";
import { clockRange } from "./time-words";

const PAGE_SIZE = 25;
const quiet = "text-[#A1A1AA]";
export const formHref = (id: string) => `/hr/time-entries/forms/${id}`;

const COLUMNS: RecordColumn<HrCorrectionForm>[] = [
  {
    id: "date",
    header: "Date",
    className: "w-[120px]",
    cell: (form) => (
      <RecordLink href={formHref(form.id)} className="font-[510]">
        {form.day ? formatYardDate(form.day) : "No date"}
      </RecordLink>
    ),
  },
  {
    id: "person",
    header: "Person",
    className: "w-[190px]",
    cell: (form) => (
      <>
        <RecordLink href={form.person.id ? `/hr/employees/${form.person.id}` : null} className={form.person.id ? "no-underline hover:underline focus-visible:underline" : undefined}>
          {personCase(form.person.name)}
        </RecordLink>
        {form.person.id ? null : <span className={cn("block", quiet)}>Not in the staff list</span>}
      </>
    ),
  },
  { id: "asked", header: "Asked for", className: "w-[190px]", cell: (form) => clockRange(form.clockIn, form.clockOut) || <span className={quiet}>No times given</span> },
  { id: "reason", header: "Reason", cell: (form) => (form.reason ? <span className="line-clamp-2">{plainText(form.reason)}</span> : <span className={quiet}>No reason written</span>) },
];

/** The client's old time correction forms, newest first. Read-only: the file holds what was asked, not what was decided. */
export function CorrectionFormList({
  url,
  setUrl,
  typed,
  setTyped,
}: {
  url: { page: string; tech: string; year: string };
  setUrl: (patch: { page?: string; tech?: string; year?: string }) => void;
  typed: string;
  setTyped: (next: string) => void;
}) {
  const q = useDebouncedValue(typed.trim());
  const page = Math.max(1, Number(url.page) || 1);
  const asked = { q: q || undefined, tech: url.tech || undefined, year: url.year || undefined };
  const { data, error, busy, reload } = useRecordData(JSON.stringify([asked, page]), () => hrApi.correctionForms({ ...asked, page, pageSize: PAGE_SIZE }));
  if (!data) {
    return (
      <OpsDetailStateGate loading={!error} skeleton={<ListSkeleton what="the correction forms" look="bare" filters={2} cols={COLUMNS.length} records />} error={error ?? undefined} onRetry={reload}>
        {null}
      </OpsDetailStateGate>
    );
  }
  const filtered = Boolean(q || url.tech || url.year);
  const clear = () => {
    setTyped("");
    setUrl({ tech: "", year: "", page: "1" });
  };
  return (
    <div className="space-y-4">
      <EmptyLine>Client records: the time corrections people asked for on their old form. The forms do not say what was decided.</EmptyLine>
      <MissingParts of={data} onRetry={reload} />
      <div className="flex flex-wrap items-center gap-2">
        <DashboardSearchInput
          containerClassName="w-full flex-none sm:w-[300px]"
          aria-label="Search person, reason or number"
          placeholder="Search person, reason or number"
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
            if (page !== 1) setUrl({ page: "1" });
          }}
        />
        <FilterChoice label="Person" all="Everybody" value={url.tech} choices={data.choices.tech} words={personCase} onChange={(tech) => setUrl({ tech, page: "1" })} />
        <FilterChoice label="Year" all="All years" value={url.year} choices={data.choices.year} words={(year) => year} onChange={(year) => setUrl({ year, page: "1" })} />
        {filtered ? <DashboardToolbarButton onClick={clear}>Clear filters</DashboardToolbarButton> : null}
      </div>
      {data.items.length ? (
        <>
          <div aria-busy={busy} className={cn("overflow-x-auto rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 pt-3 sm:px-2 sm:pt-2 transition-opacity", busy && "pointer-events-none opacity-50")}>
            <RecordTable label="Client time correction forms" className="sm:min-w-[760px]" columns={COLUMNS} rows={data.items} getKey={(form) => form.id} rowHref={(form) => formHref(form.id)} />
          </div>
          <DashboardPagination page={page} pageSize={PAGE_SIZE} total={data.total} onPageChange={(next) => setUrl({ page: String(next) })} />
        </>
      ) : data.total ? (
        <RecordEmpty title="Nothing on this page" action={{ label: "First page", onClick: () => setUrl({ page: "1" }) }} />
      ) : filtered ? (
        <RecordEmpty icon="cycle" title="No form matches" why="No correction form matches the search and filters together." action={{ label: "Clear filters", onClick: clear }} />
      ) : (
        <RecordEmpty icon="cycle" title="No correction forms on file" />
      )}
    </div>
  );
}
