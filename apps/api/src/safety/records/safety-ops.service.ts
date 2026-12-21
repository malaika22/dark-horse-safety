import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  CorrectiveAction,
  emptySafetyDashboard,
  type AckRow,
  type AuditRecord,
  type RootCause,
  type SafetyDashboard,
  type ToolboxTalk,
} from './safety-ops.data';
import type { PermitRecord } from './permits.data';
import { handoffAudits, handoffPermits } from './handoff-safety.loader';
import { registerArray, registerMap, registerObject } from './safety-store';
import { addDays, dayLabel, isoDate, nextId, required, stamp, today } from './safety-input';

let actions: CorrectiveAction[] = [];
let permits = handoffPermits();
let audits = handoffAudits();
let talks: ToolboxTalk[] = [];
let dashboardFigures: SafetyDashboard = emptySafetyDashboard();

export function applyLiveSafetyOps(next: {
  permits?: PermitRecord[];
  audits?: AuditRecord[];
  actions?: CorrectiveAction[];
  talks?: ToolboxTalk[];
  dashboard?: SafetyDashboard;
}) {
  if (next.permits?.length) permits = next.permits;
  if (next.audits?.length) audits = next.audits;
  if (next.actions) actions = next.actions;
  if (next.talks) talks = next.talks;
  if (next.dashboard) dashboardFigures = next.dashboard;
}
let acks: AckRow[] = [];
const roots: Record<string, RootCause> = {};
const notes: Record<string, string[]> = {};
let reportCatalogue: {
  summary: { catalogue: number; groups: number; delivered: number; due: number; failed: number };
  groups: Array<{ name: string; rows: Array<{ id: string; name: string; cadence: string; lastRun: string; to: string; status: string }> }>;
  attention: Array<{ name: string; meta: string; status: string }>;
  scheduled: Array<{ name: string; meta: string }>;
} | null = null;

registerArray('corrective-action', () => actions, (rows) => (actions = rows));
registerArray('permit', () => permits, (rows) => (permits = rows));
registerArray('audit', () => audits, (rows) => (audits = rows));
registerArray('toolbox-talk', () => talks, (rows) => (talks = rows));
registerArray('policy-ack', () => acks, (rows) => (acks = rows), (row) => `${row.policy ?? ''}|${row.name}`);
registerMap('incident-root-cause', () => roots);
registerMap('incident-note', () => notes);
registerObject('report-catalogue', () => reportCatalogue, (value) => (reportCatalogue = value));

const LEGACY_REPORT_IDS: Record<string, string> = {
  payroll: 'RPT-01',
  billing: 'RPT-02',
  'bbs-report': 'RPT-09',
  trir: 'RPT-10',
  docs: 'RPT-03',
  ops: 'RPT-04',
  hours: 'RPT-06',
  fleet: 'RPT-07',
};

/** Sorted unique values for a filter's options, without blanks or the '—' placeholder. */
function distinct(values: string[]) {
  return [...new Set(values.filter((value) => value && value !== '—'))].sort();
}

function text(value: string | null | undefined) {
  return (value ?? '').toLowerCase();
}

function blankRootCause(incidentId: string): RootCause {
  return {
    incidentId,
    investigator: '—',
    method: '5 WHYS',
    whys: [1, 2, 3, 4, 5].map((n) => ({ q: `WHY ${n}`, a: '' })),
    statement: '',
    factors: [],
    complete: false,
  };
}

@Injectable()
export class SafetyOpsService {
  dashboard() {
    const open = actions.filter((row) => row.open);
    return {
      ...dashboardFigures,
      actions: open.map((row) => ({
        id: row.id,
        description: row.description,
        source: row.source,
        owner: row.owner,
        due: row.due,
        overdue: row.overdueDays ? `${row.overdueDays}D` : '—',
        status: row.status,
      })),
    };
  }

  actions(query: Record<string, string | undefined>) {
    const q = text(query.q);
    const sort = query.sort ?? 'overdue';
    // Overdue and due-this-week move with the calendar, so work them out on every read.
    const now = today();
    for (const row of actions) {
      row.overdueDays = row.open && row.dueOn && row.dueOn < now ? Math.round((Date.parse(now) - Date.parse(row.dueOn)) / 86_400_000) : 0;
      row.dueThisWeek = row.open && Boolean(row.dueOn) && row.dueOn <= addDays(now, 7);
    }
    let items = actions.filter((row) => {
      if (query.view === 'closed' && row.open) return false;
      if (!query.view && !row.open && !query.status) return false;
      if (query.chip === 'overdue' && row.overdueDays < 1) return false;
      if (query.chip === 'week' && !row.dueThisWeek) return false;
      if (query.chip === 'pending' && row.status !== 'PENDING CLOSURE') return false;
      if (query.chip === 'bbs' && row.source !== 'BBS') return false;
      if (query.source && query.source !== 'ALL' && row.source !== query.source) return false;
      if (query.status === 'OVERDUE' && row.overdueDays < 1) return false;
      if (query.status && query.status !== 'ALL' && query.status !== 'OVERDUE' && row.status !== query.status) return false;
      if (query.owner && query.owner !== 'ALL' && row.owner !== query.owner) return false;
      if (query.due === 'week' && !row.dueThisWeek) return false;
      if (query.verify === 'yes' && row.verification !== 'PENDING') return false;
      if (!q) return true;
      return [row.id, row.description, row.owner, row.source, row.sourceRef].some((part) => text(part).includes(q));
    });
    items = [...items].sort((a, b) => {
      if (sort === 'due') return a.dueOn.localeCompare(b.dueOn);
      if (sort === 'assigned') return a.assigned.localeCompare(b.assigned);
      if (sort === 'owner') return a.owner.localeCompare(b.owner);
      if (sort === 'source') return a.source.localeCompare(b.source);
      return b.overdueDays - a.overdueDays || a.dueOn.localeCompare(b.dueOn);
    });
    const open = actions.filter((row) => row.open);
    const week = open.filter((row) => row.dueThisWeek);
    const closed = actions.filter((row) => !row.open);
    return {
      summary: {
        open: open.length,
        pending: open.filter((row) => row.status === 'PENDING CLOSURE').length,
        week: week.length,
        weekMeta: [...new Set(week.map((row) => row.due))].join(' · ') || '—',
        overdue: open.filter((row) => row.overdueDays > 0).length,
        overdueMeta: open.find((row) => row.overdueDays > 0)?.id ?? '—',
        closed: closed.length,
        closedMeta: closed.length ? 'RECORDED ON THE SOURCE FORM' : '—',
        bbs: open.filter((row) => row.source === 'BBS').length,
      },
      items,
      total: items.length,
      owners: distinct(actions.map((row) => row.owner)),
    };
  }

  action(id: string) {
    const row = actions.find((item) => item.id === id);
    if (!row) throw new NotFoundException('Corrective action not found');
    return row;
  }

  verify(id: string, body: { verifier?: string; note?: string }) {
    const row = this.action(id);
    const verifier = body.verifier?.trim() || '';
    if (!verifier || verifier.startsWith(row.owner)) {
      return { ...row, blocked: true, message: `YOU OWN ${row.id} · THIS WOULDN'T BE VERIFIED. A CORRECTIVE ACTION CLOSED BY THE PERSON WHO OWNS IT IS NOT VERIFIED.` };
    }
    row.open = false;
    row.status = 'CLOSED';
    row.verification = 'VERIFIED';
    row.history.push({ text: `VERIFIED BY ${verifier}`, meta: body.note?.trim() || 'CLOSURE VERIFIED' });
    return { ...row, blocked: false, message: null };
  }

  extend(id: string) {
    const row = this.action(id);
    // A week past the later of the old due date and today.
    const from = row.dueOn > today() ? row.dueOn : today();
    row.dueOn = addDays(from, 7);
    row.due = dayLabel(row.dueOn);
    row.overdueDays = 0;
    row.history.push({ text: `DUE DATE EXTENDED TO ${row.due}`, meta: stamp() });
    return row;
  }

  reassign(id: string, owner?: string) {
    const row = this.action(id);
    row.owner = required(owner, 'Owner').toUpperCase();
    row.history.push({ text: `REASSIGNED TO ${row.owner}`, meta: stamp() });
    return row;
  }

  createAction(body: { description?: string; owner?: string; source?: string; sourceRef?: string; due?: string }) {
    const id = nextId('CA-', actions.map((item) => item.id), 2100);
    const dueOn = body.due ? isoDate(body.due) : addDays(today(), 7);
    const description = required(body.description, 'Description', 500).toUpperCase();
    const row: CorrectiveAction = {
      id,
      source: (body.source?.trim() || 'INTERNAL').toUpperCase(),
      sourceRef: body.sourceRef?.trim() || '—',
      description,
      owner: (body.owner?.trim() || '—').toUpperCase(),
      assigned: dayLabel(today()),
      due: dayLabel(dueOn),
      dueOn,
      overdueDays: 0,
      dueThisWeek: dueOn <= addDays(today(), 7),
      verification: '—',
      status: 'OPEN',
      open: true,
      summary: description,
      equipment: '—',
      evidence: [],
      note: '',
      history: [{ text: body.sourceRef?.trim() ? `CREATED FROM ${body.sourceRef.trim()}` : 'CREATED', meta: stamp() }],
    };
    actions.unshift(row);
    return row;
  }

  audits(query: Record<string, string | undefined>) {
    const q = text(query.q);
    const sort = query.sort ?? 'overdue';
    const now = today();
    const month = Number(now.slice(5, 7));
    const quarterStart = `${now.slice(0, 4)}-${String(month - ((month - 1) % 3)).padStart(2, '0')}-01`;
    let items = audits.filter((row) => {
      if (query.chip === 'open' && row.open < 1) return false;
      if (query.range === 'quarter' && row.dateOn < quarterStart) return false;
      if (query.chip === 'overdue' && !row.overdue) return false;
      if (query.chip && ['CUSTOMER', 'REGULATORY', 'INTERNAL'].includes(query.chip) && row.type !== query.chip) return false;
      if (query.type && query.type !== 'ALL' && row.type !== query.type) return false;
      if (query.status && query.status !== 'ALL' && row.status !== query.status) return false;
      if (query.auditor && query.auditor !== 'ALL' && row.auditor !== query.auditor) return false;
      if (!q) return true;
      return [row.name, row.auditor, row.scope, row.type].some((part) => text(part).includes(q));
    });
    items = [...items].sort((a, b) => {
      if (sort === 'date') return b.dateOn.localeCompare(a.dateOn);
      if (sort === 'type') return a.type.localeCompare(b.type);
      if (sort === 'findings') return b.open - a.open;
      return Number(b.overdue) - Number(a.overdue) || a.dateOn.localeCompare(b.dateOn);
    });
    const typeCount = (type: string) => audits.filter((row) => row.type === type).length;
    const summary = {
      openFindings: audits.reduce((sum, row) => sum + row.open, 0),
      overdue: audits.filter((row) => row.overdue).length,
      closed: audits.filter((row) => row.status === 'CLOSED').length,
      audits: audits.length,
      linked: audits.filter((row) => row.items.some((item) => item.action)).length,
      openAudits: audits.filter((row) => row.open > 0).length,
      internal: typeCount('INTERNAL'),
      customer: typeCount('CUSTOMER'),
      regulatory: typeCount('REGULATORY'),
    };
    return {
      summary,
      items,
      total: items.length,
      auditors: distinct(audits.map((row) => row.auditor)),
    };
  }

  audit(id: string) {
    const row = audits.find((item) => item.id === id);
    if (!row) throw new NotFoundException('Audit not found');
    return row;
  }

  talks(query: Record<string, string | undefined>) {
    const q = text(query.q);
    const sort = query.sort ?? 'newest';
    let items = talks.filter((row) => {
      if (query.chip === 'missing' && !row.missing) return false;
      if (query.chip === 'absences' && row.absences < 1) return false;
      if (query.chip === 'operator' && !row.requiredByOperator) return false;
      if (query.chip === 'packet' && !row.inPacket) return false;
      if (query.topic && query.topic !== 'ALL' && row.topic !== query.topic) return false;
      if (query.facilitator && query.facilitator !== 'ALL' && row.facilitator !== query.facilitator) return false;
      if (query.location && row.location !== query.location) return false;
      if (query.range === 'month' && !row.dateOn.startsWith(today().slice(0, 7))) return false;
      if (query.sign === 'SCHEDULED' && row.status !== 'SCHEDULED') return false;
      if (query.sign && query.sign === 'MISSING' && !row.missing) return false;
      if (query.sign === 'ABSENT' && row.absences < 1) return false;
      if (query.sign === 'COMPLETE' && row.status !== 'COMPLETE') return false;
      if (!q) return true;
      return [row.id, row.topic, row.location, row.facilitator].some((part) => text(part).includes(q));
    });
    items = [...items].sort((a, b) => {
      if (sort === 'oldest') return a.dateOn.localeCompare(b.dateOn);
      if (sort === 'attendance') return a.signed / (a.expected || 1) - b.signed / (b.expected || 1);
      if (sort === 'topic') return a.topic.localeCompare(b.topic);
      return b.dateOn.localeCompare(a.dateOn);
    });
    const signed = talks.reduce((sum, row) => sum + row.signed, 0);
    const expected = talks.reduce((sum, row) => sum + row.expected, 0);
    const missing = talks.filter((row) => row.missing);
    return {
      summary: { meetings: talks.length, missingMeta: missing[0] ? `${missing[0].facilitator} · ${missing[0].date}` : '—', month: talks.filter((row) => row.dateOn.startsWith(today().slice(0, 7))).length, rate: expected ? Math.round((signed / expected) * 100) : 0, signed, expected, topics: new Set(talks.map((row) => row.topic)).size, missing: talks.filter((row) => row.missing).length, absences: talks.filter((row) => row.absences > 0).length, operator: talks.filter((row) => row.requiredByOperator).length, packet: talks.filter((row) => row.inPacket).length },
      items,
      topics: distinct(talks.map((row) => row.topic)),
      facilitators: distinct(talks.map((row) => row.facilitator)),
      locations: distinct(talks.map((row) => row.location)),
    };
  }

  createAudit(body: { name?: string; type?: string; auditor?: string; date?: string; scope?: string }) {
    const name = required(body.name, 'Audit name');
    const date = isoDate(body.date);
    const row: AuditRecord = {
      id: nextId('AUD-', audits.map((item) => item.id), 1000),
      name: name.toUpperCase(),
      type: (body.type?.trim() || 'INTERNAL').toUpperCase(),
      auditor: (body.auditor?.trim() || '—').toUpperCase(),
      date: dayLabel(date),
      dateOn: date,
      scope: (body.scope?.trim() || 'ALL OPS').toUpperCase(),
      findings: 0,
      open: 0,
      status: 'OPEN',
      overdue: false,
      items: [],
    };
    audits.unshift(row);
    return row;
  }

  createTalk(body: { topic?: string; date?: string; location?: string; facilitator?: string; expected?: number }) {
    const topic = required(body.topic, 'Topic');
    const date = isoDate(body.date);
    const expected = Math.max(0, Math.min(500, Math.floor(Number(body.expected) || 0)));
    const row: ToolboxTalk = {
      id: nextId(`TT-${date.slice(0, 4)}-`, talks.map((item) => item.id), 0, 4),
      date: dayLabel(date),
      dateOn: date,
      topic: topic.toUpperCase(),
      location: (body.location?.trim() || '—').toUpperCase(),
      facilitator: (body.facilitator?.trim() || '—').toUpperCase(),
      signed: 0,
      expected,
      status: 'SCHEDULED',
      missing: false,
      absences: 0,
      requiredByOperator: false,
      inPacket: false,
      agenda: [],
      notes: '',
      attendance: [],
    };
    talks.unshift(row);
    return row;
  }

  talk(id: string) {
    const row = talks.find((item) => item.id === id);
    if (!row) throw new NotFoundException('Toolbox talk not found');
    return row;
  }

  addAttendee(id: string, name?: string) {
    const row = this.talk(id);
    row.attendance.push({ name: name?.trim() || 'NEW ATTENDEE', signed: true, time: stamp().split(', ')[1], gps: row.location, method: 'ADDED BY ADMIN', role: 'ATTENDEE' });
    row.signed += 1;
    row.expected += 1;
    return row;
  }

  completeTalk(id: string) {
    const row = this.talk(id);
    row.status = 'COMPLETE';
    row.missing = false;
    return row;
  }

  acknowledgements(policy: { code: string; name: string; version: string; effectiveDate: string; deadline: string }, query: Record<string, string | undefined>) {
    const q = text(query.q);
    const sort = query.sort ?? 'outstanding';
    const mine = acks.filter((row) => row.policy === policy.code);
    let items = mine.filter((row) => {
      if (query.chip === 'outstanding' && row.status !== 'OUTSTANDING' && row.status !== 'NOT VIEWED') return false;
      if (query.chip === 'viewed' && row.status !== 'VIEWED') return false;
      if (query.chip === 'unopened' && row.status !== 'NOT VIEWED') return false;
      if (query.chip === 'acked' && row.status !== 'ACKNOWLEDGED') return false;
      if (query.status && query.status !== 'ALL' && row.status !== query.status) return false;
      if (!q) return true;
      return text(row.name).includes(q);
    });
    items = [...items].sort((a, b) => {
      if (sort === 'employee') return a.name.localeCompare(b.name);
      if (sort === 'sent') return a.sent.localeCompare(b.sent);
      if (sort === 'acked') return a.acknowledged.localeCompare(b.acknowledged);
      return b.outstandingDays - a.outstandingDays;
    });
    return {
      policy: `${policy.name} · ${policy.version}`,
      published: policy.effectiveDate,
      deadline: policy.deadline || '—',
      summary: {
        sent: mine.length,
        viewed: mine.filter((row) => row.viewed !== '—').length,
        acknowledged: mine.filter((row) => row.status === 'ACKNOWLEDGED').length,
        outstanding: mine.filter((row) => row.outstandingDays > 0).length,
        // Counts for the chips, matched to each chip's filter above.
        unsigned: mine.filter((row) => row.status === 'OUTSTANDING' || row.status === 'NOT VIEWED').length,
        viewedOnly: mine.filter((row) => row.status === 'VIEWED').length,
        notViewed: mine.filter((row) => row.status === 'NOT VIEWED').length,
      },
      items,
    };
  }

  remind(policyCode: string) {
    return { sent: acks.filter((row) => row.policy === policyCode && row.outstandingDays > 0).map((row) => row.name) };
  }

  rootCause(incidentId: string) {
    return roots[incidentId] ?? blankRootCause(incidentId);
  }

  saveRoot(incidentId: string, body: { statement?: string; whys?: Array<{ q: string; a: string }>; complete?: boolean }) {
    const row = (roots[incidentId] ??= blankRootCause(incidentId));
    if (body.statement != null) row.statement = body.statement;
    if (body.whys) row.whys = body.whys;
    if (body.complete) row.complete = true;
    return row;
  }

  addNote(incidentId: string, note?: string) {
    const list = notes[incidentId] ?? [];
    list.unshift(note?.trim() || 'NOTE ADDED');
    notes[incidentId] = list;
    return { incidentId, notes: list };
  }

  notesFor(incidentId: string) {
    return notes[incidentId] ?? [];
  }

  reject(id: string) {
    const row = this.action(id);
    row.status = 'OPEN';
    row.verification = 'REJECTED';
    row.history.push({ text: 'VERIFICATION REJECTED', meta: stamp() });
    return row;
  }

  complete(id: string) {
    const row = this.action(id);
    row.status = 'PENDING CLOSURE';
    row.verification = 'PENDING';
    row.history.push({ text: 'MARKED COMPLETE', meta: 'AWAITING VERIFICATION' });
    return row;
  }

  addFinding(id: string) {
    const row = this.audit(id);
    const finding = { id: `F-0${row.items.length + 1}`, text: 'NEW FINDING', clause: '', severity: 'MINOR', owner: row.auditor, due: dayLabel(addDays(today(), 14)), status: 'OPEN' };
    row.items.push(finding);
    row.findings += 1;
    row.open += 1;
    row.status = 'OPEN';
    return row;
  }

  closeFinding(id: string, findingId: string) {
    const row = this.audit(id);
    const finding = row.items.find((item) => item.id === findingId);
    if (!finding) throw new NotFoundException('Finding not found');
    if (finding.status !== 'CLOSED') {
      finding.status = 'CLOSED';
      row.open = Math.max(0, row.open - 1);
    }
    return row;
  }

  addEvidence(id: string, findingId: string) {
    const row = this.audit(id);
    const finding = row.items.find((item) => item.id === findingId);
    if (!finding) throw new NotFoundException('Finding not found');
    finding.evidence = 'EVIDENCE ADDED';
    return row;
  }

  closeAudit(id: string) {
    const row = this.audit(id);
    if (row.open === 0) row.status = 'CLOSED';
    return row;
  }

  reports() {
    if (reportCatalogue) {
      // Catalogues saved before the rows used report-hub ids link to reports that don't exist.
      for (const row of reportCatalogue.groups.flatMap((group) => group.rows)) row.id = LEGACY_REPORT_IDS[row.id] ?? row.id;
      return reportCatalogue;
    }
    reportCatalogue = {
      summary: { catalogue: 8, groups: 3, delivered: 5, due: 2, failed: 1 },
      groups: [
        { name: 'PAYROLL & BILLING', rows: [
          { id: 'RPT-01', name: 'PAYROLL-READY', cadence: 'BI-WEEKLY', lastRun: 'MAY 31', to: 'ADP ENTRY', status: 'DELIVERED' },
          { id: 'RPT-02', name: 'BILLING RECONCILIATION', cadence: 'WEEKLY', lastRun: 'JUN 10', to: 'FINANCE', status: 'DELIVERED' },
        ] },
        { name: 'COMPLIANCE · EXTERNAL SUBMISSION', rows: [
          { id: 'RPT-09', name: 'SAFETY OBSERVATION (BBS)', cadence: 'MONTHLY', lastRun: 'NEVER', to: 'ISN · VERIFORCE', status: 'DUE JUL 5' },
          { id: 'RPT-10', name: 'SAFETY STATISTICS · TRIR', cadence: 'QUARTERLY', lastRun: 'NEVER', to: 'ISN · VERIFORCE', status: 'NOT BUILT' },
          { id: 'RPT-03', name: 'COMPLIANCE DOCUMENTS', cadence: 'MONTHLY', lastRun: 'JUN 13', to: 'INTERNAL', status: 'FAILED' },
        ] },
        { name: 'OPERATIONS & PEOPLE', rows: [
          { id: 'RPT-04', name: 'OPERATIONAL SUMMARY', cadence: 'DAILY', lastRun: 'JUN 13', to: 'LEADERSHIP', status: 'DELIVERED' },
          { id: 'RPT-06', name: 'EMPLOYEE HOURS', cadence: 'BI-WEEKLY', lastRun: 'MAY 31', to: 'HR', status: 'DELIVERED' },
          { id: 'RPT-07', name: 'FLEET READINESS', cadence: 'WEEKLY', lastRun: 'JUN 13', to: 'FLEET OPS', status: 'DELIVERED' },
        ] },
      ],
      attention: [
        { name: 'SAFETY OBSERVATION · JUN', meta: 'NEVER GENERATED · DUE JUL 5 · 22 DAYS', status: 'DUE' },
        { name: 'COMPLIANCE DOCS · MAY', meta: 'FAILED JUN 13 · SOURCE DATA INCOMPLETE', status: 'FAILED' },
      ],
      scheduled: [
        { name: 'OPERATIONAL SUMMARY · DAILY', meta: 'JUN 14 · 6:00 AM · TO LEADERSHIP' },
        { name: 'PAYROLL-READY · BI-WEEKLY', meta: 'JUN 15 · 6:00 AM · TO C. RUIZ' },
        { name: 'BILLING RECONCILIATION · WEEKLY', meta: 'JUN 17 · 6:00 AM · TO FINANCE' },
      ],
    };
    return reportCatalogue;
  }

  permitsList(query: Record<string, string | undefined>) {
    const q = text(query.q);
    const chip = query.chip ?? '';
    const pendingStatus = (row: PermitRecord) => ['IN QUEUE', 'PENDING', 'HARD-GATE'].includes(row.status);
    const blocking = (row: PermitRecord) => row.hardGate && row.status !== 'REJECTED' && !row.overridden;
    let items = permits.filter((row) => {
      if (chip === 'pending') return pendingStatus(row);
      if (chip === 'hard-gate') return blocking(row);
      if (chip === 'expiring') return row.expiring;
      if (chip === 'rejected') return row.status === 'REJECTED';
      if (q || query.type || query.status || query.customer || query.reviewer) return true;
      return row.active;
    });
    if (query.type) items = items.filter((row) => row.type === query.type);
    if (query.status) items = items.filter((row) => row.status === query.status);
    if (query.customer) items = items.filter((row) => row.customer === query.customer);
    if (query.reviewer) items = items.filter((row) => row.reviewer === query.reviewer);
    if (q) {
      items = items.filter((row) => text([row.id, row.wo, row.customer, row.submittedBy, row.location, row.reviewer].join(' ')).includes(q));
    }
    const total = items.length;
    const liveSource = (row: PermitRecord) => row.source === 'handoff' || row.source === 'mobile';
    const review = items.filter((row) => !liveSource(row));
    const live = items.filter(liveSource).sort((a, b) => b.dateOn.localeCompare(a.dateOn) || a.id.localeCompare(b.id));
    const cap = q || chip || query.type || query.status || query.customer || query.reviewer ? 200 : 60;
    items = [...live.slice(0, cap), ...review];
    const summary = {
      pending: permits.filter(pendingStatus).length,
      pendingBlocking: permits.filter(blocking).length,
      approved: permits.filter((row) => row.status === 'APPROVED' || row.status === 'EXTEND').length,
      rejected: permits.filter((row) => row.status === 'REJECTED').length,
      expiring: permits.filter((row) => row.expiring).length,
      hardGate: permits.filter(blocking).length,
    };

    return { summary, items, total, customers: distinct(permits.map((row) => row.customer)), reviewers: distinct(permits.map((row) => row.reviewer)) };
  }

  permit(id: string) {
    const row = permits.find((item) => item.id === id);
    if (!row) throw new NotFoundException('Permit not found');
    const queue = permits.filter((item) => ['IN QUEUE', 'PENDING', 'HARD-GATE'].includes(item.status) && !item.overridden);
    const index = queue.findIndex((item) => item.id === id);
    const next = index >= 0 ? queue[index + 1] : undefined;
    return {
      ...row,
      queueIndex: index >= 0 ? index + 1 : 0,
      queueTotal: queue.length,
      nextId: next?.id ?? null,
      nextTechnician: next?.technician ?? null,
      canExtend: row.type === 'PTW',
    };
  }

  approvePermit(id: string, actor: string) {
    const row = permits.find((item) => item.id === id);
    if (!row) throw new NotFoundException('Permit not found');
    row.status = 'APPROVED';
    row.hardGate = false;
    row.reviewer = actor;
    row.reviewerMeta = stamp();
    row.history.unshift({ title: `APPROVED · ${row.version || 'V1'}`, meta: `${actor} · ${row.reviewerMeta}`, badge: 'APPROVED' });
    return this.permit(id);
  }

  rejectPermit(id: string, reason: string, actor: string) {
    if (!reason?.trim()) throw new BadRequestException('A reason is required');
    const row = permits.find((item) => item.id === id);
    if (!row) throw new NotFoundException('Permit not found');
    row.status = 'REJECTED';
    row.active = false;
    row.reviewer = actor;
    row.history.unshift({ title: 'REJECTED', meta: `${reason.trim()} · SENT TO ${row.technician}`, badge: 'REJECTED' });
    return this.permit(id);
  }

  returnPermit(id: string, reason: string) {
    const row = permits.find((item) => item.id === id);
    if (!row) throw new NotFoundException('Permit not found');
    row.version = row.version === 'V1' || !row.version ? 'V2' : 'V3';
    row.reviewerMeta = 'RETURNED';
    row.history.unshift({ title: `RETURNED FOR CORRECTION · ${row.version}`, meta: reason?.trim() || `SENT BACK TO ${row.technician}`, badge: 'RETURNED' });
    return this.permit(id);
  }

  extendPermit(id: string, expiry: string, reason: string) {
    const row = permits.find((item) => item.id === id);
    if (!row) throw new NotFoundException('Permit not found');
    if (row.type !== 'PTW') throw new BadRequestException('Only a permit to work can be extended');
    if (!expiry?.trim() || !reason?.trim()) throw new BadRequestException('A new expiry and a reason are required');
    row.expiry = expiry.trim();
    row.expiring = false;
    row.status = 'APPROVED';
    row.history.unshift({ title: 'PERMIT EXTENDED', meta: `${expiry.trim()} · ${reason.trim()} · SENT TO ${row.technician} AND THE SUPERVISOR`, badge: 'EXTENDED' });
    return this.permit(id);
  }

  overridePermit(id: string, reason: string, role: string, actor: string) {
    const row = permits.find((item) => item.id === id);
    if (!row) throw new NotFoundException('Permit not found');
    const allowed = ['ADMIN', 'SUPERVISOR', 'CEO'].includes(role);
    if (!allowed) {
      return { ...this.permit(id), denied: true as const };
    }
    if (!reason?.trim()) throw new BadRequestException('A reason is required');
    row.overridden = true;
    row.nonCompliant = true;
    row.overrideReason = reason.trim();
    row.hardGate = false;
    row.history.unshift(
      { title: `GATE OVERRIDDEN · ${row.technician} UNBLOCKED`, meta: `${actor} · ${stamp()} · REASON: ${reason.trim()}`, badge: 'OVERRIDE' },
      { title: 'NOTIFICATION SENT · SAFETY ADMIN + LEADERSHIP', meta: 'IMMEDIATE', badge: 'SENT' },
      { title: `WO ${row.wo} FLAGGED NON-COMPLIANT`, meta: 'ALSO WRITTEN TO THE WORK ORDER AUDIT LOG', badge: 'NON-COMPLIANT' },
    );
    return { ...this.permit(id), denied: false as const };
  }

  createPermit(type: 'JSA' | 'PTW' = 'JSA') {
    const numbers = permits.map((row) => Number(row.id.replace(/\D/g, ''))).filter((value) => Number.isFinite(value));
    const id = `${type}-${Math.max(6600, ...numbers) + 1}`;
    const sample = permits[0];
    if (!sample) throw new NotFoundException('Permit seed is empty');
    permits.unshift({
      ...sample,
      id,
      type,
      status: 'IN QUEUE',
      hardGate: true,
      active: true,
      expiring: false,
      expiry: '',
      overridden: false,
      nonCompliant: false,
      overrideReason: '',
      version: '',
      reviewer: 'UNASSIGNED',
      reviewerMeta: 'IN QUEUE',
      submittedBy: 'A. COOK',
      technician: 'A. COOK',
      job: type === 'PTW' ? 'NEW PERMIT · AWAITING REVIEW' : 'NEW JSA · AWAITING REVIEW',
      fields: [{ label: type === 'PTW' ? 'PERMIT TYPE AND WORK' : 'JOB DESCRIPTION', value: type === 'PTW' ? 'NEW PERMIT · AWAITING REVIEW' : 'NEW JSA · AWAITING REVIEW' }],
      sections: [{ title: type === 'PTW' ? 'PERMIT CONDITIONS' : 'LIFE SAVING RULES', items: [{ title: 'WORK AUTHORIZATION', note: 'NOT REVIEWED YET', status: 'PENDING' }] }],
      history: [{ title: 'CREATED FOR REVIEW', meta: stamp(), badge: '' }],
      signoffs: [{ name: 'A. COOK', role: 'TECHNICIAN', meta: 'NOT SIGNED YET', status: 'PENDING' }],
    });
    return this.permit(id);
  }

  runReport(id: string) {
    const catalogue = this.reports();
    for (const group of catalogue.groups) {
      const row = group.rows.find((item) => item.id === id);
      if (row) {
        row.lastRun = dayLabel(today());
        row.status = 'DELIVERED';
      }
    }
    return catalogue;
  }
}
