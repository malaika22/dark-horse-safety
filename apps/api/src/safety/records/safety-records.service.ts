import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { BbsRecord, ComplianceDoc, IncidentRecord } from './safety-records.data';
import { SafetyPolicy, oshaCompanyDefaults, type OshaCase, type OshaCompany } from './safety-library.data';
import { handoffIncidents, handoffObservations } from './handoff-safety.loader';
import { full, registerArray, registerMap, whole } from './safety-store';
import { dayLabel, isoDate, nextId, required, stamp, today, weekStart } from './safety-input';
import { isStoredUploadUrl } from '../../common/r2-media';

export type IncidentReportBody = {
  id?: string;
  type?: string;
  when?: string;
  discoveredBy?: string;
  description?: string;
  immediate?: string;
  employees?: string[];
  witnesses?: string[];
  customer?: string;
  location?: string;
  workOrder?: string;
  coordinates?: string;
  bodyPart?: string;
  nature?: string;
  treatment?: string;
  fatality?: boolean;
  daysAway?: number;
  daysRestricted?: number;
  facility?: string;
  photos?: Array<{ name: string; size?: string }>;
  documents?: Array<{ name: string; size?: string }>;
  statement?: string;
  equipment?: string;
  recordable?: boolean;
  reportable?: string;
  investigator?: string;
  due?: string;
  actions?: Array<{ text?: string; owner?: string; due?: string }>;
};

let documents: ComplianceDoc[] = [];
let incidents = handoffIncidents();
let observations = handoffObservations();
let policies: SafetyPolicy[] = [];
let oshaCases: OshaCase[] = [];
let oshaCompany: OshaCompany = oshaCompanyDefaults();

export function applyLiveSafetyRecords(next: {
  incidents?: IncidentRecord[];
  observations?: BbsRecord[];
  documents?: ComplianceDoc[];
  company?: Partial<OshaCompany>;
}) {
  if (next.incidents?.length) incidents = next.incidents;
  if (next.observations?.length) observations = next.observations;
  if (next.documents?.length) documents = next.documents;
  if (next.company) oshaCompany = { ...oshaCompany, ...next.company };
}

/** Incidents as the safety dashboard counts them. */
export function safetyIncidents() {
  return incidents;
}

registerArray('compliance-document', () => documents, (rows) => (documents = rows));
registerArray('incident', () => incidents, (rows) => (incidents = rows));
registerArray('observation', () => observations, (rows) => (observations = rows));
registerArray('policy', () => policies, (rows) => (policies = rows));
registerArray('osha-case', () => oshaCases, (rows) => (oshaCases = rows));

const OSHA_CLASSES: OshaCase['classification'][] = ['DAYS AWAY', 'RESTRICTED / TRANSFER', 'OTHER RECORDABLE', 'DEATH'];
/** Form 300A certification per year. */
const certifications: Record<string, { name: string; title: string; date: string }> = {};
registerMap('osha-certification', () => certifications);

/** The stored document; its detail is packed until `whole` puts it back for an edit. */
function storedDocument(id: string) {
  const row = documents.find((item) => item.id === id || item.formNumber === id);
  if (!row) throw new NotFoundException('Compliance document not found');
  return row;
}

function text(value: string | null | undefined) {
  return (value ?? '').toLowerCase();
}

@Injectable()
export class SafetyRecordsService {
  documents(query: Record<string, string | undefined>) {
    const q = text(query.q);
    const sort = query.sort ?? 'expiry';
    let items = documents.filter((row) => {
      if (query.chip === 'missing' && !row.missing) return false;
      if (query.chip === 'expiring' && !row.expiring) return false;
      if (query.chip === 'payroll' && !row.blocksPayroll) return false;
      if (query.chip === 'mismatch' && !row.mismatch) return false;
      if (query.type && query.type !== 'ALL' && row.documentType !== query.type) return false;
      if (query.status && query.status !== 'ANY' && row.status !== query.status) return false;
      if (query.customer && query.customer !== 'ALL' && row.customer !== query.customer) return false;
      if (query.wo && query.wo !== 'ALL' && row.woNumber !== query.wo) return false;
      if (query.blocksPayroll === 'yes' && !row.blocksPayroll) return false;
      if (query.expiringWithin === 'today' && !row.expiring) return false;
      if (!q) return true;
      return [row.woNumber, row.documentType, row.customer, row.formNumber, row.status]
        .some((part) => text(part).includes(q));
    });
    items = [...items].sort((a, b) => {
      if (sort === 'submitted') return b.submittedAt.localeCompare(a.submittedAt);
      if (sort === 'status') return a.status.localeCompare(b.status);
      if (sort === 'customer') return a.customer.localeCompare(b.customer);
      return (a.expiresOn ?? '9999-99-99').localeCompare(b.expiresOn ?? '9999-99-99');
    });
    const summary = {
          submittedPct: documents.length ? 100 : 0,
          required: documents.length,
          requiredMeta: 'FROM THE HANDOFF AND MOBILE FORMS',
          blocksPayroll: documents.filter((row) => row.blocksPayroll).length,
          blocksMeta: 'PAYROLL HOLD',
          missing: documents.filter((row) => row.missing).length,
          missingMeta: 'NOT ON FILE',
          expired: documents.filter((row) => row.expiring).length,
          expiredMeta: 'EXPIRY NOT ON THE FORM',
          mismatch: documents.filter((row) => row.mismatch).length,
          mismatchMeta: 'WO MISMATCH',
        };
    const total = items.length;
    return {
      summary,
      items: items.slice(0, 100).map(full),
      total,
      filters: {
        types: ['ALL DOCUMENT TYPES', ...new Set(documents.map((row) => row.documentType))],
        statuses: ['ANY STATUS', ...new Set(documents.map((row) => row.status))],
        customers: ['ALL CUSTOMERS', ...[...new Set(documents.map((row) => row.customer))].sort()],
        workOrders: ['ALL WORK ORDERS', ...[...new Set(documents.map((row) => row.woNumber))].sort()],
      },
    };
  }

  document(id: string) {
    return full(storedDocument(id));
  }

  resolveMismatch(id: string, body: { resolution?: string; reason?: string } = {}) {
    const row = whole(storedDocument(id));
    const reason = body.reason?.trim() || 'PAYROLL HOLD CLEARED';
    const resolution = body.resolution?.trim() || `CORRECT THE REFERENCE TO ${row.woNumber}`;
    row.mismatch = false;
    row.blocksPayroll = false;
    row.status = 'COMPLETE';
    row.detail.mismatchBanner = null;
    row.detail.payrollBanner = null;
    row.detail.badges = row.detail.badges.filter((badge) => badge !== 'WO MISMATCH' && badge !== 'BLOCKS PAYROLL');
    row.detail.audit.unshift({
      title: 'WO MISMATCH RESOLVED · PAYROLL RELEASED',
      meta: `${resolution} · ${reason}`,
    });
    return row;
  }

  requestDocument(id: string) {
    const row = whole(storedDocument(id));
    row.detail.audit.unshift({ title: 'REQUESTED FROM TECHNICIAN', meta: 'A REPLACEMENT UPLOAD WAS REQUESTED' });
    return row;
  }

  waiveDocument(id: string, reason?: string) {
    const row = whole(storedDocument(id));
    row.blocksPayroll = false;
    row.detail.payrollBanner = null;
    row.detail.badges = row.detail.badges.filter((badge) => badge !== 'BLOCKS PAYROLL');
    row.detail.audit.unshift({ title: 'PAYROLL HOLD WAIVED', meta: reason?.trim() || 'WAIVED WITH REASON' });
    return row;
  }

  incidents(query: Record<string, string | undefined>) {
    const q = text(query.q);
    const sort = query.sort ?? 'newest';
    let items = incidents.filter((row) => {
      if (query.chip === 'drafts' && row.status !== 'DRAFT') return false;
      if (query.chip === 'open' && !row.open) return false;
      if (query.chip === 'near-miss' && !row.nearMiss) return false;
      if (query.chip === 'recordable' && !row.recordable) return false;
      if (query.chip === 'overdue' && !row.overdue) return false;
      if (query.type && query.type !== 'ALL' && row.type !== query.type) return false;
      if (query.severity && query.severity !== 'ALL' && row.severity !== query.severity) return false;
      if (query.status && query.status !== 'ANY' && row.status !== query.status) return false;
      if (query.osha === 'yes' && !row.recordable) return false;
      if (query.osha === 'no' && row.recordable) return false;
      if (query.employee && query.employee !== 'ALL' && !text(row.investigator).includes(text(query.employee))) return false;
      if (query.location && row.location !== query.location) return false;
      if (query.lostTime === 'yes' && row.detail.osha.daysAway < 1) return false;
      if (query.openActions === 'yes' && !row.detail.actions.some((action) => action.status !== 'CLOSED')) return false;
      if (!q) return true;
      return [row.id, row.location, row.customer, row.type, row.investigator, row.detail.osha.caseNumber]
        .some((part) => text(part).includes(q));
    });
    const rank = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
    // `date` is a display label without the year ("SEP 9"); sort on the full date.
    const when = (row: (typeof items)[number]) => row.detail.when || row.date;
    items = [...items].sort((a, b) => {
      if (sort === 'oldest') return when(a).localeCompare(when(b));
      if (sort === 'severity') return rank[a.severity] - rank[b.severity];
      if (sort === 'days') return b.daysOpen - a.daysOpen;
      if (sort === 'overdue') return Number(b.overdue) - Number(a.overdue);
      return when(b).localeCompare(when(a));
    });
    // Same rule as the safety dashboard: days since the latest recordable, or none when no incident is marked recordable.
    const lastRecordable = Math.max(...incidents.filter((row) => row.recordable).map((row) => Date.parse(row.detail.when)).filter((t) => !Number.isNaN(t)));
    const summary = {
          open: incidents.filter((row) => row.open).length,
          openMeta: 'RECORDED ON THE SOURCE FORM',
          investigating: incidents.filter((row) => row.status === 'INVESTIGATING').length,
          nearMiss: incidents.filter((row) => row.nearMiss).length,
          nearMissMeta: 'MARKED NEAR MISS',
          recordable: incidents.filter((row) => row.recordable).length,
          recordableMeta: 'OSHA FLAG WAS NOT ON THE FORM',
          daysSince: Number.isFinite(lastRecordable) ? Math.max(0, Math.floor((Date.now() - lastRecordable) / 86400000)) : null,
          daysMeta: Number.isFinite(lastRecordable) ? 'SINCE THE LAST RECORDABLE' : 'NO OSHA RECORDABLE DATE',
          overdue: incidents.filter((row) => row.overdue).length,
          overdueMeta: 'PAST DUE',
        };
    const employees = [...new Set(incidents.map((row) => row.investigator).filter((name) => name && name !== '—'))].sort();
    const types = [...new Set(incidents.map((row) => row.type))].sort();
    const locations = [...new Set(incidents.map((row) => row.location))].sort();
    return { summary, items, total: items.length, drafts: incidents.filter((row) => row.status === 'DRAFT').length, ids: incidents.map((row) => row.id), employees, types, locations };
  }

  incident(id: string) {
    const row = incidents.find((item) => item.id === id);
    if (!row) throw new NotFoundException('Incident not found');
    const ids = incidents.map((item) => item.id);
    const index = ids.indexOf(row.id);
    return {
      ...row,
      position: index + 1,
      total: ids.length,
      previousId: ids[index - 1] ?? null,
      nextId: ids[index + 1] ?? null,
    };
  }

  addWitness(id: string, body: { name?: string; statement?: string }) {
    const row = incidents.find((item) => item.id === id);
    if (!row) throw new NotFoundException('Incident not found');
    row.detail.witnesses.push({
      quote: body.statement?.trim() || 'STATEMENT RECORDED',
      meta: `${body.name?.trim() || 'WITNESS'} · STATEMENT ADDED`,
    });
    row.detail.audit.unshift({ text: `WITNESS STATEMENT ADDED · ${body.name?.trim() || 'WITNESS'}`, meta: stamp() });
    return this.incident(id);
  }

  /** code: the corrective action created on the Corrective Actions list, so both show the same CA. */
  addCorrective(id: string, body: { text?: string; owner?: string }, code: string) {
    const row = incidents.find((item) => item.id === id);
    if (!row) throw new NotFoundException('Incident not found');
    row.detail.actions.push({
      code,
      text: body.text?.trim() || 'NEW CORRECTIVE ACTION',
      meta: `${body.owner?.trim() || 'UNASSIGNED'} · OPEN`,
      status: 'OPEN',
    });
    row.detail.audit.unshift({ text: `${code} OPENED`, meta: stamp() });
    return this.incident(id);
  }

  /** Give the incident's actions the codes the Corrective Actions list created for them. */
  setActionCodes(id: string, codes: string[]) {
    const row = incidents.find((item) => item.id === id);
    if (!row) throw new NotFoundException('Incident not found');
    row.detail.actions.forEach((action, index) => {
      if (codes[index]) action.code = codes[index];
    });
    return this.incident(id);
  }

  saveDraft(body: IncidentReportBody) {
    return this.writeIncident(body, true);
  }

  reportIncident(body: IncidentReportBody) {
    return this.writeIncident(body, false);
  }

  private writeIncident(body: IncidentReportBody, draft: boolean) {
    // only app ids (INC-4401); handoff ids such as '2022 1010000010-IR' would push the next one to INC-20221010000011
    const numbers = incidents.filter((row) => /^INC-\d+$/.test(row.id)).map((row) => Number(row.id.slice(4)));
    const id = body.id && incidents.some((row) => row.id === body.id) ? body.id : `INC-${Math.max(4400, ...numbers) + 1}`;
    const location = body.location?.trim() || '—';
    const when = body.when?.trim() || stamp();
    const type = body.type?.trim() || '—';
    const investigator = body.investigator?.trim() || 'UNASSIGNED';
    const customer = body.customer?.trim() || '—';
    const recordable = Boolean(body.recordable);
    const actions = (body.actions ?? []).filter((action): action is { text: string; owner?: string; due?: string } => Boolean(action.text?.trim()));
    const row: IncidentRecord = {
      id,
      location,
      well: location.split(' ')[0] || location,
      customer,
      type,
      date: when,
      severity: recordable || body.fatality ? 'HIGH' : 'MEDIUM',
      investigator,
      rootCause: 'REVIEW',
      action: actions[0]?.text || 'OPEN',
      status: draft ? 'DRAFT' : 'INVESTIGATING',
      open: !draft,
      nearMiss: type === 'NEAR MISS',
      recordable,
      overdue: false,
      daysOpen: 0,
      detail: {
        headline: `${location} · ${when}`,
        when,
        where: `${location} · ${customer}`,
        who: (body.employees ?? []).join(' · ') || '—',
        what: body.description?.trim() || '—',
        immediateAction: body.immediate?.trim() || '—',
        summary: [
          { label: 'TYPE', value: type, tone: 'warning' },
          { label: 'INVESTIGATOR', value: `${investigator} · DUE ${body.due || '—'}` },
          { label: 'OSHA', value: recordable ? 'RECORDABLE' : 'NOT RECORDABLE' },
          ...(body.workOrder?.trim() ? [{ label: 'WORK ORDER', value: body.workOrder.trim() }] : []),
        ],
        people: [
          ...(body.employees ?? []).map((name) => ({ name, role: 'INVOLVED' })),
          { name: investigator, role: 'INVESTIGATOR' },
        ],
        witnesses: (body.witnesses ?? []).map((name) => ({ quote: body.statement?.trim() || 'STATEMENT RECORDED', meta: name })),
        facility: body.facility ? [{ label: 'TREATING FACILITY', value: body.facility }] : [],
        timeline: [{ time: when, text: draft ? 'DRAFT SAVED' : 'INCIDENT REPORTED' }],
        findings: [],
        actions: actions.map((action, index) => ({
          code: `CA-${2200 + index}`,
          text: action.text,
          meta: `${action.owner || 'UNASSIGNED'} · DUE ${action.due || '—'}`,
          status: 'OPEN',
        })),
        rootCauseNote: 'ROOT CAUSE REVIEW NOT STARTED',
        photos: (body.photos ?? []).map((file) => ({ name: file.name, meta: file.size || 'PHOTO' })),
        documents: (body.documents ?? []).map((file) => ({ name: file.name, meta: file.size || 'DOCUMENT' })),
        equipment: body.equipment ? [{ name: body.equipment, meta: 'FLEET ASSET', badge: 'TAGGED OUT' }] : [],
        gps: body.coordinates || '—',
        osha: {
          banner: body.reportable && body.reportable !== 'NOT REPORTABLE' ? body.reportable : '',
          recordable: recordable ? 'YES' : 'NO',
          caseNumber: '—',
          outcome: body.treatment || '—',
          daysAway: Number(body.daysAway) || 0,
          daysRestricted: Number(body.daysRestricted) || 0,
          log: [],
          report: [],
          amendments: [],
        },
        audit: [{ text: draft ? 'DRAFT SAVED' : 'INCIDENT REPORTED', meta: stamp() }],
      },
    };
    const index = incidents.findIndex((item) => item.id === id);
    if (index >= 0) incidents[index] = row;
    else incidents.unshift(row);
    return this.incident(id);
  }

  closeIncident(id: string) {
    const row = incidents.find((item) => item.id === id);
    if (!row) throw new NotFoundException('Incident not found');
    row.status = 'CLOSED';
    row.open = false;
    row.detail.audit.unshift({ text: 'INVESTIGATION CLOSED', meta: stamp() });
    return this.incident(id);
  }

  observations(query: Record<string, string | undefined>) {
    const q = text(query.q);
    const sort = query.sort ?? 'newest';
    let items = observations.filter((row) => {
      if (query.chip === 'safe' && row.atRisk) return false;
      if (query.chip === 'at-risk' && !row.atRisk) return false;
      if (query.chip === 'follow-up' && row.closed) return false;
      if (query.chip === 'retrain' && !row.retrain) return false;
      if (query.chip === 'closed' && !row.closed) return false;
      if (query.view === 'follow-ups' && row.closed) return false;
      if (query.view === 'at-risk' && !row.atRisk) return false;
      if (query.view === 'retrains' && !row.retrain) return false;
      if (!q) return true;
      return [row.id, row.observer, row.technician, row.well, row.behavior]
        .some((part) => text(part).includes(q));
    });
    items = [...items].sort((a, b) => {
      if (sort === 'oldest') return a.date.localeCompare(b.date);
      if (sort === 'at-risk') return Number(b.atRisk) - Number(a.atRisk);
      if (sort === 'observer') return a.observer.localeCompare(b.observer);
      if (sort === 'behavior') return a.behavior.localeCompare(b.behavior);
      return b.date.localeCompare(a.date);
    });
    const atRisk = observations.filter((row) => row.atRisk);
    const monday = weekStart(today());
    const latest = observations.reduce((max, row) => (row.dateOn && row.dateOn > max ? row.dateOn : max), '');
    const summary = {
          thisWeek: observations.filter((row) => row.dateOn && row.dateOn >= monday).length,
          thisWeekMeta: latest ? `LATEST CARD ${dayLabel(latest)}, ${latest.slice(0, 4)} · ${observations.length} ON FILE` : 'NO CARDS ON FILE',
          safe: observations.filter((row) => !row.atRisk).length,
          safeMeta: 'SAFE OBSERVATIONS',
          atRisk: atRisk.length,
          atRiskMeta: 'AT-RISK',
          retrains: observations.filter((row) => row.retrain).length,
          retrainsMeta: 'RETRAIN NOT ON THE CARD',
          closed: observations.filter((row) => row.closed).length,
          closedMeta: 'NO FOLLOW-UP NEEDED',
          followUp: observations.filter((row) => !row.closed).length,
        };
    const total = items.length;
    return { summary, items: items.slice(0, 100), total };
  }

  observation(id: string) {
    const row = observations.find((item) => item.id === id);
    if (!row) throw new NotFoundException('Observation not found');
    return row;
  }

  assignFollowUp(id: string, body: { type?: BbsRecord['follow']['type']; assignedTo?: string; dueDate?: string }) {
    const row = this.observation(id);
    const type = body.type ?? row.follow.type;
    row.follow.type = type;
    row.follow.assignedTo = body.assignedTo ?? row.follow.assignedTo;
    row.follow.dueDate = body.dueDate ?? row.follow.dueDate;
    row.followUp = type === 'NONE' ? 'NONE' : type;
    row.retrain = type === 'RETRAIN';
    row.closed = type === 'NONE';
    row.followStatus = type === 'NONE' ? 'CLOSED' : 'OPEN';
    if (type === 'RETRAIN') {
      row.follow.note = `RETRAINING REQUESTED FOR ${row.technician} · DUE ${row.follow.dueDate || '—'}. RECORD THE TRAINING IN HR › TRAINING.`;
    }
    if (type === 'NONE') row.follow.note = 'NO FOLLOW-UP NEEDED';
    return row;
  }

  policies(query: Record<string, string | undefined>) {
    const q = text(query.q);
    const sort = query.sort ?? 'ack';
    let items = policies.filter((row) => {
      if (query.chip === 'pending' && !row.pendingAck) return false;
      if (query.chip === 'updated' && !row.updatedThisMonth) return false;
      if (query.chip === 'draft' && !row.draft) return false;
      if (query.category && query.category !== 'ALL' && row.category !== query.category) return false;
      if (query.status && query.status !== 'ALL' && row.status !== query.status) return false;
      if (query.owner && query.owner !== 'ALL' && row.owner !== query.owner) return false;
      if (query.ack === 'partial' && row.acknowledged >= row.required) return false;
      if (query.ack === 'complete' && row.acknowledged < row.required) return false;
      if (!q) return true;
      return [row.name, row.code, row.category, row.owner, row.note].some((part) => text(part).includes(q));
    });
    items = [...items].sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name);
      if (sort === 'category') return a.category.localeCompare(b.category);
      if (sort === 'revised') return b.revisedOn.localeCompare(a.revisedOn);
      if (sort === 'effective') return b.effectiveOn.localeCompare(a.effectiveOn);
      return a.acknowledged / a.required - b.acknowledged / b.required;
    });
    const active = policies.filter((row) => row.status === 'ACTIVE');
    const pending = policies.filter((row) => row.pendingAck);
    const month = today().slice(0, 7);
    const updated = policies.filter((row) => row.revisedOn.startsWith(month));
    return {
      summary: {
        active: active.length,
        activeMeta: `ACROSS ${new Set(active.map((row) => row.category)).size} CATEGORIES`,
        pending: pending.length,
        pendingMeta: `${pending.reduce((sum, row) => sum + Math.max(0, row.required - row.acknowledged), 0)} SIGN-OFFS OUTSTANDING`,
        updated: updated.length,
        updatedMeta: updated[0] ? `${updated[0].name} · ${updated[0].lastRevised}` : '—',
        draft: policies.filter((row) => row.draft).length,
      },
      items,
      total: items.length,
      filters: {
        categories: ['ALL', ...new Set(policies.map((row) => row.category))],
        statuses: ['ALL', 'ACTIVE', 'REVISION DRAFT', 'ARCHIVED'],
        owners: ['ALL', ...new Set(policies.map((row) => row.owner))],
      },
    };
  }

  policy(id: string) {
    const row = policies.find((item) => item.id === id || item.code === id);
    if (!row) throw new NotFoundException('Policy not found');
    return row;
  }

  archivePolicy(id: string) {
    const row = this.policy(id);
    row.status = 'ARCHIVED';
    row.versions[0] && (row.versions[0].state = 'ARCHIVED');
    return row;
  }

  publishPolicy(id: string) {
    const row = this.policy(id);
    const next = Number((row.version.match(/(\d+)$/) ?? ['0', '0'])[1]) + 1;
    const major = row.version.split('.')[0] ?? 'V1';
    row.version = `${major}.${next}`;
    row.status = 'ACTIVE';
    row.draft = false;
    row.acknowledged = 0;
    row.pendingAck = true;
    row.versions.unshift({
      version: row.version,
      date: dayLabel(today()),
      state: 'PUBLISHED',
      ack: `0 / ${row.required} ACKNOWLEDGED`,
      owner: row.owner,
    });
    return row;
  }

  updatePolicy(id: string, body: { audience?: string; reack?: boolean; deadline?: string; content?: SafetyPolicy['content'] }) {
    const row = this.policy(id);
    if (body.audience) row.audience = body.audience;
    if (typeof body.reack === 'boolean') row.reack = body.reack;
    if (body.deadline) row.deadline = body.deadline;
    if (body.content) row.content = body.content;
    return row;
  }

  osha(query: Record<string, string | undefined>) {
    const thisYear = new Date().getFullYear();
    const year = Number(query.year || thisYear);
    const q = text(query.q);
    let items = oshaCases.filter((row) => row.year === year);
    items = items.filter((row) => {
      if (query.chip === 'days-away' && row.classification !== 'DAYS AWAY') return false;
      if (query.chip === 'other' && row.classification !== 'OTHER RECORDABLE') return false;
      if (query.chip === 'restricted' && row.classification !== 'RESTRICTED / TRANSFER') return false;
      if (query.chip === 'privacy' && !row.privacy) return false;
      if (query.classification && query.classification !== 'ALL' && row.classification !== query.classification) return false;
      if (query.injury && query.injury !== 'ALL' && row.injuryType !== query.injury) return false;
      if (query.location && query.location !== 'ALL' && row.location !== query.location) return false;
      if (query.privacy === 'yes' && !row.privacy) return false;
      if (query.privacy === 'no' && row.privacy) return false;
      if (!q) return true;
      return [row.id, row.employee, row.where, row.description, row.incidentId].some((part) => text(part).includes(q));
    });
    const yearRows = oshaCases.filter((row) => row.year === year);
    const recordables = yearRows.length;
    const daysAwayCases = yearRows.filter((row) => row.classification === 'DAYS AWAY').length;
    const hours = oshaCompany.hoursRolling;
    const rate = (cases: number) => (cases && hours ? Math.round(((cases * 200000) / hours) * 10) / 10 : 0);
    const lastIncident = incidents.find((row) => row.id === yearRows[0]?.incidentId);
    const lastDate = lastIncident ? Date.parse(lastIncident.detail.when) : NaN;
    return {
      year,
      years: [0, 1, 2, 3, 4].map((back) => thisYear - back),
      items,
      locations: [...new Set(oshaCases.map((row) => row.location).filter((value) => value && value !== '—'))].sort(),
      summary: {
        trir: rate(recordables),
        dart: rate(daysAwayCases),
        recordables,
        daysAwayCases,
        daysSince: Number.isNaN(lastDate) ? null : Math.max(0, Math.floor((Date.now() - lastDate) / 86400000)),
        lastCase: yearRows[0] ? `${yearRows[0].incidentId} · ${yearRows[0].date}` : null,
        hours,
        formula: `TRIR = (RECORDABLES × 200,000) ÷ HOURS WORKED\n${recordables} × 200,000 ÷ ${hours.toLocaleString('en-US')} H = ${rate(recordables)}\nDART = (DAYS-AWAY, RESTRICTED OR TRANSFER CASES × 200,000) ÷ HOURS WORKED\n${daysAwayCases} × 200,000 ÷ ${hours.toLocaleString('en-US')} H = ${rate(daysAwayCases)}\nHOURS WORKED · ROLLING 12 MONTHS · FROM PAYROLL REVIEW`,
        chips: {
          daysAway: yearRows.filter((row) => row.classification === 'DAYS AWAY').length,
          other: yearRows.filter((row) => row.classification === 'OTHER RECORDABLE').length,
          restricted: yearRows.filter((row) => row.classification === 'RESTRICTED / TRANSFER').length,
          privacy: yearRows.filter((row) => row.privacy).length,
        },
      },
      company: oshaCompany,
      certification: certifications[year] ?? null,
      // Recordable incidents not yet on the log, for "Add case from incident".
      eligibleIncidents: incidents
        .filter((row) => row.recordable && !oshaCases.some((item) => item.incidentId === row.id))
        .map((row) => ({ id: row.id, label: `${row.id} · ${row.date} · ${row.location}` })),
      form300a: {
        deaths: yearRows.filter((row) => row.classification === 'DEATH').length,
        daysAwayCases: yearRows.filter((row) => row.classification === 'DAYS AWAY').map((row) => row.id),
        transferCases: yearRows.filter((row) => row.classification === 'RESTRICTED / TRANSFER').map((row) => row.id),
        otherCases: yearRows.filter((row) => row.classification === 'OTHER RECORDABLE').map((row) => row.id),
        total: recordables,
        daysAway: yearRows.reduce((sum, row) => sum + row.daysAway, 0),
        daysRestricted: yearRows.reduce((sum, row) => sum + row.daysRestricted, 0),
        injuries: yearRows.filter((row) => row.injuryType === 'INJURY').length,
        otherIllness: yearRows.filter((row) => row.injuryType !== 'INJURY').length,
      },
    };
  }

  createObservation(body: { technician?: string; observer?: string; truck?: string; well?: string; behavior?: string; atRisk?: boolean; comment?: string; date?: string }) {
    const technician = required(body.technician, 'Technician');
    const behavior = required(body.behavior, 'Behavior observed', 500);
    const atRisk = body.atRisk === true;
    const row: BbsRecord = {
      id: nextId('BBS-', observations.map((item) => item.id), 5500),
      atRisk,
      technician: technician.toUpperCase(),
      truck: (body.truck?.trim() || '—').toUpperCase(),
      observer: (body.observer?.trim() || '—').toUpperCase(),
      date: dayLabel(isoDate(body.date)),
      well: (body.well?.trim() || '—').toUpperCase(),
      behavior: behavior.toUpperCase(),
      followUp: 'NONE',
      followStatus: atRisk ? 'OPEN' : 'CLOSED',
      status: atRisk ? 'AT-RISK' : 'SAFE',
      closed: !atRisk,
      retrain: false,
      items: 0,
      pass: 0,
      atRiskCount: atRisk ? 1 : 0,
      na: 0,
      scorecard: [],
      follow: { type: 'NONE', assignedTo: '', dueDate: '', note: '' },
      linked: [],
      photos: [],
      gps: '—',
      comment: body.comment?.trim().slice(0, 1000) ?? '',
    };
    observations.unshift(row);
    return row;
  }

  closeObservation(id: string) {
    const row = this.observation(id);
    row.closed = true;
    row.followStatus = 'CLOSED';
    return row;
  }

  setRecordable(id: string, recordable: boolean) {
    const row = incidents.find((item) => item.id === id);
    if (!row) throw new NotFoundException('Incident not found');
    row.recordable = recordable;
    row.detail.osha.recordable = recordable ? 'YES' : 'NO';
    row.detail.audit.unshift({ text: recordable ? 'MARKED OSHA RECORDABLE' : 'MARKED NOT RECORDABLE', meta: dayLabel(isoDate(null)) });
    return this.incident(id);
  }

  createPolicy(body: { name?: string; category?: string; owner?: string }) {
    const name = required(body.name, 'Policy name').toUpperCase();
    const id = nextId('POL-', policies.map((item) => item.id), 0, 3);
    const today = isoDate(null);
    const owner = (body.owner?.trim() || '—').toUpperCase();
    const row: SafetyPolicy = {
      id,
      code: id,
      name,
      version: 'V1.0',
      effectiveDate: '—',
      effectiveOn: today,
      category: (body.category?.trim() || 'GENERAL').toUpperCase(),
      acknowledged: 0,
      required: policies[0]?.required ?? 0,
      lastRevised: dayLabel(today),
      revisedOn: today,
      status: 'REVISION DRAFT',
      owner,
      pendingAck: false,
      updatedThisMonth: true,
      draft: true,
      note: 'DRAFT · NOT PUBLISHED',
      content: [{ heading: '1. Purpose', body: '' }],
      audience: 'ALL EMPLOYEES',
      reack: true,
      deadline: '7 DAYS FROM PUBLISH',
      versions: [{ version: 'V1.0', date: dayLabel(today), state: 'DRAFT', ack: '—', owner }],
    };
    policies.unshift(row);
    return row;
  }

  addOshaCase(body: { incidentId?: string; classification?: string; daysAway?: number; daysRestricted?: number; injuryType?: string }) {
    const incidentId = required(body.incidentId, 'Incident');
    const incident = incidents.find((item) => item.id === incidentId);
    if (!incident) throw new NotFoundException('Incident not found');
    if (oshaCases.some((item) => item.incidentId === incidentId)) throw new BadRequestException(`${incidentId} is already on the OSHA log.`);
    const classification = body.classification as OshaCase['classification'];
    if (!OSHA_CLASSES.includes(classification)) throw new BadRequestException(`Classification must be one of: ${OSHA_CLASSES.join(', ')}.`);
    const days = (value: unknown) => Math.max(0, Math.min(180, Math.floor(Number(value) || 0)));
    const year = Number(isoDate(null).slice(0, 4));
    const person = incident.detail.people[0];
    const row: OshaCase = {
      id: nextId(`${year}-`, oshaCases.map((item) => item.id), 0, 3),
      year,
      employee: person?.name ?? '—',
      title: person?.role ?? '—',
      date: incident.date,
      where: incident.location,
      description: incident.detail.what || incident.detail.headline,
      classification,
      daysAway: days(body.daysAway),
      daysRestricted: days(body.daysRestricted),
      injuryType: (body.injuryType?.trim() || 'INJURY').toUpperCase(),
      privacy: false,
      incidentId,
      location: incident.well,
    };
    oshaCases.unshift(row);
    incident.recordable = true;
    incident.detail.osha.recordable = 'YES';
    incident.detail.osha.caseNumber = row.id;
    incident.detail.audit.unshift({ text: `ADDED TO OSHA 300 LOG · CASE ${row.id}`, meta: dayLabel(isoDate(null)) });
    return row;
  }

  certify300A(year: number, body: { name?: string; title?: string }) {
    if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new BadRequestException('Year is invalid.');
    certifications[year] = { name: required(body.name, 'Name').toUpperCase(), title: required(body.title, 'Title').toUpperCase(), date: dayLabel(isoDate(null)) };
    return certifications[year];
  }

  replaceDocument(id: string, body: { fileName?: string; url?: string }) {
    const stored = storedDocument(id);
    const fileName = required(body.fileName, 'File name');
    const url = required(body.url, 'File URL', 2000);
    // Only files this API stored (uploads route) — never an arbitrary link.
    if (!url.startsWith('/uploads/') && !isStoredUploadUrl(url)) throw new BadRequestException('Upload the file first.');
    const row = whole(stored);
    const today = dayLabel(isoDate(null));
    for (const version of row.detail.versions) if (version.state === 'CURRENT') version.state = 'SUPERSEDED';
    row.detail.versions.unshift({ name: fileName.toUpperCase(), meta: `UPLOADED ${today}`, state: 'CURRENT', url });
    row.detail.fileName = fileName.toUpperCase();
    row.detail.audit.unshift({ title: 'DOCUMENT REPLACED', meta: today });
    return row;
  }

  markPrivacy(id: string) {
    const row = oshaCases.find((item) => item.id === id);
    if (!row) throw new NotFoundException('OSHA case not found');
    row.privacy = !row.privacy;
    return row;
  }
}
