"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardSelect, DashboardModal, DashboardSelectField, DashboardToolbarButton, DashboardDateInput } from "@dark-horse-safety/ui";
import { crmApi } from "@/lib/crm-api";
import { hrApi } from "@/lib/hr-api";
import { safetyRecordsApi, type IncidentReport } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";
import { formatYardDateTime, yardDateTimeLocal, yardDateTimeToIso, yardTodayYmd } from "@/lib/yard-time";

const TYPES = ["INJURY", "ILLNESS", "NEAR MISS", "PROPERTY DAMAGE", "ENVIRONMENTAL", "VEHICLE", "FIRE"];
const emptyAction = () => ({ text: "", owner: "", due: "" });

const initial = (): IncidentReport & { actions: Array<{ text: string; owner: string; due: string }> } => ({
  type: "",
  // Yard (Texas) wall clock in a datetime-local input; sent as a real timestamp.
  when: yardDateTimeLocal(new Date().toISOString()),
  discoveredBy: "",
  description: "",
  immediate: "",
  employees: [],
  witnesses: [],
  customer: "",
  location: "",
  workOrder: "",
  coordinates: "",
  bodyPart: "",
  nature: "",
  treatment: "",
  fatality: false,
  daysAway: 0,
  daysRestricted: 0,
  facility: "",
  statement: "",
  equipment: "",
  investigator: "",
  due: "",
  actions: [],
});

const wholeDays = (text: string) => Math.max(0, Math.floor(Number(text) || 0));

function injuryType(type?: string) {
  return type === "INJURY" || type === "ILLNESS";
}

/** `draft`: a saved draft to go on with; a new report without it. */
export function LogIncidentDialog({ open, onClose, draft }: { open: boolean; onClose: () => void; draft?: { id: string; form: IncidentReport } }) {
  const router = useRouter();
  const [step, setStep] = React.useState(1);
  const [form, setForm] = React.useState(initial);
  const [draftId, setDraftId] = React.useState<string | undefined>();
  const [notice, setNotice] = React.useState<"saved" | "failed" | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [people, setPeople] = React.useState<string[]>([]);
  const [customers, setCustomers] = React.useState<Array<{ id: string; name: string }>>([]);
  const [customerId, setCustomerId] = React.useState("");
  const [locations, setLocations] = React.useState<Array<{ id: string; name: string }>>([]);

  React.useEffect(() => {
    if (!open || customers.length) return;
    crmApi.lookupCustomers().then((res) => setCustomers(res.data)).catch((error) => toastApiError(error));
  }, [open, customers.length]);

  React.useEffect(() => {
    if (!customerId) return;
    crmApi.lookupLocations(undefined, customerId).then((res) => setLocations(res.data)).catch((error) => toastApiError(error));
  }, [customerId]);

  React.useEffect(() => {
    if (!open || people.length) return;
    hrApi.listEmployees({ pageSize: 200, sort: "lastName", direction: "asc" })
      .then((res) => setPeople(res.data.items.map((row) => row.name)))
      .catch((error) => toastApiError(error));
  }, [open, people.length]);

  React.useEffect(() => {
    if (!open) return;
    setStep(1);
    const saved = draft?.form;
    setForm(saved ? { ...initial(), ...saved, when: saved.when ? yardDateTimeLocal(saved.when) : initial().when, actions: (saved.actions ?? []).map((row) => ({ ...emptyAction(), ...row })) } : initial());
    setCustomerId("");
    setDraftId(draft?.id);
    setNotice(null);
    // Only when it opens: a reload of the page behind it must not undo what was typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // A reopened draft has the customer's name; its sites are listed by id.
  const savedCustomer = customerId ? "" : form.customer;
  React.useEffect(() => {
    const match = savedCustomer ? customers.find((row) => row.name === savedCustomer) : undefined;
    if (match) setCustomerId(match.id);
  }, [savedCustomer, customers]);

  const recordable = Boolean(form.fatality || (form.daysAway ?? 0) > 0 || (form.daysRestricted ?? 0) > 0 || form.treatment === "MEDICAL" || form.treatment === "ER" || form.treatment === "IN-PATIENT HOSPITALIZATION");
  const reportable = form.fatality ? "REPORTABLE · 8 H" : form.treatment === "IN-PATIENT HOSPITALIZATION" ? "REPORTABLE · 24 H" : "NOT REPORTABLE";
  const severe = form.treatment === "IN-PATIENT HOSPITALIZATION" || Boolean(form.fatality);
  const whenIso = yardDateTimeToIso(form.when ?? "");
  // OSHA's clock runs from the incident: 8 hours for a fatality, 24 for an in-patient hospitalization.
  const reportBy = whenIso ? formatYardDateTime(new Date(Date.parse(whenIso) + (form.fatality ? 8 : 24) * 3_600_000).toISOString()) : "";

  const payload = (): IncidentReport => ({ ...form, when: whenIso || undefined, id: draftId, recordable, reportable, actions: form.actions.filter((row) => row.text.trim()) });

  const go = (next: number) => {
    if (next === 3 && !injuryType(form.type)) setStep(next > step ? 4 : 2);
    else setStep(next);
  };

  const save = () => {
    setBusy(true);
    safetyRecordsApi.saveIncidentDraft(payload()).then((res) => {
      setDraftId(res.data.id);
      setNotice("saved");
    }).catch((error) => toastApiError(error)).finally(() => setBusy(false));
  };

  const report = () => {
    setBusy(true);
    safetyRecordsApi.reportIncident(payload()).then((res) => {
      setNotice(null);
      onClose();
      router.push(`/safety/incidents/${encodeURIComponent(res.data.incident.id)}`);
    }).catch((error) => { setNotice("failed"); toastApiError(error); }).finally(() => setBusy(false));
  };

  const field = "w-full rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 text-sm uppercase text-white";
  const nextLabel = ["Who and where", "Injury details", "Evidence", "Classification", "Assign"][step - 1];
  const prefilled = form.daysRestricted ? form.daysRestricted + " days restricted" : form.treatment;

  return (
    <DashboardModal
      open={open}
      onClose={onClose}
      title="LOG INCIDENT"
      widthClassName="max-w-3xl"
      footer={
        <div className="flex items-center justify-between gap-2">
          <DashboardToolbarButton disabled={busy} onClick={save}>Save draft</DashboardToolbarButton>
          <div className="flex gap-2">
            {step > 1 ? <DashboardToolbarButton onClick={() => go(step - 1)}>Back</DashboardToolbarButton> : <DashboardToolbarButton onClick={onClose}>Cancel</DashboardToolbarButton>}
            {step < 6 ? <DashboardToolbarButton variant="primary" disabled={step === 1 && !form.type} onClick={() => go(step + 1)}>Next</DashboardToolbarButton> : <DashboardToolbarButton variant="primary" disabled={busy || !form.type || !form.description?.trim() || !whenIso} title={!form.description?.trim() ? "Add a description in step 1" : undefined} onClick={report}>Report incident</DashboardToolbarButton>}
          </div>
        </div>
      }
    >
      <div className="mb-3 flex gap-1">{[1, 2, 3, 4, 5, 6].map((item) => <span key={item} className={`h-1 flex-1 rounded-full ${item <= step ? "bg-white" : "bg-[#27272A]"}`} />)}</div>
      <div className="mb-4 flex justify-between text-[12px] uppercase text-[#A1A1AA]">
        <span>Step {step} of 6 · {["What happened", "Who and where", "Injury details", "Evidence", "Classification", "Assign"][step - 1]}</span>
        <span>{step < 6 ? "Next · " + nextLabel : "Last step"}</span>
      </div>
      {notice === "saved" ? <div className="mb-4 rounded-md border-[0.5px] border-[#1F6B45] bg-[#143326] px-3 py-2 text-[12px] uppercase text-[#B7F0CF]">Draft saved. Find it in incidents under drafts. Nothing is reported until you submit.</div> : null}
      {notice === "failed" ? (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-md border-[0.5px] border-[#6B3030] bg-[#3A1C1C] px-3 py-2 text-[12px] uppercase text-[#F3C7C7]">
          <span>Couldn't report this incident. Your entries are still here; try again.</span>
          <DashboardToolbarButton onClick={report}>Retry</DashboardToolbarButton>
        </div>
      ) : null}

      {step === 1 ? (
        <div className="space-y-3">
          <p className="text-[12px] uppercase text-[#A1A1AA]">Incident type *</p>
          <div className="flex flex-wrap gap-2">
            {TYPES.map((type) => <button key={type} type="button" onClick={() => setForm({ ...form, type })} className={`rounded-md px-3 py-1.5 text-[12px] uppercase ${form.type === type ? "bg-white text-black" : "bg-[#18181B] text-white"}`}>{type}</button>)}
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="text-[12px] uppercase text-[#A1A1AA]">Date and time (CT)<DashboardDateInput type="datetime-local" value={form.when} max={yardDateTimeLocal(new Date().toISOString())} onChange={(event) => setForm({ ...form, when: event.target.value })} className={`${field} mt-1`} /></label>
            <DashboardSelectField label="Discovered by" value={form.discoveredBy} onChange={(event) => setForm({ ...form, discoveredBy: event.target.value })} options={people.map((name) => ({ value: name, label: name }))} />
          </div>
          <label className="block text-[12px] uppercase text-[#A1A1AA]">Description *<textarea value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} className={`${field} mt-1`} /></label>
          <label className="block text-[12px] uppercase text-[#A1A1AA]">Immediate action taken<textarea value={form.immediate} onChange={(event) => setForm({ ...form, immediate: event.target.value })} className={`${field} mt-1`} /></label>
        </div>
      ) : null}

      {step === 2 ? (
        <div className="space-y-3">
          <p className="text-[12px] uppercase text-[#A1A1AA]">Employee(s) involved</p>
          <div className="flex flex-wrap items-center gap-2">
            {form.employees?.map((name) => <button key={name} type="button" aria-label={`Remove ${name}`} onClick={() => setForm({ ...form, employees: (form.employees ?? []).filter((row) => row !== name) })} className="rounded-md bg-[#18181B] px-2 py-1 text-xs text-white">{name} ×</button>)}
            <DashboardSelect aria-label="Add employee(s) involved" value="" onChange={(event) => event.target.value && setForm({ ...form, employees: [...new Set([...(form.employees ?? []), event.target.value])] })} className={`${field} w-auto`}><option value="">+ Add</option>{people.map((name) => <option key={name}>{name}</option>)}</DashboardSelect>
          </div>
          <p className="text-[12px] uppercase text-[#A1A1AA]">Witnesses</p>
          <div className="flex flex-wrap items-center gap-2">
            {form.witnesses?.map((name) => <button key={name} type="button" aria-label={`Remove ${name}`} onClick={() => setForm({ ...form, witnesses: (form.witnesses ?? []).filter((row) => row !== name) })} className="rounded-md bg-[#18181B] px-2 py-1 text-xs text-white">{name} ×</button>)}
            <DashboardSelect aria-label="Add witnesses" value="" onChange={(event) => event.target.value && setForm({ ...form, witnesses: [...new Set([...(form.witnesses ?? []), event.target.value])] })} className={`${field} w-auto`}><option value="">+ Add</option>{people.map((name) => <option key={name}>{name}</option>)}</DashboardSelect>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <DashboardSelectField label="Customer" value={customerId} onChange={(event) => { const id = event.target.value; setCustomerId(id); setLocations([]); setForm({ ...form, customer: customers.find((row) => row.id === id)?.name ?? "", location: "" }); }} options={customers.map((row) => ({ value: row.id, label: row.name }))} />
            <DashboardSelectField label="Location / well" value={form.location} onChange={(event) => setForm({ ...form, location: event.target.value })} options={locations.map((row) => ({ value: row.name, label: row.name }))} />
            <label className="text-[12px] uppercase text-[#A1A1AA]">Work order<input value={form.workOrder} onChange={(event) => setForm({ ...form, workOrder: event.target.value })} className={`${field} mt-1`} /></label>
            <label className="text-[12px] uppercase text-[#A1A1AA]">Coordinates<input value={form.coordinates} onChange={(event) => setForm({ ...form, coordinates: event.target.value })} className={`${field} mt-1`} /></label>
          </div>
        </div>
      ) : null}

      {step === 3 ? (
        <div className="space-y-3">
          <p className="text-[12px] uppercase text-[#A1A1AA]">Shown because the incident type is injury. Skipped for other types.</p>
          <div className="grid gap-3 md:grid-cols-2">
            <DashboardSelectField label="Body part" value={form.bodyPart} onChange={(event) => setForm({ ...form, bodyPart: event.target.value })} options={["LEFT FOREARM", "LEFT HAND", "HEAD", "BACK"].map((value) => ({ value, label: value }))} />
            <DashboardSelectField label="Nature of injury" value={form.nature} onChange={(event) => setForm({ ...form, nature: event.target.value })} options={["LACERATION", "FRACTURE", "AMPUTATION", "LOSS OF AN EYE"].map((value) => ({ value, label: value }))} />
          </div>
          <p className="text-[12px] uppercase text-[#A1A1AA]">Treatment</p>
          <div className="flex flex-wrap gap-2">
            {["NONE", "FIRST AID", "MEDICAL", "ER", "IN-PATIENT HOSPITALIZATION"].map((item) => <button key={item} type="button" onClick={() => setForm({ ...form, treatment: item })} className={`rounded-md px-3 py-1.5 text-[12px] uppercase ${form.treatment === item ? "bg-white text-black" : "bg-[#18181B] text-white"}`}>{item}</button>)}
          </div>
          <p className="text-[12px] uppercase text-[#A1A1AA]">In-patient hospitalization flags OSHA reporting. An ER visit alone does not.</p>
          <label className="flex items-center gap-2 text-[12px] uppercase text-white"><input type="checkbox" checked={Boolean(form.fatality)} onChange={(event) => setForm({ ...form, fatality: event.target.checked })} />Fatality · flags OSHA reporting within 8 hours</label>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="text-[12px] uppercase text-[#A1A1AA]">Days away from work<input type="number" min={0} step={1} value={form.daysAway} onChange={(event) => setForm({ ...form, daysAway: wholeDays(event.target.value) })} className={`${field} mt-1`} /></label>
            <label className="text-[12px] uppercase text-[#A1A1AA]">Days restricted<input type="number" min={0} step={1} value={form.daysRestricted} onChange={(event) => setForm({ ...form, daysRestricted: wholeDays(event.target.value) })} className={`${field} mt-1`} /></label>
          </div>
          <label className="text-[12px] uppercase text-[#A1A1AA]">Treating facility<input value={form.facility} onChange={(event) => setForm({ ...form, facility: event.target.value })} className={`${field} mt-1`} /></label>
        </div>
      ) : null}

      {step === 4 ? (
        <div className="space-y-3">
          {/* shortcut: no photo upload here yet (injury photos need a private media path); add photos once one exists. */}
          <p className="text-[12px] uppercase text-[#A1A1AA]">Photos can&apos;t be attached from this form yet.</p>
          <p className="text-[12px] uppercase text-[#A1A1AA]">Witness statements</p>
          <textarea value={form.statement} onChange={(event) => setForm({ ...form, statement: event.target.value })} className={field} />
          <p className="text-[12px] uppercase text-[#A1A1AA]">Equipment involved</p>
          <input value={form.equipment} onChange={(event) => setForm({ ...form, equipment: event.target.value })} className={field} />
        </div>
      ) : null}

      {step === 5 ? (
        <div className="space-y-3">
          {severe ? <div className="rounded-md border-[0.5px] border-[#6B3030] bg-[#3A1C1C] px-3 py-2 text-[12px] uppercase text-[#F3C7C7]">This incident is reportable to OSHA within {form.fatality ? "8" : "24"} hours. {form.fatality ? "Fatality" : "In-patient hospitalization"} recorded in step 3{reportBy ? ` · report by ${reportBy}` : ""} at osha.gov/report or 1-800-321-6742</div> : null}
          <p className="text-[12px] uppercase text-[#A1A1AA]">OSHA recordable?</p>
          <div className="flex gap-2">
            <span className={`rounded-md px-3 py-1.5 text-[12px] uppercase ${recordable ? "bg-white text-black" : "bg-[#18181B] text-white"}`}>Yes</span>
            <span className={`rounded-md px-3 py-1.5 text-[12px] uppercase ${!recordable ? "bg-white text-black" : "bg-[#18181B] text-white"}`}>No</span>
          </div>
          <p className="text-[12px] uppercase text-[#A1A1AA]">Pre-filled from step 3 · {prefilled}</p>
          <div className="rounded-md bg-[#18181B] px-3 py-2 text-[12px] uppercase text-[#E4E4E7]">
            Recordable if the injury or illness results in days away from work, restricted work or job transfer, medical treatment beyond first aid, loss of consciousness, or a significant diagnosed injury or illness. First aid only is not recordable.
          </div>
          <p className="text-[12px] uppercase text-[#A1A1AA]">Reportable to OSHA · set automatically</p>
          <div className="rounded-md bg-[#18181B] px-3 py-2 text-[12px] uppercase text-white">{reportable} · {severe ? "In-patient hospitalization" : "No fatality, in-patient hospitalization, amputation or loss of an eye recorded"}</div>
          <p className="text-[12px] uppercase text-[#A1A1AA]">Fatality: report within 8 hours. In-patient hospitalization, amputation or loss of an eye: within 24 hours.</p>
        </div>
      ) : null}

      {step === 6 ? (
        <div className="space-y-3">
          <div className="grid gap-3 md:grid-cols-2">
            <DashboardSelectField label="Investigator" value={form.investigator} onChange={(event) => setForm({ ...form, investigator: event.target.value })} options={people.map((name) => ({ value: name, label: name }))} />
            <label className="text-[12px] uppercase text-[#A1A1AA]">Investigation due date<DashboardDateInput min={yardTodayYmd()} value={form.due} onChange={(event) => setForm({ ...form, due: event.target.value })} className={`${field} mt-1`} /></label>
          </div>
          <p className="text-[12px] uppercase text-[#A1A1AA]">Initial corrective actions</p>
          {form.actions.map((action, index) => (
            <div key={index} className="grid gap-2 md:grid-cols-[1fr_140px_110px]">
              <input value={action.text} onChange={(event) => setForm({ ...form, actions: form.actions.map((row, rowIndex) => rowIndex === index ? { ...row, text: event.target.value } : row) })} className={field} />
              <DashboardSelect aria-label="Owner" value={action.owner} onChange={(event) => setForm({ ...form, actions: form.actions.map((row, rowIndex) => rowIndex === index ? { ...row, owner: event.target.value } : row) })} className={field}><option value="">Select…</option>{people.map((name) => <option key={name}>{name}</option>)}</DashboardSelect>
              <DashboardDateInput min={yardTodayYmd()} aria-label="Due date" value={action.due} onChange={(event) => setForm({ ...form, actions: form.actions.map((row, rowIndex) => rowIndex === index ? { ...row, due: event.target.value } : row) })} className={field} />
            </div>
          ))}
          <button type="button" className="text-[12px] uppercase text-[#E6D7A2]" onClick={() => setForm({ ...form, actions: [...form.actions, emptyAction()] })}>+ Add corrective action</button>
          <p className="text-[12px] uppercase text-[#A1A1AA]">Each row becomes a corrective action in the register with source incident</p>
        </div>
      ) : null}
    </DashboardModal>
  );
}
