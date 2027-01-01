"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { DashboardSelect, DashboardToolbarButton, DashboardDateInput } from "@dark-horse-safety/ui";
import { ApiError } from "@dark-horse-safety/api-client";
import { crmApi } from "@/lib/crm-api";
import {
  fleetApi,
  type FleetAsset,
  type FleetAssetDetail,
} from "@/lib/fleet-api";
import { toastApiError } from "@/lib/toast";
import { useSession } from "@/features/app-shell/session-context";
import { listBackHref } from "@/lib/use-url-search";
import { addDaysYmd, yardDateTimeLocal, yardDateTimeToIso, yardYmd } from "@/lib/yard-time";

const fieldClass =
  "h-10 w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 font-sans text-[13px] uppercase text-[#E4E4E7]";
const textareaClass =
  "min-h-[96px] w-full rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 font-sans text-[13px] text-[#E4E4E7]";

type Reading = {
  gas: string;
  span: string;
  reading: string;
  result: string;
  alarmLow: string;
  alarmHigh: string;
};

type Outcome =
  | { kind: "saved"; code: string; detail: string }
  | { kind: "partial"; code: string; assetCode: string; detail: string };

const DRAFT_KEY = "fleet-calibration-draft";
type Draft = {
  savedAt: string;
  assetCode: string;
  calType: string;
  lastCalAt?: string;
  technician?: string;
  parentTruck?: string;
  result?: string;
  frequencyDays?: number;
  lot?: string;
  lotExpiry?: string;
  notes?: string;
  bumpGas?: string;
  bumpResponse?: string;
  bumpResult?: string;
  photoUrl?: string;
  overrideReason?: string;
  readings?: Array<{ gas: string; expected: string; reading: string }>;
};

function judge(span: string, reading: string) {
  const expected = Number(span);
  const actual = Number(reading);
  if (!span.trim() || !reading.trim() || !Number.isFinite(expected) || !Number.isFinite(actual) || expected === 0) {
    return "";
  }
  return Math.abs(actual - expected) / Math.abs(expected) <= 0.1 ? "PASS" : "FAIL";
}

/** The yard day of a datetime-local value typed in yard time ("" when empty). */
function yardDayOf(local: string) {
  const iso = yardDateTimeToIso(local);
  return iso ? yardYmd(iso) : "";
}

/** Whole days from one "YYYY-MM-DD" to another. */
function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000);
}

export function CalibrationFormPage() {
  const router = useRouter();
  const params = useSearchParams();
  const { user } = useSession();
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [assets, setAssets] = React.useState<FleetAsset[]>([]);
  const [detail, setDetail] = React.useState<FleetAssetDetail | null>(null);
  const [assetCode, setAssetCode] = React.useState(params.get("asset") ?? "");
  const [calType, setCalType] = React.useState("FULL CALIBRATION");
  const [when, setWhen] = React.useState("");
  const [technician, setTechnician] = React.useState("");
  const [parentTruck, setParentTruck] = React.useState("");
  const [lot, setLot] = React.useState("");
  const [lotExpiry, setLotExpiry] = React.useState("");
  // Empty until the asset's own interval is known; never an assumed default.
  const [interval, setInterval] = React.useState("");
  const [nextDue, setNextDue] = React.useState("");
  const [dueTouched, setDueTouched] = React.useState(false);
  const [readings, setReadings] = React.useState<Reading[]>([]);
  const [bumpGas, setBumpGas] = React.useState("");
  const [bumpResponse, setBumpResponse] = React.useState("");
  const [bumpResult, setBumpResult] = React.useState("");
  const [bumpNote, setBumpNote] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [photoUrl, setPhotoUrl] = React.useState("");
  const [photoName, setPhotoName] = React.useState("");
  const [markOut, setMarkOut] = React.useState(false);
  const [outTouched, setOutTouched] = React.useState(false);
  const [override, setOverride] = React.useState(false);
  const [overrideResult, setOverrideResult] = React.useState("PASS");
  const [overrideReason, setOverrideReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [outcome, setOutcome] = React.useState<Outcome | null>(null);
  const [draftNote, setDraftNote] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState<Draft | null>(null);
  // What the draft fills in once its asset's own gases and interval are loaded.
  const resume = React.useRef<Draft | null>(null);
  React.useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(DRAFT_KEY) ?? "null") as Draft | null;
      if (saved?.savedAt) setDraft(saved);
    } catch {
      window.localStorage.removeItem(DRAFT_KEY);
    }
  }, []);

  function resumeDraft(saved: Draft) {
    const same = saved.assetCode === assetCode;
    resume.current = saved;
    setDraft(null);
    setAssetCode(saved.assetCode);
    setCalType(saved.calType);
    setWhen(saved.lastCalAt ? yardDateTimeLocal(saved.lastCalAt) : "");
    setLot(saved.lot ?? "");
    setLotExpiry(saved.lotExpiry ?? "");
    setNotes(saved.notes ?? "");
    setBumpGas(saved.bumpGas ?? "");
    setBumpResponse(saved.bumpResponse ?? "");
    setBumpResult(saved.bumpResult ?? "");
    setPhotoUrl(saved.photoUrl ?? "");
    setPhotoName(saved.photoUrl ? "Photo from the draft" : "");
    setOverride(Boolean(saved.overrideReason));
    setOverrideReason(saved.overrideReason ?? "");
    if (saved.overrideReason && saved.result) setOverrideResult(saved.result);
    if (same) fillFromDraft();
  }

  /** The parts the asset fills in by itself: the draft's own go over them. */
  function fillFromDraft() {
    const saved = resume.current;
    if (!saved) return;
    if (saved.technician) setTechnician(saved.technician);
    if (saved.parentTruck) setParentTruck(saved.parentTruck);
    if (saved.frequencyDays) setInterval(String(saved.frequencyDays));
    if (saved.readings?.length) {
      setReadings((rows) =>
        saved.readings!.map((row) => {
          const sensor = rows.find((one) => one.gas === row.gas);
          return { gas: row.gas, span: row.expected, reading: row.reading, result: judge(row.expected, row.reading), alarmLow: sensor?.alarmLow ?? "", alarmHigh: sensor?.alarmHigh ?? "" };
        }),
      );
    }
  }

  React.useEffect(() => {
    fleetApi.listAssets().then((res) => setAssets(res.data.items)).catch((err) => {
      setAssets([]);
      toastApiError(err);
    });
  }, []);

  React.useEffect(() => {
    setError(null);
    if (!assetCode) {
      setDetail(null);
      return;
    }
    let live = true;
    fleetApi
      .getAsset(assetCode)
      .then((res) => live && setDetail(res.data))
      .catch((err) => {
        if (!live) return;
        setDetail(null);
        toastApiError(err);
      });
    return () => {
      live = false;
    };
  }, [assetCode]);

  // The asset's latest calibration: its interval and the gases on the client's last calibration form.
  type LastCal = { asset: string; frequencyDays: number | null; gases: Array<{ gas: string; span: string }> };
  const [lastCalState, setLastCal] = React.useState<LastCal | null>(null);
  const lastCal = lastCalState?.asset === assetCode ? lastCalState : null;
  React.useEffect(() => {
    if (!assetCode) return;
    fleetApi
      .getCalibration(assetCode)
      .then((res) =>
        setLastCal({
          asset: assetCode,
          frequencyDays: res.data.frequencyDays,
          gases: res.data.readings.map((reading) => ({
            gas: reading.gas,
            span: (reading.expected ?? "").match(/^[\d.]+/)?.[0] ?? "",
          })),
        }),
      )
      .catch((err) => {
        setLastCal({ asset: assetCode, frequencyDays: null, gases: [] });
        // 404: never calibrated yet, which is fine here.
        if (!(err instanceof ApiError && err.status === 404)) toastApiError(err);
      });
  }, [assetCode]);

  React.useEffect(() => {
    if (!detail) return;
    setParentTruck(detail.asset.home || "");
    setTechnician(detail.asset.technician || "");
  }, [detail]);

  // Sensors from the asset record, else the gases of the client's last calibration form (spans prefilled),
  // and the interval from the last calibration, else the asset record.
  React.useEffect(() => {
    const sensors = detail?.asset.sensors ?? [];
    setReadings(
      sensors.length
        ? sensors.map((sensor) => ({ gas: sensor.gas, span: "", reading: "", result: "", alarmLow: sensor.alarmLow, alarmHigh: sensor.alarmHigh }))
        : (lastCal?.gases ?? []).map((gas) => ({ gas: gas.gas, span: gas.span, reading: "", result: "", alarmLow: "", alarmHigh: "" })),
    );
    const parsed = Number(String(detail?.asset.calibrationInterval ?? "").replace(/\D/g, ""));
    const days = lastCal?.frequencyDays || (parsed > 0 ? parsed : null);
    setInterval(days ? String(days) : "");
    if (resume.current && resume.current.assetCode === detail?.asset.assetCode) fillFromDraft();
  }, [detail, lastCal]);

  const whenDay = yardDayOf(when);
  React.useEffect(() => {
    // Next due stays empty until the date and an interval are known.
    if (!dueTouched) setNextDue(whenDay && Number(interval) > 0 ? addDaysYmd(whenDay, Number(interval)) : "");
  }, [whenDay, interval, dueTouched]);

  const bump = calType === "BUMP TEST";
  const judged = readings.filter((row) => row.result === "PASS" || row.result === "FAIL");
  const fails = judged.filter((row) => row.result === "FAIL");
  const computed = bump
    ? bumpResult === "FAIL" ? "FAILED" : bumpResult === "PASS" ? "PASS" : ""
    : !judged.length ? "" : fails.length ? "FAILED" : "PASS";
  const result = override && overrideReason.trim() ? overrideResult : computed;
  const resultText = bump
    ? computed === "FAILED" ? "FAIL" : computed === "PASS" ? "PASS" : "Enter the bump response"
    : judged.length
      ? `${fails.length ? "FAIL" : "PASS"} · ${judged.length - fails.length} of ${readings.length || judged.length} sensors pass`
      : readings.length ? "Enter a span and a reading for each sensor" : "This asset has no sensors on its record";

  React.useEffect(() => {
    if (!outTouched) setMarkOut(result === "FAILED");
  }, [result, outTouched]);

  function updateReading(index: number, patch: Partial<Reading>) {
    setReadings((rows) => rows.map((row, i) => {
      if (i !== index) return row;
      const next = { ...row, ...patch };
      if ("span" in patch || "reading" in patch) next.result = judge(next.span, next.reading);
      return next;
    }));
  }

  function payload() {
    return {
      assetCode,
      assetLabel: detail?.asset.name,
      serial: detail?.asset.serial || undefined,
      model: detail?.asset.model || undefined,
      parentTruck: parentTruck || undefined,
      technician: technician || undefined,
      result: result || undefined,
      lastCalAt: when ? yardDateTimeToIso(when) || undefined : undefined,
      // A bump test is a daily check: it keeps the asset's calibration interval.
      frequencyDays: bump
        ? undefined
        : dueTouched && whenDay && nextDue
          ? Math.max(1, daysBetween(whenDay, nextDue))
          : Number(interval) || undefined,
      calType,
      method: bump ? "BUMP TEST" : calType,
      lot: lot || undefined,
      lotExpiry: lotExpiry || undefined,
      notes: [notes, bumpNote].filter(Boolean).join(" · ") || undefined,
      bumpGas: bump ? bumpGas || undefined : undefined,
      bumpResponse: bump ? bumpResponse || undefined : undefined,
      bumpResult: bump ? bumpResult || undefined : undefined,
      photoUrl: photoUrl || undefined,
      overrideReason: override && overrideReason.trim() ? overrideReason.trim() : undefined,
      readings: bump ? undefined : readings.filter((row) => row.gas.trim()).map((row) => ({
        gas: row.gas,
        expected: row.span,
        reading: row.reading,
        result: row.result,
      })),
    };
  }

  function resetAnother() {
    setLot("");
    setLotExpiry("");
    setNotes("");
    setBumpNote("");
    setBumpGas("");
    setBumpResponse("");
    setBumpResult("");
    setPhotoUrl("");
    setPhotoName("");
    setOverride(false);
    setOverrideReason("");
    setError(null);
    setOutcome(null);
    setReadings((rows) => rows.map((row) => ({ ...row, reading: "", result: "" })));
  }

  async function onPhoto(file: File) {
    const contentBase64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
    const uploaded = await crmApi.uploadFile({
      folder: "fleet-calibrations",
      fileName: file.name,
      mimeType: file.type,
      contentBase64,
    });
    setPhotoUrl(uploaded.data.url);
    setPhotoName(file.name);
  }

  function saveDraft() {
    window.localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...payload(), savedAt: new Date().toISOString() }));
    setDraftNote("Draft kept in this browser. Nothing was written to the asset.");
    setError(null);
  }

  async function submit() {
    if (!assetCode) {
      setError("Select an asset. Your other entries are preserved. Nothing was written.");
      return;
    }
    if (!when) {
      setError("Date and time are required. Your other entries are preserved. Nothing was written.");
      return;
    }
    if (!technician.trim()) {
      setError("Calibrated by is required. Your other entries are preserved. Nothing was written.");
      return;
    }
    if (!bump && !lot.trim()) {
      setError("Cal gas lot number is required for this calibration. Your other entries are preserved. Nothing was written.");
      return;
    }
    if (!result) {
      setError("Enter the sensor or bump result before saving. Your other entries are preserved. Nothing was written.");
      return;
    }
    if (override && !overrideReason.trim()) {
      setError("A reason is required to override the result. Nothing was written.");
      return;
    }
    setBusy(true);
    setError(null);
    setOutcome(null);
    try {
      const created = await fleetApi.createCalibration(payload());
      // From here the record exists: a later step that fails must not say that nothing was written.
      window.localStorage.removeItem(DRAFT_KEY);
      setDraft(null);
      if (markOut && result === "FAILED") {
        try {
          await fleetApi.bulkAssets({ codes: [assetCode], action: "OUT_OF_SERVICE" });
        } catch {
          setOutcome({
            kind: "partial",
            code: created.data.code,
            assetCode,
            detail: `${created.data.code} saved. ${detail?.asset.name ?? assetCode} could not be marked out of service. Mark it on its own page.`,
          });
          return;
        }
      }
      let moved = false;
      const home = parentTruck.trim();
      const current = detail?.from?.name ?? "";
      if (home && current && current.toUpperCase() !== home.toUpperCase()) {
        try {
          await fleetApi.moveAsset(assetCode, { to: home, reason: `Calibration ${created.data.code}` });
          moved = true;
        } catch {
          setOutcome({
            kind: "partial",
            code: created.data.code,
            assetCode,
            detail: `${created.data.code} saved. ${detail?.asset.name ?? assetCode} could not be returned to ${home}. Move it manually.`,
          });
          return;
        }
      }
      const due = created.data.dueLabel;
      const detailText = [
        `${created.data.code} saved.`,
        moved ? `${detail?.asset.name ?? assetCode} returned to ${home}.` : null,
        due ? `Next calibration: ${due}.` : null,
        technician ? `Technician ${technician} is recorded on this calibration.` : null,
      ].filter(Boolean).join(" ");
      setOutcome({ kind: "saved", code: created.data.code, detail: detailText });
    } catch (err) {
      setError("Couldn’t save. Your entries are preserved. Nothing was written.");
      toastApiError(err);
    } finally {
      setBusy(false);
    }
  }

  const people = detail?.employees ?? [];
  const places = detail?.places ?? [];

  return (
    <div className="space-y-4 p-5">
      <h1 className="font-sans text-[22px] uppercase text-[#E4E4E7]">Add calibration record</h1>
      {!canManage ? (
        <p className="font-sans text-[12px] uppercase text-[#E8C547]">Only admins and supervisors can record a calibration.</p>
      ) : null}
      {canManage && draft ? (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border-[0.5px] border-[#2450A6] bg-[#16356B] px-3 py-2 font-sans text-[13px] uppercase readable:normal-case text-[#D6E4FF]">
          <span>{`A draft${draft.assetCode ? ` for ${draft.assetCode}` : ""} is kept in this browser.`}</span>
          <DashboardToolbarButton onClick={() => resumeDraft(draft)}>Continue the draft</DashboardToolbarButton>
          <DashboardToolbarButton onClick={() => { window.localStorage.removeItem(DRAFT_KEY); setDraft(null); }}>Discard</DashboardToolbarButton>
        </div>
      ) : null}

      <Section title="Asset & truck">
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="Asset">
            <DashboardSelect className={fieldClass} value={assetCode} onChange={(e) => setAssetCode(e.target.value)}>
              <option value="">Select an asset</option>
              {assets.map((item) => (
                <option key={item.assetCode} value={item.assetCode}>{item.assetLabel} · {item.assetCode}</option>
              ))}
            </DashboardSelect>
          </Field>
          <Field label="Serial · auto">
            <input className={fieldClass} value={detail?.asset.serial || ""} readOnly placeholder="Fills from the asset" />
          </Field>
          <Field label="Model · auto">
            <input className={fieldClass} value={detail?.asset.model || ""} readOnly placeholder="Fills from the asset" />
          </Field>
          <Field label="Parent truck / location · auto">
            <DashboardSelect className={fieldClass} value={parentTruck} onChange={(e) => setParentTruck(e.target.value)}>
              <option value="">{detail ? "No home on the asset" : "Select an asset first"}</option>
              {places.map((place) => <option key={place.id} value={place.name}>{place.name}</option>)}
            </DashboardSelect>
          </Field>
          <Field label="Calibrated by">
            <input className={fieldClass} list="cal-people" value={technician} onChange={(e) => setTechnician(e.target.value)} />
            <datalist id="cal-people">{people.map((person) => <option key={person.id} value={person.name} />)}</datalist>
          </Field>
          <Field label="Date & time">
            <DashboardDateInput type="datetime-local" className={fieldClass} value={when} onChange={(e) => setWhen(e.target.value)} />
          </Field>
        </div>
        <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">
          {technician
            ? `Defaults to the asset technician${parentTruck ? ` on ${parentTruck}` : ""}. Techs and fleet mechanics can be typed over it.`
            : "No technician is stored on this asset. Enter who performed the calibration."}
        </p>
      </Section>

      <Section title="Calibration details">
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="Calibration type">
            <DashboardSelect className={fieldClass} value={calType} onChange={(e) => setCalType(e.target.value)}>
              <option>FULL CALIBRATION</option>
              <option>BUMP TEST</option>
              <option>FIELD VERIFICATION</option>
            </DashboardSelect>
          </Field>
          <Field label={bump ? "Cal gas lot number" : "Cal gas lot number"}>
            <input className={fieldClass} value={lot} onChange={(e) => setLot(e.target.value)} />
          </Field>
          <Field label="Cal gas expiry">
            <DashboardDateInput className={fieldClass} value={lotExpiry} onChange={(e) => setLotExpiry(e.target.value)} />
          </Field>
          <Field label="Result · computed">
            <input className={fieldClass} value={result === "FAILED" ? "FAIL" : result} readOnly />
          </Field>
          <Field label="Next due date">
            <DashboardDateInput className={fieldClass} value={nextDue} onChange={(e) => { setDueTouched(true); setNextDue(e.target.value); }} />
          </Field>
          {!bump ? (
            <Field label="Interval (days)">
              <input
                type="number"
                min={1}
                className={fieldClass}
                value={interval}
                placeholder="Not set"
                onChange={(e) => { setDueTouched(false); setInterval(e.target.value); }}
              />
            </Field>
          ) : null}
        </div>
        <p className="font-sans text-[12px] uppercase text-[#8EB4FF]">{resultText}</p>
        <label className="flex items-center gap-2 font-sans text-[12px] uppercase text-[#E8C547]">
          <input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} />
          Override result · reason required · logged
        </label>
        {override ? (
          <div className="grid gap-3 md:grid-cols-2">
            <DashboardSelect aria-label="Result" className={fieldClass} value={overrideResult} onChange={(e) => setOverrideResult(e.target.value)}>
              <option value="PASS">PASS</option>
              <option value="PASS_WITH_ADJUSTMENT">PASS WITH ADJUSTMENT</option>
              <option value="FAILED">FAIL</option>
            </DashboardSelect>
            <input className={fieldClass} value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} placeholder="Reason" />
          </div>
        ) : null}
      </Section>

      {bump ? (
        <Section title="Bump test">
          <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">Daily check. A full calibration stays on its own interval.</p>
          <div className="grid gap-3 md:grid-cols-3">
            <Field label="Bump test gas"><input className={fieldClass} value={bumpGas} onChange={(e) => setBumpGas(e.target.value)} /></Field>
            <Field label="Response time"><input className={fieldClass} value={bumpResponse} onChange={(e) => setBumpResponse(e.target.value)} /></Field>
            <Field label="Response">
              <div className="flex h-10 items-center gap-4">
                {["PASS", "FAIL"].map((item) => (
                  <label key={item} className="flex items-center gap-2 font-sans text-[13px] uppercase text-[#E4E4E7]">
                    <input type="radio" name="bump-result" checked={bumpResult === item} onChange={() => setBumpResult(item)} />
                    {item}
                  </label>
                ))}
              </div>
            </Field>
          </div>
          <Field label="Note"><input className={fieldClass} value={bumpNote} onChange={(e) => setBumpNote(e.target.value)} /></Field>
        </Section>
      ) : (
        <Section title="Sensor readings">
          {!detail?.asset.sensors.length && readings.length ? (
            <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">Gases from the last calibration form of this asset; span values are its cal gas concentrations.</p>
          ) : null}
          {readings.length ? (
            <div className="overflow-x-auto">
              <div className="grid min-w-[640px] grid-cols-[1.2fr_1fr_1fr_auto] gap-3 font-sans text-[12px] uppercase text-[#A1A1AA]">
                <span>Gas</span><span>Span value</span><span>Reading</span><span>Result</span>
              </div>
              {readings.map((row, index) => (
                <div key={index} className={`mt-2 grid min-w-[640px] grid-cols-[1.2fr_1fr_1fr_auto] items-center gap-3 rounded-lg px-2 py-2 ${row.result === "FAIL" ? "bg-[#3A1717]" : ""}`}>
                  <div>
                    {row.alarmLow || row.alarmHigh || detail?.asset.sensors.length ? (
                      <p className="font-sans text-[13px] text-[#E4E4E7]">{row.gas}</p>
                    ) : (
                      <input className={fieldClass} aria-label="Gas" placeholder="Gas" value={row.gas} onChange={(e) => updateReading(index, { gas: e.target.value })} />
                    )}
                    {row.alarmLow || row.alarmHigh ? (
                      <p className="font-sans text-[12px] uppercase text-[#A1A1AA]" title={`Low alarm ${row.alarmLow || "—"} · High alarm ${row.alarmHigh || "—"} · From asset record · Sensors · ${assetCode}`}>
                        Low {row.alarmLow || "—"} · High {row.alarmHigh || "—"}
                      </p>
                    ) : null}
                  </div>
                  <input className={fieldClass} value={row.span} onChange={(e) => updateReading(index, { span: e.target.value })} />
                  <input className={fieldClass} value={row.reading} onChange={(e) => updateReading(index, { reading: e.target.value })} />
                  <span className={`font-sans text-[13px] uppercase ${row.result === "FAIL" ? "text-[#FF8A9A]" : row.result === "PASS" ? "text-[#7DCEA0]" : "text-[#A1A1AA]"}`}>
                    {row.result || "—"}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="font-sans text-[13px] uppercase text-[#A1A1AA]">No sensors or earlier gas readings are stored for this asset. Add each gas you calibrated.</p>
          )}
          <DashboardToolbarButton
            onClick={() => setReadings((rows) => [...rows, { gas: "", span: "", reading: "", result: "", alarmLow: "", alarmHigh: "" }])}
          >
            Add gas
          </DashboardToolbarButton>
        </Section>
      )}

      {!bump ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Section title="Certificate & readings photo">
            <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">The certificate number is assigned when this record is saved.</p>
            <label className="flex min-h-24 cursor-pointer flex-col items-center justify-center rounded-lg border-[0.5px] border-dashed border-[#27272A] font-sans text-[12px] uppercase text-[#A1A1AA]">
              {photoName || "Readings display photo · optional"}
              <input type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => { const file = e.target.files?.[0]; if (file) void onPhoto(file).catch(toastApiError); }} />
            </label>
          </Section>
          <Section title="Notes">
            <textarea className={textareaClass} rows={4} aria-label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Section>
        </div>
      ) : (
        <Section title="Notes">
          <textarea className={textareaClass} rows={3} aria-label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Section>
      )}

      <Section title="Follow-up">
        <Check checked={markOut} onChange={(checked) => { setOutTouched(true); setMarkOut(checked); }} label="Mark asset out of service" hint={result === "FAILED" ? "On because the result is fail." : result ? "Off while the result is pass." : "Set once a result is entered."} />
        {detail?.asset.repairCode ? (
          <p className="font-sans text-[12px] uppercase text-[#8EB4FF]">Linked repair {detail.asset.repairCode}</p>
        ) : null}
      </Section>

      {draftNote ? <p className="font-sans text-[13px] uppercase text-[#E8C547]">{draftNote}</p> : null}
      {error ? (
        <div className="flex items-center justify-between gap-3 rounded-lg border-[0.5px] border-[#FF4D4D] bg-[#3A1717] px-3 py-2">
          <p className="font-sans text-[13px] uppercase text-[#FF8A9A]">{error}</p>
          <DashboardToolbarButton disabled={busy} onClick={() => void submit()}>Retry</DashboardToolbarButton>
        </div>
      ) : null}

      <div className="flex justify-end gap-2">
        <DashboardToolbarButton onClick={() => router.push(listBackHref("/fleet/calibration"))}>Cancel</DashboardToolbarButton>
        <DashboardToolbarButton disabled={busy} onClick={saveDraft}>Save as draft</DashboardToolbarButton>
        <DashboardToolbarButton variant="primary" disabled={busy || !canManage} onClick={() => void submit()}>Save calibration</DashboardToolbarButton>
      </div>

      {outcome ? (
        <div className={`fixed bottom-6 right-6 z-40 w-[360px] rounded-lg border-[0.5px] bg-[#161616] p-4 shadow-xl ${outcome.kind === "partial" ? "border-[#E8C547]" : "border-[#2F6B45]"}`}>
          <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">{outcome.detail}</p>
          <div className="mt-3 flex justify-end gap-2">
            <DashboardToolbarButton onClick={() => router.push(`/fleet/calibration/${outcome.code}`)}>View {outcome.code}</DashboardToolbarButton>
            {outcome.kind === "partial" ? (
              <DashboardToolbarButton variant="primary" onClick={() => router.push(`/fleet/assets/${encodeURIComponent(outcome.assetCode)}`)}>Move asset</DashboardToolbarButton>
            ) : (
              <DashboardToolbarButton variant="primary" onClick={resetAnother}>Add another</DashboardToolbarButton>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-lg border-[0.5px] border-[#27272A] bg-[#141414] p-4">
      <h2 className="font-sans text-[13px] uppercase text-[#A1A1AA]">{title}</h2>
      {children}
    </section>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block font-sans text-[12px] uppercase text-[#A1A1AA]">
      {label}
      <div className="mt-1">{children}</div>
    </label>
  );
}

function Check({ checked, onChange, label, hint }: { checked: boolean; onChange: (checked: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex items-start gap-2">
      <input type="checkbox" className="mt-1" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="block font-sans text-[13px] uppercase text-[#E4E4E7]">{label}</span>
        {hint ? <span className="block font-sans text-[12px] uppercase text-[#A1A1AA]">{hint}</span> : null}
      </span>
    </label>
  );
}
