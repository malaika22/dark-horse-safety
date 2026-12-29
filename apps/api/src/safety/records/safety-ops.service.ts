import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  CorrectiveAction,
  type AckRow,
  type AuditRecord,
  type RootCause,
  type SafetyDashboard,
  type ToolboxTalk,
} from './safety-ops.data';
import { permitDay, permitExpiresAt, permitWindow, yardStamp, type PermitRecord } from './permits.data';
import type { IncidentRecord } from './safety-records.data';
import { CLIENT_INCIDENT } from './safety-records.service';
import { handoffPermits } from './handoff-safety.loader';
import { full, registerArray, registerMap, whole } from './safety-store';
import { ADMIN_ONLY, addDays, dayLabel, isoDate, nextId, required, stamp, stampWithYear, today } from './safety-input';

let actions: CorrectiveAction[] = [];
let permits = handoffPermits();
let audits: AuditRecord[] = [];
let talks: ToolboxTalk[] = [];

export function applyLiveSafetyOps(next: {
  permits?: PermitRecord[];
  audits?: AuditRecord[];
  actions?: CorrectiveAction[];
  talks?: ToolboxTalk[];
}) {
  if (next.permits?.length) permits = next.permits;
  if (next.audits?.length) audits = next.audits;
  if (next.actions) actions = next.actions;
  if (next.talks) talks = next.talks;
}

let acks: AckRow[] = [];
const roots: Record<string, RootCause> = {};
// Older notes were saved as plain text, without who or when.
const notes: Record<string, Array<string | { text: string; meta: string }>> = {};

registerArray('corrective-action', () => actions, (rows) => (actions = rows));
registerArray('permit', () => permits, (rows) => (permits = rows));
registerArray('audit', () => audits, (rows) => (audits = rows));
registerArray('toolbox-talk', () => talks, (rows) => (talks = rows));
registerArray('policy-ack', () => acks, (rows) => (acks = rows), (row) => `${row.policy ?? ''}|${row.name}`);
registerMap('incident-root-cause', () => roots);
registerMap('incident-note', () => notes);

/** Sorted unique values for a filter's options, without blanks or the '—' placeholder. */
function distinct(values: string[]) {
  return [...new Set(values.filter((value) => value && value !== '—'))].sort();
}

/** Client rosters are history: refused with their reason. */
function editableTalk(row: ToolboxTalk) {
  if (row.readOnlyReason) throw new ConflictException(row.readOnlyReason);
  return row;
}

function text(value: string | null | undefined) {
  return (value ?? '').toLowerCase();
}

/** The signed-in user making a change: the user id (for second-person checks) and the name the screens show. */
export type Actor = { id: string; name: string };

/** Records from the client's zips can't be changed through the API; whether they may be later is a client question. */
function notClient(row: { client?: boolean }, what: string) {
  if (row.client) throw new ConflictException(`${what} comes from the client's records and is read-only.`);
}

/** Injury/medical text is for admins only; everyone else reads ADMIN_ONLY there. */
function shownTo(admin: boolean, row: CorrectiveAction): CorrectiveAction {
  return row.restricted && !admin ? { ...row, description: ADMIN_ONLY, summary: ADMIN_ONLY } : row;
}

/** -1 for direction=desc, else 1. */
const sign = (direction?: string) => (direction === 'desc' ? -1 : 1);

const PERMIT_PENDING = ['IN QUEUE', 'PENDING'];
export const CLIENT_PERMIT = "This is the client's GoCanvas record, so it is read-only here. Whether client history may be edited is a client question.";

/**
 * The permits with the app's own forms as they are now (safety-live.sync appPermits): who approved or returned one is
 * saved with the form (forms/form-review), not here. Only what this page adds to a form, an extension or an override, is kept.
 */
export function withForms(forms: PermitRecord[], rows = permits) {
  const live = new Map(forms.map((form) => [form.id, form]));
  const known = new Set(rows.map((row) => row.id));
  return [
    ...forms.filter((form) => !known.has(form.id)),
    ...rows.map((row) => {
      const form = live.get(row.id);
      if (!form) return row;
      const { expiry, expiresAt, expiring, hardGate, overridden, nonCompliant, overrideReason, history } = full(row);
      // An approval made here before the form kept its own is now with the form.
      const own = history.filter((line) => !form.history.some((other) => other.title === line.title && (other.meta === line.meta || line.badge === 'APPROVED')));
      return { ...form, expiry, expiresAt, expiring, hardGate, overridden, nonCompliant, overrideReason, history: [...own, ...form.history] };
    }),
  ];
}

/**
 * The stored permit, made whole for an edit (its detail is packed while it is only listed). Client records and a
 * permit in the wrong state are refused (409) before anything changes.
 */
function editablePermit(id: string, from: string[], action: string, forms: PermitRecord[] = []) {
  const at = permits.findIndex((item) => item.id === id);
  const form = forms.some((item) => item.id === id) ? withForms(forms).find((item) => item.id === id) : undefined;
  const row = form ?? permits[at];
  if (!row) throw new NotFoundException('Permit not found');
  if (row.source === 'handoff') throw new ConflictException(CLIENT_PERMIT);
  if (!from.includes(row.status)) throw new ConflictException(`A ${row.status.toLowerCase()} permit can't be ${action}.`);
  // A form changed here is stored with the change; its review is still read from the form.
  if (form) permits = at < 0 ? [form, ...permits] : permits.map((item, i) => (i === at ? form : item));
  return whole(row);
}

/** Forms from the app are approved and returned with the form itself, so the technician and the job hear of it. */
function notForm(id: string, forms: PermitRecord[]) {
  if (forms.some((form) => form.id === id)) throw new ConflictException('Approve or return this one on the form itself.');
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
  /** `figures`: worked out for this request (liveDashboard); overdue days move with the calendar, so they are too. */
  dashboard(figures: SafetyDashboard) {
    const now = today();
    const open = actions.filter((row) => row.open);
    return {
      ...figures,
      actions: open.map((row) => {
        const overdueDays = row.dueOn && row.dueOn < now ? Math.round((Date.parse(now) - Date.parse(row.dueOn)) / 86_400_000) : 0;
        return {
          id: row.id,
          description: row.description,
          source: row.source,
          owner: row.owner,
          due: row.due,
          overdue: overdueDays ? `${overdueDays}D` : '—',
          status: row.status,
        };
      }),
    };
  }

  /** `admin`: gets the injury/medical text. */
  actions(query: Record<string, string | undefined>, admin = false) {
    const q = text(query.q);
    const sort = query.sort ?? 'overdue';
    // Overdue and due-this-week move with the calendar, so work them out on every read.
    const now = today();
    for (const row of actions) {
      row.overdueDays = row.open && row.dueOn && row.dueOn < now ? Math.round((Date.parse(now) - Date.parse(row.dueOn)) / 86_400_000) : 0;
      row.dueThisWeek = row.open && Boolean(row.dueOn) && row.dueOn >= now && row.dueOn <= addDays(now, 7);
    }
    // Views: open (default) · recorded (written on an incident form, never verified) · closed (verified) · all.
    const view = query.view || 'open';
    let items = actions.filter((row) => {
      if (view === 'open' && !row.open) return false;
      if (view === 'recorded' && row.status !== 'RECORDED') return false;
      if (view === 'closed' && row.status !== 'CLOSED') return false;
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
      // Text the reader may not see isn't searched either, or a search would give it away.
      return [row.id, row.restricted && !admin ? '' : row.description, row.owner, row.source, row.sourceRef].some((part) => text(part).includes(q));
    });
    const by = (a: CorrectiveAction, b: CorrectiveAction) => {
      if (sort === 'due') return a.dueOn.localeCompare(b.dueOn);
      if (sort === 'assigned') return a.assignedOn.localeCompare(b.assignedOn);
      if (sort === 'owner') return a.owner.localeCompare(b.owner);
      if (sort === 'source') return a.source.localeCompare(b.source);
      return b.overdueDays - a.overdueDays || a.dueOn.localeCompare(b.dueOn);
    };
    const dir = sign(query.direction);
    items = [...items].sort((a, b) => dir * (by(a, b) || a.id.localeCompare(b.id)));
    const open = actions.filter((row) => row.open);
    const week = open.filter((row) => row.dueThisWeek);
    const overdue = open.filter((row) => row.overdueDays > 0);
    return {
      summary: {
        open: open.length,
        pending: open.filter((row) => row.status === 'PENDING CLOSURE').length,
        week: week.length,
        weekMeta: [...new Set(week.map((row) => row.dueOn))].join(' · ') || '—',
        overdue: overdue.length,
        overdueMeta: overdue[0]?.id ?? '—',
        recorded: actions.filter((row) => row.status === 'RECORDED').length,
        closed: actions.filter((row) => row.status === 'CLOSED').length,
        all: actions.length,
        bbs: open.filter((row) => row.source === 'BBS').length,
      },
      items: items.map((row) => shownTo(admin, row)),
      total: items.length,
      owners: distinct(actions.map((row) => row.owner)),
    };
  }

  /** The stored action (for edits); `action()` is what a screen gets. */
  private stored(id: string) {
    const row = actions.find((item) => item.id === id);
    if (!row) throw new NotFoundException('Corrective action not found');
    return row;
  }

  action(id: string, admin = false) {
    return shownTo(admin, this.stored(id));
  }

  /** An open action of the app's own (not the client's), for a change. */
  private changeable(id: string) {
    const row = this.stored(id);
    notClient(row, row.id);
    if (!row.open) throw new ConflictException(`${row.id} is ${row.status.toLowerCase()}.`);
    return row;
  }

  verify(id: string, actor: Actor, note?: string) {
    const row = this.changeable(id);
    if (row.status !== 'PENDING CLOSURE') throw new ConflictException(`${row.id} hasn't been marked complete, so there is nothing to verify.`);
    // A second person, compared by user id (never by a typed or picked name).
    if (actor.id === row.completedById) throw new ConflictException(`You marked ${row.id} complete; a second person must verify it.`);
    if (actor.id === row.ownerId) throw new ConflictException(`You own ${row.id}; a second person must verify it.`);
    const at = new Date().toISOString();
    Object.assign(row, { open: false, status: 'CLOSED', verification: 'VERIFIED', verifiedBy: actor.name, verifiedAt: at });
    row.history.push({ text: 'CLOSURE VERIFIED', meta: note?.trim() ?? '', by: actor.name, at });
    return row;
  }

  extend(id: string, actor: Actor, reason?: string) {
    const row = this.changeable(id);
    const why = required(reason, 'A reason', 500);
    // A week past the later of the old due date and today, so never back-dated.
    const from = row.dueOn > today() ? row.dueOn : today();
    row.dueOn = addDays(from, 7);
    row.due = dayLabel(row.dueOn);
    row.overdueDays = 0;
    row.history.push({ text: `DUE DATE EXTENDED TO ${row.dueOn}`, meta: why, by: actor.name, at: new Date().toISOString() });
    return row;
  }

  reassign(id: string, owner: Actor, actor: Actor) {
    const row = this.changeable(id);
    if (row.ownerId === owner.id) throw new ConflictException(`${row.id} is already assigned to ${owner.name}.`);
    row.owner = owner.name;
    row.ownerId = owner.id;
    row.history.push({ text: `REASSIGNED TO ${owner.name}`, meta: '', by: actor.name, at: new Date().toISOString() });
    return row;
  }

  /** `actor` is the signed-in user; `owner` is free text only on the incident routes, else an app user (`ownerId`). */
  createAction(body: { description?: string; owner?: string; ownerId?: string; source?: string; sourceRef?: string; due?: string }, actor?: Actor) {
    const id = nextId('CA-', actions.map((item) => item.id), 2100);
    const dueOn = body.due ? isoDate(body.due) : '';
    if (dueOn && dueOn < today()) throw new BadRequestException("The due date can't be in the past.");
    const description = required(body.description, 'Description', 500).toUpperCase();
    const row: CorrectiveAction = {
      id,
      source: (body.source?.trim() || 'INTERNAL').toUpperCase(),
      sourceRef: body.sourceRef?.trim() || '—',
      description,
      owner: (body.owner?.trim() || '—').toUpperCase(),
      ...(body.ownerId ? { ownerId: body.ownerId } : {}),
      assignedOn: today(),
      due: dueOn ? dayLabel(dueOn) : '—',
      dueOn,
      overdueDays: 0,
      dueThisWeek: Boolean(dueOn) && dueOn <= addDays(today(), 7),
      verification: '—',
      status: 'OPEN',
      open: true,
      summary: description,
      equipment: '—',
      evidence: [],
      note: '',
      history: [{ text: body.sourceRef?.trim() ? `CREATED FROM ${body.sourceRef.trim()}` : 'CREATED', meta: '', by: actor?.name ?? '—', at: new Date().toISOString() }],
    };
    actions.unshift(row);
    return row;
  }

  audits(query: Record<string, string | undefined>) {
    const q = text(query.q);
    const sort = query.sort ?? 'date';
    // Yard days, YYYY-MM-DD.
    const from = query.from ? isoDate(query.from) : '';
    const to = query.to ? isoDate(query.to) : '';
    let items = audits.filter((row) => {
      if (query.chip === 'open' && row.open < 1) return false;
      if (from && row.dateOn < from) return false;
      if (to && row.dateOn > to) return false;
      if (query.chip && ['CUSTOMER', 'REGULATORY', 'INTERNAL'].includes(query.chip) && row.type !== query.chip) return false;
      if (query.type && query.type !== 'ALL' && row.type !== query.type) return false;
      if (query.status && query.status !== 'ALL' && row.status !== query.status) return false;
      if (query.auditor && query.auditor !== 'ALL' && row.auditor !== query.auditor) return false;
      if (!q) return true;
      return [row.id, row.name, row.auditor, row.scope, row.type].some((part) => text(part).includes(q));
    });
    const by = (a: AuditRecord, b: AuditRecord) => {
      if (sort === 'type') return a.type.localeCompare(b.type);
      if (sort === 'findings') return a.open - b.open;
      return a.dateOn.localeCompare(b.dateOn);
    };
    const dir = sign(query.direction);
    items = [...items].sort((a, b) => dir * (by(a, b) || a.id.localeCompare(b.id)));
    const typeCount = (type: string) => audits.filter((row) => row.type === type).length;
    const summary = {
      openFindings: audits.reduce((sum, row) => sum + row.open, 0),
      closed: audits.filter((row) => row.status === 'CLOSED').length,
      audits: audits.length,
      linked: audits.reduce((sum, row) => sum + row.items.filter((item) => item.action).length, 0),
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

  private storedAudit(id: string) {
    const row = audits.find((item) => item.id === id);
    if (!row) throw new NotFoundException('Audit not found');
    return row;
  }

  /** One audit with its detail (comments, form fields, signers, equipment checks). */
  audit(id: string) {
    return full(this.storedAudit(id));
  }

  /** An open audit of the app's own, for a change. */
  private changeableAudit(id: string) {
    const row = this.storedAudit(id);
    notClient(row, `Audit ${row.id}`);
    if (row.status === 'CLOSED') throw new ConflictException(`Audit ${row.id} is closed.`);
    return row;
  }

  private openFinding(row: AuditRecord, findingId: string) {
    const finding = row.items.find((item) => item.id === findingId);
    if (!finding) throw new NotFoundException('Finding not found');
    if (finding.status !== 'OPEN') throw new ConflictException(`${finding.id} is ${finding.status.toLowerCase()}.`);
    return finding;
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
      if (/^\d{4}$/.test(query.range ?? '') && !row.dateOn.startsWith(query.range!)) return false;
      if (query.sign === 'SCHEDULED' && row.status !== 'SCHEDULED') return false;
      if (query.sign && query.sign === 'MISSING' && !row.missing) return false;
      if (query.sign === 'ABSENT' && row.absences < 1) return false;
      if (query.sign === 'COMPLETE' && row.status !== 'COMPLETE') return false;
      if (!q) return true;
      return [row.id, row.rosterNumber, row.topic, row.location, row.facilitator].some((part) => text(part).includes(q));
    });
    // Rate only where an expected count was recorded (the client rosters have none).
    const rate = (row: ToolboxTalk) => (row.expected ? row.attendance.length / row.expected : -1);
    const field = sort === 'oldest' || sort === 'newest' ? 'date' : sort;
    const dir = query.dir === 'asc' || query.dir === 'desc' ? query.dir : sort === 'oldest' || sort === 'topic' ? 'asc' : 'desc';
    items = [...items].sort((a, b) => {
      const by = field === 'attendance' ? rate(a) - rate(b) : field === 'topic' ? a.topic.localeCompare(b.topic) : a.dateOn.localeCompare(b.dateOn);
      return (dir === 'asc' ? 1 : -1) * (by || a.id.localeCompare(b.id));
    });
    const withExpected = talks.filter((row) => row.expected > 0);
    const signed = withExpected.reduce((sum, row) => sum + row.attendance.length, 0);
    const expected = withExpected.reduce((sum, row) => sum + row.expected, 0);
    const missing = talks.filter((row) => row.missing);
    return {
      summary: { meetings: talks.length, missingMeta: missing[0] ? `${missing[0].facilitator} · ${missing[0].date}` : '—', month: talks.filter((row) => row.dateOn.startsWith(today().slice(0, 7))).length, rate: expected ? Math.round((signed / expected) * 100) : null, signed, expected, attendees: talks.reduce((sum, row) => sum + row.attendance.length, 0), topics: new Set(talks.map((row) => row.topic)).size, missing: talks.filter((row) => row.missing).length, absences: talks.filter((row) => row.absences > 0).length, operator: talks.filter((row) => row.requiredByOperator).length, packet: talks.filter((row) => row.inPacket).length },
      items,
      years: distinct(talks.map((row) => row.dateOn.slice(0, 4))).sort().reverse(),
      topics: distinct(talks.map((row) => row.topic)),
      facilitators: distinct(talks.map((row) => row.facilitator)),
      locations: distinct(talks.map((row) => row.location)),
    };
  }

  /** The signed-in user is the auditor and the audit is dated today (no back-dating). */
  createAudit(body: { name?: string; type?: string; scope?: string }, actor: Actor) {
    const name = required(body.name, 'Audit name');
    const at = new Date().toISOString();
    const row: AuditRecord = {
      id: nextId('AUD-', audits.map((item) => item.id), 1000),
      name: name.toUpperCase(),
      type: (body.type?.trim() || 'INTERNAL').toUpperCase(),
      auditor: actor.name,
      dateOn: today(),
      scope: (body.scope?.trim() || '—').toUpperCase(),
      findings: 0,
      questions: 0,
      open: 0,
      status: 'OPEN',
      formStatus: '',
      items: [],
      history: [{ text: 'AUDIT CREATED', by: actor.name, at }],
    };
    audits.unshift(row);
    return row;
  }

  createTalk(body: { topic?: string; date?: string; location?: string; facilitator?: string; expected?: number }, actor: string) {
    const topic = required(body.topic, 'Topic');
    const date = isoDate(body.date);
    if (date < today()) throw new ConflictException('A meeting cannot be back-dated; pick today or a later day.');
    const expected = Math.max(0, Math.min(500, Math.floor(Number(body.expected) || 0)));
    const row: ToolboxTalk = {
      id: nextId(`TT-${date.slice(0, 4)}-`, talks.map((item) => item.id), 0, 4),
      date: `${dayLabel(date)}, ${date.slice(0, 4)}`,
      dateOn: date,
      history: [{ text: 'MEETING CREATED', meta: `${actor} · ${stamp()}` }],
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

  addAttendee(id: string, name: string | undefined, actor: string) {
    const row = editableTalk(this.talk(id));
    const person = required(name, 'Attendee name', 100).toUpperCase();
    if (row.status === 'COMPLETE') throw new ConflictException('This meeting is complete; attendees can no longer be added.');
    if (row.attendance.some((item) => item.name === person)) throw new ConflictException(`${person} is already on this meeting.`);
    // Added by hand: no signature, time or GPS was captured.
    row.attendance.push({ name: person, signed: false, time: '—', gps: '—', method: `ADDED BY ${actor}`, role: 'ATTENDEE' });
    row.history = [{ text: `ATTENDEE ADDED · ${person}`, meta: `${actor} · ${stamp()}` }, ...(row.history ?? [])];
    return row;
  }

  completeTalk(id: string, actor: string) {
    const row = editableTalk(this.talk(id));
    if (row.status === 'COMPLETE') throw new ConflictException('This meeting is already complete.');
    if (!row.attendance.length) throw new ConflictException('Add at least one attendee before completing the meeting.');
    row.status = 'COMPLETE';
    row.absences = Math.max(0, row.expected - row.attendance.length);
    row.missing = row.absences > 0;
    row.history = [{ text: `MEETING COMPLETED · ${row.attendance.length} ATTENDEES${row.expected ? ` OF ${row.expected} EXPECTED` : ''}`, meta: `${actor} · ${stamp()}` }, ...(row.history ?? [])];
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
    const desc = query.direction === 'desc';
    items = [...items].sort((a, b) => {
      const order =
        sort === 'employee' ? a.name.localeCompare(b.name)
        : sort === 'sent' ? a.sent.localeCompare(b.sent)
        : sort === 'acked' ? a.acknowledged.localeCompare(b.acknowledged)
        : b.outstandingDays - a.outstandingDays;
      return (desc ? -order : order) || a.name.localeCompare(b.name);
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

  /** No email, SMS or push service is connected, so the app can't send a reminder; it says so instead of claiming one. */
  remind(policyCode: string): never {
    throw new ConflictException(`No reminder service is connected, so nothing can be sent for ${policyCode} from the app. Remind employees directly.`);
  }

  /** The saved analysis, else the root cause written on the client's form; the investigator is the incident's. */
  rootCause(incident: Pick<IncidentRecord, 'id' | 'investigator' | 'rootCause' | 'source'>): RootCause {
    const saved = roots[incident.id];
    const fromForm = incident.rootCause && incident.rootCause !== '—' ? incident.rootCause : '';
    return {
      ...(saved ?? blankRootCause(incident.id)),
      investigator: incident.investigator && incident.investigator !== '—' ? incident.investigator : 'NOT RECORDED',
      statement: saved ? saved.statement : fromForm,
      source: saved ? '' : fromForm ? 'FROM THE CLIENT FORM' : '',
      readOnly: incident.source === 'handoff' ? CLIENT_INCIDENT : null,
    };
  }

  /** Call after the incident is checked editable (app incidents only). */
  saveRoot(
    incident: Pick<IncidentRecord, 'id' | 'investigator' | 'rootCause' | 'source'>,
    body: { statement?: string; whys?: Array<{ q: string; a: string }>; complete?: boolean },
    actor: string,
  ) {
    const current = roots[incident.id];
    if (current?.complete) throw new ConflictException('This analysis is already completed.');
    const statement = body.complete ? required(body.statement, 'Root cause statement', 2000) : String(body.statement ?? current?.statement ?? '').trim().slice(0, 2000);
    const whys = Array.isArray(body.whys)
      ? body.whys.slice(0, 5).map((why, index) => ({ q: `WHY ${index + 1}`, a: String(why?.a ?? '').trim().slice(0, 500) }))
      : (current?.whys ?? blankRootCause(incident.id).whys);
    roots[incident.id] = {
      ...blankRootCause(incident.id),
      whys,
      statement,
      complete: Boolean(body.complete),
      meta: `${body.complete ? 'COMPLETED' : 'SAVED'} BY ${actor} · ${stampWithYear()}`,
    };
    return this.rootCause(incident);
  }

  addNote(incidentId: string, note: unknown, actor: string) {
    const list = notes[incidentId] ?? [];
    list.unshift({ text: required(note, 'Note', 2000), meta: `${actor} · ${stampWithYear()}` });
    notes[incidentId] = list;
    return { incidentId, notes: this.notesFor(incidentId) };
  }

  notesFor(incidentId: string) {
    return (notes[incidentId] ?? []).map((item) => (typeof item === 'string' ? { text: item, meta: 'NOT RECORDED' } : item));
  }

  reject(id: string, actor: Actor, reason?: string) {
    const row = this.changeable(id);
    if (row.status !== 'PENDING CLOSURE') throw new ConflictException(`${row.id} hasn't been marked complete, so there is nothing to reject.`);
    const why = required(reason, 'A reason', 500);
    row.status = 'OPEN';
    row.verification = 'REJECTED';
    row.history.push({ text: 'VERIFICATION REJECTED', meta: why, by: actor.name, at: new Date().toISOString() });
    return row;
  }

  /** The completion note is the evidence; a second person verifies it. */
  complete(id: string, actor: Actor, note?: string) {
    const row = this.changeable(id);
    if (row.status === 'PENDING CLOSURE') throw new ConflictException(`${row.id} is already marked complete.`);
    const evidence = required(note, 'A completion note', 1000);
    const at = new Date().toISOString();
    Object.assign(row, { status: 'PENDING CLOSURE', verification: 'PENDING', completedById: actor.id, completedBy: actor.name, completedAt: at });
    row.evidence.push({ name: evidence, meta: '', by: actor.name, at });
    row.history.push({ text: 'MARKED COMPLETE', meta: 'AWAITING VERIFICATION', by: actor.name, at });
    return row;
  }

  addFinding(id: string, actor: Actor, description?: string) {
    const row = this.changeableAudit(id);
    const findingText = required(description, 'The finding', 500).toUpperCase();
    const at = new Date().toISOString();
    row.items.push({ id: `F-${row.items.length + 1}`, text: findingText, answer: '', status: 'OPEN', addedBy: actor.name, addedAt: at });
    row.findings += 1;
    row.open += 1;
    (row.history ??= []).push({ text: `FINDING F-${row.items.length} ADDED`, by: actor.name, at });
    return this.audit(id);
  }

  /** Needs evidence first, as the screen says. */
  closeFinding(id: string, findingId: string, actor: Actor) {
    const row = this.changeableAudit(id);
    const finding = this.openFinding(row, findingId);
    if (!finding.evidence?.length) throw new ConflictException(`Add evidence to ${finding.id} before closing it.`);
    const at = new Date().toISOString();
    Object.assign(finding, { status: 'CLOSED', closedBy: actor.name, closedAt: at });
    row.open = Math.max(0, row.open - 1);
    (row.history ??= []).push({ text: `FINDING ${finding.id} CLOSED`, by: actor.name, at });
    return this.audit(id);
  }

  /** Evidence is a written note with who added it and when. */
  addEvidence(id: string, findingId: string, actor: Actor, note?: string) {
    const row = this.changeableAudit(id);
    const finding = this.openFinding(row, findingId);
    const at = new Date().toISOString();
    (finding.evidence ??= []).push({ note: required(note, 'An evidence note', 1000), by: actor.name, at });
    (row.history ??= []).push({ text: `EVIDENCE ADDED TO ${finding.id}`, by: actor.name, at });
    return this.audit(id);
  }

  closeAudit(id: string, actor: Actor) {
    const row = this.changeableAudit(id);
    if (row.open > 0) throw new ConflictException(`Close the ${row.open} open finding${row.open === 1 ? '' : 's'} first.`);
    const at = new Date().toISOString();
    row.status = 'CLOSED';
    (row.history ??= []).push({ text: 'AUDIT CLOSED', by: actor.name, at });
    return this.audit(id);
  }

  permitsList(query: Record<string, string | undefined>, forms: PermitRecord[] = []) {
    const permits = withForms(forms);
    const now = Date.now();
    const q = text(query.q).trim();
    const chip = query.chip ?? '';
    const timing = (row: PermitRecord) => permitWindow(row, now);
    const pending = (row: PermitRecord) => PERMIT_PENDING.includes(row.status);
    let items = permits.filter((row) => {
      if (chip === 'pending') return pending(row);
      if (chip === 'not-completed') return row.status === 'NOT COMPLETED';
      if (chip === 'active') return timing(row).active;
      if (chip === 'expiring') return timing(row).expiring;
      if (chip === 'rejected') return row.status === 'REJECTED';
      return true;
    });
    if (query.type) items = items.filter((row) => row.type === query.type);
    if (query.status) items = items.filter((row) => row.status === query.status);
    if (query.customer) items = items.filter((row) => row.customer === query.customer);
    if (query.reviewer) items = items.filter((row) => row.reviewer === query.reviewer);
    if (q) {
      items = items.filter((row) =>
        text([row.id, row.wo, row.customer, row.submittedBy, row.technician, row.location, row.reviewer, row.job, row.type].join(' ')).includes(q),
      );
    }
    // A real field per sort (the yard day for "date"), then the id so equal rows keep one order.
    const keys: Record<string, (row: PermitRecord) => string> = {
      date: (row) => row.dateOn,
      customer: (row) => row.customer.toUpperCase(),
      status: (row) => row.status,
      type: (row) => row.type,
      id: (row) => row.id,
    };
    const key = keys[query.sort ?? ''] ?? keys.date;
    const dir = sign(query.direction ?? query.dir ?? (query.sort && query.sort !== 'date' ? 'asc' : 'desc'));
    items = [...items].sort((a, b) => dir * (key(a).localeCompare(key(b)) || a.id.localeCompare(b.id)));
    const total = items.length;
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 25));
    const page = Math.max(1, Number(query.page) || 1);
    const rows = items.slice((page - 1) * pageSize, page * pageSize).map((row) => ({ ...row, ...timing(row) }));
    const count = (test: (row: PermitRecord) => boolean) => permits.filter(test).length;
    const summary = {
      pending: count(pending),
      notCompleted: count((row) => row.status === 'NOT COMPLETED'),
      completed: count((row) => row.status === 'COMPLETED'),
      notApplicable: count((row) => row.status === 'NOT APPLICABLE'),
      submitted: count((row) => row.status === 'SUBMITTED'),
      approved: count((row) => row.status === 'APPROVED' || row.status === 'EXTEND'),
      rejected: count((row) => row.status === 'REJECTED'),
      active: count((row) => timing(row).active),
      expiring: count((row) => timing(row).expiring),
      jsa: count((row) => row.type === 'JSA'),
      ptw: count((row) => row.type === 'PTW'),
    };
    return {
      summary,
      items: rows,
      total,
      page,
      pageSize,
      customers: distinct(permits.map((row) => row.customer)),
      reviewers: distinct(permits.map((row) => row.reviewer)),
      statuses: distinct(permits.map((row) => row.status)),
    };
  }

  permit(id: string, forms: PermitRecord[] = []) {
    const permits = withForms(forms);
    const row = permits.find((item) => item.id === id);
    if (!row) throw new NotFoundException('Permit not found');
    // Oldest first, the order the queue is worked in.
    const queue = permits
      .filter((item) => PERMIT_PENDING.includes(item.status) && !item.overridden)
      .sort((a, b) => a.dateOn.localeCompare(b.dateOn) || a.id.localeCompare(b.id));
    const index = queue.findIndex((item) => item.id === id);
    const next = index >= 0 ? queue[index + 1] : undefined;
    const readOnly = row.source === 'handoff' ? CLIENT_PERMIT : '';
    return {
      ...full(row),
      ...permitWindow(row),
      queueIndex: index >= 0 ? index + 1 : 0,
      queueTotal: queue.length,
      nextId: next?.id ?? null,
      nextTechnician: next?.technician ?? null,
      nextFormId: next?.submissionId ?? null,
      readOnly,
      canReview: !readOnly && PERMIT_PENDING.includes(row.status),
      canExtend: !readOnly && row.type === 'PTW' && ['APPROVED', 'EXTEND'].includes(row.status),
      canOverride: !readOnly && row.hardGate && !row.overridden,
    };
  }

  approvePermit(id: string, actor: string, forms: PermitRecord[] = []) {
    notForm(id, forms);
    const row = editablePermit(id, PERMIT_PENDING, 'approved');
    row.status = 'APPROVED';
    row.hardGate = false;
    row.reviewer = actor;
    row.reviewerMeta = stamp();
    row.history.unshift({ title: `APPROVED · ${row.version || 'V1'}`, meta: `${actor} · ${row.reviewerMeta}`, badge: 'APPROVED' });
    return this.permit(id);
  }

  rejectPermit(id: string, reason: string, actor: string, forms: PermitRecord[] = []) {
    notForm(id, forms);
    const why = required(reason, 'A reason', 1000);
    const row = editablePermit(id, PERMIT_PENDING, 'rejected');
    row.status = 'REJECTED';
    row.reviewer = actor;
    row.reviewerMeta = stamp();
    row.history.unshift({ title: 'REJECTED', meta: `${actor} · ${row.reviewerMeta} · REASON: ${why}`, badge: 'REJECTED' });
    return this.permit(id);
  }

  returnPermit(id: string, reason: string, actor: string, forms: PermitRecord[] = []) {
    notForm(id, forms);
    const why = required(reason, 'What needs correcting', 1000);
    const row = editablePermit(id, PERMIT_PENDING, 'returned');
    // Each return is a new version; no version on file counts as V1.
    row.version = `V${(Number(/^V(\d+)$/i.exec(row.version ?? '')?.[1]) || 1) + 1}`;
    row.reviewerMeta = 'RETURNED';
    row.history.unshift({ title: `RETURNED FOR CORRECTION · ${row.version}`, meta: `${actor} · ${stamp()} · ${why}`, badge: 'RETURNED' });
    return this.permit(id);
  }

  /** `expiry` is a yard date-time, "YYYY-MM-DDTHH:mm"; it must be later than now and than the current expiry. */
  extendPermit(id: string, expiry: string, reason: string, actor: string, forms: PermitRecord[] = []) {
    if (withForms(forms).find((item) => item.id === id)?.type === 'JSA') throw new BadRequestException('Only a permit to work can be extended');
    const why = required(reason, 'A reason', 1000);
    const m = String(expiry ?? '').trim().match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/);
    const at = m ? permitExpiresAt(m[1], '', m[2]) : '';
    if (!at) throw new BadRequestException('The new expiry must be a date and time (YYYY-MM-DDTHH:mm, yard time).');
    const row = editablePermit(id, ['APPROVED', 'EXTEND'], 'extended', forms);
    if (Date.parse(at) <= Math.max(Date.now(), row.expiresAt ? Date.parse(row.expiresAt) : 0)) {
      throw new ConflictException('The new expiry must be later than now and than the current expiry.');
    }
    row.expiresAt = at;
    row.expiry = yardStamp(at);
    row.history.unshift({ title: 'PERMIT EXTENDED', meta: `${actor} · ${stamp()} · UNTIL ${row.expiry} · ${why}`, badge: 'EXTENDED' });
    return this.permit(id, forms);
  }

  overridePermit(id: string, reason: string, role: string, actor: string, forms: PermitRecord[] = []) {
    const shown = this.permit(id, forms);
    if (!['ADMIN', 'SUPERVISOR'].includes(role)) {
      return { ...shown, denied: true as const };
    }
    const why = required(reason, 'A reason', 1000);
    const row = editablePermit(id, PERMIT_PENDING, 'overridden', forms);
    if (!row.hardGate || row.overridden) throw new ConflictException('This permit has no hard gate to override.');
    row.overridden = true;
    row.nonCompliant = true;
    row.overrideReason = why;
    row.hardGate = false;
    row.history.unshift(
      { title: 'GATE OVERRIDDEN', meta: `${actor} · ${stamp()} · REASON: ${why}`, badge: 'OVERRIDE' },
      { title: 'MARKED NON-COMPLIANT', meta: 'ON THIS PERMIT ONLY', badge: 'NON-COMPLIANT' },
    );
    return { ...this.permit(id, forms), denied: false as const };
  }

  /** A new review record holds only who created it and when (yard day); its number is the next JSA-APP- / PTW-APP- one. */
  createPermit(type: 'JSA' | 'PTW' = 'JSA', actor = '—') {
    const id = nextId(`${type}-APP-`, permits.map((row) => row.id), 0, 4);
    const day = today();
    const when = stamp();
    permits.unshift({
      id,
      type,
      wo: '—',
      customer: '—',
      location: '—',
      job: type === 'PTW' ? 'NEW PERMIT · NOTHING SUBMITTED YET' : 'NEW JSA · NOTHING SUBMITTED YET',
      submittedBy: actor,
      submittedMeta: '',
      reviewer: '—',
      reviewerMeta: 'IN QUEUE',
      date: permitDay(day),
      dateOn: day,
      hazards: 0,
      version: '',
      status: 'IN QUEUE',
      hardGate: false,
      expiring: false,
      expiry: '',
      expiresAt: '',
      active: false,
      technician: actor,
      truck: '',
      submittedWhen: when,
      overridden: false,
      nonCompliant: false,
      overrideReason: '',
      fields: [],
      sections: [],
      signoffs: [],
      history: [{ title: 'CREATED FOR REVIEW', meta: `${actor} · ${when}`, badge: '' }],
      priorOverrides: [],
      photos: [],
      source: 'app',
    });
    return this.permit(id);
  }
}
