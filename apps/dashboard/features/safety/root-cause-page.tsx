"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ApiError } from "@dark-horse-safety/api-client";
import { DashboardPanel, DashboardToolbarButton } from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { useSession } from "@/features/app-shell/session-context";
import { safetyRecordsApi, type RootCause } from "@/lib/safety-records-api";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";
import { RecordSkeleton } from "@/features/loading/skeletons";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { LoadPage, useLoadFailure } from "@/features/records/load-failed";

export function RootCausePage() {
  const params = useParams<{ id: string }>();
  const id = decodeURIComponent(params.id ?? "");
  const router = useRouter();
  const { user } = useSession();
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [row, setRow] = React.useState<RootCause | null>(null);
  const [notFound, setNotFound] = React.useState(false);
  const failure = useLoadFailure();
  const load = React.useCallback(() => {
    if (!id) return;
    safetyRecordsApi.rootCause(id).then((res) => setRow(res.data)).catch((error) => {
      if (error instanceof ApiError && error.status === 404) setNotFound(true);
      else failure.fail(error);
    });
  }, [id, failure.fail]);
  React.useEffect(() => { load(); }, [load, failure.tries]);
  const incidentHref = `/safety/incidents/${encodeURIComponent(id)}`;
  // Client history and a completed analysis can't be edited; the reason shows on the buttons.
  const lock = row ? row.readOnly ?? (row.complete ? "This analysis is completed." : !canManage ? "Only admins and supervisors can edit the analysis." : undefined) : undefined;
  const save = (complete: boolean) => {
    if (!row) return;
    safetyRecordsApi.saveRoot(id, { statement: row.statement, whys: row.whys, complete }).then((res) => { setRow(res.data); toastSuccess(complete ? "Analysis completed" : "Draft saved"); }).catch((error) => toastApiError(error));
  };
  useSetHeaderActions(
    row ? (
      <div className="flex gap-2">
        <DashboardToolbarButton onClick={() => router.push(incidentHref)}>Back to incident</DashboardToolbarButton>
        <DashboardToolbarButton disabled={Boolean(lock)} title={lock} onClick={() => save(false)}>Save draft</DashboardToolbarButton>
        <DashboardToolbarButton variant="primary" disabled={Boolean(lock) || !row.statement.trim()} title={lock} onClick={() => save(true)}>Complete analysis</DashboardToolbarButton>
      </div>
    ) : null,
    [row, id, lock],
  );
  if (notFound) {
    return (
      <div className="space-y-3 overflow-x-hidden bg-[#09090B] p-5">
        <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">Incident {id} doesn&apos;t exist.</p>
        <Link href="/safety/incidents" className="page-link text-[12px] uppercase text-[#C8C8C8]">Back to incidents</Link>
      </div>
    );
  }
  if (!row) {
    return <LoadPage what="root cause analysis" failure={failure} skeleton={<RecordSkeleton what="the root cause analysis" look="page" facts={0} left={[2, 5]} right={[1, 1, 1]} columns="lg:grid-cols-[minmax(0,1fr)_320px]" />} />;
  }
  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div>
        <h1 className="font-sans text-[22px] uppercase leading-7 text-[#E4E4E7]">Root cause analysis</h1>
        <p className="break-words text-xs uppercase text-[#A1A1AA]">{row.incidentId} · Investigator {row.investigator}</p>
        {row.meta ? <p className="text-xs uppercase text-[#A1A1AA]">{row.meta}</p> : null}
        {lock ? <p className="mt-1 text-xs uppercase text-[#A1A1AA]">{lock}</p> : null}
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">
          <DashboardPanel className="space-y-2 p-4">
            <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Root cause statement *</h3>
            {row.source ? <p className="text-[12px] uppercase text-[#E6D7A2]">{row.source}</p> : null}
            <textarea value={row.statement} disabled={Boolean(lock)} onChange={(event) => setRow({ ...row, statement: event.target.value })} placeholder={lock ? "Not recorded" : ""} className="w-full rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 text-sm text-white disabled:opacity-70" />
            {!lock ? <p className="text-[12px] uppercase text-[#A1A1AA]">Required before the analysis can be completed</p> : null}
            {row.complete ? <p className="text-xs uppercase text-[#3DDC97]">Analysis completed</p> : null}
          </DashboardPanel>
          <DashboardPanel className="space-y-3 p-4">
            <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>5 whys</h3>
            {lock && row.whys.every((why) => !why.a.trim()) ? <p className="text-[12px] uppercase text-[#A1A1AA]">No 5 whys recorded</p> : row.whys.map((why, index) => (
              <label key={why.q} className="block">
                <span className="text-[12px] uppercase text-[#A1A1AA]">{why.q}</span>
                <input value={why.a} disabled={Boolean(lock)} onChange={(event) => { const whys = row.whys.map((item, itemIndex) => itemIndex === index ? { ...item, a: event.target.value } : item); setRow({ ...row, whys }); }} className="mt-1 w-full rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 text-sm text-white disabled:opacity-70" />
              </label>
            ))}
          </DashboardPanel>
        </div>
        <div className="space-y-3">
          {row.factors.map((factor) => (
            <DashboardPanel key={factor.group} className="space-y-2 p-4">
              <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Contributing factors · {factor.group}</h3>
              <p className="text-sm text-[#E4E4E7]">{factor.text}</p>
              {canManage && !row.readOnly ? <DashboardToolbarButton onClick={() => safetyRecordsApi.createAction({ description: factor.text, owner: row.investigator !== "NOT RECORDED" ? row.investigator : undefined, source: "INCIDENT", sourceRef: row.incidentId }).then(() => router.push("/safety/corrective-actions")).catch((error) => toastApiError(error))}>Create corrective action</DashboardToolbarButton> : null}
            </DashboardPanel>
          ))}
        </div>
      </div>
    </div>
  );
}
