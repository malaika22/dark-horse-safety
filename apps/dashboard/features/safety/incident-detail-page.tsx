"use client";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import { DashboardBadge, DashboardMenuPopover, DashboardModal, DashboardPanel, DashboardToolbarButton, type DashboardBadgeVariant } from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { safetyRecordsApi, type IncidentRecord } from "@/lib/safety-records-api";
import { toastApiError } from "@/lib/toast";

const TABS = ["OVERVIEW", "PEOPLE", "INVESTIGATION", "CORRECTIVE ACTIONS", "EVIDENCE", "OSHA", "AUDIT LOG"] as const;

function tone(value: string): DashboardBadgeVariant {
  const text = value.toUpperCase();
  if (text.includes("CLOSED") || text.includes("ON TIME") || text === "PASS") return "success";
  if (text.includes("HIGH") || text.includes("LOCK") || text.includes("RECORD") || text.includes("INJUR")) return "error";
  if (text.includes("OSHA") || text.includes("EQUIP") || text.includes("PROCESS")) return "warning";
  return "operations";
}

export function IncidentDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [row, setRow] = React.useState<IncidentRecord | null>(null);
  const [tab, setTab] = React.useState<(typeof TABS)[number]>("OVERVIEW");
  const [witness, setWitness] = React.useState({ name: "", statement: "" });
  const [action, setAction] = React.useState({ text: "", owner: "" });
  const [more, setMore] = React.useState(false);
  const [noteOpen, setNoteOpen] = React.useState(false);
  const [note, setNote] = React.useState("");
  const moreRef = React.useRef<HTMLButtonElement>(null);

  const load = React.useCallback(() => {
    if (!params.id) return;
    safetyRecordsApi.incident(params.id).then((res) => setRow(res.data)).catch((error) => toastApiError(error));
  }, [params.id]);

  React.useEffect(() => { load(); }, [load]);

  useSetHeaderActions(
    row ? (
      <div className="flex flex-wrap items-center gap-2">
        <DashboardToolbarButton ref={moreRef} onClick={() => setMore((value) => !value)}>More</DashboardToolbarButton>
        <DashboardMenuPopover open={more} onClose={() => setMore(false)} anchorRef={moreRef} items={[
          { id: "osha", label: "Generate OSHA entry", onSelect: () => { safetyRecordsApi.addIncidentNote(row.id, "OSHA ENTRY GENERATED"); router.push("/safety/osha"); } },
          { id: "export", label: "Export report", onSelect: () => window.print() },
          { id: "note", label: "Add note", onSelect: () => setNoteOpen(true) },
        ]} />
        <DashboardToolbarButton onClick={() => safetyRecordsApi.setRecordable(row.id, !row.recordable).then((res) => setRow(res.data)).catch((error) => toastApiError(error))}>{row.recordable ? "Mark not recordable" : "Mark recordable"}</DashboardToolbarButton>
        <DashboardToolbarButton onClick={() => setTab("PEOPLE")}>Add witness statement</DashboardToolbarButton>
        <DashboardToolbarButton onClick={() => setTab("CORRECTIVE ACTIONS")}>Add corrective action</DashboardToolbarButton>
        <DashboardToolbarButton variant="primary" onClick={() => safetyRecordsApi.closeIncident(row.id).then((res) => setRow(res.data)).catch((error) => toastApiError(error))}>Close investigation</DashboardToolbarButton>
        <DashboardToolbarButton disabled={!row.previousId} onClick={() => { if (row.previousId) router.push("/safety/incidents/" + encodeURIComponent(row.previousId)); }}>Previous</DashboardToolbarButton>
        <span className="text-xs text-[#71717B]">{row.position} OF {row.total}</span>
        <DashboardToolbarButton disabled={!row.nextId} onClick={() => { if (row.nextId) router.push("/safety/incidents/" + encodeURIComponent(row.nextId)); }}>Next</DashboardToolbarButton>
      </div>
    ) : null,
    [row, more],
  );

  if (!row) {
    return (
      <div className="overflow-x-hidden bg-[#09090B] p-5">
        <p className="font-sans text-[13px] uppercase text-[#71717B]">Loading incident...</p>
      </div>
    );
  }
  const detail = row.detail;

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      <div>
        <h1 className="font-sans text-[18px] font-[590] uppercase leading-none text-[#E4E4E7] md:text-[22px]">{row.id}</h1>
        <p className="text-xs uppercase tracking-wide text-[#71717B]">{detail.headline}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <DashboardBadge pill variant="warning">{row.type.replace(/_/g, " ")}</DashboardBadge>
          <DashboardBadge pill variant={tone(row.severity)}>{row.severity} SEVERITY</DashboardBadge>
          {row.recordable ? <DashboardBadge pill variant="error">OSHA RECORDABLE</DashboardBadge> : null}
          <DashboardBadge pill variant={tone(row.status)}>{row.status}</DashboardBadge>
          <span className="text-xs text-[#71717B]">DAY {row.daysOpen} · INVESTIGATION DUE {detail.summary.find((item) => item.label === "INVESTIGATOR")?.value.split("DUE ").pop() || "—"}</span>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {TABS.map((item) => (
          <button key={item} type="button" onClick={() => setTab(item)} className={`rounded-md px-3 py-1.5 text-[12px] uppercase tracking-wide ${tab === item ? "bg-white text-black" : "bg-[#18181B] text-[#E4E4E7]"}`}>{item}{item === "CORRECTIVE ACTIONS" ? ` (${detail.actions.length})` : ""}</button>
        ))}
      </div>
      {tab === "OVERVIEW" ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-4">
            <DashboardPanel className="space-y-3 p-4">
              <h3 className="text-xs uppercase text-white">What happened</h3>
              <p className="text-sm text-[#E4E4E7]">{detail.what}</p>
              <p className="text-xs text-[#71717B]">{detail.when}<br />WHEN</p>
              <p className="text-xs text-[#71717B]">{detail.where}<br />WHERE</p>
              <p className="text-xs text-[#71717B]">{detail.who}<br />WHO · INVOLVED</p>
            </DashboardPanel>
            <DashboardPanel className="p-4">
              <h3 className="text-xs uppercase text-white">Immediate action taken</h3>
              <p className="mt-2 text-sm text-[#E4E4E7]">{detail.immediateAction}</p>
            </DashboardPanel>
          </div>
          <DashboardPanel className="space-y-3 p-4">
            <h3 className="text-xs uppercase text-white">Summary</h3>
            {detail.summary.map((item) => (
              <div key={item.label} className="flex items-start justify-between gap-2 border-b-[0.5px] border-[#18181B] pb-2">
                <div>
                  <p className="text-[12px] uppercase text-[#71717B]">{item.label}</p>
                  <p className="text-sm text-white">{item.value}</p>
                </div>
              </div>
            ))}
          </DashboardPanel>
        </div>
      ) : null}
      {tab === "PEOPLE" ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-4">
            <DashboardPanel className="space-y-3 p-4">
              <h3 className="text-xs uppercase text-white">Employees involved</h3>
              {detail.people.map((person) => (
                <div key={person.name} className="flex justify-between"><div><p className="text-sm text-white">{person.name}</p><p className="text-xs text-[#71717B]">{person.role}</p></div>{person.badge ? <DashboardBadge pill variant="error">{person.badge}</DashboardBadge> : null}</div>
              ))}
            </DashboardPanel>
            <DashboardPanel className="space-y-3 p-4">
              <h3 className="text-xs uppercase text-white">Witnesses · {detail.witnesses.length} statements</h3>
              {detail.witnesses.map((item) => (
                <div key={item.meta} className="border-b-[0.5px] border-[#18181B] pb-2"><p className="text-sm text-white">“{item.quote}”</p><p className="text-xs text-[#71717B]">{item.meta}</p></div>
              ))}
              <form className="space-y-2" onSubmit={(event) => {
                event.preventDefault();
                safetyRecordsApi.addWitness(row.id, witness).then((res) => { setRow(res.data); setWitness({ name: "", statement: "" }); }).catch((error) => toastApiError(error));
              }}>
                <input value={witness.name} onChange={(event) => setWitness({ ...witness, name: event.target.value })} placeholder="Witness name" className="w-full rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 text-sm text-white" />
                <textarea value={witness.statement} onChange={(event) => setWitness({ ...witness, statement: event.target.value })} placeholder="Statement" className="w-full rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 text-sm text-white" />
                <DashboardToolbarButton type="submit">Save statement</DashboardToolbarButton>
              </form>
            </DashboardPanel>
          </div>
          <DashboardPanel className="space-y-3 p-4">
            {detail.facility.map((item) => <div key={item.label}><p className="text-[12px] uppercase text-[#71717B]">{item.label}</p><p className="text-sm text-white">{item.value}</p>{item.badge ? <DashboardBadge pill variant="error">{item.badge}</DashboardBadge> : null}</div>)}
          </DashboardPanel>
        </div>
      ) : null}
      {tab === "INVESTIGATION" ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-4">
            <DashboardPanel className="space-y-3 p-4">
              <h3 className="text-xs uppercase text-white">Timeline of events</h3>
              {detail.timeline.map((item) => <div key={item.time} className="border-b-[0.5px] border-[#18181B] pb-2"><p className="text-sm text-white">{item.time} · {item.text}</p></div>)}
            </DashboardPanel>
            <DashboardPanel className="space-y-3 p-4">
              <h3 className="text-xs uppercase text-white">Findings</h3>
              {detail.findings.map((item) => <div key={item.text} className="flex justify-between gap-2 border-b-[0.5px] border-[#18181B] pb-2"><div><p className="text-sm text-white">{item.text}</p><p className="text-xs text-[#71717B]">{item.note}</p></div><DashboardBadge pill variant={tone(item.tone)}>{item.tone}</DashboardBadge></div>)}
            </DashboardPanel>
          </div>
          <div className="space-y-4">
            <DashboardPanel className="p-4"><h3 className="text-xs uppercase text-white">Investigator</h3><p className="mt-2 text-sm text-white">{row.investigator}</p><DashboardBadge pill variant="warning">DAY 3</DashboardBadge></DashboardPanel>
            <DashboardPanel className="p-4"><h3 className="text-xs uppercase text-white">Root cause analysis</h3><p className="mt-2 text-sm text-[#E6D7A2]">{detail.rootCauseNote}</p><DashboardToolbarButton className="mt-3" onClick={() => router.push(`/safety/incidents/${row.id}/root-cause`)}>Open analysis</DashboardToolbarButton></DashboardPanel>
          </div>
        </div>
      ) : null}
      {tab === "CORRECTIVE ACTIONS" ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <DashboardPanel className="space-y-3 p-4">
            <h3 className="text-xs uppercase text-white">Corrective actions · {detail.actions.length}</h3>
            {detail.actions.map((item) => <div key={item.code} className="flex justify-between gap-2 border-b-[0.5px] border-[#18181B] pb-2"><div><p className="text-sm text-white">{item.code} · {item.text}</p><p className="text-xs text-[#71717B]">{item.meta}</p></div><DashboardBadge pill variant={tone(item.status)}>{item.status}</DashboardBadge></div>)}
            <form className="space-y-2" onSubmit={(event) => {
              event.preventDefault();
              safetyRecordsApi.addCorrective(row.id, action).then((res) => { setRow(res.data); setAction({ text: "", owner: "" }); }).catch((error) => toastApiError(error));
            }}>
              <input value={action.text} onChange={(event) => setAction({ ...action, text: event.target.value })} placeholder="Corrective action" className="w-full rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 text-sm text-white" />
              <input value={action.owner} onChange={(event) => setAction({ ...action, owner: event.target.value })} placeholder="Owner" className="w-full rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 text-sm text-white" />
              <DashboardToolbarButton type="submit">Add action</DashboardToolbarButton>
            </form>
          </DashboardPanel>
          <DashboardPanel className="p-4"><h3 className="text-xs uppercase text-white">From the root cause analysis</h3><p className="mt-2 text-sm text-[#E6D7A2]">{detail.rootCauseNote}</p><DashboardToolbarButton className="mt-3" onClick={() => router.push(`/safety/incidents/${row.id}/root-cause`)}>Open analysis</DashboardToolbarButton></DashboardPanel>
        </div>
      ) : null}
      {tab === "EVIDENCE" ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-4">
            <DashboardPanel className="space-y-2 p-4"><h3 className="text-xs uppercase text-white">Photos · {detail.photos.length}</h3>{detail.photos.map((item) => <div key={item.url || item.name}>{item.url ? <img src={item.url} alt={item.name} className="mb-2 h-32 w-full rounded-md object-cover" /> : null}<p className="text-sm text-white">{item.name}</p><p className="text-xs text-[#71717B]">{item.meta}</p></div>)}</DashboardPanel>
            <DashboardPanel className="space-y-2 p-4"><h3 className="text-xs uppercase text-white">Documents · {detail.documents.length}</h3>{detail.documents.map((item) => <div key={item.name}><p className="text-sm text-white">{item.name}</p><p className="text-xs text-[#71717B]">{item.meta}</p></div>)}</DashboardPanel>
          </div>
          <div className="space-y-4">
            <DashboardPanel className="space-y-2 p-4"><h3 className="text-xs uppercase text-white">Equipment involved</h3>{detail.equipment.map((item) => <div key={item.name} className="flex justify-between"><div><p className="text-sm text-white">{item.name}</p><p className="text-xs text-[#71717B]">{item.meta}</p></div><DashboardBadge pill variant={item.badge === "IN SERVICE" ? "success" : "error"}>{item.badge}</DashboardBadge></div>)}</DashboardPanel>
            <DashboardPanel className="p-4"><h3 className="text-xs uppercase text-white">GPS</h3><p className="mt-2 text-sm text-white">{detail.gps}</p></DashboardPanel>
          </div>
        </div>
      ) : null}
      {tab === "OSHA" ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-4">
            {detail.osha.banner ? <div className="rounded-lg border-[0.5px] border-[#6B3030] bg-[#3A1C1C] px-4 py-3 text-xs uppercase text-[#F3C7C7]">{detail.osha.banner}</div> : null}
            <DashboardPanel className="space-y-2 p-4">
              <h3 className="text-xs uppercase text-white">Recordable classification</h3>
              <p className="text-sm text-white">OSHA recordable · {detail.osha.recordable}</p>
              <p className="text-sm text-white">Case number · {detail.osha.caseNumber}</p>
              <p className="text-sm text-white">{detail.osha.outcome}</p>
              <p className="text-sm text-white">Days away {detail.osha.daysAway} · days restricted {detail.osha.daysRestricted}</p>
            </DashboardPanel>
            <DashboardPanel className="space-y-2 p-4"><h3 className="text-xs uppercase text-white">300-log entry</h3>{detail.osha.log.map((line) => <p key={line} className="text-sm text-white">{line}</p>)}</DashboardPanel>
          </div>
          <div className="space-y-4">
            <DashboardPanel className="space-y-2 p-4">{detail.osha.report.map((item) => <div key={item.label}><p className="text-[12px] uppercase text-[#71717B]">{item.label}</p><p className="text-sm text-white">{item.value}</p>{item.badge ? <DashboardBadge pill variant={tone(item.badge)}>{item.badge}</DashboardBadge> : null}</div>)}</DashboardPanel>
            <DashboardPanel className="space-y-2 p-4"><h3 className="text-xs uppercase text-white">Amendments · {detail.osha.amendments.length}</h3>{detail.osha.amendments.map((item) => <div key={item.text}><p className="text-sm text-white">{item.text}</p><p className="text-xs text-[#71717B]">{item.meta}</p></div>)}</DashboardPanel>
          </div>
        </div>
      ) : null}
      {tab === "AUDIT LOG" ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <DashboardPanel className="space-y-3 p-4">
            <h3 className="text-xs uppercase text-white">Audit log · {detail.audit.length} changes</h3>
            {detail.audit.map((item) => <div key={item.text} className="flex justify-between gap-2 border-b-[0.5px] border-[#18181B] pb-2"><div><p className="text-sm text-white">{item.text}</p><p className="text-xs text-[#71717B]">{item.meta}</p></div>{item.badge ? <DashboardBadge pill variant={tone(item.badge)}>{item.badge}</DashboardBadge> : null}</div>)}
          </DashboardPanel>
          <DashboardPanel className="space-y-2 p-4">
            <h3 className="text-xs uppercase text-white">Record</h3>
            <p className="text-sm text-white">Created by A. Cook · mobile · Jun 10, 2:51 PM</p>
            <p className="text-sm text-white">Last change by R. Crowford</p>
            <DashboardBadge pill variant="error">Admin only</DashboardBadge>
            <p className="text-xs text-[#71717B]">Locked fields · OSHA classification · case number · days counts</p>
          </DashboardPanel>
        </div>
      ) : null}
      <DashboardModal
        open={noteOpen}
        onClose={() => setNoteOpen(false)}
        title={`ADD NOTE · ${row.id}`}
        footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={() => setNoteOpen(false)}>Cancel</DashboardToolbarButton><DashboardToolbarButton variant="primary" disabled={!note.trim()} onClick={() => safetyRecordsApi.addIncidentNote(row.id, note).then(() => { setNote(""); setNoteOpen(false); }).catch((error) => toastApiError(error))}>Save note</DashboardToolbarButton></div>}
      >
        <textarea value={note} onChange={(event) => setNote(event.target.value)} placeholder="Note" className="w-full rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 text-sm text-white" />
      </DashboardModal>
    </div>
  );
}
