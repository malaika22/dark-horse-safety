"use client";

import * as React from "react";
import { settingsApi, type GlobalDefaults } from "@/lib/settings-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { AdminOnlyNote, fieldClass, LockedFields, SettingsFrame, SettingsPanel, useIsAdmin } from "./settings-frame";

const GROUPS: { title: string; rows: { value: keyof GlobalDefaults; owner: keyof GlobalDefaults; label: string }[] }[] = [
  {
    title: "Operations",
    rows: [
      { label: "Closeout escalation", value: "closeoutEscalation", owner: "closeoutOwner" },
      { label: "Work-stopped request escalation", value: "workStoppedEscalation", owner: "workStoppedOwner" },
      { label: "Recurring work order generation", value: "recurringGeneration", owner: "recurringOwner" },
    ],
  },
  {
    title: "Finance + approvals",
    rows: [
      { label: "Pay cycle", value: "payCycle", owner: "payCycleOwner" },
      { label: "PO over-threshold approval", value: "poApproval", owner: "poOwner" },
      { label: "Missing PO invoice block", value: "missingPoBlock", owner: "missingPoOwner" },
    ],
  },
  {
    title: "Safety + location",
    rows: [
      { label: "Required forms", value: "requiredForms", owner: "requiredFormsOwner" },
      { label: "Geofence fallback", value: "geofenceFallback", owner: "geofenceOwner" },
      { label: "MSA enforcement", value: "msaEnforcement", owner: "msaOwner" },
    ],
  },
];

export function GlobalDefaultsPage() {
  const isAdmin = useIsAdmin();
  const [form, setForm] = React.useState<GlobalDefaults | null>(null);

  React.useEffect(() => {
    void settingsApi.globalDefaults().then((res) => setForm(res.data)).catch(toastApiError);
  }, []);

  async function save() {
    if (!form) return;
    const { id: _id, ...body } = form;
    try {
      const res = await settingsApi.saveGlobalDefaults(body);
      setForm(res.data);
      toastSuccess("Global defaults saved");
    } catch (error) {
      toastApiError(error);
    }
  }

  if (!form) return null;

  return (
    <SettingsFrame>
      <AdminOnlyNote />
      {GROUPS.map((group) => (
        <SettingsPanel key={group.title} className="p-5">
          <p className="mb-4 font-sans text-[12px] font-normal uppercase tracking-[0.12em] text-[#E4E4E7]">{group.title}</p>
          <LockedFields locked={!isAdmin} className="flex flex-col gap-3">
            {group.rows.map((row) => (
              <div key={row.label} className="grid items-center gap-3 md:grid-cols-[220px_1fr_180px]">
                <span className="font-sans text-[13px] text-[#E4E4E7]">{row.label}</span>
                {/* The pay cycle is read from the pay cycles, so it is not edited here. */}
                <input className={fieldClass} value={String(form[row.value] ?? "")} readOnly={row.value === "payCycle"} onChange={(event) => setForm({ ...form, [row.value]: event.target.value })} />
                <input className={fieldClass} value={String(form[row.owner] ?? "")} onChange={(event) => setForm({ ...form, [row.owner]: event.target.value })} />
              </div>
            ))}
          </LockedFields>
        </SettingsPanel>
      ))}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="font-sans text-[12px] uppercase tracking-[0.08em] text-[#CAC897]">Customer overrides take precedence. Hard gates require a logged exception.</p>
        {isAdmin ? <button type="button" onClick={() => void save()} className="rounded-lg border-[0.5px] border-[#27272A] px-4 py-2 text-[12px] uppercase text-[#E4E4E7]">Review changes</button> : null}
      </div>
    </SettingsFrame>
  );
}
