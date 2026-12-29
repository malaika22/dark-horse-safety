"use client";

import * as React from "react";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { settingsApi, type OnCallRules } from "@/lib/settings-api";
import { useSession } from "@/features/app-shell/session-context";
import { LockedFields, SettingsPanel, settingsPageClass } from "./settings-frame";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";

const RULES: { key: keyof OnCallRules; label: string }[] = [
  { key: "balanceEvenly", label: "Balance assignments evenly (fairness algorithm)" },
  { key: "autoPublish", label: "Auto-publish rotation to mobile app" },
  { key: "requireBackup", label: "Require backup technician for every shift" },
  { key: "sameZoneSwaps", label: "Allow same-zone swap requests only" },
  { key: "notifyBeforeShift", label: "Notify technician 24h before shift start" },
];

export function OnCallRulesPage() {
  const { user } = useSession();
  const canManage = ["ADMIN", "SUPERVISOR"].includes(user?.role?.toUpperCase() ?? "");
  const [form, setForm] = React.useState<OnCallRules | null>(null);

  React.useEffect(() => {
    void settingsApi.onCallRules().then((res) => setForm(pickRules(res.data))).catch(toastApiError);
  }, []);

  async function save() {
    if (!form) return;
    try {
      const res = await settingsApi.saveOnCallRules(form);
      setForm(pickRules(res.data));
      toastSuccess("On-call rules saved");
    } catch (error) {
      toastApiError(error);
    }
  }

  if (!form) return null;

  return (
    <LockedFields locked={!canManage} className={settingsPageClass}>
      {canManage ? null : <p className="font-sans text-[12px] uppercase text-[#CAC897]">Read only · an admin or supervisor can change this page</p>}
      <div className="grid gap-3 sm:grid-cols-3">
        <NumberCard label="Max consecutive on-call days" unit="days" value={form.maxConsecutiveDays} onChange={(maxConsecutiveDays) => setForm({ ...form, maxConsecutiveDays })} />
        <NumberCard label="Min rest days between rotations" unit="days" value={form.minRestDays} onChange={(minRestDays) => setForm({ ...form, minRestDays })} />
        <NumberCard label="Notification lead time" unit="hours before shift" value={form.leadHours} onChange={(leadHours) => setForm({ ...form, leadHours })} />
      </div>
      <SettingsPanel className="p-4">
        <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>On-call rules</h3>
        <p className="mt-1 font-sans text-[12px] uppercase text-[#71717B]">Configure rotation constraints and mobile publishing behavior.</p>
        <div className="mt-4 flex items-center justify-between border-b-[0.5px] border-[#27272A] pb-2 font-sans text-[12px] uppercase text-[#71717B]">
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
  };
}

function NumberCard({ label, unit, value, onChange }: { label: string; unit: string; value: number; onChange: (value: number) => void }) {
  return (
    <label className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-4 py-3">
      <span className="font-sans text-[12px] uppercase text-[#71717B]">{label}</span>
      <input type="number" min={0} className="mt-1 w-full bg-transparent font-sans text-[28px] font-[590] text-[#E4E4E7] outline-none" value={value} onChange={(event) => onChange(Number(event.target.value))} />
      <span className="font-sans text-[12px] uppercase text-[#71717B]">{unit}</span>
    </label>
  );
}
