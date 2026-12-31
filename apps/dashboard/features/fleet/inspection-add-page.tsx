"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  DashboardSelect,
  DashboardPanel,
  DashboardPanelTitle,
  DashboardToolbarButton,
  cn,
  DashboardDateInput,
} from "@dark-horse-safety/ui";
import { crmApi } from "@/lib/crm-api";
import { fleetApi } from "@/lib/fleet-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { yardDateTimeLocal, yardDateTimeToIso } from "@/lib/yard-time";
import { FormSkeleton } from "@/features/loading/skeletons";

type Result = "" | "PASS" | "FAIL" | "N/A";
type Overall = "" | "PASS" | "PASS_WITH_FINDINGS" | "FAILED";

const fieldClass =
  "h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none";

function fileToBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result ?? "");
      resolve(raw.includes(",") ? raw.slice(raw.indexOf(",") + 1) : raw);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function InspectionAddPage() {
  const router = useRouter();
  const params = useSearchParams();
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [assets, setAssets] = React.useState<
    Array<{
      assetCode: string;
      assetLabel: string;
      parentTruck: string | null;
    }>
  >([]);
  const [inspectors, setInspectors] = React.useState<string[]>([]);
  const [types, setTypes] = React.useState<string[]>([]);
  const [overallPick, setOverallPick] = React.useState<Overall>("");
  const [failedInspections, setFailedInspections] = React.useState<
    Array<{
      id: string;
      code: string;
      assetCode: string;
      assetLabel: string;
      serial: string | null;
      parentTruck: string | null;
      dateLabel: string | null;
      resultLabel: string;
      failedItems: string[];
    }>
  >([]);
  const [parentId, setParentId] = React.useState("");
  const [incidentRef, setIncidentRef] = React.useState("");
  const [assetCode, setAssetCode] = React.useState("");
  const [inspector, setInspector] = React.useState("");
  const [inspectedAt, setInspectedAt] = React.useState("");
  const [type, setType] = React.useState("");
  const [source, setSource] = React.useState("WEB");
  const [results, setResults] = React.useState<Record<string, Result>>({});
  const [notes, setNotes] = React.useState<Record<string, string>>({});
  const [findings, setFindings] = React.useState("");
  const [photos, setPhotos] = React.useState<string[]>([]);
  const [photoNames, setPhotoNames] = React.useState<string[]>([]);
  const [createRepair, setCreateRepair] = React.useState(false);
  const [repairTouched, setRepairTouched] = React.useState(false);
  const [outOfService, setOutOfService] = React.useState(false);
  const [reinspect, setReinspect] = React.useState(false);
  const [dueAt, setDueAt] = React.useState("");

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        // Assets come from the asset register (same list as Fleet → Assets).
        const [res, assetRes] = await Promise.all([fleetApi.inspectionFormOptions(), fleetApi.listAssets()]);
        if (cancelled) return;
        const data = res.data;
        const register = (assetRes.data.items ?? [])
          .map((row) => ({ assetCode: row.assetCode, assetLabel: row.assetLabel, parentTruck: row.parentTruck ?? null }))
          .sort((a, b) => a.assetCode.localeCompare(b.assetCode));
        setAssets(register);
        setInspectors(data.inspectors);
        setTypes(data.types);
        setType(data.types.find((t) => t !== "RE-INSPECTION") ?? "");
        setFailedInspections(data.failedInspections ?? []);
        setParentId(data.failedInspections?.[0]?.id ?? "");
        const requested = params.get("asset");
        const match = register.find((row) => row.assetCode === requested);
        setAssetCode(match?.assetCode ?? "");
        setInspector("");
        setInspectedAt(yardDateTimeLocal(new Date().toISOString()));
      } catch (err) {
        if (!cancelled) toastApiError(err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [params]);

  const parent = failedInspections.find((row) => row.id === parentId) ?? null;
  // Only a re-inspection of a record with a checklist has items; no checklist is made up for an asset type.
  const checks =
    type === "RE-INSPECTION"
      ? (parent?.failedItems ?? []).map((label) => ({
          label,
          tag: parent ? `FAILED ON ${parent.code}` : undefined,
        }))
      : [];
  const asset =
    (type === "RE-INSPECTION" && parent
      ? assets.find((row) => row.assetCode === parent.assetCode) ?? {
          assetCode: parent.assetCode,
          assetLabel: parent.assetLabel,
          parentTruck: parent.parentTruck,
        }
      : assets.find((row) => row.assetCode === assetCode)) ?? null;
  const answered = checks.filter((item) => results[item.label]);
  const failed = checks.filter((item) => results[item.label] === "FAIL");
  const passed = checks.filter((item) => results[item.label] === "PASS");
  const overall: Overall = checks.length
    ? failed.length
      ? "FAILED"
      : answered.length === checks.length
        ? "PASS"
        : ""
    : overallPick;
  const needsRepair = overall === "FAILED" || overall === "PASS_WITH_FINDINGS";

  React.useEffect(() => {
    if (!repairTouched) setCreateRepair(overall === "FAILED");
  }, [overall, repairTouched]);

  async function onPhotos(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    try {
      const uploaded: string[] = [];
      const names: string[] = [];
      for (const file of Array.from(files)) {
        const contentBase64 = await fileToBase64(file);
        const res = await crmApi.uploadFile({
          folder: "fleet-inspections",
          fileName: file.name,
          mimeType: file.type || "image/jpeg",
          contentBase64,
        });
        uploaded.push(res.data.url);
        names.push(file.name);
      }
      setPhotos((prev) => [...prev, ...uploaded]);
      setPhotoNames((prev) => [...prev, ...names]);
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!(asset?.assetCode ?? assetCode) || !inspector || !inspectedAt || !type) {
      toastApiError(new Error("Asset, inspector, form and date are required"));
      return;
    }
    if (checks.length && answered.length !== checks.length) {
      toastApiError(new Error("Mark every checklist item Pass, Fail, or N/A"));
      return;
    }
    if (!checks.length && !overallPick) {
      toastApiError(new Error("Pick the overall result"));
      return;
    }
    if (!checks.length && overallPick !== "PASS" && !findings.trim()) {
      toastApiError(new Error("Describe the findings"));
      return;
    }
    if (reinspect && !dueAt) {
      toastApiError(new Error("Choose a re-inspection due date"));
      return;
    }
    setBusy(true);
    try {
      const res = await fleetApi.createInspectionRecord({
        assetCode: asset?.assetCode ?? assetCode,
        assetLabel: asset?.assetLabel,
        parentTruck: asset?.parentTruck ?? undefined,
        parentInspectionId: type === "RE-INSPECTION" ? parent?.id : undefined,
        incidentReference: type === "POST-INCIDENT" ? incidentRef.trim() || undefined : undefined,
        inspectorName: inspector,
        inspectedAt: yardDateTimeToIso(inspectedAt),
        type,
        source,
        checklistItems: checks.length
          ? checks.map((item) => ({
              label: item.label,
              result: results[item.label],
              note: notes[item.label]?.trim() || undefined,
              tag: item.tag,
            }))
          : undefined,
        result: checks.length ? undefined : overallPick || undefined,
        findingsSummary: findings.trim() || undefined,
        photoUrls: photos,
        createRepair: createRepair && needsRepair,
        markOutOfService: outOfService,
        reinspectionRequired: reinspect,
        // A yard day, kept as that day.
        reinspectionDueAt: reinspect && dueAt ? dueAt : undefined,
      });
      toastSuccess(res.data.message);
      router.push(`/fleet/inspections/${res.data.id}`);
    } catch (err) {
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <FormSkeleton what="the inspection form" sections={[6, 6, 4, 3]} columns={3} />;

  return (
    <div className="space-y-5 bg-[#09090B] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-sans text-[18px] font-[590] uppercase text-[#E4E4E7] md:text-[22px]">
          Add Inspection Record
        </h1>
        <div className="flex gap-2">
          <DashboardToolbarButton
            onClick={() => {
              const note = window.prompt("Add a note");
              if (note?.trim()) {
                setFindings((prev) => (prev ? `${prev}\n${note.trim()}` : note.trim()));
                toastSuccess("Note added");
              }
            }}
          >
            Add Note
          </DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" disabled={busy} onClick={() => void save()}>
            Save Record
          </DashboardToolbarButton>
        </div>
      </div>

      <DashboardPanel className="p-4 sm:p-5">
        <DashboardPanelTitle icon="document" title="Asset & Inspection" />
        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
          <label className="block">
            <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#A1A1AA]">Asset *</span>
            <DashboardSelect
              className={fieldClass}
              value={type === "RE-INSPECTION" && parent ? parent.assetCode : assetCode}
              disabled={type === "RE-INSPECTION"}
              onChange={(e) => setAssetCode(e.target.value)}
            >
              {type === "RE-INSPECTION" && parent && !assets.some((row) => row.assetCode === parent.assetCode) ? (
                <option value={parent.assetCode}>
                  {parent.assetCode} · {parent.assetLabel}
                </option>
              ) : null}
              <option value="">Select asset</option>
              {assets.map((row) => (
                <option key={row.assetCode} value={row.assetCode}>
                  {row.assetCode} · {row.assetLabel}
                </option>
              ))}
            </DashboardSelect>
          </label>
          <label className="block">
            <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#A1A1AA]">Parent Truck (auto)</span>
            <input className={fieldClass} readOnly value={asset?.parentTruck ?? "—"} />
          </label>
          <label className="block">
            <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#A1A1AA]">Inspector *</span>
            {/* Thousands of names: type to search instead of scrolling a select. */}
            <input
              className={fieldClass}
              list="inspection-inspectors"
              placeholder="Type a name"
              value={inspector}
              onChange={(e) => setInspector(e.target.value)}
            />
            <datalist id="inspection-inspectors">
              {inspectors.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </label>
          {type === "RE-INSPECTION" ? (
            <label className="block md:col-span-2">
              <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#A1A1AA]">Based on</span>
              <DashboardSelect
                className={fieldClass}
                value={parentId}
                onChange={(e) => setParentId(e.target.value)}
              >
                {failedInspections.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.code} · {row.resultLabel} · {row.dateLabel ?? "—"} · {row.assetCode}
                  </option>
                ))}
              </DashboardSelect>
            </label>
          ) : null}
          {type === "POST-INCIDENT" ? (
            <label className="block">
              <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#A1A1AA]">Incident reference</span>
              <input
                className={fieldClass}
                value={incidentRef}
                onChange={(e) => setIncidentRef(e.target.value)}
                placeholder="INC-0142"
              />
            </label>
          ) : null}
          <label className="block md:col-span-2">
            <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#A1A1AA]">Date & Time (CT) *</span>
            <DashboardDateInput
              required
              type="datetime-local"
              className={fieldClass}
              value={inspectedAt}
              onChange={(e) => setInspectedAt(e.target.value)}
            />
          </label>
        </div>
        <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="mb-1.5 font-sans text-[12px] uppercase text-[#A1A1AA]">Inspection Type *</p>
            <div className="flex flex-wrap gap-2">
              {types.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setType(item)}
                  className={cn(
                    "rounded-lg border-[0.5px] px-3 py-1.5 font-sans text-[12px] uppercase",
                    type === item
                      ? "border-[#E4E4E7] bg-[#E4E4E7] text-[#111]"
                      : "border-[#27272A] text-[#A1A1AA]",
                  )}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-1.5 font-sans text-[12px] uppercase text-[#A1A1AA]">Source</p>
            <div className="inline-flex rounded-lg border-[0.5px] border-[#27272A] p-0.5">
              {["WEB", "MOBILE_APP"].map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setSource(item)}
                  className={cn(
                    "rounded-md px-3 py-1.5 font-sans text-[12px] uppercase",
                    source === item ? "bg-[#E4E4E7] text-[#111]" : "text-[#A1A1AA]",
                  )}
                >
                  {item.replace("_", " ")}
                </button>
              ))}
            </div>
          </div>
        </div>
      </DashboardPanel>

      <DashboardPanel className="p-4 sm:p-5">
        <DashboardPanelTitle icon="clipboard" title="Checklist" />
        <p className="mt-2 font-sans text-[12px] uppercase text-[#A1A1AA]">
          {checks.length
            ? `${checks.length} failed item${checks.length === 1 ? "" : "s"} from ${parent?.code ?? "the earlier inspection"}`
            : "No checklist on file for this form and asset. Pick the overall result and describe the findings below."}
        </p>
        <div className="mt-4 hidden grid-cols-[1fr_220px_1fr] gap-3 font-sans text-[12px] uppercase text-[#A1A1AA] md:grid">
          <span>Check</span>
          <span>Result</span>
          <span>Note</span>
        </div>
        <ul className="mt-2 list-none">
          {checks.map((item) => (
            <li key={item.label} className="grid grid-cols-1 gap-2 border-b-[0.5px] border-[#18181B] py-3 md:grid-cols-[1fr_220px_1fr] md:items-center">
              <p className="font-sans text-[13px] font-[590] uppercase text-[#E4E4E7]">
                {item.label}
                {item.tag ? (
                  <span className="ml-2 font-sans text-[12px] font-normal text-[#8EB4FF]">+ {item.tag}</span>
                ) : null}
              </p>
              <div className="flex gap-3 font-sans text-[12px] uppercase text-[#C8C8C8]">
                {(["PASS", "FAIL", "N/A"] as const).map((value) => (
                  <label key={value} className="inline-flex items-center gap-1.5">
                    <input
                      type="radio"
                      name={item.label}
                      checked={results[item.label] === value}
                      onChange={() => setResults((prev) => ({ ...prev, [item.label]: value }))}
                      className="accent-[#E4E4E7]"
                    />
                    <span className={value === "FAIL" && results[item.label] === "FAIL" ? "text-[#FF8A9A]" : undefined}>
                      {value}
                    </span>
                  </label>
                ))}
              </div>
              <input
                value={notes[item.label] ?? ""}
                onChange={(e) => setNotes((prev) => ({ ...prev, [item.label]: e.target.value }))}
                placeholder="Add note..."
                className={fieldClass}
              />
            </li>
          ))}
        </ul>
      </DashboardPanel>

      <DashboardPanel className="p-4 sm:p-5">
        <DashboardPanelTitle icon="activity" title="Findings" />
        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
          <label className="block">
            <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#A1A1AA]">Overall Result *</span>
            {checks.length ? (
              <input className={fieldClass} readOnly value={overall ? overall.replace(/_/g, " ") : "—"} />
            ) : (
              <DashboardSelect className={fieldClass} value={overallPick} onChange={(e) => setOverallPick(e.target.value as Overall)}>
                <option value="">Select result</option>
                <option value="PASS">Pass</option>
                <option value="PASS_WITH_FINDINGS">Pass with findings</option>
                <option value="FAILED">Failed</option>
              </DashboardSelect>
            )}
          </label>
          {checks.length ? (
            <>
              <label className="block">
                <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#A1A1AA]">Items Passed (auto)</span>
                <input className={fieldClass} readOnly value={`${passed.length} of ${checks.length}`} />
              </label>
              <label className="block">
                <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#A1A1AA]">Items Failed (auto)</span>
                <input className={fieldClass} readOnly value={`${failed.length} of ${checks.length}`} />
              </label>
            </>
          ) : null}
          <label className="block md:col-span-2">
            <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#A1A1AA]">
              Findings Narrative{!checks.length && overallPick && overallPick !== "PASS" ? " *" : ""}
            </span>
            <textarea
              value={findings}
              onChange={(e) => setFindings(e.target.value)}
              rows={3}
              className="w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 font-sans text-[12px] uppercase text-[#E4E4E7] outline-none"
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#A1A1AA]">Photos</span>
            <input
              type="file"
              accept="image/png,image/jpeg"
              multiple
              className="hidden"
              id="inspection-photos"
              onChange={(e) => void onPhotos(e.target.files)}
            />
            <label
              htmlFor="inspection-photos"
              className="flex h-[74px] cursor-pointer items-center justify-center rounded-lg border-[0.5px] border-dashed border-[#27272A] font-sans text-[12px] uppercase text-[#A1A1AA]"
            >
              + Add Photos · PNG / JPG
            </label>
            {photoNames.length ? (
              <p className="mt-2 font-sans text-[12px] uppercase text-[#8EB4FF]">{photoNames.join(" · ")}</p>
            ) : null}
          </label>
        </div>
      </DashboardPanel>

      <DashboardPanel className="p-4 sm:p-5">
        <DashboardPanelTitle icon="lightning" title="Follow-up" />
        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-[1fr_240px]">
          <div className="space-y-3">
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={createRepair && needsRepair}
                disabled={!needsRepair}
                onChange={(e) => {
                  setRepairTouched(true);
                  setCreateRepair(e.target.checked);
                }}
                className="mt-0.5"
              />
              <span>
                <span className="block font-sans text-[12px] uppercase text-[#E4E4E7]">Create Repair Request</span>
                {overall === "FAILED" ? (
                  <span className="block font-sans text-[12px] uppercase text-[#E8C547]">
                    On because the inspection failed
                  </span>
                ) : (
                  <span className="block font-sans text-[12px] uppercase text-[#A1A1AA]">
                    {needsRepair ? "Optional for findings" : "Only for a failed inspection or one with findings"}
                  </span>
                )}
              </span>
            </label>
            <label className="flex items-center gap-2 font-sans text-[12px] uppercase text-[#E4E4E7]">
              <input type="checkbox" checked={outOfService} onChange={(e) => setOutOfService(e.target.checked)} />
              Mark Out of Service
            </label>
            <label className="flex items-center gap-2 font-sans text-[12px] uppercase text-[#E4E4E7]">
              <input type="checkbox" checked={reinspect} onChange={(e) => setReinspect(e.target.checked)} />
              Re-Inspection Required
            </label>
          </div>
          <label className="block">
            <span className="mb-1.5 block font-sans text-[12px] uppercase text-[#A1A1AA]">Due Date</span>
            <DashboardDateInput
              disabled={!reinspect}
              value={dueAt}
              onChange={(e) => setDueAt(e.target.value)}
              className={cn(fieldClass, !reinspect && "opacity-40")}
            />
          </label>
        </div>
      </DashboardPanel>

      <div className="flex justify-end gap-2">
        <DashboardToolbarButton onClick={() => router.push("/fleet/inspections")}>Cancel</DashboardToolbarButton>
        <DashboardToolbarButton variant="primary" disabled={busy} onClick={() => void save()}>
          Save Inspection
        </DashboardToolbarButton>
      </div>
    </div>
  );
}
