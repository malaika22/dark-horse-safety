"use client";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import { DashboardBadge, DashboardMenuPopover, DashboardPanel, DashboardSelectField, DashboardToggle, DashboardToolbarButton, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import { useSetHeaderActions, useSetHeaderBreadcrumb } from "@/features/app-shell/header-actions-context";
import { safetyRecordsApi, type SafetyPolicy } from "@/lib/safety-records-api";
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
      <div className="overflow-x-hidden bg-shell p-3 sm:p-6">
        <p className="font-sans text-[12px] uppercase tracking-[-0.02em] text-[#959597]">Loading policy...</p>
      </div>
    );
  }

  return (
    <div className="space-y-4 overflow-x-hidden bg-shell p-3 sm:space-y-5 sm:p-6">
      <div>
        <h1 className="font-sans text-[18px] font-[590] uppercase leading-none tracking-[-0.02em] text-[#FDFDFF] md:text-[22px]">{policy.name}</h1>
        <p className="text-xs uppercase tracking-wide text-[#959597]">{policy.version} · {policy.status} · EFFECTIVE {policy.effectiveDate} · CATEGORY {policy.category}</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <DashboardBadge variant="success">{policy.status}</DashboardBadge>
          <DashboardBadge variant="operations">{policy.version}</DashboardBadge>
          <DashboardBadge variant={policy.acknowledged < policy.required ? "warning" : "success"}>{policy.acknowledged} / {policy.required} ACKNOWLEDGED</DashboardBadge>
          <DashboardBadge variant="error">{policy.category}</DashboardBadge>
          <span className="text-xs text-[#959597]">{policy.code} · OWNER {policy.owner} · LAST REVISED {policy.lastRevised}</span>
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <DashboardPanel className="p-4">
          <h3 className="text-xs uppercase text-white">Content</h3>
          <div className="mt-3 flex items-center gap-2">
            <button type="button" onClick={() => setMode("text")} className={`rounded-md px-2 py-1 text-[11px] uppercase ${mode === "text" ? "bg-white text-black" : "bg-[#2A2A2A] text-white"}`}>Rich text editor</button>
            <button type="button" onClick={() => setMode("pdf")} className={`rounded-md px-2 py-1 text-[11px] uppercase ${mode === "pdf" ? "bg-white text-black" : "bg-[#2A2A2A] text-white"}`}>PDF upload</button>
            <span className="text-[11px] uppercase text-[#959597]">Switching to PDF replaces the editor content with the upload</span>
          </div>
          {mode === "text" ? (
            <div className="mt-3 rounded-lg border border-[#2A2A2A] bg-[#141414] p-4">
              <p className="mb-3 text-[11px] uppercase text-[#959597]">B · I · U · H1 · H2 · List · Link · Image · Table</p>
              <h2 className="mb-3 text-lg text-white">{policy.name}</h2>
              {policy.content.map((section) => (
                <div key={section.heading} className="mb-3">
                  <p className="text-sm font-semibold text-white">{section.heading}</p>
                  <p className="text-sm text-[#FDFDFF]">{section.body}</p>
                </div>
              ))}
            </div>
          ) : (
            <div className="mt-3 rounded-lg border border-dashed border-[#3E3E3E] p-8 text-center text-sm uppercase text-[#959597]">Drop a PDF to replace the editor content</div>
          )}
        </DashboardPanel>
        <div className="space-y-4">
          <DashboardPanel className="space-y-3 p-4">
            <h3 className="text-xs uppercase text-white">Acknowledgement settings</h3>
            <DashboardSelectField label="WHO MUST ACKNOWLEDGE" value={policy.audience} onChange={(event) => safetyRecordsApi.updatePolicy(policy.id, { audience: event.target.value }).then((res) => setPolicy(res.data)).catch((error) => toastApiError(error))} options={["ALL EMPLOYEES · 11", "FIELD TECHNICIANS", "SUPERVISORS"].map((item) => ({ value: item, label: item }))} />
            <DashboardToggle label="RE-ACKNOWLEDGEMENT REQUIRED ON REVISION" checked={policy.reack} onCheckedChange={(checked) => safetyRecordsApi.updatePolicy(policy.id, { reack: checked }).then((res) => setPolicy(res.data)).catch((error) => toastApiError(error))} />
            <p className="text-[11px] uppercase text-[#959597]">Everyone signs again when a new version is published</p>
            <DashboardSelectField label="ACKNOWLEDGEMENT DEADLINE" value={policy.deadline} onChange={(event) => safetyRecordsApi.updatePolicy(policy.id, { deadline: event.target.value }).then((res) => setPolicy(res.data)).catch((error) => toastApiError(error))} options={["7 DAYS FROM PUBLISH", "14 DAYS FROM PUBLISH", "30 DAYS FROM PUBLISH"].map((item) => ({ value: item, label: item }))} />
          </DashboardPanel>
          <DashboardPanel className="space-y-3 p-4">
            <h3 className="text-xs uppercase text-white">Version history</h3>
            {policy.versions.map((version) => (
              <div key={`${version.version}-${version.date}`} className="flex items-start justify-between gap-2 border-b border-[#2A2A2A] pb-2">
                <div>
                  <p className="text-sm text-white">{version.version} · {version.date}</p>
                  <p className="text-[11px] text-[#959597]">{version.owner} · {version.state} · {version.ack}</p>
                </div>
                <DashboardBadge variant={stateTone(version.state)}>{version.state}</DashboardBadge>
              </div>
            ))}
          </DashboardPanel>
        </div>
      </div>
    </div>
  );
}
