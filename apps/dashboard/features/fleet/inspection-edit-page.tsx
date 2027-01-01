"use client";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import {
  DashboardSelect,
  DashboardBadge,
  DashboardPanel,
  DashboardPanelTitle,
  DashboardToolbarButton,
  cn,
} from "@dark-horse-safety/ui";
import { fleetApi, type FleetInspectionDetail } from "@/lib/fleet-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { sessionDisplayName, useSession } from "@/features/app-shell/session-context";
import { RecordEmpty } from "@/features/records/record-parts";
import { FormSkeleton } from "@/features/loading/skeletons";
import { fleetBadgeTone } from "./fleet-ui";

export function InspectionEditPage() {
  const { user } = useSession();
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const params = useParams<{ id: string }>();
  const id = params?.id ?? "";
  const router = useRouter();
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [saveMessage, setSaveMessage] = React.useState<string | null>(null);
  const [data, setData] = React.useState<FleetInspectionDetail | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [version, setVersion] = React.useState(0);
  const [reason, setReason] = React.useState("");
  const [details, setDetails] = React.useState("");
  const [findingsSummary, setFindingsSummary] = React.useState("");
  const [overrideResult, setOverrideResult] = React.useState("");
  const [edits, setEdits] = React.useState<
    Record<string, { result: string; note: string }>
  >({});

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      try {
        const res = await fleetApi.getInspection(id);
        if (cancelled) return;
        setData(res.data);
        setFindingsSummary(res.data.findingsSummary ?? "");
        const map: Record<string, { result: string; note: string }> = {};
        for (const item of res.data.checklistItems ?? []) {
          map[item.label] = { result: item.result, note: item.note ?? "" };
        }
        setEdits(map);
      } catch (err) {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : "Couldn't load this inspection.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, version]);

  async function save() {
    if (!data) return;
    if (!reason.trim() || !details.trim()) {
      toastApiError(new Error("Reason and details are required"));
      return;
    }
    setBusy(true);
    setSaveError(null);
    try {
      const checklistItems = Object.entries(edits).map(([label, v]) => ({
        label,
        result: v.result,
        note: v.note || undefined,
      }));
      const res = await fleetApi.editInspection(data.id, {
        reason: reason.trim(),
        details: details.trim(),
        findingsSummary: findingsSummary.trim(),
        result: overrideResult || undefined,
        // Only a recorded checklist is sent; the editor's name comes from the sign-in on the server.
        checklistItems: checklistItems.length ? checklistItems : undefined,
      });
      toastSuccess(res.data.message);
      setSaveMessage(res.data.message || `${data.code} updated. The original submission stays on the record.`);
    } catch (err) {
      setSaveError("Couldn't save. Your changes are preserved.");
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  if (loading && !data) return <FormSkeleton what="the inspection" back={false} sections={[6, 4, 4]} side={[4, 3]} />;

  if (!data) {
    return (
      <div className="bg-shell p-5">
        <p className="mb-3 font-sans text-[13px] uppercase readable:normal-case text-[#A1A1AA]">
          {loadError ?? "Inspection not found."}
        </p>
        <DashboardToolbarButton className="mr-2" onClick={() => { setLoadError(null); setVersion((v) => v + 1); }}>
          Try again
        </DashboardToolbarButton>
        <DashboardToolbarButton onClick={() => router.push("/fleet/inspections")}>
          Back
        </DashboardToolbarButton>
      </div>
    );
  }

  if (data.clientRecord) {
    return (
      <div className="bg-shell p-3 sm:p-5" data-readable>
        <RecordEmpty
          kind="na"
          icon="document"
          title="This inspection can't be edited"
          why="It is the client's own form, so it stays as it was filed. On its page you can add a note, raise a repair or re-inspect the item."
          action={{ label: "Back to the inspection", href: `/fleet/inspections/${data.id}` }}
        />
      </div>
    );
  }

  const canSave = canManage && Boolean(reason.trim() && details.trim());
  const hasChecklist = (data.checklistItems ?? []).length > 0;

  return (
    <div className="space-y-5 bg-[#09090B] p-5" data-readable>
      <div className="rounded-lg border-[0.5px] border-[#E68A00]/40 bg-[#352E1B] px-4 py-3 font-sans text-[12px] uppercase readable:normal-case leading-relaxed text-[#CAC897]">
        This changes the result, the checklist and the findings of inspection {data.code}, which was recorded in the app.
        No client form changes. Your name, the reason and the first version are kept with it.
        {!canManage ? " Only admins and supervisors can save edits." : ""}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3 lg:gap-5">
        <div className="space-y-4 lg:col-span-2">
          <DashboardPanel className="p-4 sm:p-5">
            <DashboardPanelTitle titleClassName="readable:normal-case" icon="document" title="Asset Info (Read-Only)" />
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {[
                ["Asset ID / Serial", `${data.assetCode} · ${data.serial ?? "—"}`],
                ["Parent Truck", data.parentTruck ?? "—"],
                ["Inspector", data.inspectorName],
                ["Date", data.dateLabel ?? "—"],
                ["Source", data.sourceLabel ?? data.source ?? "—"],
                ["Inspection Type", data.type ?? "—"],
              ].map(([label, value]) => (
                <div key={label}>
                  <p className="font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA]">
                    {label}
                  </p>
                  <p className="mt-1 font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA]">
                    {value}
                  </p>
                </div>
              ))}
            </div>
          </DashboardPanel>

          <DashboardPanel className="p-4 sm:p-5">
            <DashboardPanelTitle titleClassName="readable:normal-case" icon="clipboard" title="Checklist Results" />
            {!hasChecklist ? (
              <p className="mt-4 font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA]">
                No checklist on file. The result stays as recorded unless you pick a new one below.
              </p>
            ) : null}
            <ul className="mt-4 list-none space-y-4">
              {(data.checklistItems ?? []).map((item) => {
                const edit = edits[item.label] ?? {
                  result: item.result,
                  note: "",
                };
                return (
                  <li
                    key={item.label}
                    className="rounded-lg border-[0.5px] border-[#18181B] p-3"
                  >
                    <p className="font-sans text-[13px] font-[590] uppercase readable:normal-case text-[#E4E4E7]">
                      {item.label}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span className="font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA]">
                        Original
                      </span>
                      <DashboardBadge
                        variant={fleetBadgeTone(
                          item.result === "FAIL" ? "error" : "success",
                        )}
                      >
                        {item.result}
                      </DashboardBadge>
                    </div>
                    <p className="mt-1 font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA]">
                      {item.detail}
                    </p>
                    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="block">
                        <span className="mb-1 block font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA]">
                          Edit Result
                        </span>
                        <DashboardSelect
                          value={edit.result}
                          onChange={(e) =>
                            setEdits((prev) => ({
                              ...prev,
                              [item.label]: {
                                ...edit,
                                result: e.target.value,
                              },
                            }))
                          }
                          className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase readable:normal-case text-[#E4E4E7]"
                        >
                          <option value="PASS">PASS</option>
                          <option value="FAIL">FAIL</option>
                        </DashboardSelect>
                      </label>
                      <label className="block">
                        <span className="mb-1 block font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA]">
                          Edit Note
                        </span>
                        <input
                          value={edit.note}
                          onChange={(e) =>
                            setEdits((prev) => ({
                              ...prev,
                              [item.label]: {
                                ...edit,
                                note: e.target.value,
                              },
                            }))
                          }
                          className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase readable:normal-case text-[#E4E4E7]"
                        />
                      </label>
                    </div>
                  </li>
                );
              })}
            </ul>
          </DashboardPanel>

          <DashboardPanel className="p-4 sm:p-5">
            <DashboardPanelTitle titleClassName="readable:normal-case" icon="activity" title="Findings" />
            <p className="mt-3 font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA]">
              Original Findings
            </p>
            <p className="mt-1 font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA]">
              {data.findingsSummary ?? "—"}
            </p>
            <label className="mt-4 block">
              <span className="mb-1.5 block font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA]">
                Edit Findings
              </span>
              <textarea
                value={findingsSummary}
                onChange={(e) => setFindingsSummary(e.target.value)}
                rows={4}
                className="w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 font-sans text-[12px] uppercase readable:normal-case text-[#E4E4E7]"
              />
            </label>
          </DashboardPanel>

          <DashboardPanel className="p-4 sm:p-5">
            <DashboardPanelTitle titleClassName="readable:normal-case" icon="cycle" title="Overall Result" />
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <span className="font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA]">
                Original
              </span>
              <DashboardBadge variant={fleetBadgeTone(data.resultTone)}>
                {data.resultLabel}
              </DashboardBadge>
              {data.clientResult ? (
                <span className="font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA]">Client: {data.clientResult}</span>
              ) : null}
              <DashboardSelect
                aria-label="New result"
                value={overrideResult}
                onChange={(e) => setOverrideResult(e.target.value)}
                className="h-10 rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase readable:normal-case text-[#E4E4E7]"
              >
                <option value="">{hasChecklist ? "From checklist changes, else keep original" : "Keep original result"}</option>
                <option value="PASS">PASS</option>
                <option value="FAILED">FAILED</option>
                <option value="PASS_WITH_FINDINGS">PASS WITH FINDINGS</option>
                <option value="NOT_DONE">NOT DONE</option>
              </DashboardSelect>
            </div>
            <p className="mt-2 font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA]">
              Overrides require the reason below for the audit log.
            </p>
          </DashboardPanel>

          <DashboardPanel className="p-4 sm:p-5">
            <DashboardPanelTitle titleClassName="readable:normal-case" icon="lightning" title="Reason for Edit" />
            <label className="mt-3 block">
              <span className="mb-1.5 block font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA]">
                Reason *
              </span>
              <DashboardSelect
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase readable:normal-case text-[#E4E4E7]"
              >
                <option value="">Select reason</option>
                {(data.editReasons ?? []).map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </DashboardSelect>
            </label>
            <label className="mt-3 block">
              <span className="mb-1.5 block font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA]">
                Details *
              </span>
              <textarea
                value={details}
                onChange={(e) => setDetails(e.target.value)}
                rows={4}
                placeholder="Explain what changed and why"
                className="w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 font-sans text-[12px] uppercase readable:normal-case text-[#E4E4E7]"
              />
            </label>
          </DashboardPanel>
        </div>

        <div className="space-y-4">
          <DashboardPanel className="p-4 sm:p-5">
            <DashboardPanelTitle titleClassName="readable:normal-case" icon="document" title="Original Submission" />
            <p className="mt-3 font-sans text-[13px] uppercase readable:normal-case text-[#E4E4E7]">
              {data.code} · V{data.version ?? 1}
            </p>
            <p className="mt-1 font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA]">
              {data.dateLabel} · {data.inspectorName}
            </p>
            <ul className="mt-3 list-none space-y-1">
              {(data.checklistItems ?? [])
                .filter((c) => c.result === "FAIL")
                .map((c) => (
                  <li
                    key={c.label}
                    className="font-sans text-[12px] uppercase readable:normal-case text-[#FF6B6B]"
                  >
                    {c.label}: FAIL
                  </li>
                ))}
            </ul>
          </DashboardPanel>

          <DashboardPanel className="p-4 sm:p-5">
            <DashboardPanelTitle titleClassName="readable:normal-case" icon="sync" title="After Save" />
            <p className="mt-3 font-sans text-[13px] uppercase readable:normal-case text-[#E4E4E7]">
              {data.code} · V{(data.version ?? 1) + 1}
            </p>
            <p className="mt-1 font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA]">
              Edited by {sessionDisplayName(user)}
              {reason ? ` · ${reason}` : ""}
            </p>
          </DashboardPanel>

          <DashboardPanel className="p-4 sm:p-5">
            <DashboardPanelTitle titleClassName="readable:normal-case" icon="chart" title="Always Locked" />
            <ul className="mt-3 list-none space-y-1 font-sans text-[12px] uppercase readable:normal-case text-[#A1A1AA]">
              {(data.lockedFields ?? []).map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </DashboardPanel>
        </div>
      </div>

      {saveMessage ? (
        <p className="rounded-lg border-[0.5px] border-[#2F6B45] bg-[#13281C] px-3 py-2 font-sans text-[13px] uppercase readable:normal-case text-[#7DCEA0]">{saveMessage}</p>
      ) : null}
      {saveError ? (
        <div className="flex items-center justify-between gap-3 rounded-lg border-[0.5px] border-[#FF4D4D] bg-[#3A1717] px-3 py-2">
          <p className="font-sans text-[13px] uppercase readable:normal-case text-[#FF8A9A]">{saveError}</p>
          <DashboardToolbarButton disabled={busy || !canSave} onClick={() => void save()}>Retry</DashboardToolbarButton>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-2 border-t-[0.5px] border-[#18181B] pt-4">
        <DashboardToolbarButton
          onClick={() => router.push(`/fleet/inspections/${data.id}`)}
        >
          Cancel
        </DashboardToolbarButton>
        <DashboardToolbarButton
          onClick={() => {
            setReason("");
            setDetails("");
            setFindingsSummary(data.findingsSummary ?? "");
            const map: Record<string, { result: string; note: string }> = {};
            for (const item of data.checklistItems ?? []) {
              map[item.label] = { result: item.result, note: item.note ?? "" };
            }
            setEdits(map);
            setOverrideResult("");
          }}
        >
          Discard Changes
        </DashboardToolbarButton>
        <DashboardToolbarButton
          variant="primary"
          disabled={!canSave || busy}
          className={cn(!canSave && "opacity-50")}
          onClick={() => void save()}
        >
          Save Edits
        </DashboardToolbarButton>
      </div>
    </div>
  );
}
