"use client";

import * as React from "react";
import { toastApiError, toastError, toastSuccess } from "@/lib/toast";
import { LoadPage, useLoadFailure } from "@/features/records/load-failed";
import { settingsApi, type OnCallRules, type OnCallZoneAreas, type OnCallZoneName } from "@/lib/settings-api";
import { useSession } from "@/features/app-shell/session-context";
import { LockedFields, SettingsPanel } from "./settings-frame";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";
import { FieldBones, PanelBones, Skeleton } from "@/features/loading/skeletons";

const RULES: { key: keyof OnCallRules; label: string }[] = [
  { key: "balanceEvenly", label: "Balance assignments evenly (fairness algorithm)" },
  { key: "autoPublish", label: "Auto-publish rotation to mobile app" },
  { key: "requireBackup", label: "Require backup technician for every shift" },
  { key: "sameZoneSwaps", label: "Allow same-zone swap requests only" },
  { key: "notifyBeforeShift", label: "Notify technician 24h before shift start" },
];

const ZONES: OnCallZoneName[] = ["NORTH", "SOUTH", "CENTRAL"];
type AreaText = { lat: string; lng: string; radiusFt: string };
type AreaForm = Record<OnCallZoneName, AreaText>;

function areaForm(areas: OnCallZoneAreas | null): AreaForm {
  const one = (zone: OnCallZoneName): AreaText => {
    const area = areas?.[zone];
    return { lat: area ? String(area.lat) : "", lng: area ? String(area.lng) : "", radiusFt: area ? String(area.radiusFt) : "" };
  };
  return { NORTH: one("NORTH"), SOUTH: one("SOUTH"), CENTRAL: one("CENTRAL") };
}

/** The areas to save, or the name of the zone that is half filled in or out of range. */
function parseAreas(form: AreaForm): OnCallZoneAreas | string {
  const out: OnCallZoneAreas = {};
  for (const zone of ZONES) {
    const parts = [form[zone].lat, form[zone].lng, form[zone].radiusFt].map((v) => v.trim());
    if (parts.every((v) => !v)) {
      out[zone] = null;
      continue;
    }
    const [lat, lng, radiusFt] = parts.map((v) => (v ? Number(v) : NaN));
    if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && Number.isInteger(radiusFt) && radiusFt >= 1)) return zone;
    out[zone] = { lat, lng, radiusFt };
  }
  return out;
}

/** On-Call, Rules. */
export function OnCallRulesPage() {
  const { user } = useSession();
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [form, setForm] = React.useState<OnCallRules | null>(null);
  const [areas, setAreas] = React.useState<AreaForm>(() => areaForm(null));
  const failure = useLoadFailure();

  function show(row: OnCallRules) {
    setForm(pickRules(row));
    setAreas(areaForm(row.zoneAreas));
  }

  React.useEffect(() => {
    void settingsApi.onCallRules().then((res) => show(res.data)).catch(failure.fail);
  }, [failure.tries, failure.fail]);

  async function save() {
    if (!form) return;
    if ([form.maxConsecutiveDays, form.minRestDays, form.leadHours].some((value) => !Number.isInteger(value))) {
      toastError("Fill in the consecutive days, rest days and notification lead time with whole numbers");
      return;
    }
    const zoneAreas = parseAreas(areas);
    if (typeof zoneAreas === "string") {
      toastError(`${zoneAreas} area needs a valid latitude, longitude and radius in feet, or leave all three empty`);
      return;
    }
    try {
      const res = await settingsApi.saveOnCallRules({ ...form, zoneAreas });
      show(res.data);
      toastSuccess("On-call rules saved");
    } catch (error) {
      toastApiError(error);
    }
  }

  if (!form) return (
      <LoadPage
        what="on-call rules"
        failure={failure}
        skeleton={
          <Skeleton what="the on-call rules" className="space-y-5">
            <FieldBones count={3} columns={3} />
            <PanelBones lines={RULES.length} />
            <PanelBones icon={false}>
              <FieldBones count={3 + 3 * ZONES.length} columns={3} />
            </PanelBones>
          </Skeleton>
        }
      />
    );

  return (
    <LockedFields locked={!canManage} className="space-y-5">
      {canManage ? null : <p className="font-sans text-[12px] uppercase text-[#CAC897]">Read only · an admin or supervisor can change these rules</p>}
      <div className="grid gap-3 sm:grid-cols-3">
        <NumberCard label="Max consecutive on-call days" unit="days" value={form.maxConsecutiveDays} onChange={(maxConsecutiveDays) => setForm({ ...form, maxConsecutiveDays })} />
        <NumberCard label="Min rest days between rotations" unit="days" value={form.minRestDays} onChange={(minRestDays) => setForm({ ...form, minRestDays })} />
        <NumberCard label="Notification lead time" unit="hours before shift" value={form.leadHours} onChange={(leadHours) => setForm({ ...form, leadHours })} />
      </div>
      <SettingsPanel className="p-4">
        <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>On-call rules</h3>
        <p className="mt-1 font-sans text-[12px] uppercase text-[#A1A1AA]">Configure rotation constraints and mobile publishing behavior.</p>
        <div className="mt-4 flex items-center justify-between border-b-[0.5px] border-[#27272A] pb-2 font-sans text-[12px] uppercase text-[#A1A1AA]">
          <span>Rule</span><span>Enabled</span>
        </div>
        {RULES.map((rule) => {
          const on = Boolean(form[rule.key]);
          return (
            <div key={rule.key} className="flex items-center justify-between border-b-[0.5px] border-[#27272A] py-3">
              <span className="font-sans text-[13px] uppercase text-[#E4E4E7]">{rule.label}</span>
              <button type="button" aria-pressed={on} onClick={() => setForm({ ...form, [rule.key]: !on })} className={`h-6 w-11 rounded-full ${on ? "bg-white" : "bg-[#3A3A3C]"}`}>
                <span className={`block h-5 w-5 rounded-full ${on ? "ml-5 bg-black" : "ml-0.5 bg-[#E4E4E7]"}`} />
              </button>
            </div>
          );
        })}
      </SettingsPanel>
      <SettingsPanel className="p-4">
        <h3 className="font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]">Shift window and check-in area</h3>
        <p className="mt-1 font-sans text-[12px] uppercase text-[#A1A1AA]">Shown on the technician&apos;s on-call shift. Times are Texas time; an end before the start is the next day.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <TextField label="Shift start" type="time" value={form.shiftStart ?? ""} onChange={(v) => setForm({ ...form, shiftStart: v || null })} />
          <TextField label="Shift end" type="time" value={form.shiftEnd ?? ""} onChange={(v) => setForm({ ...form, shiftEnd: v || null })} />
          <TextField label="Response time (minutes)" type="number" value={form.responseMinutes == null ? "" : String(form.responseMinutes)} onChange={(v) => setForm({ ...form, responseMinutes: v ? Number(v) : null })} />
        </div>
        {ZONES.map((zone) => {
          const set = (key: keyof AreaText) => (v: string) => setAreas({ ...areas, [zone]: { ...areas[zone], [key]: v } });
          return (
            <div key={zone} className="mt-3 grid gap-3 sm:grid-cols-3">
              <TextField label={`${zone} latitude`} value={areas[zone].lat} onChange={set("lat")} />
              <TextField label={`${zone} longitude`} value={areas[zone].lng} onChange={set("lng")} />
              <TextField label={`${zone} radius (feet)`} value={areas[zone].radiusFt} onChange={set("radiusFt")} />
            </div>
          );
        })}
      </SettingsPanel>
      {canManage ? (
        <div className="flex justify-end">
          <button type="button" onClick={() => void save()} className="rounded-lg bg-white px-4 py-2 text-[12px] font-[590] uppercase text-black">Save changes</button>
        </div>
      ) : null}
    </LockedFields>
  );
}

function pickRules(row: OnCallRules): OnCallRules {
  return {
    maxConsecutiveDays: row.maxConsecutiveDays,
    minRestDays: row.minRestDays,
    leadHours: row.leadHours,
    balanceEvenly: row.balanceEvenly,
    autoPublish: row.autoPublish,
    requireBackup: row.requireBackup,
    sameZoneSwaps: row.sameZoneSwaps,
    notifyBeforeShift: row.notifyBeforeShift,
    shiftStart: row.shiftStart,
    shiftEnd: row.shiftEnd,
    responseMinutes: row.responseMinutes,
    zoneAreas: row.zoneAreas,
  };
}

function TextField({ label, type = "text", value, onChange }: { label: string; type?: "text" | "time" | "number"; value: string; onChange: (value: string) => void }) {
  return (
    <label className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 py-3">
      <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">{label}</span>
      <input type={type} min={type === "number" ? 1 : undefined} className="mt-1 w-full bg-transparent font-sans text-[14px] text-[#E4E4E7] outline-none [color-scheme:dark]" value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

function NumberCard({ label, unit, value, onChange }: { label: string; unit: string; value: number; onChange: (value: number) => void }) {
  return (
    <label className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 py-3">
      <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">{label}</span>
      <input type="number" min={0} className="mt-1 w-full bg-transparent font-sans text-[28px] font-[590] text-[#E4E4E7] outline-none" value={Number.isNaN(value) ? "" : value} onChange={(event) => onChange(event.target.value === "" ? NaN : Number(event.target.value))} />
      <span className="font-sans text-[12px] uppercase text-[#A1A1AA]">{unit}</span>
    </label>
  );
}
