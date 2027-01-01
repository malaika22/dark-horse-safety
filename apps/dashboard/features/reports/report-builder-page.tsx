"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardSelectField, DashboardToolbarButton } from "@dark-horse-safety/ui";
import { safetyRecordsApi } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";

const BASES = [
  ["RPT-01", "Payroll-ready", "Payroll · bi-weekly"],
  ["RPT-02", "Billing recon", "Billing · weekly"],
  ["RPT-03", "Compliance", "Safety · monthly"],
  ["RPT-04", "Ops summary", "Operations · daily"],
  ["RPT-05", "Cust activity", "CRM · monthly"],
  ["RPT-06", "Employee hours", "HR · bi-weekly"],
  ["RPT-07", "Fleet ready", "Fleet · weekly"],
  ["RPT-08", "Safety metrics", "Safety · monthly"],
];

const FIELDS = ["EMPLOYEE NAME", "CODE", "REGULAR HRS", "OVERTIME HRS", "HOLIDAY", "SICK", "VACATION", "TOTAL", "CREW", "LOCATION"];

export function ReportBuilderPage() {
  const router = useRouter();
  const [step, setStep] = React.useState(1);
  const [base, setBase] = React.useState("RPT-01");
  const [columns, setColumns] = React.useState(["EMPLOYEE NAME", "CODE", "REGULAR HRS", "OVERTIME HRS", "TOTAL", "CREW"]);
  const [crew, setCrew] = React.useState("CREW A");
  const [location, setLocation] = React.useState("MIDLAND");
  const [name, setName] = React.useState("CREW A PAYROLL · MIDLAND");
  const [category, setCategory] = React.useState("PAYROLL");
  const [access, setAccess] = React.useState("ADMIN ONLY");

  const problem = step === 2 && !columns.length ? "Pick at least one column" : step >= 4 && !name.trim() ? "Give the report a name" : "";

  const save = () => {
    safetyRecordsApi.saveCustomReport({ name, category, base, columns, filters: [`CREW IS ${crew}`, `LOCATION IS ${location}`], access }).then((res) => router.push("/reports/r/" + res.data.id)).catch((error) => toastApiError(error));
  };

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <p className="font-sans text-[13px] uppercase text-[#A1A1AA]">Phase 1 · start from an existing report and adjust it</p>
      <ol className="flex flex-wrap gap-2 text-[12px] uppercase">
        {["Base report", "Columns", "Filters", "Name & access", "Review"].map((label, index) => (
          <li key={label} className={`flex items-center gap-2 rounded-full border-[0.5px] py-1 pl-1 pr-3 ${step === index + 1 ? "border-white text-white" : "border-[#27272A] text-[#A1A1AA]"}`}><span className={`flex size-5 items-center justify-center rounded-full text-[11px] ${step === index + 1 ? "bg-white text-black" : step > index + 1 ? "bg-[#032E15] text-[#05DF72]" : "bg-[#27272A] text-[#A1A1AA]"}`}>{index + 1}</span>{label}</li>
        ))}
      </ol>
      {step === 1 ? (
        <div className="rounded-xl border-[0.5px] border-[#27272A] bg-[#18181B] p-4">
        <p className="mb-3 text-[13px] uppercase text-[#E4E4E7]">Start from an existing report and customize it</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {BASES.map(([id, title, meta]) => (
            <button key={id} type="button" onClick={() => setBase(id)} className={`rounded-lg border-[0.5px] p-3 text-left ${base === id ? "border-white" : "border-transparent"}`}>
              <p className="text-[13px] uppercase text-white">{title}</p>
              <p className="text-[12px] uppercase text-[#A1A1AA]">{id} · {meta}</p>
              {base === id ? <span className="mt-2 inline-block rounded-full bg-[#032E15] px-2 py-0.5 text-[11px] uppercase text-[#05DF72]">Selected</span> : null}
            </button>
          ))}
        </div>
        </div>
      ) : null}
      {step === 2 ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-lg border-[0.5px] border-[#18181B] p-3">
            <p className="text-xs uppercase text-white">Available fields</p>
            {FIELDS.map((field) => (
              <div key={field} className="mt-2 flex items-center justify-between text-sm text-white">
                <span>{field}</span>
                <button type="button" className="text-[12px] uppercase text-[#E6D7A2]" onClick={() => setColumns((current) => current.includes(field) ? current : [...current, field])}>{columns.includes(field) ? "Added" : "Add"}</button>
              </div>
            ))}
          </div>
          <div className="rounded-lg border-[0.5px] border-[#18181B] p-3">
            <p className="text-xs uppercase text-white">Report columns · {columns.length}</p>
            {columns.map((field) => (
              <div key={field} className="mt-2 flex items-center justify-between text-sm text-white">
                <span>{field}</span>
                <button type="button" onClick={() => setColumns((current) => current.filter((item) => item !== field))}>×</button>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {step === 3 ? (
        <div className="max-w-3xl space-y-3">
          <div className="grid gap-2 md:grid-cols-3">
            <DashboardSelectField label="Field" value="CREW" onChange={() => undefined} options={[{ value: "CREW", label: "Crew" }]} />
            <DashboardSelectField label="Operator" value="IS" onChange={() => undefined} options={[{ value: "IS", label: "Is" }]} />
            <DashboardSelectField label="Value" value={crew} onChange={(event) => setCrew(event.target.value)} options={["CREW A", "CREW B", "CREW C"].map((value) => ({ value, label: value }))} />
          </div>
          <div className="grid gap-2 md:grid-cols-3">
            <DashboardSelectField label="Field" value="LOCATION" onChange={() => undefined} options={[{ value: "LOCATION", label: "Location" }]} />
            <DashboardSelectField label="Operator" value="IS" onChange={() => undefined} options={[{ value: "IS", label: "Is" }]} />
            <DashboardSelectField label="Value" value={location} onChange={(event) => setLocation(event.target.value)} options={["MIDLAND", "ODESSA", "PECOS"].map((value) => ({ value, label: value }))} />
          </div>
        </div>
      ) : null}
      {step === 4 ? (
        <div className="max-w-xl space-y-3">
          <label className="block text-[12px] uppercase text-[#A1A1AA]">Report name<input value={name} onChange={(event) => setName(event.target.value)} className="mt-1 w-full rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 text-sm uppercase text-white" /></label>
          <DashboardSelectField label="Category" value={category} onChange={(event) => setCategory(event.target.value)} options={["PAYROLL", "BILLING", "SAFETY", "OPERATIONS", "CRM", "HR", "FLEET", "FINANCE"].map((value) => ({ value, label: value }))} />
          <p className="text-[12px] uppercase text-[#A1A1AA]">Access</p>
          {["ADMIN ONLY", "ADMIN + LEADERSHIP", "ALL ROLES"].map((item) => (
            <label key={item} className="flex items-center gap-2 text-sm text-white"><input type="radio" checked={access === item} onChange={() => setAccess(item)} />{item}</label>
          ))}
          <p className="text-[12px] uppercase text-[#A1A1AA]">Payroll reports default to admin only · technicians never see other people's hours</p>
        </div>
      ) : null}
      {step === 5 ? (
        <div className="max-w-xl space-y-3 rounded-lg border-[0.5px] border-[#18181B] p-4">
          <p className="text-sm text-white">Saves as an on-demand draft. Set a schedule and recipients from the report catalogue afterwards.</p>
          <p className="text-[12px] uppercase text-[#A1A1AA]">Base · {base} · columns · {columns.join(", ")} · filters · crew is {crew} · location is {location} · name · {name} · {access}</p>
        </div>
      ) : null}
      <div className="flex items-center justify-between rounded-xl border-[0.5px] border-[#27272A] bg-[#18181B] p-3">
        <DashboardToolbarButton onClick={() => (step === 1 ? router.push("/reports") : setStep(step - 1))}>{step === 1 ? "Cancel" : "Back"}</DashboardToolbarButton>
        <span className="text-[12px] uppercase text-[#A1A1AA]">{problem || `Step ${step} of 5`}</span>
        {step < 5 ? <DashboardToolbarButton variant="primary" disabled={Boolean(problem)} title={problem || undefined} onClick={() => setStep(step + 1)}>Next</DashboardToolbarButton> : <DashboardToolbarButton variant="primary" onClick={save}>Save report</DashboardToolbarButton>}
      </div>
    </div>
  );
}
