"use client";

import * as React from "react";
import { DashboardModal, DashboardSelect, DashboardToolbarButton, sentenceCase, DashboardDateInput } from "@dark-horse-safety/ui";
import { fleetApi, type FleetAssetOverview } from "@/lib/fleet-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { formatYardDate, yardDateTimeToIso } from "@/lib/yard-time";
import { useRecordData } from "@/features/records/record-list";

export type AssetAction = "checkout" | "checkin" | "found" | "oos" | "missing" | "retire" | "cal" | "note";

const DIALOGS: Record<AssetAction, { title: string; button: string }> = {
  checkout: { title: "Check out equipment", button: "Check out" },
  checkin: { title: "Check in equipment", button: "Check in" },
  found: { title: "Where is it?", button: "Save" },
  oos: { title: "Mark out of service", button: "Mark out of service" },
  missing: { title: "Mark asset missing", button: "Mark missing" },
  retire: { title: "Retire asset", button: "Retire asset" },
  cal: { title: "Calibration complete", button: "Mark complete" },
  note: { title: "Add a note", button: "Save note" },
};

export const fieldClass = "mt-1 h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[13px] uppercase readable:normal-case text-[#E4E4E7]";
export const labelClass = "block font-sans text-[12px] uppercase readable:normal-case text-[#71717B] readable:text-[#A1A1AA]";

/** Shown before somebody confirms a check-out. It does not stop them. */
export function CalibrationWarning({ due }: { due: string | null | undefined }) {
  return (
    <p role="status" className="rounded-lg border-[0.5px] border-[#6B4E00] bg-[#461901] px-3 py-2 font-sans text-[13px] leading-5 text-[#FFD166]">
      Calibration is overdue{due ? `: it was due ${formatYardDate(due)}` : ""}. You can still check it out. The asset&apos;s notes will say it went out overdue.
    </p>
  );
}

/** Opens on `?action=`; each action writes what the Fleet lists write. */
export function AssetActionDialog({ action, asset, onClose, onDone }: { action: AssetAction; asset: FleetAssetOverview; onClose: () => void; onDone: () => void }) {
  const { code, name } = asset;
  const home = asset.home?.name ?? "";
  /** Nobody reported it missing; it only has no confirmed place. */
  const unconfirmed = asset.reasons.some((reason) => reason.key === "UNCONFIRMED");
  const needsPerson = action === "checkout" || action === "cal";
  const needsPlace = action === "checkin" || (action === "found" && !asset.truckPage);
  const needsReason = action === "oos" || action === "missing" || action === "retire";
  // Names and places to pick from, read when a dialog needs them.
  const lists = useRecordData(`${needsPerson || needsPlace}`, async () =>
    needsPerson || needsPlace ? fleetApi.trucksOverview() : { data: null },
  );
  // A form may have seen it on another truck than the one it is listed on.
  const seenOn = (action === "found" && asset.where?.seenOn?.name) || "";
  const places = [...new Set([home, seenOn, ...(lists.data?.cards ?? []).map((card) => card.name)].filter(Boolean))];
  // Only the person who has the asset's truck is filled in; nobody else is guessed.
  const [person, setPerson] = React.useState(action === "checkout" ? (asset.driver?.name ?? "") : "");
  const [when, setWhen] = React.useState("");
  const [due, setDue] = React.useState("");
  const [reference, setReference] = React.useState("");
  const [destination, setDestination] = React.useState(seenOn || home);
  const [reason, setReason] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [result, setResult] = React.useState("PASS");
  const [createRepair, setCreateRepair] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const peopleId = React.useId();

  /** Does the work and says what was done. */
  async function run(): Promise<string> {
    const note = notes.trim();
    const why = reason.trim();
    switch (action) {
      case "checkout":
        await fleetApi.checkoutAsset(code, { technician: person.trim(), due: due || undefined, reference: reference.trim() || undefined });
        // The checkout itself has no notes field; keep them on the asset like check-in does.
        if (note) await fleetApi.addAssetNote(code, `CHECK OUT · ${note}`);
        return `${code} checked out to ${person.trim()}`;
      case "checkin": {
        await fleetApi.checkInAsset(code);
        if (note || why) await fleetApi.addAssetNote(code, `CHECK IN · ${why || "NO CONDITION NOTED"}${note ? ` · ${note}` : ""}`);
        if (!destination || destination.toUpperCase() === home.toUpperCase()) return `${code} checked in`;
        try {
          await fleetApi.moveAsset(code, { to: destination, reason: why || "CHECK IN" });
        } catch (err) {
          toastApiError(err);
          return `${code} was checked in, but the move to ${destination} did not complete`;
        }
        return `${code} checked in to ${destination}`;
      }
      case "found": {
        const moves = Boolean(destination) && destination.toUpperCase() !== home.toUpperCase();
        if (moves) await fleetApi.moveAsset(code, { to: destination, reason: unconfirmed ? "LOCATION CONFIRMED" : "FOUND" });
        await fleetApi.markRecovered(asset.caseId!);
        if (note) await fleetApi.addAssetNote(code, `${unconfirmed ? "LOCATION CONFIRMED" : "FOUND"} · ${note}`);
        return `${code} ${unconfirmed ? "confirmed" : "found"}${destination ? ` on ${destination}` : ""}`;
      }
      case "oos":
        await fleetApi.bulkAssets({ codes: [code], action: "OUT_OF_SERVICE" });
        await fleetApi.addAssetNote(code, `OUT OF SERVICE · ${why}`);
        if (createRepair) await fleetApi.createRepair({ assetCode: code, assetLabel: name, parentTruck: home || undefined, issue: why, issueType: "OUT OF SERVICE" });
        return `${code} marked out of service`;
      case "missing":
        await fleetApi.reportMissing({
          assetCode: code,
          assetLabel: name,
          // Left out when nobody knows it, so it is never saved as $0.
          replacementValue: asset.replacementValue ?? undefined,
          lastTruck: home || undefined,
          lastHolder: asset.checkedOut?.person?.name ?? asset.driver?.name,
        });
        await fleetApi.addAssetNote(code, `MARKED MISSING · ${why}`);
        return `${code} marked missing`;
      case "retire":
        await fleetApi.retireAsset(code);
        await fleetApi.addAssetNote(code, `RETIRED · ${why}`);
        return `${code} retired. Its history is kept`;
      case "cal":
        await fleetApi.createCalibration({
          assetCode: code,
          assetLabel: name,
          serial: asset.serial || undefined,
          model: asset.model || undefined,
          parentTruck: home || undefined,
          technician: person.trim(),
          result,
          lastCalAt: (when && yardDateTimeToIso(when)) || new Date().toISOString(),
          notes: note || undefined,
          calType: "FULL CALIBRATION",
        });
        return `${code} calibration recorded`;
      case "note":
        await fleetApi.addAssetNote(code, note);
        return "Note saved";
    }
  }

  async function submit() {
    if (needsPerson && !person.trim()) return setError("A person is required");
    if (action === "found" && needsPlace && !destination) return setError("Pick the truck or yard it is on");
    if (needsReason && !reason.trim()) return setError("A reason is required");
    if (action === "note" && !notes.trim()) return setError("Write the note first");
    setBusy(true);
    setError(null);
    try {
      toastSuccess(await run());
      onDone();
    } catch (err) {
      toastApiError(err);
      setError(`${err instanceof Error ? err.message : "That did not work"}. What you typed is still here`);
      setBusy(false);
    }
  }

  return (
    <DashboardModal
      open
      onClose={onClose}
      title={DIALOGS[action].title}
      widthClassName="max-w-xl"
      footer={
        <div className="flex justify-end gap-2">
          <DashboardToolbarButton onClick={onClose}>Cancel</DashboardToolbarButton>
          <DashboardToolbarButton variant="primary" disabled={busy} onClick={() => void submit()}>
            {DIALOGS[action].button}
          </DashboardToolbarButton>
        </div>
      }
    >
      <div className="space-y-3">
        <p className="font-sans text-[13px] uppercase readable:normal-case text-[#E4E4E7]">{[sentenceCase(name), code, home].filter(Boolean).join(" · ")}</p>
        {action === "checkout" && asset.calibrationDue?.overdue ? (
          <CalibrationWarning due={asset.calibrationDue.date} />
        ) : null}
        {action === "checkin" && asset.checkedOut?.person ? <p className={labelClass}>Returned by {asset.checkedOut.person.name}</p> : null}
        {needsPerson ? (
          <label className={labelClass}>
            {action === "cal" ? "Completed by" : "Checked out to"}
            <input className={fieldClass} list={peopleId} value={person} onChange={(event) => setPerson(event.target.value)} />
            <datalist id={peopleId}>
              {(lists.data?.employees ?? []).map((employee) => (
                <option key={employee.id} value={employee.name} />
              ))}
            </datalist>
          </label>
        ) : null}
        {action === "checkout" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={labelClass}>
              Work order
              <input className={fieldClass} value={reference} onChange={(event) => setReference(event.target.value)} />
            </label>
            <label className={labelClass}>
              Due back
              <DashboardDateInput className={fieldClass} value={due} onChange={(event) => setDue(event.target.value)} />
            </label>
          </div>
        ) : null}
        {action === "found" ? (
          <p className="font-sans text-[13px] leading-5 text-[#E4E4E7]">
            {unconfirmed ? "Only save this if somebody has seen it. " : "This closes the missing case. "}
            It can be checked out again after this, unless something else stops it.
          </p>
        ) : null}
        {needsPlace ? (
          <label className={labelClass}>
            {action === "found" ? "It is on" : "Return to"}
            <DashboardSelect className={fieldClass} value={destination} onChange={(event) => setDestination(event.target.value)}>
              {home ? null : <option value="">No truck or yard</option>}
              {places.map((place) => (
                <option key={place} value={place}>
                  {place}
                </option>
              ))}
            </DashboardSelect>
          </label>
        ) : null}
        {action === "cal" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={labelClass}>
              Date and time (empty means now)
              <DashboardDateInput type="datetime-local" className={fieldClass} value={when} onChange={(event) => setWhen(event.target.value)} />
            </label>
            <label className={labelClass}>
              Result
              <DashboardSelect className={fieldClass} value={result} onChange={(event) => setResult(event.target.value)}>
                <option value="PASS">Pass</option>
                <option value="PASS_WITH_ADJUSTMENT">Pass with adjustment</option>
                <option value="FAILED">Fail</option>
              </DashboardSelect>
            </label>
          </div>
        ) : null}
        {needsReason || action === "checkin" ? (
          <label className={labelClass}>
            {action === "checkin" ? "Condition on return" : "Reason"}
            <input className={fieldClass} value={reason} onChange={(event) => setReason(event.target.value)} />
          </label>
        ) : null}
        {action === "oos" ? (
          <label className="flex items-center gap-2 font-sans text-[13px] uppercase readable:normal-case text-[#E4E4E7]">
            <input type="checkbox" checked={createRepair} onChange={(event) => setCreateRepair(event.target.checked)} />
            Create a repair request from this reason
          </label>
        ) : null}
        {action === "missing" ? (
          <p className="font-sans text-[12px] uppercase readable:normal-case text-[#E8C547]">
            {asset.replacementValue == null ? "No replacement value on the asset record" : `Replacement value on the asset record: $${asset.replacementValue.toLocaleString("en-US")}`}
          </p>
        ) : null}
        {action === "retire" ? <p className="font-sans text-[12px] uppercase readable:normal-case text-[#E8C547]">This takes the asset out of the active inventory and can&apos;t be undone.</p> : null}
        {/* Only where the note is saved; the other actions keep their reason. */}
        {needsReason ? null : (
          <label className={labelClass}>
            {action === "note" ? "Note" : "Notes"}
            <textarea className={`${fieldClass} h-auto py-2`} rows={3} value={notes} onChange={(event) => setNotes(event.target.value)} />
          </label>
        )}
        {error ? (
          <p role="alert" className="rounded-lg border-[0.5px] border-[#FF4D4D] bg-[#3A1717] px-3 py-2 font-sans text-[13px] uppercase readable:normal-case text-[#FF8A9A]">
            {error}
          </p>
        ) : null}
      </div>
    </DashboardModal>
  );
}
