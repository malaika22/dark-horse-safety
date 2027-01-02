"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ApiError } from "@dark-horse-safety/api-client";
import { DashboardBadge, DashboardMenuPopover, DashboardModal, DashboardPanel, DashboardToolbarButton } from "@dark-horse-safety/ui";
import { useSetHeaderActions } from "@/features/app-shell/header-actions-context";
import { useSession } from "@/features/app-shell/session-context";
import { safetyRecordsApi, type IncidentRecord } from "@/lib/safety-records-api";
import { FlashIcon } from "@hugeicons/core-free-icons";
import { Icon } from "@/features/dashboard/cockpit-ui";
import { toastApiError } from "@/lib/toast";
import { LoadPage, useLoadFailure } from "@/features/records/load-failed";
import { formatYardDate, formatYardDateTime } from "@/lib/yard-time";
import { EmptyLine, PointLink, RecordLink } from "@/features/records/record-parts";
import { RecordSkeleton } from "@/features/loading/skeletons";
import { incidentTone as tone } from "./incidents-page";
import { LogIncidentDialog } from "./log-incident-dialog";

const TABS = ["OVERVIEW", "PEOPLE", "INVESTIGATION", "CORRECTIVE ACTIONS", "EVIDENCE", "OSHA", "AUDIT LOG"] as const;

export function IncidentDetailPage() {
  const params = useParams<{ id: string }>();
  const id = decodeURIComponent(params.id ?? "");
  const router = useRouter();
  const { user } = useSession();
  const role = user?.role?.toUpperCase() ?? "";
  const canManage = role === "ADMIN" || role === "SUPERVISOR";
  const [row, setRow] = React.useState<IncidentRecord | null>(null);
  const [notFound, setNotFound] = React.useState(false);
  const failure = useLoadFailure();
  const [editing, setEditing] = React.useState(false);
  const [tab, setTab] = React.useState<(typeof TABS)[number]>("OVERVIEW");
  const [witness, setWitness] = React.useState({ name: "", statement: "" });
  const [action, setAction] = React.useState({ text: "", owner: "" });
  const [more, setMore] = React.useState(false);
  const [noteOpen, setNoteOpen] = React.useState(false);
  const [note, setNote] = React.useState("");
  const moreRef = React.useRef<HTMLButtonElement>(null);

  const load = React.useCallback(() => {
    if (!id) return;
    safetyRecordsApi.incident(id).then((res) => { setRow(res.data); setNotFound(false); }).catch((error) => {
      if (error instanceof ApiError && error.status === 404) setNotFound(true);
      else failure.fail(error);
    });
  }, [id, failure.fail]);

  React.useEffect(() => { load(); }, [load, failure.tries]);

  // Writes answer without the notes and, for non-admins, the injury details: reload to show the page as it was.
  const write = (call: Promise<unknown>, done?: () => void) => call.then(() => { done?.(); load(); }).catch((error) => toastApiError(error));
  const rootHref = `/safety/incidents/${encodeURIComponent(id)}/root-cause`;
  const lock = row?.readOnly ?? undefined;
  const closed = row?.status === "CLOSED";
  const draft = row?.status === "DRAFT";

  useSetHeaderActions(
    row ? (
      <div className="flex flex-wrap items-center gap-2">
        {row.draft ? <DashboardToolbarButton variant="primary" onClick={() => setEditing(true)}>Continue the draft</DashboardToolbarButton> : null}
        {canManage ? (
          <>
            <DashboardToolbarButton ref={moreRef} onClick={() => setMore((value) => !value)}>More</DashboardToolbarButton>
            <DashboardMenuPopover open={more} onClose={() => setMore(false)} anchorRef={moreRef} items={[{ id: "note", label: "Add note", onSelect: () => setNoteOpen(true) }]} />
            <DashboardToolbarButton disabled={Boolean(lock)} title={lock} onClick={() => write(safetyRecordsApi.setRecordable(row.id, !row.recordable))}>{row.recordable ? "Mark not recordable" : "Mark recordable"}</DashboardToolbarButton>
            <DashboardToolbarButton disabled={Boolean(lock)} title={lock} onClick={() => setTab("PEOPLE")}>Add witness statement</DashboardToolbarButton>
            <DashboardToolbarButton disabled={Boolean(lock)} title={lock} onClick={() => setTab("CORRECTIVE ACTIONS")}>Add corrective action</DashboardToolbarButton>
            <DashboardToolbarButton variant="primary" disabled={Boolean(lock) || closed || draft} title={lock ?? (closed ? "Already closed" : draft ? "Report the draft first" : undefined)} onClick={() => { if (window.confirm(`Close the investigation for ${row.id}?`)) write(safetyRecordsApi.closeIncident(row.id)); }}>Close investigation</DashboardToolbarButton>
          </>
        ) : null}
        <DashboardToolbarButton disabled={!row.previousId} onClick={() => { if (row.previousId) router.push("/safety/incidents/" + encodeURIComponent(row.previousId)); }}>Previous</DashboardToolbarButton>
        <span className="text-[12px] uppercase text-[#A1A1AA]">{row.position} OF {row.total}</span>
        <DashboardToolbarButton disabled={!row.nextId} onClick={() => { if (row.nextId) router.push("/safety/incidents/" + encodeURIComponent(row.nextId)); }}>Next</DashboardToolbarButton>
      </div>
    ) : null,
    [row, more, canManage],
  );

  if (notFound) {
    return (
      <div className="space-y-3 overflow-x-hidden bg-[#09090B] p-5">
        <p className="font-sans text-[13px] uppercase text-[#E4E4E7]">Incident {id} doesn&apos;t exist.</p>
        <Link href="/safety/incidents" className="page-link text-[12px] uppercase text-[#C8C8C8]">Back to incidents</Link>
      </div>
    );
  }
  if (!row) {
    return <LoadPage what="incident" failure={failure} skeleton={<RecordSkeleton what="the incident" look="page" facts={0} tabs={TABS.length} left={[6, 1]} right={[7]} columns="lg:grid-cols-[minmax(0,1fr)_320px]" />} />;
  }
  const detail = row.detail;
  const links = row.links;
  const involved = detail.people.filter((person) => person.role === "EMPLOYEE" || person.role === "INVOLVED");
  const personLink = (shown: string, name = shown) => <RecordLink href={links?.people[name]}>{shown}</RecordLink>;
  // The site and customer have no line of their own on an app report, so "where" links them.
  const place = [row.location, row.customer].filter((name, index, all) => name && name !== "—" && all.indexOf(name) === index);
  const linkedPlace = place.length
    ? place.map((name, index) => (
        <React.Fragment key={name}>
          {index ? " · " : null}
          <RecordLink href={name === row.customer ? links?.customer : links?.site}>{name}</RecordLink>
        </React.Fragment>
      ))
    : detail.where;
  const summaryValue = (item: { label: string; value: string }) =>
    item.label === "CUSTOMER" ? <RecordLink href={links?.customer}>{item.value}</RecordLink>
    : item.label === "INVESTIGATOR" ? personLink(item.value, row.names?.investigator)
    : item.label === "SUPERVISOR" ? personLink(item.value, row.names?.supervisor)
    : item.value;
  const when = detail.when ? formatYardDateTime(detail.when) : "—";
  const reported = detail.reported ? formatYardDateTime(detail.reported) : "";
  const signatures = detail.signatures ?? [];
  const notes = row.notes ?? [];
  const created = detail.audit[detail.audit.length - 1];
  const changed = detail.audit.length > 1 ? detail.audit[0] : null;

  return (
    <div className="space-y-5 overflow-x-hidden bg-[#09090B] p-5">
      {row.draft ? <LogIncidentDialog open={editing} draft={{ id: row.id, form: row.draft }} onClose={() => { setEditing(false); load(); }} /> : null}
      <div>
        <h1 className="break-words font-sans text-[22px] uppercase leading-7 text-[#E4E4E7]">{row.id}</h1>
        <p className="mt-1 font-sans text-[14px] uppercase text-[#A1A1AA]">{[detail.where, when].filter((x) => x && x !== "—").join(" · ")}</p>
        {row.sent?.day ? (
          <p className="mt-1 font-sans text-[12px] uppercase text-[#A1A1AA]">
            Form sent {[formatYardDate(row.sent.day), row.sent.time].filter(Boolean).join(", ")} <PointLink point={row.sent.gps}>Where it was sent from</PointLink>
          </p>
        ) : null}
        <div className="mt-2 flex flex-wrap gap-2">
          <DashboardBadge variant="warning">{row.type.replace(/_/g, " ")}</DashboardBadge>
          <DashboardBadge variant={tone(row.severity)}>{row.severity} SEVERITY</DashboardBadge>
          {row.recordable ? <DashboardBadge variant="error">OSHA RECORDABLE</DashboardBadge> : null}
          <DashboardBadge variant={tone(row.status)}>{row.status}</DashboardBadge>
          <span className="text-[12px] uppercase text-[#A1A1AA]">{row.open ? `DAY ${row.daysOpen} · ` : ""}INVESTIGATION DUE {row.due ? formatYardDate(row.due) : "NOT SET"}</span>
        </div>
        {lock ? <p className="mt-2 text-[12px] uppercase text-[#A1A1AA]">{lock}</p> : null}
        {row.source === "handoff" ? (
          <p className="mt-2 text-[12px] uppercase text-[#D4D4D8]">
            <RecordLink href={`/forms/${encodeURIComponent(`incident~${row.id}`)}`}>Form as filed</RecordLink>
          </p>
        ) : null}
      </div>
      <div className="inline-flex flex-wrap gap-1 rounded-lg bg-[#18181B] p-1">
        {TABS.map((item) => (
          <button key={item} type="button" onClick={() => setTab(item)} className={`rounded-md px-3 py-1 text-[11px] uppercase tracking-wide ${tab === item ? "bg-white text-black" : "text-[#A1A1AA] hover:text-[#E4E4E7]"}`}>{item}{item === "CORRECTIVE ACTIONS" ? ` (${detail.actions.length})` : ""}</button>
        ))}
      </div>
      {tab === "OVERVIEW" ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-4">
            <DashboardPanel className="space-y-3 p-4">
              <PanelTitle>What happened</PanelTitle>
              <div className="divide-y-[0.5px] divide-[#27272A]">
                {[[detail.what, "What happened"], [when, "When"], ...(reported ? [[reported, "Reported"]] : []), [linkedPlace, "Where"], [involved.length ? involved.map((person, index) => <React.Fragment key={person.name}>{index ? " · " : null}{personLink(person.name)}</React.Fragment>) : detail.who, "Who · involved"]].map(([v, l]) => (
                  <div key={String(l)} className="py-2.5 first:pt-0">
                    <p className="text-[12px] uppercase leading-4 text-[#E4E4E7]">{v || "—"}</p>
                    <p className="mt-1 text-[12px] uppercase leading-4 text-[#A1A1AA]">{l}</p>
                  </div>
                ))}
              </div>
            </DashboardPanel>
            <DashboardPanel className="p-4">
              <PanelTitle>Immediate action taken</PanelTitle>
              <p className="mt-2 text-[12px] uppercase text-[#E4E4E7]">{detail.immediateAction && detail.immediateAction !== "—" ? detail.immediateAction : "Not recorded"}</p>
            </DashboardPanel>
          </div>
          <DashboardPanel className="space-y-3 p-4">
            <PanelTitle>Summary</PanelTitle>
            {detail.summary.map((item, index) => (
              <div key={`${item.label}-${index}`} className="border-b-[0.5px] border-[#27272A] pb-2.5 last:border-0">
                <p className={`text-[12px] uppercase leading-4 ${item.tone === "warning" && item.label === "QA FLAG" ? "text-[#E6D7A2]" : "text-[#E4E4E7]"}`}>{item.label} · {item.value ? summaryValue(item) : "—"}</p>
              </div>
            ))}
          </DashboardPanel>
        </div>
      ) : null}
      {tab === "PEOPLE" ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-4">
            <DashboardPanel className="space-y-3 p-4">
              <PanelTitle>Employees involved</PanelTitle>
              {detail.people.length === 0 ? <p className="text-[12px] uppercase text-[#A1A1AA]">None recorded</p> : null}
              {detail.people.map((person) => (
                <div key={`${person.name}-${person.role}`} className="flex justify-between"><div><p className="text-[12px] uppercase text-[#E4E4E7]">{personLink(person.name)}</p><p className="text-[12px] uppercase text-[#A1A1AA]">{person.role}</p></div>{person.badge ? <DashboardBadge variant="error">{person.badge}</DashboardBadge> : null}</div>
              ))}
            </DashboardPanel>
            <DashboardPanel className="space-y-3 p-4">
              <PanelTitle>Witnesses · {detail.witnesses.length} statements</PanelTitle>
              {detail.witnesses.map((item, index) => (
                <div key={`${item.meta}-${index}`} className="border-b-[0.5px] border-[#18181B] pb-2"><p className="text-[12px] uppercase text-[#E4E4E7]">“{item.quote}”</p><p className="text-[12px] uppercase text-[#A1A1AA]">{item.meta}</p></div>
              ))}
              {canManage && !lock ? (
                <form className="space-y-2" onSubmit={(event) => {
                  event.preventDefault();
                  write(safetyRecordsApi.addWitness(row.id, witness), () => setWitness({ name: "", statement: "" }));
                }}>
                  <input value={witness.name} onChange={(event) => setWitness({ ...witness, name: event.target.value })} placeholder="Witness name" className="w-full rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 text-sm text-white" />
                  <textarea value={witness.statement} onChange={(event) => setWitness({ ...witness, statement: event.target.value })} placeholder="Statement" className="w-full rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 text-sm text-white" />
                  <DashboardToolbarButton type="submit" disabled={!witness.name.trim() || !witness.statement.trim()}>Save statement</DashboardToolbarButton>
                </form>
              ) : null}
            </DashboardPanel>
          </div>
          <DashboardPanel className="h-fit space-y-3 p-4">
            <PanelTitle>Injury and treatment</PanelTitle>
            {detail.facility.length === 0 ? <p className="text-[12px] uppercase text-[#A1A1AA]">No injury details recorded</p> : null}
            {detail.facility.map((item) => <div key={item.label}><p className="text-[12px] uppercase text-[#A1A1AA]">{item.label}</p><p className="text-[12px] uppercase text-[#E4E4E7]">{item.value}</p>{item.badge ? <DashboardBadge variant="error">{item.badge}</DashboardBadge> : null}</div>)}
          </DashboardPanel>
        </div>
      ) : null}
      {tab === "INVESTIGATION" ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-4">
            <DashboardPanel className="space-y-3 p-4">
              <PanelTitle>Timeline of events</PanelTitle>
              {detail.timeline.map((item, index) => <div key={`${item.time}-${index}`} className="border-b-[0.5px] border-[#18181B] pb-2"><p className="text-[12px] uppercase text-[#E4E4E7]">{item.time} · {item.text}</p></div>)}
            </DashboardPanel>
            <DashboardPanel className="space-y-3 p-4">
              <PanelTitle>Findings</PanelTitle>
              {detail.findings.length === 0 ? <p className="text-[12px] uppercase text-[#A1A1AA]">No findings recorded</p> : null}
              {detail.findings.map((item) => <div key={item.text} className="flex justify-between gap-2 border-b-[0.5px] border-[#18181B] pb-2"><div><p className="text-[12px] uppercase text-[#E4E4E7]">{item.text}</p><p className="text-[12px] uppercase text-[#A1A1AA]">{item.note}</p></div></div>)}
            </DashboardPanel>
          </div>
          <div className="space-y-4">
            <DashboardPanel className="p-4"><PanelTitle>Investigator</PanelTitle><p className="mt-2 text-sm text-white">{row.investigator && row.investigator !== "—" ? personLink(row.investigator, row.names?.investigator) : "Not recorded"}</p>{row.open && row.daysOpen ? <DashboardBadge variant="warning">{`DAY ${row.daysOpen}`}</DashboardBadge> : null}</DashboardPanel>
            <DashboardPanel className="p-4"><PanelTitle>Root cause analysis</PanelTitle><p className="mt-2 text-sm text-[#E6D7A2]">{detail.rootCauseNote}</p><DashboardToolbarButton className="mt-3" onClick={() => router.push(rootHref)}>Open analysis</DashboardToolbarButton></DashboardPanel>
          </div>
        </div>
      ) : null}
      {tab === "CORRECTIVE ACTIONS" ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <DashboardPanel className="space-y-3 p-4">
            <PanelTitle>Corrective actions · {detail.actions.length}</PanelTitle>
            {detail.actions.map((item, index) => (
              <div key={`${item.code}-${index}`} className="flex justify-between gap-2 border-b-[0.5px] border-[#18181B] pb-2">
                <div className="min-w-0">
                  <p className="text-[12px] uppercase text-[#E4E4E7]">{item.code ? <Link href={`/safety/corrective-actions/${encodeURIComponent(item.code)}`} className="page-link">{item.code}</Link> : "NOT IN THE REGISTER YET"} · {item.text}</p>
                  <p className="text-[12px] uppercase text-[#A1A1AA]">Owner · {item.meta || "—"}</p>
                </div>
                <DashboardBadge variant={tone(item.status)}>{item.status}</DashboardBadge>
              </div>
            ))}
            {canManage && !lock ? (
              <form className="space-y-2" onSubmit={(event) => {
                event.preventDefault();
                write(safetyRecordsApi.addCorrective(row.id, action), () => setAction({ text: "", owner: "" }));
              }}>
                <input value={action.text} onChange={(event) => setAction({ ...action, text: event.target.value })} placeholder="Corrective action" className="w-full rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 text-sm text-white" />
                <input value={action.owner} onChange={(event) => setAction({ ...action, owner: event.target.value })} placeholder="Owner" className="w-full rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 text-sm text-white" />
                <DashboardToolbarButton type="submit" disabled={!action.text.trim()}>Add action</DashboardToolbarButton>
              </form>
            ) : null}
          </DashboardPanel>
          <DashboardPanel className="p-4"><PanelTitle>From the root cause analysis</PanelTitle><p className="mt-2 text-sm text-[#E6D7A2]">{detail.rootCauseNote}</p><DashboardToolbarButton className="mt-3" onClick={() => router.push(rootHref)}>Open analysis</DashboardToolbarButton></DashboardPanel>
        </div>
      ) : null}
      {tab === "EVIDENCE" ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-4">
            <DashboardPanel className="space-y-2 p-4"><PanelTitle>Photos · {detail.photos.length}</PanelTitle>{detail.photos.length === 0 ? <p className="text-[12px] uppercase text-[#A1A1AA]">No photos on file</p> : null}{detail.photos.map((item, index) => <div key={item.url || `${item.name}-${index}`}>{item.url ? <img src={item.url} alt={item.name} className="mb-2 h-32 w-full rounded-md object-cover" /> : null}<p className="text-[12px] uppercase text-[#E4E4E7]">{item.name}</p><p className="text-[12px] uppercase text-[#A1A1AA]">{item.meta}</p></div>)}</DashboardPanel>
            <DashboardPanel className="space-y-2 p-4"><PanelTitle>Signatures · {signatures.length}</PanelTitle>{signatures.length === 0 ? <p className="text-[12px] uppercase text-[#A1A1AA]">No signatures on file</p> : null}{signatures.map((item, index) => <div key={item.url || `${item.name}-${index}`}>{item.url ? <img src={item.url} alt={item.name} className="mb-2 h-20 w-full rounded-md bg-white object-contain" /> : null}<p className="text-[12px] uppercase text-[#E4E4E7]">{item.name}</p><p className="text-[12px] uppercase text-[#A1A1AA]">{item.meta} · signer and time not in the handoff</p></div>)}</DashboardPanel>
            <DashboardPanel className="space-y-2 p-4"><PanelTitle>Documents · {detail.documents.length}</PanelTitle>{detail.documents.map((item) => <div key={item.name}><p className="text-[12px] uppercase text-[#E4E4E7]">{item.name}</p><p className="text-[12px] uppercase text-[#A1A1AA]">{item.meta}</p></div>)}</DashboardPanel>
          </div>
          <div className="space-y-4">
            <DashboardPanel className="space-y-2 p-4"><PanelTitle>Equipment involved</PanelTitle>{detail.equipment.length === 0 ? <p className="text-[12px] uppercase text-[#A1A1AA]">None recorded on the form</p> : null}{detail.equipment.map((item) => <div key={item.name} className="flex justify-between"><div><p className="text-[12px] uppercase text-[#E4E4E7]">{item.name}</p><p className="text-[12px] uppercase text-[#A1A1AA]">{item.meta}</p></div>{item.badge ? <DashboardBadge variant={item.badge === "IN SERVICE" ? "success" : "error"}>{item.badge}</DashboardBadge> : null}</div>)}</DashboardPanel>
            <DashboardPanel className="p-4"><PanelTitle>Position on the form</PanelTitle><div className="mt-2 text-sm text-white">{/\d/.test(detail.gps) ? <PointLink point={detail.gps}>{detail.gps}</PointLink> : <EmptyLine>No position</EmptyLine>}</div></DashboardPanel>
          </div>
        </div>
      ) : null}
      {tab === "OSHA" ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-4">
            {detail.osha.banner ? <div className="rounded-lg border-[0.5px] border-[#6B3030] bg-[#3A1C1C] px-4 py-3 text-xs uppercase text-[#F3C7C7]">{detail.osha.banner}</div> : null}
            <DashboardPanel className="space-y-2 p-4">
              <PanelTitle>Recordable classification</PanelTitle>
              <p className="text-[12px] uppercase text-[#E4E4E7]">OSHA recordable · {detail.osha.recordable}</p>
              <p className="text-[12px] uppercase text-[#E4E4E7]">OSHA 300 case · {detail.osha.caseNumber && detail.osha.caseNumber !== "—" ? detail.osha.caseNumber : "None"}</p>
              <p className="text-[12px] uppercase text-[#E4E4E7]">{row.source === "handoff" ? "Classification on the form" : "Treatment"} · {detail.osha.outcome || "Not recorded"}</p>
              <p className="text-[12px] uppercase text-[#E4E4E7]">Days away {detail.osha.daysAway} · days restricted {detail.osha.daysRestricted}</p>
            </DashboardPanel>
            <DashboardPanel className="space-y-2 p-4"><PanelTitle>300-log entry</PanelTitle>{detail.osha.log.length === 0 ? <p className="text-[12px] uppercase text-[#A1A1AA]">Not on the OSHA 300 log</p> : null}{detail.osha.log.map((line) => <p key={line} className="text-[12px] uppercase text-[#E4E4E7]">{line}</p>)}</DashboardPanel>
          </div>
          <div className="space-y-4">
            {detail.osha.report.length ? <DashboardPanel className="space-y-2 p-4">{detail.osha.report.map((item) => <div key={item.label}><p className="text-[12px] uppercase text-[#A1A1AA]">{item.label}</p><p className="text-[12px] uppercase text-[#E4E4E7]">{item.value}</p>{item.badge ? <DashboardBadge variant={tone(item.badge)}>{item.badge}</DashboardBadge> : null}</div>)}</DashboardPanel> : null}
            <DashboardPanel className="space-y-2 p-4"><PanelTitle>Amendments · {detail.osha.amendments.length}</PanelTitle>{detail.osha.amendments.map((item) => <div key={item.text}><p className="text-[12px] uppercase text-[#E4E4E7]">{item.text}</p><p className="text-[12px] uppercase text-[#A1A1AA]">{item.meta}</p></div>)}</DashboardPanel>
          </div>
        </div>
      ) : null}
      {tab === "AUDIT LOG" ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-4">
            <DashboardPanel className="space-y-3 p-4">
              <PanelTitle>Audit log · {detail.audit.length} changes</PanelTitle>
              {detail.audit.map((item, index) => <div key={`${item.text}-${index}`} className="flex justify-between gap-2 border-b-[0.5px] border-[#18181B] pb-2"><div><p className="text-[12px] uppercase text-[#E4E4E7]">{item.text}</p><p className="text-[12px] uppercase text-[#A1A1AA]">{item.meta}</p></div>{item.badge ? <DashboardBadge variant="operations">{item.badge}</DashboardBadge> : null}</div>)}
            </DashboardPanel>
            <DashboardPanel className="space-y-3 p-4">
              <PanelTitle>Notes · {notes.length}</PanelTitle>
              {notes.length === 0 ? <p className="text-[12px] uppercase text-[#A1A1AA]">No notes yet</p> : null}
              {notes.map((item, index) => <div key={`${item.meta}-${index}`} className="border-b-[0.5px] border-[#18181B] pb-2"><p className="whitespace-pre-wrap text-[12px] text-[#E4E4E7]">{item.text}</p><p className="text-[12px] uppercase text-[#A1A1AA]">{item.meta}</p></div>)}
            </DashboardPanel>
          </div>
          <DashboardPanel className="h-fit space-y-2 p-4">
            <PanelTitle>Record</PanelTitle>
            <p className="text-[12px] uppercase text-[#E4E4E7]">{row.source === "handoff" ? "From the client handoff · read-only" : "Logged in the app"}</p>
            {created ? <p className="text-[12px] uppercase text-[#E4E4E7]">Created · {created.text}{created.meta ? ` · ${created.meta}` : ""}</p> : null}
            <p className="text-[12px] uppercase text-[#E4E4E7]">Last change · {changed ? `${changed.text} · ${changed.meta}` : "None since it was created"}</p>
          </DashboardPanel>
        </div>
      ) : null}
      <DashboardModal
        open={noteOpen}
        onClose={() => setNoteOpen(false)}
        title={`ADD NOTE · ${row.id}`}
        footer={<div className="flex justify-end gap-2"><DashboardToolbarButton onClick={() => setNoteOpen(false)}>Cancel</DashboardToolbarButton><DashboardToolbarButton variant="primary" disabled={!note.trim()} onClick={() => write(safetyRecordsApi.addIncidentNote(row.id, note), () => { setNote(""); setNoteOpen(false); setTab("AUDIT LOG"); })}>Save note</DashboardToolbarButton></div>}
      >
        <textarea value={note} onChange={(event) => setNote(event.target.value)} placeholder="Note" className="w-full rounded-md border-[0.5px] border-[#27272A] bg-[#18181B] px-3 py-2 text-sm text-white" />
      </DashboardModal>
    </div>
  );
}

function PanelTitle({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="flex items-center gap-2.5 font-sans text-[14px] uppercase leading-5 text-[#E4E4E7]">
      <span className="flex size-6 items-center justify-center rounded-md bg-[#27272A]"><Icon icon={FlashIcon} size={14} /></span>
      {children}
    </h3>
  );
}
