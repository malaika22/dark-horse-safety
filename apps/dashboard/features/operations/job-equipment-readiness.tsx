"use client";

import { DashboardBadge, cn, sentenceCase, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import { crmApi, type CrmJobRequirement } from "@/lib/crm-api";
import { RecordLoad, useRecordData } from "@/features/records/record-list";
import { RecordLink, RecordPanel, RecordRows, RelatedRow } from "@/features/records/record-parts";

const STATE: Record<CrmJobRequirement["state"], DashboardBadgeVariant> = { READY: "success", ATTENTION: "warning", BLOCKED: "error", NOT_FOUND: "warning" };
const TONE: Record<string, DashboardBadgeVariant> = { success: "success", warning: "warning", error: "error", danger: "error" };
const assetHref = (code: string) => `/fleet/assets/${encodeURIComponent(code)}`;

/** The equipment the rules ask for on this job, against its trucks and what is on the job. `on` names what it depends on. */
export function JobEquipmentReadiness({ jobId, on }: { jobId: string; on: string }) {
  const { data, error, reload } = useRecordData(`${jobId} ${on}`, () => crmApi.getWorkOrderEquipmentReadiness(jobId));
  const toFix = data?.required.filter((row) => row.state !== "READY").length ?? 0;
  return (
    <RecordPanel
      title="Equipment readiness"
      icon="lightning"
      trailing={<RecordLink href="/fleet/assets" className="font-sans text-[12px] text-[#A1A1AA]">View assets</RecordLink>}
    >
      {!data ? (
        <RecordLoad what="equipment readiness" error={error} onRetry={reload} />
      ) : (
        <div className="space-y-4">
          {data.trucks.length ? (
            data.trucks.map((truck) => (
              <div key={truck.name} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-3">
                <div className="min-w-[180px] flex-1">
                  <div className="flex flex-wrap items-center gap-2 font-sans text-[13px] text-[#E4E4E7]">
                    <RecordLink href={truck.id ? `/fleet/trucks/${truck.id}` : null}>{truck.name}</RecordLink>
                    {truck.status ? <DashboardBadge variant={TONE[truck.status.tone] ?? "neutral"}>{sentenceCase(truck.status.label)}</DashboardBadge> : <DashboardBadge variant="neutral">Not on the fleet list</DashboardBadge>}
                  </div>
                  {truck.readiness == null ? null : (
                    <div role="progressbar" aria-label={`Readiness of ${truck.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={truck.readiness} className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#27272A]">
                      <div className={cn("h-full rounded-full", truck.readiness >= 85 ? "bg-[#34C759]" : "bg-[#E8A84A]")} style={{ width: `${truck.readiness}%` }} />
                    </div>
                  )}
                </div>
                {truck.readiness == null ? null : <span className="font-sans text-[14px] tabular-nums text-[#E4E4E7]">{truck.readiness}%</span>}
              </div>
            ))
          ) : (
            <p className="font-sans text-[13px] text-[#A1A1AA]">No truck on this job yet. A truck comes with the technician it is dispatched with.</p>
          )}
          {data.required.length ? (
            <>
              <RecordRows
                items={data.required}
                getKey={(row) => row.id}
                render={(row) => (
                  <RelatedRow
                    title={`${sentenceCase(row.equipment)}${row.needed > 1 ? ` × ${row.needed}` : ""}`}
                    meta={[
                      row.assets.length ? (
                        <>
                          {row.assets.slice(0, 5).map((code, index) => (
                            <span key={code}>
                              {index ? ", " : null}
                              <RecordLink href={assetHref(code)}>{code}</RecordLink>
                            </span>
                          ))}
                          {row.assets.length > 5 ? ` and ${row.assets.length - 5} more` : null}
                        </>
                      ) : null,
                      row.substitute ? `${row.substitute} is a substitute` : null,
                      row.condition ? `Only when: ${row.condition}` : null,
                    ]}
                    trailing={<DashboardBadge variant={STATE[row.state]}>{sentenceCase(row.label)}</DashboardBadge>}
                  />
                )}
              />
              {toFix ? (
                <p role="status" className="rounded-lg border-[0.5px] border-[#FFB900]/40 bg-[#461901]/40 px-3 py-2 font-sans text-[13px] text-[#FFB900]">
                  {toFix === 1 ? "1 required item needs" : `${toFix} required items need`} attention before dispatch.
                </p>
              ) : null}
              <p className="font-sans text-[13px] leading-5 text-[#A1A1AA]">
                Equipment on the job&apos;s truck counts by itself. Items are matched by their type, name or model, so &quot;Not found&quot; can also mean it is listed under another name. This is a reminder: it does not stop the dispatch.{" "}
                <RecordLink href="/fleet/required-equipment-rules">Required equipment rules</RecordLink>
              </p>
            </>
          ) : (
            <p className="font-sans text-[13px] leading-5 text-[#A1A1AA]">
              {data.jobType?.trim() ? `No required equipment is set for ${sentenceCase(data.jobType)}. ` : "This job has no job type, so no equipment rule applies to it. "}
              <RecordLink href="/fleet/required-equipment-rules">Required equipment rules</RecordLink>
            </p>
          )}
        </div>
      )}
    </RecordPanel>
  );
}
