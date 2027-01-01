"use client";

import * as React from "react";
import Link from "next/link";
import { DashboardSelect, cn } from "@dark-horse-safety/ui";
import { toastApiError, toastSuccess } from "@/lib/toast";
import { LoadPage, useLoadFailure } from "@/features/records/load-failed";
import { openListTab, useUrlReady, useUrlValue } from "@/lib/use-url-search";
import { PayCycleSettingsPage } from "@/features/hr/pay-cycle-settings-page";
import { useRecordData } from "@/features/records/record-list";
import { RecordTabs } from "@/features/records/record-tabs";
import { settingsApi, type PayrollRules, type PayrollRulesInput } from "@/lib/settings-api";
import { AdminOnlyNote, fieldClass, labelClass, LockedFields, settingsPageClass, SettingsPanel, useIsAdmin } from "./settings-frame";
import { TimeCategoriesPage } from "./time-categories-page";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";
import { FieldBones, PanelBones, Skeleton, TabBones } from "@/features/loading/skeletons";

const CYCLE = ["WEEKLY", "BIWEEKLY", "SEMIMONTHLY"];
const LONG = ["OVER 12H / SHIFT", "OVER 10H / SHIFT"];
const ROUND = ["5 MIN", "6 MIN", "15 MIN"];
const GRACE = ["1H", "2H", "4H"];
const MINIMUM = ["2H", "4H", "8H"];
const EXPORTS = ["ADP WORKFORCE NOW"];

function inputOf(rules: PayrollRules): PayrollRulesInput {
  return {
    payCycleLength: rules.payCycleLength,
    currentCycleStart: rules.currentCycleStart,
    longShiftFlag: rules.longShiftFlag,
    seventhDayRule: rules.seventhDayRule,
    autoApproveClean: rules.autoApproveClean,
    roundClockEntries: rules.roundClockEntries,
    requireAdminNote: rules.requireAdminNote,
    gracePeriod: rules.gracePeriod,
    minimumShift: rules.minimumShift,
    exportTo: rules.exportTo,
  };
}

/** Settings → Payroll Rules: the rules, the pay cycles with their holidays, and the kinds of time. */
export function PayrollRulesPage() {
  // The first render may still read the previous page's URL.
  return useUrlReady() ? (
    <PayrollTabs />
  ) : (
    <Skeleton what="the payroll rules" look="page">
      <TabBones count={3} />
      <RulesBones />
    </Skeleton>
  );
}

const RulesBones = () => (
  <>
    <PanelBones className="p-5">
      <FieldBones count={4} />
    </PanelBones>
    <PanelBones lines={5} className="p-5" />
    <PanelBones lines={3} className="p-5" />
  </>
);

function PayrollTabs() {
  const isAdmin = useIsAdmin();
  const tab = useUrlValue("tab");
  const categories = useRecordData("categories", () => settingsApi.timeCategories());
  return (
    <div className={settingsPageClass}>
      <RecordTabs
        label="Payroll rules"
        value={tab}
        onChange={openListTab}
        tabs={[
          { id: "rules", label: "Rules", render: () => <PayrollRulesForm /> },
          // Hours and amounts of every cycle: admins only, as the API has it.
          { id: "pay-cycles", label: "Pay cycles", show: isAdmin, render: () => <PayCycleSettingsPage /> },
          { id: "time-categories", label: "Time categories", count: categories.data?.items.length, render: () => <TimeCategoriesPage onChanged={categories.reload} /> },
        ]}
      />
    </div>
  );
}

function PayrollRulesForm() {
  const isAdmin = useIsAdmin();
  const [saved, setSaved] = React.useState<PayrollRules | null>(null);
  const [form, setForm] = React.useState<PayrollRulesInput | null>(null);
  const failure = useLoadFailure();

  React.useEffect(() => {
    void settingsApi.payrollRules().then((res) => {
      setSaved(res.data);
      setForm(inputOf(res.data));
    }).catch(failure.fail);
  }, [failure.tries, failure.fail]);

  const dirty = saved && form ? JSON.stringify(inputOf(saved)) !== JSON.stringify(form) : false;

  function set<K extends keyof PayrollRulesInput>(key: K, value: PayrollRulesInput[K]) {
    setForm((current) => (current ? { ...current, [key]: value } : current));
  }

  async function save() {
    if (!form) return;
    try {
      const res = await settingsApi.savePayrollRules(form);
      setSaved(res.data);
      setForm(inputOf(res.data));
      toastSuccess("Payroll rules saved");
    } catch (error) {
      toastApiError(error);
    }
  }

  if (!form || !saved) return (
      <LoadPage
        what="payroll rules"
        failure={failure}
        skeleton={
          <Skeleton what="the payroll rules" className="space-y-5">
            <RulesBones />
          </Skeleton>
        }
      />
    );

  return (
    <LockedFields locked={!isAdmin} className="space-y-5 pb-24">
      <AdminOnlyNote />
      <SettingsPanel className="p-5">
        <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Pay cycle & overtime</h3>
        <div className="mt-4 rounded-lg border-[0.5px] border-[#5C4A1E] bg-[#2A2210] px-4 py-3 font-sans text-[12px] uppercase tracking-[0.04em] text-[#F5C26B]">
          Not applied: the rules on this tab are only written down here
          <span className="mt-1 block text-[#C9B27A]">
            Rounding, grace period, minimum shift, 7th-day, long-shift and auto-approve change nobody’s hours or pay. The phone shows the minimum shift. Payroll uses the weekly overtime limit and the overtime rate under Pay cycles.
          </span>
        </div>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <Select label="Pay cycle length" value={form.payCycleLength} options={CYCLE} onChange={(value) => set("payCycleLength", value)} />
          <Field label="Current cycle start" value={saved.currentCycleStart} />
          <div>
            <Field label="Overtime threshold" value={saved.overtimeThreshold} />
            {isAdmin ? (
              <button type="button" onClick={() => openListTab("pay-cycles")} className="mt-1 font-sans text-[12px] uppercase text-[#60A5FA] underline">
                Change it under Pay cycles
              </button>
            ) : null}
          </div>
          <Select label="Long-shift flag" value={form.longShiftFlag} options={LONG} onChange={(value) => set("longShiftFlag", value)} />
        </div>
        <div className="mt-4 flex items-center justify-between border-t-[0.5px] border-[#27272A] pt-4">
          <div>
            <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">7th-day rule</p>
            <p className="font-sans text-[12px] uppercase tracking-[0.06em] text-[#A1A1AA]">Full OT rate on the 7th consecutive day</p>
          </div>
          <Toggle on={form.seventhDayRule} onClick={() => set("seventhDayRule", !form.seventhDayRule)} />
        </div>
      </SettingsPanel>

      <SettingsPanel className="p-5">
        <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Rounding & approval rules</h3>
        <RuleRow title="Auto-approve clean entries" detail="No GPS/duration flags · within scheduled window">
          <Toggle on={form.autoApproveClean} onClick={() => set("autoApproveClean", !form.autoApproveClean)} />
        </RuleRow>
        <RuleRow title="Round clock entries" detail={`Nearest ${form.roundClockEntries.replace(/\s*MIN$/i, "")} minutes`}>
          <Select label="" value={form.roundClockEntries} options={ROUND} onChange={(value) => set("roundClockEntries", value)} compact />
        </RuleRow>
        <RuleRow title="Require admin note on edits" detail="When admin changes a technician’s hours">
          <Toggle on={form.requireAdminNote} onClick={() => set("requireAdminNote", !form.requireAdminNote)} />
        </RuleRow>
        <RuleRow title="Grace period after cycle close" detail="Late punches and edits accepted until">
          <Select label="" value={form.gracePeriod} options={GRACE} onChange={(value) => set("gracePeriod", value)} compact />
        </RuleRow>
        <RuleRow title="Minimum shift to qualify for pay" detail="Shorter shifts are flagged for review">
          <Select label="" value={form.minimumShift} options={MINIMUM} onChange={(value) => set("minimumShift", value)} compact />
        </RuleRow>
      </SettingsPanel>

      <SettingsPanel className="p-5">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]"><span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>Payroll export</h3>
          {isAdmin ? (
            <Link href="/hr/payroll?tab=export" className="rounded-lg border-[0.5px] border-[#27272A] px-3 py-2 text-[12px] font-[590] uppercase text-[#E4E4E7]">
              Open payroll export
            </Link>
          ) : null}
        </div>
        <div className="mt-4 grid gap-4 md:grid-cols-[1fr_220px] md:items-end">
          <div>
            <p className={labelClass}>Export to</p>
            <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">Payroll provider</p>
          </div>
          <Select label="" value={form.exportTo} options={EXPORTS} onChange={(value) => set("exportTo", value)} />
        </div>
        <Readout label="Last export" detail={saved.lastExportLabel} value={saved.lastExportDate} />
        <Readout label="Next pay period close" detail={saved.nextCloseLabel} value={saved.nextCloseDate} />
        <div className="mt-4 rounded-lg border-[0.5px] border-[#2E4A7A] bg-[#1A2744] px-4 py-3 font-sans text-[12px] uppercase tracking-[0.04em] text-[#D6E4FF]">
          ADP is export-only. No two-way sync.
          <span className="mt-1 block text-[#8EA0C4]">Changes made in ADP don’t come back into Dark Horse</span>
        </div>
      </SettingsPanel>

      {isAdmin ? (
        <div className="fixed inset-x-0 bottom-0 z-20 flex items-center justify-between border-t-[0.5px] border-[#27272A] bg-[#121214]/95 px-6 py-3">
          <p className="font-sans text-[12px] uppercase tracking-[0.08em] text-[#A1A1AA]">
            {dirty ? "Unsaved changes" : "Saved"}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={!dirty}
              onClick={() => saved && setForm(inputOf(saved))}
              className="rounded-lg border-[0.5px] border-[#27272A] px-4 py-2 text-[12px] font-[590] uppercase text-[#E4E4E7] disabled:opacity-40"
            >
              Discard changes
            </button>
            <button type="button" disabled={!dirty} onClick={() => void save()} className="rounded-lg bg-white px-4 py-2 text-[12px] font-[590] uppercase text-black disabled:opacity-40">
              Save settings
            </button>
          </div>
        </div>
      ) : null}
    </LockedFields>
  );
}

/** Read-only: the current cycle and the overtime threshold come from the Pay cycles tab, not from this form. */
function Field({ label, value }: { label: string; value: string }) {
  return (
    <label className={labelClass}>
      {label}
      <input className={`${fieldClass} mt-1`} value={value} readOnly />
    </label>
  );
}

function Select({
  label,
  value,
  options,
  onChange,
  compact,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
  compact?: boolean;
}) {
  const choices = options.includes(value) ? options : [value, ...options];
  const control = (
    <DashboardSelect className={cn(fieldClass, compact && "w-[140px]")} value={value} onChange={(event) => onChange(event.target.value)}>
      {choices.map((option) => (
        <option key={option}>{option}</option>
      ))}
    </DashboardSelect>
  );
  if (!label) return control;
  return (
    <label className={labelClass}>
      {label}
      <span className="mt-1 block">{control}</span>
    </label>
  );
}

function Toggle({ on, onClick }: { on: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={cn("relative h-6 w-11 shrink-0 rounded-full", on ? "bg-[#3DDC84]" : "bg-[#3A3A3C]")}>
      <span className={cn("absolute top-0.5 h-5 w-5 rounded-full bg-white", on ? "left-5" : "left-0.5")} />
    </button>
  );
}

function RuleRow({ title, detail, children }: { title: string; detail: string; children: React.ReactNode }) {
  return (
    <div className="mt-4 flex items-center justify-between gap-4 border-t-[0.5px] border-[#27272A] pt-4">
      <div>
        <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">{title}</p>
        <p className="font-sans text-[12px] uppercase tracking-[0.06em] text-[#A1A1AA]">{detail}</p>
      </div>
      {children}
    </div>
  );
}

function Readout({ label, detail, value }: { label: string; detail: string; value: string }) {
  return (
    <div className="mt-4 grid gap-2 border-t-[0.5px] border-[#27272A] pt-4 md:grid-cols-[1fr_220px] md:items-center">
      <div>
        <p className={labelClass}>{label}</p>
        <p className="font-sans text-[12px] uppercase text-[#A1A1AA]">{detail}</p>
      </div>
      <div className="rounded-lg border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 text-right font-sans text-[13px] uppercase text-[#E4E4E7]">{value}</div>
    </div>
  );
}
