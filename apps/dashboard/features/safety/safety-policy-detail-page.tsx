"use client";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import { DashboardBadge, DashboardMenuPopover, DashboardPanel, DashboardSelectField, DashboardToggle, DashboardToolbarButton, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import { useSetHeaderActions, useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { safetyRecordsApi, type SafetyPolicy } from "@/lib/safety-records-api";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";
import { toastApiError } from "@/lib/toast";

function stateTone(state: string): DashboardBadgeVariant {
  if (state === "PUBLISHED" || state === "ACTIVE") return "success";
  return "operations";
}

export function SafetyPolicyDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [policy, setPolicy] = React.useState<SafetyPolicy | null>(null);
  const [mode, setMode] = React.useState<"text" | "pdf">("text");
  const [more, setMore] = React.useState(false);
  const moreRef = React.useRef<HTMLButtonElement>(null);

  const load = React.useCallback(() => {
    if (!params.id) return;
    safetyRecordsApi.policy(params.id).then((res) => setPolicy(res.data)).catch((error) => toastApiError(error));
  }, [params.id]);

  React.useEffect(() => { load(); }, [load]);
  useSetHeaderBreadcrumb(policy ? `Safety & Compliance / Safety Policies / ${policy.name}` : null);

  useSetHeaderActions(
    policy ? (
      <div className="flex flex-wrap gap-2">
        <DashboardToolbarButton ref={moreRef} onClick={() => setMore((value) => !value)}>More</DashboardToolbarButton>
        <DashboardMenuPopover open={more} onClose={() => setMore(false)} anchorRef={moreRef} items={[
          { id: "edit", label: "Edit draft", onSelect: () => setMode("text") },
          { id: "archive", label: "Archive", onSelect: () => safetyRecordsApi.archivePolicy(policy.id).then((res) => setPolicy(res.data)).catch((error) => toastApiError(error)) },
          { id: "pdf", label: "Export PDF", onSelect: () => window.print() },
        ]} />
        <DashboardToolbarButton onClick={() => router.push(`/safety/policies/${policy.id}/acknowledgements`)}>View acknowledgements</DashboardToolbarButton>
        <DashboardToolbarButton variant="primary" onClick={() => safetyRecordsApi.publishPolicy(policy.id).then((res) => setPolicy(res.data)).catch((error) => toastApiError(error))}>Publish new version</DashboardToolbarButton>
      </div>
    ) : null,
    [policy, more],
  );

  if (!policy) {
    return (
      <div className="overflow-x-hidden bg-[#09090B] p-5">
        <p className="font-sans text-[13px] uppercase text-[#71717B]">Loading policy...</p>
      </div>
    );
  }

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div>
        <h1 className="font-sans text-[18px] font-[590] uppercase leading-none text-[#E4E4E7] md:text-[22px]">{policy.name}</h1>
        <p className="text-xs uppercase tracking-wide text-[#71717B]">{policy.version} · {policy.status} · EFFECTIVE {policy.effectiveDate} · CATEGORY {policy.category}</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <DashboardBadge pill variant="success">{policy.status}</DashboardBadge>
          <DashboardBadge pill variant="operations">{policy.version}</DashboardBadge>
          <DashboardBadge pill variant={policy.acknowledged < policy.required ? "warning" : "success"}>{policy.acknowledged} / {policy.required} ACKNOWLEDGED</DashboardBadge>
          <DashboardBadge pill variant="error">{policy.category}</DashboardBadge>
          <span className="text-xs text-[#71717B]">{policy.code} · OWNER {policy.owner} · LAST REVISED {policy.lastRevised}</span>
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <DashboardPanel className="p-4">
          <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Content</h3>
          <div className="mt-3 flex items-center gap-2">
            <button type="button" onClick={() => setMode("text")} className={`rounded-md px-2 py-1 text-[12px] uppercase ${mode === "text" ? "bg-white text-black" : "bg-[#18181B] text-white"}`}>Rich text editor</button>
            <button type="button" onClick={() => setMode("pdf")} className={`rounded-md px-2 py-1 text-[12px] uppercase ${mode === "pdf" ? "bg-white text-black" : "bg-[#18181B] text-white"}`}>PDF upload</button>
            <span className="text-[12px] uppercase text-[#71717B]">Switching to PDF replaces the editor content with the upload</span>
          </div>
          {mode === "text" ? (
            <div className="mt-3 rounded-lg border-[0.5px] border-[#18181B] bg-[#141414] p-4">
              <p className="mb-3 text-[12px] uppercase text-[#71717B]">B · I · U · H1 · H2 · List · Link · Image · Table</p>
              <h2 className="mb-3 text-lg text-white">{policy.name}</h2>
              {policy.content.map((section) => (
                <div key={section.heading} className="mb-3">
                  <p className="text-sm font-semibold text-white">{section.heading}</p>
                  <p className="text-sm text-[#E4E4E7]">{section.body}</p>
                </div>
              ))}
            </div>
          ) : (
            <div className="mt-3 rounded-lg border-[0.5px] border-dashed border-[#27272A] p-8 text-center text-sm uppercase text-[#71717B]">Drop a PDF to replace the editor content</div>
          )}
        </DashboardPanel>
        <div className="space-y-4">
          <DashboardPanel className="space-y-3 p-4">
            <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Acknowledgement settings</h3>
            <DashboardSelectField label="WHO MUST ACKNOWLEDGE" value={policy.audience} onChange={(event) => safetyRecordsApi.updatePolicy(policy.id, { audience: event.target.value }).then((res) => setPolicy(res.data)).catch((error) => toastApiError(error))} options={["ALL EMPLOYEES · 11", "FIELD TECHNICIANS", "SUPERVISORS"].map((item) => ({ value: item, label: item }))} />
            <DashboardToggle label="RE-ACKNOWLEDGEMENT REQUIRED ON REVISION" checked={policy.reack} onCheckedChange={(checked) => safetyRecordsApi.updatePolicy(policy.id, { reack: checked }).then((res) => setPolicy(res.data)).catch((error) => toastApiError(error))} />
            <p className="text-[12px] uppercase text-[#71717B]">Everyone signs again when a new version is published</p>
            <DashboardSelectField label="ACKNOWLEDGEMENT DEADLINE" value={policy.deadline} onChange={(event) => safetyRecordsApi.updatePolicy(policy.id, { deadline: event.target.value }).then((res) => setPolicy(res.data)).catch((error) => toastApiError(error))} options={["7 DAYS FROM PUBLISH", "14 DAYS FROM PUBLISH", "30 DAYS FROM PUBLISH"].map((item) => ({ value: item, label: item }))} />
          </DashboardPanel>
          <DashboardPanel className="space-y-3 p-4">
            <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Version history</h3>
            {policy.versions.map((version) => (
              <div key={`${version.version}-${version.date}`} className="flex items-start justify-between gap-2 border-b-[0.5px] border-[#18181B] pb-2">
                <div>
                  <p className="text-sm text-white">{version.version} · {version.date}</p>
                  <p className="text-[12px] text-[#71717B]">{version.owner} · {version.state} · {version.ack}</p>
                </div>
                <DashboardBadge pill variant={stateTone(version.state)}>{version.state}</DashboardBadge>
              </div>
            ))}
          </DashboardPanel>
        </div>
      </div>
    </div>
  );
}
