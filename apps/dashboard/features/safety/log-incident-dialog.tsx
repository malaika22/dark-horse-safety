"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { DashboardModal, DashboardSelectField, DashboardToolbarButton } from "@dark-horse-safety/ui";
import { safetyRecordsApi, type IncidentReport } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";

const TYPES = ["INJURY", "ILLNESS", "NEAR MISS", "PROPERTY DAMAGE", "ENVIRONMENTAL", "VEHICLE", "FIRE"];
const PEOPLE = ["A. COOK", "R. SALINAS", "D. REED", "S. NGUYEN", "C. HOLLIS", "J. MARTINEZ"];
const emptyAction = () => ({ text: "", owner: "C. HOLLIS", due: "JUN 17" });

const initial = (): IncidentReport & { actions: Array<{ text: string; owner: string; due: string }> } => ({
  type: "INJURY",
  when: "JUN 13, 2026 · 7:42 AM",
  discoveredBy: "A. COOK",
  description: "CHAIN SLING SWUNG FREE DURING RIG-DOWN AND STRUCK R. SALINAS ON THE LEFT FOREARM. CUT AND BRUISING.",
  immediate: "WORK STOPPED. FIRST AID ON SITE, AREA BARRICADED, SLING TAGGED OUT OF SERVICE.",
  employees: ["R. SALINAS"],
  witnesses: ["A. COOK"],
  customer: "PERMIAN BASIN ENERGY",
  location: "WOLFCAMP 12-4H",
  workOrder: "WO-2026-0142",
  coordinates: "31.9973° N, 102.0779° W",
  bodyPart: "LEFT FOREARM",
  nature: "LACERATION",
  treatment: "ER",
  fatality: false,
  daysAway: 0,
  daysRestricted: 2,
  facility: "MIDLAND MEMORIAL HOSPITAL · EMERGENCY DEPARTMENT",
  photos: [
    { name: "SCENE-WOLFCAMP-12-4H.JPG", size: "2.1 MB" },
    { name: "SLING-TAG.JPG", size: "1.4 MB" },
  ],
  documents: [{ name: "JSA-7710.PDF", size: "96 KB" }],
  statement: "A. COOK: THE TAG LINE SLIPPED AS THE LOAD CLEARED THE DECK AND THE SLING SWUNG TOWARD THE TRAILER.",
  equipment: "CS-208 · CHAIN SLING",
  investigator: "D. REED",
  due: "JUN 20",
  actions: [
    { text: "REPLACE TAG LINE ON RIG-DOWN KIT", owner: "C. HOLLIS", due: "JUN 17" },
    { text: "TOOLBOX TALK · TAG LINE CONTROL", owner: "S. NGUYEN", due: "JUN 16" },
  ],
});

function injuryType(type?: string) {
  return type === "INJURY" || type === "ILLNESS";
}

export function LogIncidentDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [step, setStep] = React.useState(1);
  const [form, setForm] = React.useState(initial);
  const [draftId, setDraftId] = React.useState<string | undefined>();
  const [notice, setNotice] = React.useState<"saved" | "failed" | null>(null);
  const [busy, setBusy] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (!open) return;
    setStep(1);
    setForm(initial());
    setDraftId(undefined);
    setNotice(null);
  }, [open]);

  const recordable = Boolean(form.fatality || (form.daysAway ?? 0) > 0 || (form.daysRestricted ?? 0) > 0 || form.treatment === "MEDICAL" || form.treatment === "ER" || form.treatment === "IN-PATIENT HOSPITALIZATION");
  const reportable = form.fatality ? "REPORTABLE · 8 H" : form.treatment === "IN-PATIENT HOSPITALIZATION" ? "REPORTABLE · 24 H" : "NOT REPORTABLE";
  const severe = form.treatment === "IN-PATIENT HOSPITALIZATION" || Boolean(form.fatality);

  const payload = (): IncidentReport => ({ ...form, id: draftId, recordable, reportable, actions: form.actions.filter((row) => row.text.trim()) });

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
      router.push(`/safety/incidents/${res.data.incident.id}`);
    }).catch(() => setNotice("failed")).finally(() => setBusy(false));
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
            {step < 6 ? <DashboardToolbarButton variant="primary" onClick={() => go(step + 1)}>Next</DashboardToolbarButton> : <DashboardToolbarButton variant="primary" disabled={busy} onClick={report}>Report incident</DashboardToolbarButton>}
          </div>
        </div>
      }
    >
      <div className="mb-3 flex gap-1">{[1, 2, 3, 4, 5, 6].map((item) => <span key={item} className={`h-1 flex-1 rounded-full ${item <= step ? "bg-white" : "bg-[#27272A]"}`} />)}</div>
      <div className="mb-4 flex justify-between text-[12px] uppercase text-[#71717B]">
        <span>Step {step} of 6 · {["What happened", "Who and where", "Injury details", "Evidence", "Classification", "Assign"][step - 1]}</span>
        <span>{step < 6 ? "Next · " + nextLabel : "Last step"}</span>
      </div>
      {notice === "saved" ? <div className="mb-4 rounded-md border-[0.5px] border-[#1F6B45] bg-[#143326] px-3 py-2 text-[12px] uppercase text-[#B7F0CF]">Draft saved · Jun 13, 7:58 AM. Find it in incidents under drafts. Nothing is reported until you submit.</div> : null}
      {notice === "failed" ? (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-md border-[0.5px] border-[#6B3030] bg-[#3A1C1C] px-3 py-2 text-[12px] uppercase text-[#F3C7C7]">
          <span>Couldn't report this incident. Connection lost at 8:02 AM. Your entries are kept on this device.</span>
          <DashboardToolbarButton onClick={report}>Retry</DashboardToolbarButton>
        </div>
      ) : null}

      {step === 1 ? (
        <div className="space-y-3">
          <p className="text-[12px] uppercase text-[#71717B]">Incident type *</p>
          <div className="flex flex-wrap gap-2">
            {TYPES.map((type) => <button key={type} type="button" onClick={() => setForm({ ...form, type })} className={`rounded-md px-3 py-1.5 text-[12px] uppercase ${form.type === type ? "bg-white text-black" : "bg-[#18181B] text-white"}`}>{type}</button>)}
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="text-[12px] uppercase text-[#71717B]">Date and time<input value={form.when} onChange={(event) => setForm({ ...form, when: event.target.value })} className={`${field} mt-1`} /></label>
            <DashboardSelectField label="Discovered by *" value={form.discoveredBy} onChange={(event) => setForm({ ...form, discoveredBy: event.target.value })} options={PEOPLE.map((name) => ({ value: name, label: name }))} />
          </div>
          <p className="text-[12px] uppercase text-[#71717B]">From mobile report · editable on web</p>
          <label className="block text-[12px] uppercase text-[#71717B]">Description *<textarea value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} className={`${field} mt-1`} /></label>
          <label className="block text-[12px] uppercase text-[#71717B]">Immediate action taken<textarea value={form.immediate} onChange={(event) => setForm({ ...form, immediate: event.target.value })} className={`${field} mt-1`} /></label>
        </div>
      ) : null}

      {step === 2 ? (
        <div className="space-y-3">
          <p className="text-[12px] uppercase text-[#71717B]">Employee(s) involved *</p>
          <div className="flex flex-wrap gap-2">{form.employees?.map((name) => <span key={name} className="rounded-md bg-[#18181B] px-2 py-1 text-xs text-white">{name}</span>)}<button type="button" className="text-xs uppercase text-[#E6D7A2]" onClick={() => setForm({ ...form, employees: [...(form.employees ?? []), "J. MARTINEZ"] })}>+ Add employee</button></div>
          <p className="text-[12px] uppercase text-[#71717B]">Witnesses</p>
          <div className="flex flex-wrap gap-2">{form.witnesses?.map((name) => <span key={name} className="rounded-md bg-[#18181B] px-2 py-1 text-xs text-white">{name}</span>)}</div>
          <div className="grid gap-3 md:grid-cols-2">
            <DashboardSelectField label="Customer" value={form.customer} onChange={(event) => setForm({ ...form, customer: event.target.value })} options={["PERMIAN BASIN ENERGY", "LONESTAR", "DEVON ENERGY"].map((value) => ({ value, label: value }))} />
            <DashboardSelectField label="Location / well" value={form.location} onChange={(event) => setForm({ ...form, location: event.target.value })} options={["WOLFCAMP 12-4H", "BONE SPRING 8-2H", "AVALON 3-5H"].map((value) => ({ value, label: value }))} />
            <DashboardSelectField label="Work order" value={form.workOrder} onChange={(event) => setForm({ ...form, workOrder: event.target.value })} options={["WO-2026-0142", "WO 46006011"].map((value) => ({ value, label: value }))} />
            <label className="text-[12px] uppercase text-[#71717B]">Coordinates<input value={form.coordinates} onChange={(event) => setForm({ ...form, coordinates: event.target.value })} className={`${field} mt-1`} /></label>
          </div>
          <p className="text-[12px] uppercase text-[#71717B]">From mobile report</p>
        </div>
      ) : null}

      {step === 3 ? (
        <div className="space-y-3">
          <p className="text-[12px] uppercase text-[#71717B]">Shown because the incident type is injury. Skipped for other types.</p>
          <div className="grid gap-3 md:grid-cols-2">
            <DashboardSelectField label="Body part" value={form.bodyPart} onChange={(event) => setForm({ ...form, bodyPart: event.target.value })} options={["LEFT FOREARM", "LEFT HAND", "HEAD", "BACK"].map((value) => ({ value, label: value }))} />
            <DashboardSelectField label="Nature of injury" value={form.nature} onChange={(event) => setForm({ ...form, nature: event.target.value })} options={["LACERATION", "FRACTURE", "AMPUTATION", "LOSS OF AN EYE"].map((value) => ({ value, label: value }))} />
          </div>
          <p className="text-[12px] uppercase text-[#71717B]">Treatment</p>
          <div className="flex flex-wrap gap-2">
            {["NONE", "FIRST AID", "MEDICAL", "ER", "IN-PATIENT HOSPITALIZATION"].map((item) => <button key={item} type="button" onClick={() => setForm({ ...form, treatment: item })} className={`rounded-md px-3 py-1.5 text-[12px] uppercase ${form.treatment === item ? "bg-white text-black" : "bg-[#18181B] text-white"}`}>{item}</button>)}
          </div>
          <p className="text-[12px] uppercase text-[#71717B]">In-patient hospitalization flags OSHA reporting. An ER visit alone does not.</p>
          <label className="flex items-center gap-2 text-[12px] uppercase text-white"><input type="checkbox" checked={Boolean(form.fatality)} onChange={(event) => setForm({ ...form, fatality: event.target.checked })} />Fatality · flags OSHA reporting within 8 hours</label>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="text-[12px] uppercase text-[#71717B]">Days away from work<input type="number" value={form.daysAway} onChange={(event) => setForm({ ...form, daysAway: Number(event.target.value) })} className={`${field} mt-1`} /></label>
            <label className="text-[12px] uppercase text-[#71717B]">Days restricted<input type="number" value={form.daysRestricted} onChange={(event) => setForm({ ...form, daysRestricted: Number(event.target.value) })} className={`${field} mt-1`} /></label>
          </div>
          <DashboardSelectField label="Treating facility" value={form.facility} onChange={(event) => setForm({ ...form, facility: event.target.value })} options={["MIDLAND MEMORIAL HOSPITAL · EMERGENCY DEPARTMENT", "ON SITE"].map((value) => ({ value, label: value }))} />
        </div>
      ) : null}

      {step === 4 ? (
        <div className="space-y-3">
          <button type="button" onClick={() => fileRef.current?.click()} className="w-full rounded-md border-[0.5px] border-dashed border-[#27272A] px-4 py-6 text-center text-[12px] uppercase text-[#71717B]">Drop photos or browse<br />JPG or PNG · up to 20 MB each</button>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg" className="hidden" onChange={(event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            const size = String(Math.max(1, Math.round(file.size / 100000) / 10)) + " MB";
            setForm({ ...form, photos: [...(form.photos ?? []), { name: file.name.toUpperCase(), size }] });
          }} />
          {form.photos?.map((file) => (
            <div key={file.name} className="flex justify-between rounded-md bg-[#18181B] px-3 py-2 text-sm text-white">
              <span>{file.name}</span>
              <button type="button" onClick={() => setForm({ ...form, photos: (form.photos ?? []).filter((item) => item.name !== file.name) })}>Remove</button>
            </div>
          ))}
          <p className="text-[12px] uppercase text-[#71717B]">Witness statements</p>
          <textarea value={form.statement} onChange={(event) => setForm({ ...form, statement: event.target.value })} className={field} />
          <p className="text-[12px] uppercase text-[#71717B]">Documents</p>
          {form.documents?.map((file) => <div key={file.name} className="flex justify-between rounded-md bg-[#18181B] px-3 py-2 text-sm text-white"><span>{file.name}</span><span className="text-[#71717B]">{file.size}</span></div>)}
          <p className="text-[12px] uppercase text-[#71717B]">Equipment involved</p>
          <input value={form.equipment} onChange={(event) => setForm({ ...form, equipment: event.target.value })} className={field} />
          <p className="text-[12px] uppercase text-[#71717B]">Links to the asset record in Fleet & Assets</p>
        </div>
      ) : null}

      {step === 5 ? (
        <div className="space-y-3">
          {severe ? <div className="rounded-md border-[0.5px] border-[#6B3030] bg-[#3A1C1C] px-3 py-2 text-[12px] uppercase text-[#F3C7C7]">This incident is reportable to OSHA within 24 hours. In-patient hospitalization recorded in step 3 · report by Jun 14, 7:42 AM CT at osha.gov/report or 1-800-321-6742</div> : null}
          <p className="text-[12px] uppercase text-[#71717B]">OSHA recordable?</p>
          <div className="flex gap-2">
            <span className={`rounded-md px-3 py-1.5 text-[12px] uppercase ${recordable ? "bg-white text-black" : "bg-[#18181B] text-white"}`}>Yes</span>
            <span className={`rounded-md px-3 py-1.5 text-[12px] uppercase ${!recordable ? "bg-white text-black" : "bg-[#18181B] text-white"}`}>No</span>
          </div>
          <p className="text-[12px] uppercase text-[#71717B]">Pre-filled from step 3 · {prefilled}</p>
          <div className="rounded-md bg-[#18181B] px-3 py-2 text-[12px] uppercase text-[#E4E4E7]">
            Recordable if the injury or illness results in days away from work, restricted work or job transfer, medical treatment beyond first aid, loss of consciousness, or a significant diagnosed injury or illness. First aid only is not recordable.
          </div>
          <p className="text-[12px] uppercase text-[#71717B]">Reportable to OSHA · set automatically</p>
          <div className="rounded-md bg-[#18181B] px-3 py-2 text-[12px] uppercase text-white">{reportable} · {severe ? "In-patient hospitalization" : "No fatality, in-patient hospitalization, amputation or loss of an eye recorded"}</div>
          <p className="text-[12px] uppercase text-[#71717B]">Fatality: report within 8 hours. In-patient hospitalization, amputation or loss of an eye: within 24 hours.</p>
        </div>
      ) : null}

      {step === 6 ? (
        <div className="space-y-3">
          <div className="grid gap-3 md:grid-cols-2">
            <DashboardSelectField label="Investigator *" value={form.investigator} onChange={(event) => setForm({ ...form, investigator: event.target.value })} options={PEOPLE.map((name) => ({ value: name, label: name }))} />
            <label className="text-[12px] uppercase text-[#71717B]">Investigation due date<input value={form.due} onChange={(event) => setForm({ ...form, due: event.target.value })} className={`${field} mt-1`} /></label>
          </div>
          <p className="text-[12px] uppercase text-[#71717B]">Initial corrective actions</p>
          {form.actions.map((action, index) => (
            <div key={index} className="grid gap-2 md:grid-cols-[1fr_140px_110px]">
              <input value={action.text} onChange={(event) => setForm({ ...form, actions: form.actions.map((row, rowIndex) => rowIndex === index ? { ...row, text: event.target.value } : row) })} className={field} />
              <select value={action.owner} onChange={(event) => setForm({ ...form, actions: form.actions.map((row, rowIndex) => rowIndex === index ? { ...row, owner: event.target.value } : row) })} className={field}>{PEOPLE.map((name) => <option key={name}>{name}</option>)}</select>
              <input value={action.due} onChange={(event) => setForm({ ...form, actions: form.actions.map((row, rowIndex) => rowIndex === index ? { ...row, due: event.target.value } : row) })} className={field} />
            </div>
          ))}
          <button type="button" className="text-[12px] uppercase text-[#E6D7A2]" onClick={() => setForm({ ...form, actions: [...form.actions, emptyAction()] })}>+ Add corrective action</button>
          <p className="text-[12px] uppercase text-[#71717B]">Each row becomes a corrective action in the register with source incident</p>
        </div>
      ) : null}
    </DashboardModal>
  );
}
