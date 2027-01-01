"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ApiError } from "@dark-horse-safety/api-client";
import { DashboardBadge, DashboardMenuPopover, DashboardPanel, DashboardSelectField, DashboardToggle, DashboardToolbarButton, useConfirm, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import { useSetHeaderActions, useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { useSession } from "@/features/app-shell/session-context";
import { safetyRecordsApi, type SafetyPolicy } from "@/lib/safety-records-api";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";
import { toastApiError } from "@/lib/toast";
import { LoadPage, useLoadFailure } from "@/features/records/load-failed";
import { listBackHref } from "@/lib/use-url-search";
import { AckBadge } from "@/features/safety/safety-policies-page";
import { RecordSkeleton } from "@/features/loading/skeletons";

const AUDIENCES = ["ALL EMPLOYEES", "FIELD TECHNICIANS", "SUPERVISORS"];
const DEADLINES = ["7 DAYS FROM PUBLISH", "14 DAYS FROM PUBLISH", "30 DAYS FROM PUBLISH"];

function stateTone(state: string): DashboardBadgeVariant {
  if (state === "PUBLISHED" || state === "ACTIVE") return "success";
  return "operations";
}

function PanelTitle({ children }: { children: React.ReactNode }) {
  return <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>{children}</h3>;
}

export function SafetyPolicyDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params.id ? decodeURIComponent(params.id) : "";
  const router = useRouter();
  const { user } = useSession();
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [confirm, confirmDialog] = useConfirm();
  const [policy, setPolicy] = React.useState<SafetyPolicy | null>(null);
  const [notFound, setNotFound] = React.useState(false);
  const failure = useLoadFailure();
  const [more, setMore] = React.useState(false);
  const moreRef = React.useRef<HTMLButtonElement>(null);

  React.useEffect(() => {
    if (!id) return;
    safetyRecordsApi.policy(id).then((res) => setPolicy(res.data)).catch((error) => {
      if (error instanceof ApiError && error.status === 404) setNotFound(true);
      else failure.fail(error);
    });
  }, [id, failure.tries, failure.fail]);
  useSetHeaderBreadcrumb(policy ? `Safety & Compliance / Safety Policies / ${policy.name}` : null);

  const archived = policy?.status === "ARCHIVED";
  const editable = canManage && !archived;
  const save = (body: { audience?: string; reack?: boolean; deadline?: string }) =>
    policy && safetyRecordsApi.updatePolicy(policy.id, body).then((res) => setPolicy(res.data)).catch((error) => toastApiError(error));

  async function publish() {
    if (!policy || !(await confirm(`Publish ${policy.name} as a new version? It becomes the active version from today.`, { confirmLabel: "Publish" }))) return;
    safetyRecordsApi.publishPolicy(policy.id).then((res) => setPolicy(res.data)).catch((error) => toastApiError(error));
  }

  async function archive() {
    if (!policy || !(await confirm(`Archive ${policy.name}? An archived policy can't be published or changed.`, { confirmLabel: "Archive", destructive: true }))) return;
    safetyRecordsApi.archivePolicy(policy.id).then((res) => setPolicy(res.data)).catch((error) => toastApiError(error));
  }

  useSetHeaderActions(
    policy ? (
      <div className="flex flex-wrap gap-2">
        {editable ? (
          <>
            <DashboardToolbarButton ref={moreRef} onClick={() => setMore((value) => !value)}>More</DashboardToolbarButton>
            <DashboardMenuPopover open={more} onClose={() => setMore(false)} anchorRef={moreRef} items={[{ id: "archive", label: "Archive", destructive: true, onSelect: () => void archive() }]} />
          </>
        ) : null}
        <DashboardToolbarButton onClick={() => router.push(`/safety/policies/${encodeURIComponent(policy.id)}/acknowledgements`)}>View acknowledgements</DashboardToolbarButton>
        {editable ? <DashboardToolbarButton variant="primary" onClick={() => void publish()}>{policy.draft ? "Publish" : "Publish new version"}</DashboardToolbarButton> : null}
      </div>
    ) : null,
    [policy, more, editable],
  );

  if (notFound) {
    return (
      <div className="space-y-3 overflow-x-hidden bg-[#09090B] p-5">
        <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">Policy {id} doesn&apos;t exist.</p>
        <Link href={listBackHref("/safety/policies")} className="page-link text-[13px] uppercase text-[#C8C8C8]">Back to safety policies</Link>
      </div>
    );
  }

  if (!policy) {
    return <LoadPage what="policy" failure={failure} skeleton={<RecordSkeleton what="the policy" look="page" facts={0} left={[8]} right={[4, 3]} columns="lg:grid-cols-[minmax(0,1fr)_320px]" />} />;
  }

  const written = policy.content.filter((section) => section.body.trim());

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div className="min-w-0">
        <h1 className="break-words font-sans text-[22px] uppercase leading-7 text-[#E4E4E7]">{policy.name}</h1>
        <p className="mt-1 font-sans text-[14px] uppercase text-[#A1A1AA]">{policy.version} · {policy.status} · EFFECTIVE {policy.effectiveDate} · CATEGORY {policy.category}</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <DashboardBadge variant={policy.status === "ACTIVE" ? "success" : "operations"}>{policy.status}</DashboardBadge>
          <DashboardBadge variant="operations">{policy.version}</DashboardBadge>
          <AckBadge policy={policy} suffix=" ACKNOWLEDGED" />
          <DashboardBadge variant="operations">{policy.category}</DashboardBadge>
          <span className="text-xs text-[#A1A1AA]">{policy.code} · OWNER {policy.owner} · LAST REVISED {policy.lastRevised}</span>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <DashboardPanel className="min-w-0 p-4">
          <PanelTitle>Content</PanelTitle>
          <div className="mt-3 rounded-lg border-[0.5px] border-[#18181B] bg-[#141414] p-4">
            <h2 className="mb-3 text-lg text-white">{policy.name}</h2>
            {written.length ? (
              written.map((section, index) => (
                <div key={`${section.heading}-${index}`} className="mb-3">
                  <p className="text-sm font-semibold text-white">{section.heading}</p>
                  <p className="whitespace-pre-wrap break-words text-sm text-[#E4E4E7]">{section.body}</p>
                </div>
              ))
            ) : (
              <p className="text-sm uppercase text-[#A1A1AA]">No policy text yet.</p>
            )}
          </div>
        </DashboardPanel>
        <div className="min-w-0 space-y-4">
          <DashboardPanel className="space-y-3 p-4">
            <PanelTitle>Acknowledgement settings</PanelTitle>
            <DashboardSelectField label="WHO MUST ACKNOWLEDGE" value={policy.audience} disabled={!editable} onChange={(event) => save({ audience: event.target.value })} options={AUDIENCES.map((item) => ({ value: item, label: item }))} />
            <DashboardToggle label="RE-ACKNOWLEDGEMENT REQUIRED ON REVISION" checked={policy.reack} className={editable ? undefined : "pointer-events-none opacity-60"} onCheckedChange={editable ? (checked) => save({ reack: checked }) : undefined} />
            <DashboardSelectField label="ACKNOWLEDGEMENT DEADLINE" value={policy.deadline} disabled={!editable} onChange={(event) => save({ deadline: event.target.value })} options={DEADLINES.map((item) => ({ value: item, label: item }))} />
            <p className="text-[12px] uppercase text-[#A1A1AA]">Acknowledgements aren&apos;t collected in the app yet; these settings are kept for when they are.</p>
          </DashboardPanel>
          <DashboardPanel className="space-y-3 p-4">
            <PanelTitle>Version history</PanelTitle>
            {policy.versions.map((version, index) => (
              <div key={`${version.version}-${version.date}-${index}`} className="flex items-start justify-between gap-2 border-b-[0.5px] border-[#18181B] pb-2">
                <div className="min-w-0">
                  <p className="text-sm text-white">{version.version} · {version.date}</p>
                  <p className="text-[12px] text-[#A1A1AA]">{version.state} BY {version.owner} · {version.ack}</p>
                </div>
                <DashboardBadge variant={stateTone(version.state)}>{version.state}</DashboardBadge>
              </div>
            ))}
          </DashboardPanel>
          {policy.history?.length ? (
            <DashboardPanel className="space-y-3 p-4">
              <PanelTitle>Change history</PanelTitle>
              {policy.history.map((entry, index) => (
                <div key={index} className="border-b-[0.5px] border-[#18181B] pb-2">
                  <p className="text-sm text-white">{entry.text}</p>
                  <p className="text-[12px] text-[#A1A1AA]">{entry.meta}</p>
                </div>
              ))}
            </DashboardPanel>
          ) : null}
        </div>
      </div>
      {confirmDialog}
    </div>
  );
}
