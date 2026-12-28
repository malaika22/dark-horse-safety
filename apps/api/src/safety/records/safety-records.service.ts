import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { BbsRecord, ComplianceDoc, IncidentRecord } from './safety-records.data';
import { SafetyPolicy, type OshaCase, type OshaFacts } from './safety-library.data';
import { handoffIncidents, handoffObservations } from './handoff-safety.loader';
import { full, registerArray, registerMap, whole } from './safety-store';
import { addDays, dayLabel, eventDay, isoDate, nextId, oshaRate, required, stamp, stampWithYear, today, weekStart } from './safety-input';
import { isStoredUploadUrl } from '../../common/r2-media';
import { maskLast4 } from '../../crm/work-orders/work-orders.service';
import { ExportService } from '../../common/services/export.service';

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

export function applyLiveSafetyRecords(next: {
  incidents?: IncidentRecord[];
  observations?: BbsRecord[];
  documents?: ComplianceDoc[];
}) {
  if (next.incidents?.length) incidents = next.incidents;
  if (next.observations?.length) observations = next.observations;
  if (next.documents?.length) documents = next.documents;
}

/** Incidents, cards and documents as the safety dashboard counts them. */
export function safetyIncidents() {
  return incidents;
}
export function safetyObservations() {
  return observations;
}
export function safetyDocuments() {
  return documents;
}

registerArray('compliance-document', () => documents, (rows) => (documents = rows));
registerArray('incident', () => incidents, (rows) => (incidents = rows));
registerArray('observation', () => observations, (rows) => (observations = rows));
registerArray('policy', () => policies, (rows) => (policies = rows));
registerArray('osha-case', () => oshaCases, (rows) => (oshaCases = rows));

const OSHA_CLASSES: OshaCase['classification'][] = ['DAYS AWAY', 'RESTRICTED / TRANSFER', 'OTHER RECORDABLE', 'DEATH'];
const OSHA_INJURY_TYPES = ['INJURY', 'SKIN', 'RESPIRATORY', 'POISONING', 'HEARING LOSS', 'OTHER ILLNESS'];
/** Form 300A certification per year: the signed-in admin who certified, and when (yard time). */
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

const POLICY_AUDIENCES = ['ALL EMPLOYEES', 'FIELD TECHNICIANS', 'SUPERVISORS'];
const POLICY_DEADLINES = ['7 DAYS FROM PUBLISH', '14 DAYS FROM PUBLISH', '30 DAYS FROM PUBLISH'];
/** "DEC 28, 2026" from YYYY-MM-DD. */
const dateLabel = (iso: string) => `${dayLabel(iso)}, ${iso.slice(0, 4)}`;

const CLIENT_SOURCES = new Set(['CLIENT FORM', 'DEVON SUBMITTAL', 'PAPER SUBMITTAL']);
const CLIENT_DOCUMENT =
  "This is the client's own form (client history), so it can't be resolved, waived, replaced or requested here. Whether client history may be edited is a question for the client.";

/** A document the app may change: refuses the client's own forms (409). */
function editableDocument(id: string) {
  const row = storedDocument(id);
  if (CLIENT_SOURCES.has(row.source ?? '')) throw new ConflictException(CLIENT_DOCUMENT);
  return row;
}

/** Phone numbers in a free-text contact ("J. DOE 432-555-0100") as their last 4. */
export function maskPhones(value: string) {
  return value.replace(/\+?\(?\d[\d\s().-]{5,}\d/g, (match) => (match.replace(/\D/g, '').length >= 7 ? (maskLast4(match) ?? match) : match));
}

/** The record for an answer: detail unpacked, contact phones masked unless an admin reveals them, and why it is read-only. */
function shownDocument(stored: ComplianceDoc, reveal = false) {
  const row = full(stored);
  const restricted = row.detail.preview.some((item) => item.label === 'CONTACT' && maskPhones(item.value) !== item.value);
  return {
    ...row,
    detail: {
      ...row.detail,
      preview: reveal ? row.detail.preview : row.detail.preview.map((item) => (item.label === 'CONTACT' ? { ...item, value: maskPhones(item.value) } : item)),
    },
    contactMasked: restricted && !reveal,
    contactRestricted: restricted,
    readOnlyReason: CLIENT_SOURCES.has(row.source ?? '') ? CLIENT_DOCUMENT : null,
  };
}

/** The documents a list request asks for, filtered and sorted (the list pages them, the export takes them all). */
function documentRows(query: Record<string, string | undefined>) {
  const q = text(query.q);
  const now = today();
  const within = query.expiringWithin ?? '';
  const days = /^\d+$/.test(within) ? addDays(now, Number(within)) : null;
  const items = documents.filter((row) => {
    if (query.chip === 'missing' && !row.missing) return false;
    if (query.chip === 'expiring' && !(row.expiresOn && row.expiresOn <= addDays(now, 30))) return false;
    if (query.chip === 'payroll' && !row.blocksPayroll) return false;
    if (query.chip === 'mismatch' && !row.mismatch) return false;
    if (query.chip === 'action' && row.status !== 'ACTION NEEDED') return false;
    if (query.type && query.type !== 'ALL' && row.documentType !== query.type) return false;
    if (query.status && query.status !== 'ANY' && row.status !== query.status) return false;
    if (query.customer && query.customer !== 'ALL' && row.customer !== query.customer) return false;
    if (query.wo && query.wo !== 'ALL' && row.woNumber !== query.wo) return false;
    if (query.blocksPayroll === 'yes' && !row.blocksPayroll) return false;
    if (within === 'expired' && !(row.expiresOn && row.expiresOn < now)) return false;
    if (days && !(row.expiresOn && row.expiresOn >= now && row.expiresOn <= days)) return false;
    if (!q) return true;
    // The type as the screen shows it ("air quality testing") as well as stored ("air_quality_testing").
    return [row.woNumber, row.documentType, row.documentType.replace(/_/g, ' '), row.customer, row.formNumber, row.status, row.technician, row.source]
      .some((part) => text(part).includes(q));
  });
  const sort = query.sort ?? 'submitted';
  const desc = (query.direction ?? (sort === 'submitted' ? 'desc' : 'asc')) === 'desc';
  const key = (row: ComplianceDoc) =>
    sort === 'status' ? row.status : sort === 'customer' ? row.customer : sort === 'expiry' ? (row.expiresOn ?? '') : row.submittedAt;
  return items.sort((a, b) => {
    // Forms with no readable expiry stay last either way.
    if (sort === 'expiry' && !a.expiresOn !== !b.expiresOn) return a.expiresOn ? -1 : 1;
    const order = key(a).localeCompare(key(b)) || a.id.localeCompare(b.id);
    return desc ? -order : order;
  });
}

const FOLLOW_TYPES: Array<BbsRecord['follow']['type']> = ['COACHING', 'RETRAIN', 'WORK ORDER', 'NONE'];

/** Client cards are history: refused with their reason. */
function editableCard(row: BbsRecord) {
  if (row.readOnlyReason) throw new ConflictException(row.readOnlyReason);
  return row;
}

/** BBS cards for a list query: chip and saved view and search all narrow it; sorted on the real date with an id tie-break. */
export function bbsRows(query: Record<string, string | undefined>, rows: BbsRecord[] = observations) {
  const q = text(query.q);
  const month = today().slice(0, 7);
  const sort = query.sort === 'newest' || query.sort === 'oldest' || !query.sort ? 'date' : query.sort;
  const dir = query.dir === 'asc' || query.dir === 'desc' ? query.dir : query.sort === 'oldest' || sort === 'observer' || sort === 'behavior' ? 'asc' : 'desc';
  const key = (row: BbsRecord) => {
    if (sort === 'at-risk') return row.atRisk ? '1' : '0';
    if (sort === 'observer') return row.observer;
    if (sort === 'behavior') return row.behavior;
    return row.dateOn ?? '';
  };
  return rows
    .filter((row) => {
      if (query.chip === 'safe' && row.atRisk) return false;
      if (query.chip === 'at-risk' && !row.atRisk) return false;
      if (query.chip === 'follow-up' && row.closed) return false;
      if (query.chip === 'retrain' && !row.retrain) return false;
      if (query.chip === 'closed' && !row.closed) return false;
      if (query.view === 'follow-ups' && row.closed) return false;
      if (query.view === 'at-risk' && !(row.atRisk && (row.dateOn ?? '').startsWith(month))) return false;
      if (query.view === 'retrains' && !row.retrain) return false;
      if (!q) return true;
      return [row.id, row.observer, row.technician, row.well, row.behavior, row.jobType].some((part) => text(part).includes(q));
    })
    .sort((a, b) => (dir === 'asc' ? 1 : -1) * (key(a).localeCompare(key(b)) || a.id.localeCompare(b.id)));
}

export const CLIENT_INCIDENT = "Client history: this incident comes from the client's incident forms and is read-only.";

/** Injury details and narratives next to a named person: "RESTRICTED" unless an admin reveals them. */
export function maskIncident<T extends Pick<IncidentRecord, 'action' | 'type'> & { detail?: IncidentRecord['detail'] }>(row: T): T {
  const hide = (value: string) => (value && value !== '—' ? 'RESTRICTED' : value);
  // Same rule as the Corrective Actions screen: action text is restricted on injury/illness incidents.
  const hideAction = (value: string) => (/INJURY|ILLNESS/i.test(row.type) ? hide(value) : value);
  if (!row.detail) return { ...row, action: hideAction(row.action) };
  const detail = row.detail;
  return {
    ...row,
    action: hideAction(row.action),
    detail: {
      ...detail,
      headline: row.type,
      what: hide(detail.what),
      immediateAction: hide(detail.immediateAction),
      facility: detail.facility.map((item) => ({ ...item, value: hide(item.value) })),
      witnesses: detail.witnesses.map((item) => ({ ...item, quote: hide(item.quote) })),
      actions: detail.actions.map((item) => ({ ...item, text: hideAction(item.text) })),
    },
  };
}

/** The incident a write may change: client history is read-only. */
function editableIncident(id: string) {
  const row = incidents.find((item) => item.id === id);
  if (!row) throw new NotFoundException('Incident not found');
  if (row.source === 'handoff') throw new ConflictException(CLIENT_INCIDENT);
  return row;
}

/** Days open and overdue as of today (yard time), for open investigations. */
function aged(row: IncidentRecord): IncidentRecord {
  if (!row.open) return row;
  const opened = eventDay(row.detail.when);
  const daysOpen = opened ? Math.max(0, Math.round((Date.parse(today()) - Date.parse(opened)) / 86400000)) : 0;
  return { ...row, daysOpen, overdue: Boolean(row.due && row.due < today()) };
}

@Injectable()
export class SafetyRecordsService {
  documents(query: Record<string, string | undefined>) {
    const items = documentRows(query);
    const pageSize = Math.min(200, Math.max(1, Math.floor(Number(query.pageSize)) || 50));
    const page = Math.max(1, Math.floor(Number(query.page)) || 1);
    const now = today();
    const soon = addDays(now, 30);
    const expired = documents.filter((row) => row.expiresOn && row.expiresOn < now).length;
    const dueSoon = documents.filter((row) => row.expiresOn && row.expiresOn >= now && row.expiresOn <= soon).length;
    const mismatch = documents.filter((row) => row.mismatch).length;
    const noWo = documents.filter((row) => row.mismatch && row.woNumber === '—').length;
    const summary = {
      required: documents.length,
      requiredMeta: 'CLIENT FORMS AND SUBMITTALS',
      blocksPayroll: documents.filter((row) => row.blocksPayroll).length,
      blocksMeta: 'NO PAYROLL RULE IN THE CLIENT DATA',
      missing: documents.filter((row) => row.missing).length,
      missingMeta: 'NO MISSING-DOCUMENT RULE IN THE DATA',
      expired: expired + dueSoon,
      expiredMeta: `${expired} EXPIRED · ${dueSoon} DUE IN 30 DAYS`,
      mismatch,
      mismatchMeta: `${mismatch - noWo} WO NOT IN THE LIST · ${noWo} NO WO`,
      actionNeeded: documents.filter((row) => row.status === 'ACTION NEEDED').length,
    };
    return {
      summary,
      // List rows only: the detail (and the contact on it) is sent when one document is opened.
      items: items.slice((page - 1) * pageSize, page * pageSize).map((row) => ({ ...row, detail: undefined })),
      total: items.length,
      page,
      pageSize,
      filters: {
        types: ['ALL DOCUMENT TYPES', ...new Set(documents.map((row) => row.documentType))],
        statuses: ['ANY STATUS', ...new Set(documents.map((row) => row.status))],
        customers: ['ALL CUSTOMERS', ...[...new Set(documents.map((row) => row.customer))].sort()],
        workOrders: ['ALL WORK ORDERS', ...[...new Set(documents.map((row) => row.woNumber))].sort()],
      },
    };
  }

  /** Every document in the current view as CSV. */
  documentsCsv(query: Record<string, string | undefined>) {
    const csv = new ExportService().toCsv(documentRows(query), [
      { key: 'id', header: 'Form #', value: (row) => row.formNumber ?? row.id },
      { key: 'date', header: 'Date', value: (row) => row.submittedAt },
      { key: 'type', header: 'Document type', value: (row) => row.documentType.replace(/_/g, ' ') },
      { key: 'wo', header: 'WO', value: (row) => row.woNumber },
      { key: 'customer', header: 'Customer', value: (row) => row.customer },
      { key: 'technician', header: 'Technician', value: (row) => row.technician ?? '' },
      { key: 'source', header: 'Source', value: (row) => row.source ?? '' },
      { key: 'status', header: 'Status', value: (row) => row.status },
      { key: 'mismatch', header: 'WO mismatch', value: (row) => (row.mismatch ? 'YES' : 'NO') },
      { key: 'expiry', header: 'Earliest expiry / due', value: (row) => row.expiresAt ?? '' },
      { key: 'gps', header: 'GPS', value: (row) => row.gps ?? '' },
    ]);
    return { csv, filename: `compliance-documents-${today()}.csv` };
  }

  /** `reveal`: an admin asked to see the contact phone numbers (else last 4 only). */
  document(id: string, reveal = false) {
    return shownDocument(storedDocument(id), reveal);
  }

  resolveMismatch(id: string, body: { resolution?: string; reason?: string } = {}, actor = 'UNKNOWN USER') {
    const stored = editableDocument(id);
    if (!stored.mismatch) throw new ConflictException(`${id} has no WO mismatch to resolve.`);
    const reason = required(body.reason, 'Reason', 500);
    const row = whole(stored);
    const resolution = body.resolution?.trim() || `CORRECT THE REFERENCE TO ${row.woNumber}`;
    row.mismatch = false;
    row.blocksPayroll = false;
    row.detail.mismatchBanner = null;
    row.detail.payrollBanner = null;
    row.detail.badges = row.detail.badges.filter((badge) => badge !== 'WO MISMATCH' && badge !== 'BLOCKS PAYROLL');
    row.detail.audit.unshift({ title: 'WO MISMATCH RESOLVED', meta: `${resolution} · ${reason} · BY ${actor} · ${stampWithYear()}` });
    return shownDocument(row);
  }

  /** No message goes out from the app: this records that a manager asked the technician, and who did. */
  requestDocument(id: string, actor = 'UNKNOWN USER') {
    const row = whole(editableDocument(id));
    row.detail.audit.unshift({ title: 'MARKED AS REQUESTED FROM THE TECHNICIAN', meta: `BY ${actor} · ${stampWithYear()} · NO MESSAGE IS SENT FROM THE APP` });
    return shownDocument(row);
  }

  waiveDocument(id: string, reason?: string, actor = 'UNKNOWN USER') {
    const stored = editableDocument(id);
    if (!stored.blocksPayroll) throw new ConflictException(`${id} doesn't block payroll, so there is nothing to waive.`);
    const why = required(reason, 'Reason', 500);
    const row = whole(stored);
    row.blocksPayroll = false;
    row.detail.payrollBanner = null;
    row.detail.badges = row.detail.badges.filter((badge) => badge !== 'BLOCKS PAYROLL');
    row.detail.audit.unshift({ title: 'PAYROLL HOLD WAIVED', meta: `${why} · BY ${actor} · ${stampWithYear()}` });
    return shownDocument(row);
  }

  /** `admin`: may see the corrective-action text and search the descriptions (restricted for other roles). */
  incidents(query: Record<string, string | undefined>, admin = false) {
    const q = text(query.q);
    const sort = query.sort ?? 'newest';
    const all = incidents.map(aged);
    let items = all.filter((row) => {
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
      // The client's form text is "RECORDED", not an open action.
      if (query.openActions === 'yes' && !row.detail.actions.some((action) => action.status === 'OPEN')) return false;
      if (!q) return true;
      return [row.id, row.location, row.customer, row.type, row.investigator, row.detail.osha.caseNumber, row.detail.who, admin ? row.detail.what : '']
        .some((part) => text(part).includes(q));
    });
    const rank = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
    // `date` is a display label; sort on the stored day or timestamp, then the id so ties keep one order.
    const when = (row: (typeof items)[number]) => row.detail.when || '';
    const order = (a: IncidentRecord, b: IncidentRecord) => {
      if (sort === 'severity') return rank[a.severity] - rank[b.severity];
      if (sort === 'days') return b.daysOpen - a.daysOpen;
      if (sort === 'overdue') return Number(b.overdue) - Number(a.overdue);
      return 0;
    };
    // Descending (newest, most severe, most days first) unless the list asks for ascending; "oldest" is the older link.
    const flip = query.direction === 'asc' || sort === 'oldest' ? -1 : 1;
    items = [...items].sort((a, b) => flip * (order(a, b) || when(b).localeCompare(when(a)) || b.id.localeCompare(a.id)));
    // Same rule as the safety dashboard: days since the latest recordable, or none when no incident is marked recordable.
    const days = incidents.filter((row) => row.recordable).map((row) => eventDay(row.detail.when) ?? '').filter(Boolean).sort();
    const lastRecordable = days.length ? Date.parse(days[days.length - 1]) : NaN;
    const summary = {
          open: all.filter((row) => row.open).length,
          openMeta: 'INVESTIGATIONS OPEN',
          investigating: all.filter((row) => row.status === 'INVESTIGATING').length,
          nearMiss: all.filter((row) => row.nearMiss).length,
          nearMissMeta: 'MARKED NEAR MISS',
          recordable: all.filter((row) => row.recordable).length,
          recordableMeta: 'NOT ON THE CLIENT FORMS',
          daysSince: Number.isFinite(lastRecordable) ? Math.max(0, Math.round((Date.parse(today()) - lastRecordable) / 86400000)) : null,
          daysMeta: Number.isFinite(lastRecordable) ? 'SINCE THE LAST RECORDABLE' : 'NO OSHA RECORDABLE DATE',
          overdue: all.filter((row) => row.overdue).length,
          overdueMeta: 'PAST DUE',
        };
    const employees = [...new Set(incidents.map((row) => row.investigator).filter((name) => name && name !== '—'))].sort();
    const types = [...new Set(incidents.map((row) => row.type))].sort();
    const locations = [...new Set(incidents.map((row) => row.location))].sort();
    // List fields only: the detail (injury details, narratives) comes from GET incidents/:id.
    const listed = items.map((row) => {
      const listRow = { ...row, detail: undefined }; // left out of the JSON
      return admin ? listRow : maskIncident(listRow);
    });
    return { summary, items: listed, total: items.length, drafts: incidents.filter((row) => row.status === 'DRAFT').length, employees, types, locations };
  }

  /** `reveal`: an admin asked to see the restricted injury details; everyone else gets them masked. */
  incident(id: string, reveal = false) {
    const row = incidents.find((item) => item.id === id);
    if (!row) throw new NotFoundException('Incident not found');
    const ids = incidents.map((item) => item.id);
    const index = ids.indexOf(row.id);
    return {
      ...(reveal ? aged(row) : maskIncident(aged(row))),
      masked: !reveal,
      readOnly: row.source === 'handoff' ? CLIENT_INCIDENT : null,
      position: index + 1,
      total: ids.length,
      previousId: ids[index - 1] ?? null,
      nextId: ids[index + 1] ?? null,
    };
  }

  /** An audit line on an app incident, by the signed-in user (root cause saves). */
  logIncident(id: string, line: string, actor: string) {
    editableIncident(id).detail.audit.unshift({ text: line, meta: `${actor} · ${stampWithYear()}` });
  }

  /** 404 for an unknown incident, 409 for client history; before a write elsewhere (corrective actions, root cause). */
  assertEditable(id: string) {
    editableIncident(id);
  }

  addWitness(id: string, body: { name?: string; statement?: string }, actor: string) {
    const name = required(body.name, 'Witness name').toUpperCase();
    const statement = required(body.statement, 'Statement', 5000);
    const row = editableIncident(id);
    const at = stampWithYear();
    row.detail.witnesses.push({ quote: statement, meta: `${name} · TAKEN BY ${actor} · ${at}` });
    row.detail.audit.unshift({ text: `WITNESS STATEMENT ADDED · ${name}`, meta: `${actor} · ${at}` });
    return this.incident(id);
  }

  /** code: the corrective action created on the Corrective Actions list, so both show the same CA. */
  addCorrective(id: string, body: { text?: string; owner?: string }, code: string, actor: string) {
    const row = editableIncident(id);
    row.detail.actions.push({
      code,
      text: required(body.text, 'Corrective action', 500),
      meta: (body.owner?.trim() || '—').toUpperCase(),
      status: 'OPEN',
    });
    row.detail.audit.unshift({ text: `${code} OPENED`, meta: `${actor} · ${stampWithYear()}` });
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

  saveDraft(body: IncidentReportBody, actor: string) {
    return this.writeIncident(body, true, actor);
  }

  reportIncident(body: IncidentReportBody, actor: string) {
    return this.writeIncident(body, false, actor);
  }

  /** A new report, or a save over the user's own draft; never over a reported or client incident. */
  private writeIncident(body: IncidentReportBody, draft: boolean, actor: string) {
    const existing = body.id ? incidents.find((row) => row.id === body.id) : undefined;
    if (body.id && !existing) throw new NotFoundException('Draft not found');
    if (existing && existing.status !== 'DRAFT') throw new ConflictException(`${existing.id} is not a draft, so it can't be saved over.`);
    // A draft may be incomplete; a report needs its type and description.
    const field = (value: unknown, label: string, max = 200) => (draft && !(typeof value === 'string' && value.trim()) ? '' : required(value, label, max));
    const type = field(body.type, 'Incident type').toUpperCase() || '—';
    const description = field(body.description, 'Description', 5000) || '—';
    const at = body.when?.trim() ? new Date(body.when.trim()) : new Date();
    if (Number.isNaN(at.getTime())) throw new BadRequestException('Date and time must be a valid date and time.');
    if (at.getTime() > Date.now() + 5 * 60_000) throw new BadRequestException("Date and time can't be in the future.");
    const day = today(at);
    const due = body.due?.trim() ? isoDate(body.due.trim()) : undefined;
    const actions = (body.actions ?? []).filter((action): action is { text: string; owner?: string; due?: string } => Boolean(action.text?.trim()));
    // Checked before anything is written, so a bad row can't leave a half-reported incident.
    for (const action of actions) {
      required(action.text, 'Corrective action', 500);
      if (action.due && isoDate(action.due) < today()) throw new BadRequestException("A corrective action's due date can't be in the past.");
    }
    const location = body.location?.trim() || '—';
    const investigator = body.investigator?.trim().toUpperCase() || '—';
    const customer = body.customer?.trim() || '—';
    const recordable = Boolean(body.recordable);
    const stampNow = `${actor} · ${stampWithYear()}`;
    const injury = [
      ['BODY PART', body.bodyPart],
      ['NATURE OF INJURY', body.nature],
      ['TREATMENT', body.treatment],
      ['TREATING FACILITY', body.facility],
    ].flatMap(([label, value]) => (value?.trim() ? [{ label: label!, value: value.trim().toUpperCase() }] : []));
    const row: IncidentRecord = {
      id: existing?.id ?? `INC-${Math.max(4400, ...incidents.filter((item) => /^INC-\d+$/.test(item.id)).map((item) => Number(item.id.slice(4)))) + 1}`,
      location,
      well: location,
      customer,
      type,
      date: `${dayLabel(day)}, ${day.slice(0, 4)}`,
      severity: recordable || body.fatality || body.treatment === 'IN-PATIENT HOSPITALIZATION' ? 'HIGH' : 'MEDIUM',
      investigator,
      rootCause: '—',
      action: actions[0]?.text.trim() || '—',
      status: draft ? 'DRAFT' : 'INVESTIGATING',
      open: !draft,
      nearMiss: type === 'NEAR MISS',
      recordable,
      overdue: false,
      daysOpen: 0,
      due,
      detail: {
        headline: type,
        when: at.toISOString(),
        reported: draft ? undefined : new Date().toISOString(),
        where: [location, customer].filter((part) => part !== '—').join(' · '),
        who: (body.employees ?? []).join(' · ') || '—',
        what: description,
        immediateAction: body.immediate?.trim() || '—',
        summary: [
          { label: 'TYPE', value: type, tone: 'warning' },
          { label: 'INVESTIGATOR', value: investigator },
          { label: 'OSHA', value: recordable ? 'RECORDABLE' : 'NOT RECORDABLE' },
          ...(body.workOrder?.trim() ? [{ label: 'WORK ORDER', value: body.workOrder.trim() }] : []),
          { label: draft ? 'DRAFT BY' : 'REPORTED BY', value: actor },
        ],
        people: [
          ...(body.employees ?? []).map((name) => ({ name, role: 'INVOLVED' })),
          ...(body.discoveredBy?.trim() ? [{ name: body.discoveredBy.trim(), role: 'DISCOVERED BY' }] : []),
          ...(investigator !== '—' ? [{ name: investigator, role: 'INVESTIGATOR' }] : []),
        ],
        witnesses: (body.witnesses ?? []).map((name) => ({ quote: body.statement?.trim() || '—', meta: `${name} · NAMED ON THE REPORT` })),
        facility: injury,
        timeline: [{ time: `${dayLabel(day)}, ${day.slice(0, 4)}`, text: 'INCIDENT DATE AND TIME AS ENTERED' }],
        findings: [],
        // Codes come from the Corrective Actions list when the incident is reported (setActionCodes); a draft has none yet.
        actions: actions.map((action) => ({
          code: '',
          text: action.text.trim(),
          meta: [(action.owner?.trim() || '—').toUpperCase(), action.due ? `DUE ${action.due}` : ''].filter(Boolean).join(' · '),
          status: draft ? 'DRAFT' : 'OPEN',
        })),
        rootCauseNote: 'No root cause analysis yet.',
        photos: [],
        documents: [],
        equipment: body.equipment?.trim() ? [{ name: body.equipment.trim().toUpperCase(), meta: 'AS ENTERED ON THE REPORT', badge: '' }] : [],
        gps: body.coordinates?.trim() || '—',
        osha: {
          banner: body.reportable && body.reportable !== 'NOT REPORTABLE' ? body.reportable : '',
          recordable: recordable ? 'YES' : 'NO',
          caseNumber: '—',
          outcome: body.treatment?.trim().toUpperCase() || '',
          daysAway: Math.max(0, Math.floor(Number(body.daysAway) || 0)),
          daysRestricted: Math.max(0, Math.floor(Number(body.daysRestricted) || 0)),
          log: [],
          report: [],
          amendments: [],
        },
        audit: [{ text: draft ? 'DRAFT SAVED' : 'INCIDENT REPORTED', meta: stampNow }, ...(existing?.detail.audit ?? [])],
      },
    };
    const index = incidents.findIndex((item) => item.id === row.id);
    if (index >= 0) incidents[index] = row;
    else incidents.unshift(row);
    return this.incident(row.id);
  }

  closeIncident(id: string, actor: string) {
    const row = editableIncident(id);
    if (row.status === 'CLOSED') throw new ConflictException(`${id} is already closed.`);
    if (row.status === 'DRAFT') throw new ConflictException(`${id} is a draft; report it before closing the investigation.`);
    row.status = 'CLOSED';
    row.open = false;
    row.detail.audit.unshift({ text: 'INVESTIGATION CLOSED', meta: `${actor} · ${stampWithYear()}` });
    return this.incident(id);
  }

  observations(query: Record<string, string | undefined>) {
    const items = bbsRows(query);
    const atRisk = observations.filter((row) => row.atRisk);
    const monday = weekStart(today());
    const latest = observations.reduce((max, row) => (row.dateOn && row.dateOn > max ? row.dateOn : max), '');
    const summary = {
          thisWeek: observations.filter((row) => row.dateOn && row.dateOn >= monday).length,
          thisWeekMeta: latest ? `LATEST ${dayLabel(latest)}, ${latest.slice(0, 4)}` : 'NO CARDS ON FILE',
          safe: observations.filter((row) => !row.atRisk).length,
          safeMeta: 'SAFE OBSERVATIONS',
          atRisk: atRisk.length,
          atRiskMeta: 'AT-RISK',
          retrains: observations.filter((row) => row.retrain).length,
          retrainsMeta: 'ASSIGNED IN THE APP',
          closed: observations.filter((row) => row.closed).length,
          closedMeta: 'NO FOLLOW-UP NEEDED',
          followUp: observations.filter((row) => !row.closed).length,
        };
    const pageSize = Math.min(100, Math.max(1, Math.floor(Number(query.pageSize)) || 24));
    const page = Math.max(1, Math.floor(Number(query.page)) || 1);
    return { summary, items: items.slice((page - 1) * pageSize, page * pageSize), total: items.length, page, pageSize };
  }

  /** Every card in the current view as CSV. */
  observationsCsv(query: Record<string, string | undefined>) {
    const csv = new ExportService().toCsv(bbsRows(query), [
      { key: 'id', header: 'Card #', value: (row) => row.id },
      { key: 'date', header: 'Date', value: (row) => row.dateOn ?? '' },
      { key: 'observer', header: 'Observer', value: (row) => row.observer },
      { key: 'technician', header: 'Observed worker', value: (row) => row.technician || 'Not recorded' },
      { key: 'well', header: 'Location', value: (row) => row.well },
      { key: 'jobType', header: 'Job type', value: (row) => row.jobType ?? '' },
      { key: 'behavior', header: 'Type', value: (row) => row.behavior },
      { key: 'status', header: 'Classification', value: (row) => row.status },
      { key: 'items', header: 'Items', value: (row) => row.items },
      { key: 'pass', header: 'Safe items', value: (row) => row.pass },
      { key: 'atRisk', header: 'At-risk items', value: (row) => row.atRiskCount },
      { key: 'followUp', header: 'Follow-up', value: (row) => row.followUp },
    ]);
    return { csv, filename: `bbs-${today()}.csv` };
  }

  observation(id: string) {
    const row = observations.find((item) => item.id === id);
    if (!row) throw new NotFoundException('Observation not found');
    return row;
  }

  assignFollowUp(id: string, body: { type?: BbsRecord['follow']['type']; assignedTo?: string; dueDate?: string }, actor: string) {
    const row = editableCard(this.observation(id));
    if (row.closed) throw new ConflictException('This card is closed; it takes no more follow-ups.');
    const type = body.type ?? row.follow.type;
    if (!FOLLOW_TYPES.includes(type)) throw new BadRequestException('Unknown follow-up type.');
    const assignedTo = body.assignedTo == null ? row.follow.assignedTo : String(body.assignedTo).trim().slice(0, 100).toUpperCase();
    const dueDate = body.dueDate ? isoDate(body.dueDate) : row.follow.dueDate;
    if (body.dueDate && dueDate < today()) throw new ConflictException('The due date cannot be in the past.');
    row.follow.type = type;
    row.follow.assignedTo = assignedTo;
    row.follow.dueDate = dueDate;
    row.followUp = type;
    row.retrain = type === 'RETRAIN';
    row.closed = type === 'NONE';
    row.followStatus = type === 'NONE' ? 'CLOSED' : 'OPEN';
    if (type === 'RETRAIN') {
      row.follow.note = `RETRAINING REQUESTED${row.technician ? ` FOR ${row.technician}` : ''}. RECORD THE TRAINING IN HR › TRAINING.`;
    }
    if (type === 'NONE') row.follow.note = 'NO FOLLOW-UP NEEDED';
    const detail = [type === 'NONE' ? 'CLOSED · NO FOLLOW-UP' : `FOLLOW-UP ${type}`, assignedTo && `ASSIGNED TO ${assignedTo}`, dueDate && `DUE ${dueDate}`];
    row.history = [{ text: detail.filter(Boolean).join(' · '), meta: `${actor} · ${stamp()}` }, ...(row.history ?? [])];
    return row;
  }

  policies(query: Record<string, string | undefined>) {
    const q = text(query.q);
    const sort = query.sort ?? 'ack';
    const month = today().slice(0, 7);
    const items = policies.filter((row) => {
      if (query.chip === 'pending' && !row.pendingAck) return false;
      if (query.chip === 'updated' && !row.revisedOn.startsWith(month)) return false;
      if (query.chip === 'draft' && !row.draft) return false;
      if (query.category && query.category !== 'ALL' && row.category !== query.category) return false;
      if (query.status && query.status !== 'ALL' && row.status !== query.status) return false;
      if (query.owner && query.owner !== 'ALL' && row.owner !== query.owner) return false;
      // No audience headcount means nothing is tracked: neither outstanding nor complete.
      if (query.ack === 'partial' && !(row.required > 0 && row.acknowledged < row.required)) return false;
      if (query.ack === 'complete' && !(row.required > 0 && row.acknowledged >= row.required)) return false;
      if (!q) return true;
      return [row.name, row.code, row.category, row.owner, row.note].some((part) => text(part).includes(q));
    });
    const desc = (query.direction ?? (sort === 'revised' || sort === 'effective' ? 'desc' : 'asc')) === 'desc';
    const rate = (row: SafetyPolicy) => (row.required > 0 ? row.acknowledged / row.required : 2);
    items.sort((a, b) => {
      const order =
        sort === 'name' ? a.name.localeCompare(b.name)
        : sort === 'category' ? a.category.localeCompare(b.category)
        : sort === 'revised' ? a.revisedOn.localeCompare(b.revisedOn)
        : sort === 'effective' ? a.effectiveOn.localeCompare(b.effectiveOn)
        : rate(a) - rate(b);
      return (desc ? -order : order) || a.id.localeCompare(b.id);
    });
    const active = policies.filter((row) => row.status === 'ACTIVE');
    const pending = policies.filter((row) => row.pendingAck);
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
      items: items.map((row) => ({ ...row, updatedThisMonth: row.revisedOn.startsWith(month) })),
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

  archivePolicy(id: string, actor = 'UNKNOWN USER') {
    const row = this.policy(id);
    if (row.status === 'ARCHIVED') throw new ConflictException(`${row.code} is already archived.`);
    row.status = 'ARCHIVED';
    row.pendingAck = false;
    row.note = 'ARCHIVED';
    row.versions.unshift({ version: row.version, date: stampWithYear(), state: 'ARCHIVED', ack: '—', owner: actor });
    return row;
  }

  publishPolicy(id: string, actor = 'UNKNOWN USER') {
    const row = this.policy(id);
    if (row.status === 'ARCHIVED') throw new ConflictException(`${row.code} is archived, so it can't be published.`);
    // A draft goes out as its own version; a published policy goes out as the next one.
    if (!row.draft) {
      const next = Number((row.version.match(/(\d+)$/) ?? ['0', '0'])[1]) + 1;
      row.version = `${row.version.split('.')[0] || 'V1'}.${next}`;
    }
    const day = today();
    row.status = 'ACTIVE';
    row.draft = false;
    row.acknowledged = 0;
    row.pendingAck = row.required > 0;
    row.effectiveOn = day;
    row.effectiveDate = dateLabel(day);
    row.revisedOn = day;
    row.lastRevised = dateLabel(day);
    row.note = `PUBLISHED ${row.version}`;
    row.versions.unshift({
      version: row.version,
      date: stampWithYear(),
      state: 'PUBLISHED',
      ack: row.required > 0 ? `0 / ${row.required} ACKNOWLEDGED` : 'NO ACKNOWLEDGEMENTS TRACKED',
      owner: actor,
    });
    return row;
  }

  updatePolicy(id: string, body: { audience?: string; reack?: boolean; deadline?: string }, actor = 'UNKNOWN USER') {
    const row = this.policy(id);
    if (row.status === 'ARCHIVED') throw new ConflictException(`${row.code} is archived, so its settings can't change.`);
    if (body.audience !== undefined && !POLICY_AUDIENCES.includes(body.audience)) throw new BadRequestException(`Audience must be one of: ${POLICY_AUDIENCES.join(', ')}.`);
    if (body.deadline !== undefined && !POLICY_DEADLINES.includes(body.deadline)) throw new BadRequestException(`Deadline must be one of: ${POLICY_DEADLINES.join(', ')}.`);
    const changes = [
      body.audience !== undefined && body.audience !== row.audience && `AUDIENCE ${body.audience}`,
      typeof body.reack === 'boolean' && body.reack !== row.reack && `RE-ACKNOWLEDGEMENT ${body.reack ? 'ON' : 'OFF'}`,
      body.deadline !== undefined && body.deadline !== row.deadline && `DEADLINE ${body.deadline}`,
    ].filter(Boolean);
    if (!changes.length) throw new ConflictException('Nothing changed.');
    if (body.audience !== undefined) row.audience = body.audience;
    if (typeof body.reack === 'boolean') row.reack = body.reack;
    if (body.deadline !== undefined) row.deadline = body.deadline;
    row.history = [{ text: `SETTINGS · ${changes.join(' · ')}`, meta: `${actor} · ${stampWithYear()}` }, ...(row.history ?? [])];
    return row;
  }

  /** The log year asked for (yard year by default); refuses a bad or future year. */
  oshaYear(value: string | undefined) {
    const thisYear = Number(today().slice(0, 4));
    const year = value ? Number(value) : thisYear;
    if (!Number.isInteger(year) || year < 2000 || year > thisYear) throw new BadRequestException('Year is invalid.');
    return year;
  }

  /**
   * The Form 300 log and 300A summary for `year`, with `facts` (that year's hours, headcount and company details) read per request.
   * Injury descriptions are restricted unless an admin asks (`reveal`); privacy cases never show the name (29 CFR 1904.29(b)(6)).
   */
  osha(year: number, query: Record<string, string | undefined>, facts: OshaFacts, reveal = false) {
    const day = today();
    const thisYear = Number(day.slice(0, 4));
    const q = text(query.q);
    const caseDay = (row: OshaCase) => eventDay(incidents.find((item) => item.id === row.incidentId)?.detail.when);
    const shown = (row: OshaCase): OshaCase => ({
      ...row,
      employee: row.privacy ? 'PRIVACY CASE' : row.employee,
      description: reveal ? row.description : 'RESTRICTED',
    });
    const items = oshaCases.filter((row) => row.year === year).map(shown).filter((row) => {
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
    // DART counts days-away and restricted / transfer cases (OSHA).
    const dartCases = yearRows.filter((row) => row.classification === 'DAYS AWAY' || row.classification === 'RESTRICTED / TRANSFER').length;
    const hours = facts.hours;
    const complete = year < thisYear;
    const period = complete ? String(year) : `${year} YEAR TO DATE`;
    // The year's incidents nobody has classified: an empty log would read as a clean year, so no rate is shown.
    const unclassified = incidents.filter((row) => !row.recordable && row.detail.osha.recordable !== 'NO' && eventDay(row.detail.when)?.startsWith(String(year))).length;
    const rated = recordables > 0 || unclassified === 0;
    const trir = rated ? oshaRate(recordables, hours) : null;
    const dart = rated ? oshaRate(dartCases, hours) : null;
    const last = oshaCases
      .map((row) => ({ row, day: caseDay(row) }))
      .filter((item): item is { row: OshaCase; day: string } => Boolean(item.day && item.day <= day))
      .sort((a, b) => b.day.localeCompare(a.day))[0];
    const figure = (cases: number, rate: number | null) =>
      !rated
        ? `— (${unclassified} ${year} INCIDENTS NOT YET CLASSIFIED RECORDABLE OR NOT)`
        : rate == null
          ? `${cases} × 200,000 ÷ — = — (NO HOURS ON FILE FOR ${year})`
          : `${cases} × 200,000 ÷ ${hours.toLocaleString('en-US')} H = ${rate.toFixed(1)}`;
    return {
      year,
      years: [0, 1, 2, 3, 4].map((back) => thisYear - back),
      items,
      locations: [...new Set(oshaCases.map((row) => row.location).filter((value) => value && value !== '—'))].sort(),
      summary: {
        trir,
        dart,
        recordables,
        dartCases,
        unclassified,
        daysSince: last ? Math.round((Date.parse(day) - Date.parse(last.day)) / 86400000) : null,
        lastCase: last ? `${last.row.incidentId} · ${dayLabel(last.day)}, ${last.day.slice(0, 4)}` : null,
        hours: hours > 0 ? hours : null,
        period,
        formula: [
          'TRIR = (RECORDABLE CASES × 200,000) ÷ HOURS WORKED',
          figure(recordables, trir),
          'DART = (DAYS-AWAY + RESTRICTED / TRANSFER CASES × 200,000) ÷ HOURS WORKED',
          figure(dartCases, dart),
          `CASES AND HOURS WORKED · ${period} · HOURS FROM TIME ENTRIES`,
        ].join('\n'),
        chips: {
          daysAway: yearRows.filter((row) => row.classification === 'DAYS AWAY').length,
          other: yearRows.filter((row) => row.classification === 'OTHER RECORDABLE').length,
          restricted: yearRows.filter((row) => row.classification === 'RESTRICTED / TRANSFER').length,
          privacy: yearRows.filter((row) => row.privacy).length,
        },
      },
      company: {
        ...facts,
        hours: hours > 0 ? hours : null,
        period,
        complete,
        // The 300A for a year is certified and posted from Feb 1 to Apr 30 of the next year.
        certifyBy: `FEB 1, ${year + 1}`,
        postWindow: `FEB 1 – APR 30, ${year + 1}`,
      },
      certification: certifications[year] ?? null,
      // Recordable incidents not yet on the log, for "Add case from incident".
      eligibleIncidents: incidents
        .filter((row) => row.recordable && !oshaCases.some((item) => item.incidentId === row.id))
        .map((row) => {
          const on = eventDay(row.detail.when);
          return { id: row.id, label: `${row.id} · ${on ? `${dayLabel(on)}, ${on.slice(0, 4)}` : row.date} · ${row.location}` };
        }),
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

  createObservation(body: { technician?: string; truck?: string; well?: string; behavior?: string; atRisk?: boolean; comment?: string; date?: string }, actor: string) {
    const technician = required(body.technician, 'Technician');
    const behavior = required(body.behavior, 'Behavior observed', 500);
    const atRisk = body.atRisk === true;
    const date = today();
    if (body.date && isoDate(body.date) !== date) throw new ConflictException('A card is dated the day it is logged; back- or forward-dating is not allowed.');
    const row: BbsRecord = {
      id: nextId('BBS-', observations.map((item) => item.id), 5500),
      atRisk,
      technician: technician.toUpperCase(),
      truck: (body.truck?.trim() || '').toUpperCase(),
      observer: actor,
      date: `${dayLabel(date)}, ${date.slice(0, 4)}`,
      dateOn: date,
      history: [{ text: 'CARD LOGGED', meta: `${actor} · ${stamp()}` }],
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

  closeObservation(id: string, actor: string) {
    const row = editableCard(this.observation(id));
    if (row.closed) throw new ConflictException('This card is already closed.');
    row.closed = true;
    row.followStatus = 'CLOSED';
    row.history = [{ text: 'CARD CLOSED', meta: `${actor} · ${stamp()}` }, ...(row.history ?? [])];
    return row;
  }

  setRecordable(id: string, recordable: boolean, actor: string) {
    const row = editableIncident(id);
    if (row.recordable === recordable) throw new ConflictException(`${id} is already marked ${recordable ? 'recordable' : 'not recordable'}.`);
    const onLog = oshaCases.find((item) => item.incidentId === id);
    if (!recordable && onLog) throw new ConflictException(`${id} is on the OSHA 300 log as case ${onLog.id}, so it stays recordable.`);
    row.recordable = recordable;
    row.detail.osha.recordable = recordable ? 'YES' : 'NO';
    row.detail.audit.unshift({ text: recordable ? 'MARKED OSHA RECORDABLE' : 'MARKED NOT RECORDABLE', meta: `${actor} · ${stampWithYear()}` });
    return this.incident(id);
  }

  createPolicy(body: { name?: string; category?: string; owner?: string }, actor = 'UNKNOWN USER') {
    const name = required(body.name, 'Policy name').toUpperCase();
    if (policies.some((item) => item.name === name && item.status !== 'ARCHIVED')) throw new ConflictException(`A policy named ${name} already exists.`);
    const id = nextId('POL-', policies.map((item) => item.id), 0, 3);
    const day = today();
    const owner = (body.owner?.trim() || '—').toUpperCase();
    const row: SafetyPolicy = {
      id,
      code: id,
      name,
      version: 'V1.0',
      // Effective once published.
      effectiveDate: '—',
      effectiveOn: '',
      category: (body.category?.trim() || 'GENERAL').toUpperCase(),
      acknowledged: 0,
      // No employee audience is tracked yet (nothing records acknowledgements), so none is required.
      required: 0,
      lastRevised: dateLabel(day),
      revisedOn: day,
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
      versions: [{ version: 'V1.0', date: stampWithYear(), state: 'DRAFT', ack: '—', owner: actor }],
      history: [{ text: 'DRAFT CREATED', meta: `${actor} · ${stampWithYear()}` }],
    };
    policies.unshift(row);
    return row;
  }

  /** Puts a recordable incident on the 300 log of the year it happened; `actor` is the signed-in user. */
  addOshaCase(body: { incidentId?: string; classification?: string; daysAway?: number; daysRestricted?: number; injuryType?: string }, actor: string) {
    const incidentId = required(body.incidentId, 'Incident');
    const found = incidents.find((item) => item.id === incidentId);
    if (!found) throw new NotFoundException('Incident not found');
    if (oshaCases.some((item) => item.incidentId === incidentId)) throw new ConflictException(`${incidentId} is already on the OSHA log.`);
    // Which incidents are recordable is decided on the incident, not here.
    if (!found.recordable) throw new ConflictException(`${incidentId} is not marked OSHA recordable. Mark it recordable on the incident first.`);
    const classification = body.classification as OshaCase['classification'];
    if (!OSHA_CLASSES.includes(classification)) throw new BadRequestException(`Classification must be one of: ${OSHA_CLASSES.join(', ')}.`);
    const injuryType = (body.injuryType?.trim() || 'INJURY').toUpperCase();
    if (!OSHA_INJURY_TYPES.includes(injuryType)) throw new BadRequestException(`Injury type must be one of: ${OSHA_INJURY_TYPES.join(', ')}.`);
    const incident = whole(found);
    const on = eventDay(incident.detail.when);
    if (!on) throw new ConflictException(`${incidentId} has no incident date, so its log year is unknown.`);
    const days = (value: unknown) => Math.max(0, Math.min(180, Math.floor(Number(value) || 0)));
    const year = Number(on.slice(0, 4));
    const at = stampWithYear();
    const row: OshaCase = {
      id: nextId(`${year}-`, oshaCases.map((item) => item.id), 0, 3),
      year,
      employee: incident.detail.people[0]?.name ?? '—',
      // The incident forms carry no job title.
      title: '—',
      date: dayLabel(on),
      where: incident.location,
      description: incident.detail.what || incident.detail.headline,
      classification,
      daysAway: days(body.daysAway),
      daysRestricted: days(body.daysRestricted),
      injuryType,
      privacy: false,
      incidentId,
      location: incident.well,
      history: [{ text: `ADDED TO THE ${year} 300 LOG · ${classification}`, meta: `${actor} · ${at}` }],
    };
    oshaCases.unshift(row);
    incident.detail.osha.caseNumber = row.id;
    incident.detail.audit.unshift({ text: `ADDED TO OSHA 300 LOG · CASE ${row.id}`, meta: `${actor} · ${at}` });
    return { ...row, description: 'RESTRICTED' };
  }

  /** Records the signed-in admin as the certifier, once per year and only after the year has ended. */
  certify300A(year: number, body: { title?: string }, actor: string) {
    const thisYear = Number(today().slice(0, 4));
    if (!Number.isInteger(year) || year < 2000 || year > thisYear) throw new BadRequestException('Year is invalid.');
    if (year >= thisYear) throw new ConflictException(`The ${year} summary can be certified once the year has ended (from Jan 1, ${year + 1}).`);
    const done = certifications[year];
    if (done) throw new ConflictException(`The ${year} summary was already certified by ${done.name} on ${done.date}.`);
    certifications[year] = { name: actor, title: required(body.title, 'Title').toUpperCase(), date: stampWithYear() };
    return certifications[year];
  }

  replaceDocument(id: string, body: { fileName?: string; url?: string }, actor = 'UNKNOWN USER') {
    const stored = editableDocument(id);
    const fileName = required(body.fileName, 'File name');
    const url = required(body.url, 'File URL', 2000);
    // Only files this API stored (uploads route) — never an arbitrary link.
    if (!url.startsWith('/uploads/') && !isStoredUploadUrl(url)) throw new BadRequestException('Upload the file first.');
    const row = whole(stored);
    const when = `BY ${actor} · ${stampWithYear()}`;
    for (const version of row.detail.versions) if (version.state === 'CURRENT') version.state = 'SUPERSEDED';
    row.detail.versions.unshift({ name: fileName.toUpperCase(), meta: `UPLOADED ${when}`, state: 'CURRENT', url });
    row.detail.fileName = fileName.toUpperCase();
    row.detail.audit.unshift({ title: 'DOCUMENT REPLACED', meta: when });
    return shownDocument(row);
  }

  /** Sets (or clears) a privacy case, with who and when on the case and its incident; the same state twice is refused. */
  markPrivacy(id: string, body: { privacy?: boolean }, actor: string) {
    const row = oshaCases.find((item) => item.id === id);
    if (!row) throw new NotFoundException('OSHA case not found');
    if (typeof body.privacy !== 'boolean') throw new BadRequestException('Privacy must be true or false.');
    if (row.privacy === body.privacy) throw new ConflictException(`${id} is already ${body.privacy ? 'a privacy case' : 'not a privacy case'}.`);
    row.privacy = body.privacy;
    const entry = { text: body.privacy ? 'MARKED PRIVACY CASE' : 'PRIVACY CASE REMOVED', meta: `${actor} · ${stampWithYear()}` };
    row.history = [entry, ...(row.history ?? [])];
    const incident = incidents.find((item) => item.id === row.incidentId);
    if (incident) whole(incident).detail.audit.unshift({ ...entry, text: `OSHA CASE ${id} · ${entry.text}` });
    return { id: row.id, privacy: row.privacy, history: row.history };
  }
}
