"use client";

import * as React from "react";
import { settingsApi, type CompanyProfile } from "@/lib/settings-api";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { LoadPage, useLoadFailure } from "@/features/records/load-failed";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";
import { FieldBones, PanelBones, Skeleton } from "@/features/loading/skeletons";
import { AdminOnlyNote, fieldClass, labelClass, LockedFields, settingsPageClass, SettingsPanel, useIsAdmin } from "./settings-frame";
import { DashboardSelect } from "@dark-horse-safety/ui";

const NAICS = [
  "213112 - SUPPORT ACTIVITIES FOR OIL AND GAS OPERATIONS",
  "213111 - DRILLING OIL AND GAS WELLS",
];
const SIC = [
  "1389 - OIL AND GAS FIELD SERVICES, NEC",
  "1381 - DRILLING OIL AND GAS WELLS",
];

export function CompanyProfilePage() {
  const isAdmin = useIsAdmin();
  const [form, setForm] = React.useState<CompanyProfile | null>(null);
  const failure = useLoadFailure();

  React.useEffect(() => {
    void settingsApi.companyProfile().then((res) => setForm(res.data)).catch(failure.fail);
  }, [failure.tries, failure.fail]);

  function set<K extends keyof CompanyProfile>(key: K, value: CompanyProfile[K]) {
    setForm((current) => (current ? { ...current, [key]: value } : current));
  }

  async function save() {
    if (!form) return;
    const { id: _id, ...body } = form;
    try {
      const res = await settingsApi.saveCompanyProfile(body);
      setForm(res.data);
      toastSuccess("Company profile saved");
    } catch (error) {
      toastApiError(error);
    }
  }

  if (!form) return (
      <LoadPage
        what="company profile"
        failure={failure}
        skeleton={
          <Skeleton what="the company profile" look="page">
            <PanelBones className="p-5">
              <FieldBones count={12} />
            </PanelBones>
          </Skeleton>
        }
      />
    );

  return (
    <div className={settingsPageClass}>
      <AdminOnlyNote />
      <SettingsPanel className="p-5">
        <div className="mb-5 flex items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Company profile</h3>
            <p className="mt-1 font-sans text-[12px] uppercase tracking-[0.08em] text-[#A1A1AA]">Establishment · used on OSHA 300, compliance packets and report headers</p>
          </div>
          {isAdmin ? <button type="button" onClick={() => void save()} className="rounded-lg bg-white px-4 py-2 text-[12px] font-[590] uppercase text-black">Save profile</button> : null}
        </div>
        <LockedFields locked={!isAdmin} className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-2">
          <label className={labelClass}>Company name<input className={fieldClass} value={form.companyName} onChange={(event) => set("companyName", event.target.value)} /></label>
          <label className={labelClass}>Establishment name<input className={fieldClass} value={form.establishmentName} onChange={(event) => set("establishmentName", event.target.value)} /></label>
          <label className={labelClass}>Street address<input className={fieldClass} value={form.streetAddress} onChange={(event) => set("streetAddress", event.target.value)} /></label>
          <label className={labelClass}>City · state · zip<input className={fieldClass} value={form.cityStateZip} onChange={(event) => set("cityStateZip", event.target.value)} /></label>
          <label className={labelClass}>Phone<input className={fieldClass} value={form.phone} onChange={(event) => set("phone", event.target.value)} /></label>
          <label className={labelClass}>EIN<input className={fieldClass} value={form.ein} onChange={(event) => set("ein", event.target.value)} /></label>
          <p className="md:col-span-2 -mb-2 font-sans text-[12px] uppercase tracking-[0.08em] text-[#A1A1AA]">Industry classification</p>
          <label className={labelClass}>NAICS code
            <DashboardSelect className={fieldClass} value={form.naicsCode} onChange={(event) => set("naicsCode", event.target.value)}>
              {[form.naicsCode, ...NAICS.filter((item) => item !== form.naicsCode)].map((item) => <option key={item}>{item}</option>)}
            </DashboardSelect>
          </label>
          <label className={labelClass}>SIC code
            <DashboardSelect className={fieldClass} value={form.sicCode} onChange={(event) => set("sicCode", event.target.value)}>
              {[form.sicCode, ...SIC.filter((item) => item !== form.sicCode)].map((item) => <option key={item}>{item}</option>)}
            </DashboardSelect>
          </label>
          <p className="md:col-span-2 -mb-2 font-sans text-[12px] uppercase tracking-[0.08em] text-[#A1A1AA]">OSHA recordkeeping</p>
          <label className={labelClass}>Annual average employees<input className={fieldClass} value={form.annualAverageEmployees} onChange={(event) => set("annualAverageEmployees", event.target.value)} /></label>
          <label className={labelClass}>Total hours worked<input className={fieldClass} value={form.totalHoursWorked} onChange={(event) => set("totalHoursWorked", event.target.value)} /></label>
          <label className={labelClass}>Company executive (certifies 300A)<input className={fieldClass} value={form.companyExecutive} placeholder="NAME - TITLE" onChange={(event) => set("companyExecutive", event.target.value)} /></label>
          <label className={labelClass}>Recordkeeping contact<input className={fieldClass} value={form.recordkeepingContact} placeholder="NAME - TITLE" onChange={(event) => set("recordkeepingContact", event.target.value)} /></label>
        </LockedFields>
        <p className="mt-4 font-sans text-[12px] uppercase tracking-[0.06em] text-[#A1A1AA]">Changes apply to new reports. Posted and certified forms keep the values they were generated with.</p>
      </SettingsPanel>
    </div>
  );
}
