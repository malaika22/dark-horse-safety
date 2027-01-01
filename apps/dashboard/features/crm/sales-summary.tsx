"use client";

import * as React from "react";
import { DashboardToolbarButton, nameCase, personCase, plainText, sentenceCase } from "@dark-horse-safety/ui";
import { crmApi, type CrmListParams, type CrmSalesActivitySummary } from "@/lib/crm-api";
import { WAY_KIND, WAY_WORDS } from "@/lib/sales-activity-words";
import { RED } from "@/features/dashboard/cockpit-ui";
import { Quiet, ShortLists, link } from "@/features/dashboard/dashboard-parts";
import { dayText } from "@/features/dashboard/period-picker";
import { RecordLoad, useRecordData } from "@/features/records/record-list";
import { RecordEmpty, RecordLink, RecordPanel, RecordRows, RelatedList, RelatedRow } from "@/features/records/record-parts";
import { RecordTable, type RecordColumn } from "@/features/records/record-table";
import { CardBones, PanelBones, Skeleton } from "@/features/loading/skeletons";
import type { SalesFilters } from "./sales-activity-page";

type Pick = (patch: Partial<SalesFilters>) => void;
type RepRow = CrmSalesActivitySummary["byRep"][number];
type StepRow = CrmSalesActivitySummary["nextSteps"][number];

/** The next step as the rep chose it on the form. */
export const nextStepWords = (next: string) => (/^other$/i.test(next.trim()) ? "Something else, see the note" : sentenceCase(next));

/** A number that opens the list with exactly those rows; an empty cell for none. */
function Num({ n, label, onOpen }: { n: number; label: string; onOpen: () => void }) {
  if (!n) return null;
  return (
    <button type="button" aria-label={`${n} ${label}. Show them`} onClick={onOpen} className={`tabular-nums ${link}`}>
      {n.toLocaleString("en-US")}
    </button>
  );
}

const About = ({ children }: { children: React.ReactNode }) => <p className="-mt-2 mb-4 font-sans text-[13px] leading-5 text-[#A1A1AA]">{children}</p>;

/** The Summary tab: the dates and filters of the list, and every number opens the list with those rows. */
export function SalesSummary({ params, version, onPick }: { params: CrmListParams; version: number; onPick: Pick }) {
  // The figure picked on top is of the list only.
  const asked = { ...params, way: undefined, show: undefined };
  const { data, error, reload } = useRecordData(JSON.stringify([asked, version]), () => crmApi.salesActivitiesSummary(asked));
  if (!data) return <RecordLoad what="the summary" error={error} onRetry={reload} skeleton={<Skeleton what="the summary"><PanelBones /><CardBones count={4} className="xl:grid-cols-2" /></Skeleton>} />;
  const { callBack, byRep, nextSteps, followUps, tasks } = data;
  return (
    <div className="space-y-4">
      {!data.total ? <RecordEmpty icon="activity" title="Nothing was logged in these dates" later="Choose other dates or fewer filters to see who did what." /> : null}
      {callBack.total ? <CallBack callBack={callBack} onPick={onPick} /> : null}
      {byRep.length ? <ByRep rows={byRep} ways={data.ways.map(({ way }) => way)} onPick={onPick} /> : null}
      {nextSteps.length ? <NextSteps rows={nextSteps} onPick={onPick} /> : null}
      <ShortLists>
        {followUps.length ? (
          <RelatedList
            key="followUps"
            title="Follow-ups"
            icon="cycle"
            items={followUps}
            getKey={(row) => row.id}
            render={(row) => (
              <RelatedRow title={<RecordLink href={`/crm/sales/${row.id}`}>{row.customer ? nameCase(row.customer) : row.subject || row.activityCode}</RecordLink>} meta={[row.customer ? row.subject : null]} trailing={<Due {...row} />} />
            )}
          />
        ) : null}
        {tasks.length ? (
          <RelatedList
            key="tasks"
            title="Open tasks"
            icon="clipboard"
            items={tasks}
            getKey={(row) => row.id}
            render={(row) => <RelatedRow title={<RecordLink href={`/crm/tasks/${row.id}`}>{row.title}</RecordLink>} meta={[row.customer ? nameCase(row.customer) : null]} trailing={<Due {...row} />} />}
          />
        ) : null}
      </ShortLists>
    </div>
  );
}

const Due = ({ due, late }: { due: string | null; late: boolean }) => (due ? <span style={{ color: late ? RED : undefined }}>{late ? `Was due ${dayText(due)}` : `Due ${dayText(due)}`}</span> : null);

function CallBack({ callBack, onPick }: { callBack: CrmSalesActivitySummary["callBack"]; onPick: Pick }) {
  return (
    <RecordPanel
      title={`Companies to call back · ${callBack.total}`}
      icon="lightning"
      trailing={callBack.total > callBack.rows.length ? <DashboardToolbarButton onClick={() => onPick({ show: "callBack" })}>See all {callBack.total}</DashboardToolbarButton> : null}
    >
      <About>The rep scored them 4 or 5 out of 5, and no quote or job is on file since. Newest first.</About>
      <RecordRows
        items={callBack.rows}
        getKey={(row) => row.id}
        render={(row) => (
          <RelatedRow
            title={
              <>
                <RecordLink href={`/crm/sales/${row.id}`}>{nameCase(row.company?.name ?? "")}</RecordLink>
                {row.contact ? <Quiet> · {personCase(row.contact)}</Quiet> : null}
              </>
            }
            meta={[row.next ? `Next step: ${nextStepWords(row.next)}` : "No next step written", row.notes?.trim() ? plainText(row.notes.trim()) : null]}
            trailing={
              <>
                {dayText(row.day)}
                <span className="block text-[13px] text-[#A1A1AA]">{[row.rep ? personCase(row.rep.name) : null, `Potential ${row.potential}`].filter(Boolean).join(" · ")}</span>
              </>
            }
          />
        )}
      />
    </RecordPanel>
  );
}

function ByRep({ rows, ways, onPick }: { rows: RepRow[]; ways: CrmSalesActivitySummary["ways"][number]["way"][]; onPick: Pick }) {
  const name = (row: RepRow) => (row.id === "unassigned" ? "No rep named" : personCase(row.name));
  const number = (id: string, header: string, n: (row: RepRow) => number, patch: Partial<SalesFilters>): RecordColumn<RepRow> => ({
    id,
    header,
    align: "right",
    cell: (row) => (n(row) ? <Num n={n(row)} label={`${header}, ${name(row)}`} onOpen={() => onPick({ rep: row.id, ...patch })} /> : null),
  });
  return (
    <RecordPanel title="By rep" icon="chart">
      <About>The ways of contact add up to the total. A company counts once per rep.</About>
      <div className="overflow-x-auto">
        <RecordTable
          label="Sales activity by rep"
          className="sm:min-w-[760px]"
          rows={rows}
          getKey={(row) => row.id}
          columns={[
            { id: "rep", header: "Rep", cell: name },
            ...ways.map((way) => ({ ...number(way, WAY_WORDS[way], (row) => row.ways.find((own) => own.way === way)?.n ?? 0, { way }), kind: WAY_KIND[way] })),
            number("total", "Total", (row) => row.total, {}),
            number("companies", "Companies", (row) => row.companies, { show: "companies" }),
            number("potential", "Potential 4 or 5", (row) => row.potential, { show: "potential" }),
          ]}
        />
      </div>
    </RecordPanel>
  );
}

function NextSteps({ rows, onPick }: { rows: StepRow[]; onPick: Pick }) {
  return (
    <RecordPanel title="Next steps the reps wrote" icon="clipboard">
      <About>Still open: no later contact, quote or job with that company is on file.</About>
      <RecordTable
        label="Next steps"
        rows={rows}
        getKey={(row) => row.next}
        columns={[
          { id: "next", header: "Next step", cell: (row) => nextStepWords(row.next) },
          { id: "total", header: "Written", align: "right", strong: true, cell: (row) => <Num n={row.total} label={nextStepWords(row.next)} onOpen={() => onPick({ nextAction: row.next })} /> },
          { id: "open", header: "Still open", align: "right", cell: (row) => (row.open ? <Num n={row.open} label={`${nextStepWords(row.next)}, still open`} onOpen={() => onPick({ nextAction: row.next, show: "open" })} /> : null) },
        ]}
      />
    </RecordPanel>
  );
}
