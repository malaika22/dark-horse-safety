"use client";

import * as React from "react";
import { hrApi } from "@/lib/hr-api";
import { openListTab, useUrlReady, useUrlValue } from "@/lib/use-url-search";
import { OpsDetailStateGate } from "@/features/operations/operations-states";
import { useRecordData } from "@/features/records/record-list";
import { RecordEmpty } from "@/features/records/record-parts";
import { RecordTabs } from "@/features/records/record-tabs";
import { HeadingBones, PanelBones, Skeleton, TabBones, TableBones, TileBones, ToolbarBones } from "@/features/loading/skeletons";
import { OffCycleRuns } from "./off-cycle-run-page";
import { PayrollExport } from "./payroll-export-page";
import { ADMIN_ONLY, usePayroll } from "./payroll-parts";
import { PayrollReview } from "./payroll-review-page";

/** HR → Payroll: step 1 reviews a pay cycle, step 2 exports the same one; the runs outside the cycles have a tab of their own. */
export function PayrollPage() {
  // The first render may still read the previous page's URL: wait for this page's cycle and filters.
  return useUrlReady() ? <Payroll /> : <PayrollSkeleton />;
}

function PayrollSkeleton() {
  return (
    <Skeleton what="payroll" look="records">
      <HeadingBones />
      <TabBones count={3} />
      <PanelBones icon={false} lines={3} />
      <TileBones kind="list" count={5} pairs />
      <ToolbarBones />
      <TableBones cols={7} records />
    </Skeleton>
  );
}

function Payroll() {
  const tab = useUrlValue("tab");
  // Above the steps, so both show the same people and figures of the same cycle.
  const payroll = usePayroll();
  const offCycle = useRecordData("off-cycle", hrApi.offCycleKpi);
  const { kpi, error, reload } = payroll;

  if (!kpi) {
    return error === ADMIN_ONLY ? (
      <div data-readable className="bg-shell p-3 sm:p-5">
        <RecordEmpty kind="na" title={ADMIN_ONLY} />
      </div>
    ) : (
      <OpsDetailStateGate loading={!error} skeleton={<PayrollSkeleton />} error={error ?? undefined} onRetry={reload}>
        {null}
      </OpsDetailStateGate>
    );
  }
  return (
    <div data-readable className="space-y-4 bg-shell p-3 sm:p-5">
      <h1 className="font-sans text-[18px] font-[590] text-[#E4E4E7] md:text-[22px]">Payroll</h1>
      <RecordTabs
        label="Payroll"
        value={tab}
        onChange={(next) => openListTab(next, ["cycle"])}
        tabs={[
          { id: "review", label: "1. Review", count: kpi.people, render: () => <PayrollReview payroll={payroll} /> },
          { id: "export", label: "2. Export", count: kpi.people, render: () => <PayrollExport payroll={payroll} /> },
          {
            id: "off-cycle",
            label: "Off-cycle runs",
            count: offCycle.data ? offCycle.data.pastRuns.length + offCycle.data.entriesReopened : undefined,
            render: () => <OffCycleRuns overview={offCycle.data} error={offCycle.error} onChanged={offCycle.reload} />,
          },
        ]}
      />
    </div>
  );
}
