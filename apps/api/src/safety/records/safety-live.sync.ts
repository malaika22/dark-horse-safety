import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { r2ObjectUrl, recordPhotosMap, type LinkedPhoto } from '../../common/r2-media';
import { reviewOf } from '../../forms/form-review';
import { appAnswerTo } from '../../forms/form-view';
import type { MobileDefinition } from '../../mobile/mobile-form-schema';
import { applyLiveSafetyOps, withForms } from './safety-ops.service';
import { applyLiveSafetyRecords, safetyDocuments, safetyIncidents, safetyObservations } from './safety-records.service';
import { addDays, dayLabel, eventDay, oshaRate, today } from './safety-input';
import type { OshaFacts } from './safety-library.data';
import { COMPANY_PROFILE } from '../../settings/settings.defaults';
import type { AuditRecord, CorrectiveAction, SafetyDashboard, ToolboxTalk } from './safety-ops.data';
import type { BbsRecord, ComplianceDoc, IncidentRecord } from './safety-records.data';
import { gasReading, permitDay, permitExpiresAt, yardStamp, type PermitRecord } from './permits.data';
import { yardYmd } from '../../common/utils/yard-time.util';
import { exclusive, full, pack, restoreSaved } from './safety-store';
import { dashboardCycle } from '../../hr/pay-cycle/cycle-calendar';
import { cycleWorkOrderGaps, opsPayCycle } from '../../operations/common/cycle-work-orders';

/** Waits between boot sync attempts; the last one repeats until a sync gets through. */
export const SYNC_RETRY_MS = [5_000, 15_000, 60_000, 5 * 60_000];

const PERMIT_DETAIL: Array<keyof PermitRecord> = ['fields', 'sections', 'signoffs', 'history', 'priorOverrides', 'photos'];

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

function monthLabel(iso: unknown) {
  const match = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return String(iso || '');
  return `${MONTHS[Number(match[2]) - 1] || match[2]} ${Number(match[3])}`;
}

/** "JUN 13, 2025": the label with its year, for lists that span years. */
function yearLabel(iso: unknown) {
  const label = monthLabel(iso);
  return /^\d{4}-/.test(String(iso || '')) ? `${label}, ${String(iso).slice(0, 4)}` : label;
}

/** "J. RODRIGUEZ" from "Jose Rodriguez" or "RODRIGUEZ, JOSE"; a Jr / Sr / II suffix stays after the surname. */
export function shortName(name: unknown) {
  const raw = String(name || '').trim();
  const comma = raw.indexOf(',');
  const ordered = comma > 0 ? `${raw.slice(comma + 1)} ${raw.slice(0, comma)}` : raw;
  const parts = ordered.split(/\s+/).filter(Boolean);
  if (!parts.length) return 'UNASSIGNED';
  const suffix = parts.length > 2 && /^(jr|sr|ii|iii|iv)\.?$/i.test(parts[parts.length - 1]) ? ` ${parts.pop()!.replace('.', '')}` : '';
  if (parts.length === 1) return `${parts[0]}${suffix}`.toUpperCase();
  return `${parts[0][0]}. ${parts[parts.length - 1]}${suffix}`.toUpperCase();
}

type PhotoMap = Map<string, LinkedPhoto[]>;

/** The safety screens' photo shape: the form field as the name, the form as the meta line. */
function photoCards(photos: PhotoMap, id: string) {
  return (photos.get(id) ?? []).map((photo) => ({
    url: photo.url,
    name: (photo.columnName || photo.kind || 'PHOTO').toUpperCase(),
    meta: (photo.formName || '').toUpperCase(),
  }));
}

function gpsOf(row: Record<string, unknown>) {
  return row.latitude != null && row.longitude != null ? `${row.latitude}, ${row.longitude}` : null;
}

function asRecord(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

@Injectable()
export class SafetyLiveSync implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(SafetyLiveSync.name);
  private retry?: NodeJS.Timeout;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    void this.sync(0);
  }

  onModuleDestroy() {
    clearTimeout(this.retry);
  }

  /** Loads in the background; if the database isn't answering, tries again later instead of leaving the screens empty. */
  private async sync(attempt: number) {
    if (await exclusive(() => this.load())) return;
    const wait = SYNC_RETRY_MS[Math.min(attempt, SYNC_RETRY_MS.length - 1)];
    this.log.warn(`Safety database sync retrying in ${wait / 1000}s (attempt ${attempt + 2})`);
    this.retry = setTimeout(() => void this.sync(attempt + 1), wait);
    this.retry.unref();
  }

  /** True once both the handoff data and the saved edits are in. */
  private async load() {
    let ok = true;
    try {
      const [safetyPhotos, sitePhotos] = await Promise.all([
        recordPhotosMap(this.prisma, 'dhs_safety_seed'),
        recordPhotosMap(this.prisma, 'dhs_jobsite_compliance_seed'),
      ]);
      const [incidents, observations, audits, documents, mobile, talks] = await Promise.all([
        this.payloads('incident', 500),
        this.payloads('bbs', 1000),
        this.payloads('audit', 200),
        this.compliance(sitePhotos),
        appPermits(this.prisma),
        this.safetyMeetings(),
      ]);
      const incidentRows = incidents.map((row) => mapIncident(row, safetyPhotos));
      const observationRows = observations.map((row) => mapObservation(row, safetyPhotos));
      // Photos and signatures come through the media controller when one audit is opened.
      const auditRows = audits.map((row) => pack(mapAudit(row), ['detail']));
      // Lists, filters and figures read only the other fields; the detail is unpacked when a record is shown.
      for (const row of documents) pack(row, ['detail']);
      // The two biggest reads run one after the other (documents packed first) to keep the boot peak low on the 512 MB instance.
      const permits = await this.permitsFromWorkOrders();
      applyLiveSafetyRecords({ incidents: incidentRows, observations: observationRows, documents });
      const byId = new Map<string, PermitRecord>();
      for (const row of [...mobile, ...permits]) byId.set(row.id, row);
      const permitRows = [...byId.values()].map((row) => pack(row, PERMIT_DETAIL));
      applyLiveSafetyOps({
        permits: permitRows,
        audits: auditRows,
        actions: correctiveActions(incidentRows, auditRows, new Map(incidents.map((row) => [String(row.incident_id || row.id || ''), String(row.incident_date || '').slice(0, 10)]))),
        talks,
      });
      this.log.log(
        `Safety screens reading the database · incidents ${incidents.length} · bbs ${observations.length} · audits ${audits.length} · documents ${documents.length} · jsa/ptw ${byId.size}`,
      );
    } catch (error) {
      this.log.warn(`Safety database sync skipped: ${(error as Error).message}`);
      ok = false;
    }
    // After the handoff data, so dashboard edits win over it.
    try {
      const saved = await restoreSaved(this.prisma);
      this.log.log(`Safety edits restored · ${saved}`);
    } catch (error) {
      this.log.error(`Safety edits not restored; saving is off until a retry gets through: ${(error as Error).message}`);
      ok = false;
    }
    return ok;
  }

  /** Safety meetings signed off in the training records. */
  private async safetyMeetings() {
    const rows = await this.prisma.$queryRaw<MeetingRow[]>`
      SELECT r.id, r.topic, to_char(r."completedAt", 'YYYY-MM-DD') AS day, r.instructor, e."displayName" AS name,
        r."submissionNumber" AS roster, r."issuingBody" AS source, e.id AS "employeeId", CASE WHEN r."submissionNumber" IS NOT NULL THEN r.notes END AS company
      FROM "TrainingRecord" r JOIN "Employee" e ON e.id = r."employeeId"
      WHERE (r.topic ILIKE '%safety meeting%' OR r.topic ILIKE '%toolbox%') AND r."completedAt" IS NOT NULL
      ORDER BY day, name`;
    return toolboxTalks(rows);
  }

  private async payloads(dataset: string, limit: number) {
    const rows = await this.prisma.$queryRaw<Array<{ payload: unknown }>>`
      SELECT payload FROM "HandoffRecord"
      WHERE dataset = ${dataset}
      ORDER BY COALESCE(payload->>'incident_date', payload->>'date', payload->>'observation_date', '') DESC
      LIMIT ${limit}
    `;
    return rows.map((row) => asRecord(row.payload));
  }

  private async compliance(photos: PhotoMap): Promise<ComplianceDoc[]> {
    const air = await this.prisma.$queryRaw<Array<{ payload: unknown }>>`
      SELECT payload FROM "HandoffRecord"
      WHERE dataset = 'air_report'
      ORDER BY COALESCE(payload->>'date', '') DESC
      LIMIT 5000
    `;
    const gear = await this.prisma.$queryRaw<Array<{ payload: unknown }>>`
      SELECT payload FROM "HandoffRecord"
      WHERE dataset = 'equipment_inspection'
      ORDER BY COALESCE(payload->>'date', '') DESC
      LIMIT 5000
    `;
    // The client's DEVON / PAPER documentation submittals; their customer is the work order's (the form has none).
    const submittals = await this.prisma.$queryRaw<Array<{ payload: unknown; customer: string | null }>>`
      SELECT h.payload, c.name AS customer FROM "HandoffRecord" h
      LEFT JOIN "WorkOrder" w ON w.code = h.payload->>'wo_number'
      LEFT JOIN "Customer" c ON c.id = w."customerId"
      WHERE h.dataset = 'supp_document_submittals'
      ORDER BY h.payload->>'submission_date' DESC, h.payload->>'form_name', (h.payload->>'source_row')::int
    `;
    const seen = new Map<string, number>();
    return [
      ...air.map((row) => mapAir(asRecord(row.payload), photos)),
      ...gear.map((row) => mapEquipment(asRecord(row.payload), photos)),
      ...submittals.map((row) => mapSubmittal(asRecord(row.payload), row.customer, seen)),
    ];
  }

  private async permitsFromWorkOrders(): Promise<PermitRecord[]> {
    const rows = await this.prisma.$queryRaw<Array<{ payload: unknown }>>`
      SELECT jsonb_build_object(
        'wo_number', payload->>'wo_number',
        'customer_name', COALESCE(payload->>'customer_name', ''),
        'location_name', COALESCE(payload->>'location_name', ''),
        'job_type', COALESCE(payload->>'job_type', ''),
        'approved_by', COALESCE(payload->>'approved_by', ''),
        'jsa_forms', COALESCE(payload->'jsa_forms', '[]'::jsonb),
        'ptw_forms', COALESCE(payload->'ptw_forms', '[]'::jsonb)
      ) AS payload
      FROM "HandoffRecord"
      WHERE dataset = 'work_order'
        AND (
          (jsonb_typeof(payload->'jsa_forms') = 'array' AND jsonb_array_length(payload->'jsa_forms') > 0)
          OR (jsonb_typeof(payload->'ptw_forms') = 'array' AND jsonb_array_length(payload->'ptw_forms') > 0)
        )
      ORDER BY COALESCE(payload->>'job_date', '') DESC
      LIMIT 4000
    `;
    // JSA extras from the client's supplement (v7.11): the monitor calibration due date the crew wrote, and the form's GPS.
    const jsaExtras = new Map<string, Array<{ label: string; value: string }>>();
    const extraRows = await this.prisma.$queryRaw<Array<{ sub: string; label: string; value: string }>>`
      SELECT payload->>'submission_number' sub, 'MONITOR CALIBRATION DUE' label,
             COALESCE(NULLIF(payload->>'calibration_due_date', ''), payload->>'calibration_due_raw') value
      FROM "HandoffRecord" WHERE dataset = 'supp_jsa_calibration_due_dates'
      UNION ALL
      SELECT payload->>'submission_number', 'GPS', concat(payload->>'latitude', ', ', payload->>'longitude')
      FROM "HandoffRecord"
      WHERE dataset = 'supp_form_gps' AND payload->>'form_name' = 'JOB SAFETY ANALYSIS' AND payload->>'parsed' = 'true'
    `;
    // Hazards per JSA, counted in the database the way the review screen counts them (jsaDetail: distinct job step,
    // hazard and control, plus the ticked "other hazards"), so the list needn't hold the 55k detail rows.
    const hazardRows = await this.prisma.$queryRaw<Array<{ sub: string; hazards: number }>>`
      SELECT payload->>'submission_number' AS sub,
        COUNT(DISTINCT (title, hazard, control)) FILTER (WHERE title <> '' OR hazard <> '')::int
          + COALESCE((array_agg(other ORDER BY (payload->>'source_row')::int) FILTER (WHERE other IS NOT NULL))[1], 0) AS hazards
      FROM (
        SELECT payload,
          CASE WHEN lsr <> '' THEN COALESCE(NULLIF(step, ''), 'STEP NOT COVERED IN LSR') ELSE js END AS title,
          CASE WHEN lsr <> '' THEN phc ELSE hz END AS hazard,
          CASE WHEN lsr <> '' THEN msa ELSE mit END AS control,
          -- "Other hazards" ticked on the form (one per line; NONE is not one)
          CASE WHEN checked IS NOT NULL THEN (SELECT COUNT(*)::int FROM regexp_split_to_table(replace(checked, chr(13), ''), chr(10)) item
            WHERE trim(item) <> '' AND upper(trim(item)) <> 'NONE') END AS other
        FROM (
          SELECT payload,
            COALESCE(NULLIF(trim(payload->'fields'->>'POTENTIAL HAZARDS & CONSEQUENCES'), ''), trim(payload->'fields'->>'HIGH POTENTIAL CONSEQUENCES TASK STEP'), '') AS lsr,
            COALESCE(trim(payload->'fields'->>'HIGH POTENTIAL CONSEQUENCES TASK STEP'), '') AS step,
            COALESCE(trim(payload->'fields'->>'POTENTIAL HAZARDS & CONSEQUENCES'), '') AS phc,
            COALESCE(trim(payload->'fields'->>'MITIGATION / SAFEGUARDS / ACTIONS'), '') AS msa,
            COALESCE(trim(payload->'fields'->>'JOB STEP'), '') AS js,
            COALESCE(trim(payload->'fields'->>'HAZARD'), '') AS hz,
            COALESCE(trim(payload->'fields'->>'MITIGATION'), '') AS mit,
            NULLIF(trim(payload->'fields'->>'CHECK ALL THAT APPLY:'), '') AS checked
          FROM "HandoffRecord" WHERE dataset = 'supp_jsa_details'
        ) r
      ) s GROUP BY 1
    `;
    const hazards = new Map(hazardRows.map((row) => [row.sub, row.hazards]));
    for (const extra of extraRows) {
      if (!extra.value?.trim()) continue;
      const list = jsaExtras.get(extra.sub) ?? [];
      if (!list.some((item) => item.label === extra.label)) list.push({ label: extra.label, value: extra.value.trim().toUpperCase() });
      jsaExtras.set(extra.sub, list);
    }
    // Seed permits from 2026 carry only a summary; their answers, gas readings and crew are in the supplement sheet.
    const bare = rows
      .flatMap((row) => { const list = asRecord(row.payload).ptw_forms; return Array.isArray(list) ? list.map(asRecord) : []; })
      .filter((form) => !Array.isArray(form.personnel) && !Array.isArray(form.atmospheric_readings))
      .map((form) => String(form.submission_number || ''))
      .filter(Boolean);
    const sheetRows = bare.length
      ? await this.prisma.$queryRaw<Array<{ sub: string; fields: unknown }>>`
          SELECT payload->>'submission_number' AS sub, payload->'fields' AS fields FROM "HandoffRecord"
          WHERE dataset = 'supp_permit_to_work_details' AND payload->>'submission_number' = ANY(${bare})
          ORDER BY (payload->>'source_row')::int`
      : [];
    const sheets = new Map<string, Array<Record<string, unknown>>>();
    for (const row of sheetRows) sheets.set(row.sub, [...(sheets.get(row.sub) ?? []), asRecord(row.fields)]);
    const permits: PermitRecord[] = [];
    for (const row of rows) {
      const order = asRecord(row.payload);
      const customer = String(order.customer_name || '');
      const location = String(order.location_name || '');
      const job = String(order.job_type || '');
      for (const form of Array.isArray(order.jsa_forms) ? order.jsa_forms : []) {
        const jsa = mapJsa(asRecord(form), order, customer, location, job);
        jsa.fields.push(...(jsaExtras.get(jsa.id) ?? []));
        jsa.hazards = hazards.get(jsa.id) ?? 0;
        permits.push(jsa);
      }
      for (const form of Array.isArray(order.ptw_forms) ? order.ptw_forms : []) {
        const ptw = asRecord(form);
        const sheet = sheets.get(String(ptw.submission_number || ''));
        permits.push(mapPtw(sheet ? { ...ptwFromSheet(sheet), ...ptw } : ptw, order, customer, location));
      }
    }
    return permits;
  }
}

/** Every form filed in the app, each with the office's decisions on it (forms/form-review). */
export async function appForms(prisma: PrismaService): Promise<PermitRecord[]> {
  // shortcut: reads a row for every form filed in the app (the client's are in memory); page it in SQL when those are tens of thousands.
  const rows = await prisma.safetyFormSubmission.findMany({
    // The handoff's own JSA / PTW copies (load-handoff-links) are already listed from the work orders.
    where: { status: { in: ['SUBMITTED', 'LOCKED'] }, form: { code: { not: { startsWith: 'SF-HANDOFF-' } } } },
    omit: { values: true, meta: true },
    include: { form: { select: { title: true, code: true } }, reviews: { omit: { values: true, meta: true }, orderBy: { decidedAt: 'desc' } } },
    orderBy: { submittedAt: 'desc' },
  });
  const typeOf = ({ form }: (typeof rows)[number]): PermitRecord['type'] => {
    const title = `${form.title} ${form.code}`.toUpperCase();
    return /PERMIT|PTW/.test(title) ? 'PTW' : /JSA|JOB SAFETY/.test(title) ? 'JSA' : 'OTHER';
  };
  // Only a permit says how long it holds, so only a permit's answers are read.
  const permits = rows.filter((row) => typeOf(row) === 'PTW').map((row) => row.id);
  const filled = new Map(
    permits.length ? (await prisma.safetyFormSubmission.findMany({ where: { id: { in: permits } }, select: { id: true, values: true, meta: true } })).map((row) => [row.id, row]) : [],
  );
  return rows.map((row) => {
    const type = typeOf(row);
    const at = row.submittedAt ?? row.createdAt;
    const when = yardYmd(at);
    const { state, round, standing } = reviewOf(row.reviews);
    const waits = !standing && row.status !== 'LOCKED';
    // How long it holds, when the form asks it: read as on the client's permits (mapPtw).
    const answers = filled.get(row.id);
    const { definition } = (answers?.meta ?? {}) as { definition?: MobileDefinition };
    const answer = (...questions: string[]) =>
      Array.isArray(definition?.sections) ? appAnswerTo({ definition, values: (answers?.values ?? {}) as Record<string, unknown> }, questions) : '';
    const start = answer('ENTRY START TIME', 'START TIME', 'JOB START TIME');
    const until = answer('EXPIRATION TIME');
    const expiresAt = permitExpiresAt(when, start, until);
    return permit({
      id: row.code || row.id,
      type,
      wo: row.workOrderCode || '—',
      customer: row.customerName || '—',
      location: row.locationLabel || '—',
      job: row.form.title,
      form: row.form.title,
      person: row.submittedByName ?? '',
      submittedBy: shortName(row.submittedByName),
      // Without a decision: SUBMITTED waits for review; LOCKED is locked on the mobile side, not an approval.
      status: standing ? state : waits ? 'PENDING' : 'LOCKED',
      version: `V${round}`,
      reviewer: standing?.decidedByName ?? '—',
      reviewerMeta: standing ? yardStamp(standing.decidedAt.toISOString()) : waits ? 'IN QUEUE' : '',
      date: permitDay(when),
      dateOn: when,
      submittedWhen: yardStamp(at.toISOString()),
      expiry: expiresAt ? yardStamp(expiresAt) : until,
      expiresAt,
      source: 'mobile',
      submissionId: row.id,
      fields: [
        { label: type === 'PTW' ? 'PERMIT TYPE AND WORK' : 'JOB DESCRIPTION', value: row.form.title },
        { label: 'LOCATION / WELL', value: row.locationLabel || '—' },
        ...(start ? [{ label: 'VALID FROM', value: `${permitDay(when)} · ${start}` }] : []),
        ...(until ? [{ label: 'VALID UNTIL', value: expiresAt ? yardStamp(expiresAt) : until }] : []),
      ],
      history: [
        ...row.reviews.map((review) => ({
          title: `${review.decision === 'APPROVED' ? 'APPROVED' : 'RETURNED FOR CORRECTION'} · V${review.round}`,
          meta: [review.decidedByName, yardStamp(review.decidedAt.toISOString()), review.reason].filter(Boolean).join(' · '),
          badge: review.decision,
        })),
        { title: `SUBMITTED FROM MOBILE · ${row.code}`, meta: `${shortName(row.submittedByName)} · ${yardStamp(at.toISOString())}`, badge: row.status },
      ],
    });
  });
}

/** The JSAs and permits among them: what the review page (/safety/permits/<number>) opens. */
export const appPermits = async (prisma: PrismaService) => (await appForms(prisma)).filter((row) => row.type !== 'OTHER');

function permit(row: Partial<PermitRecord> & Pick<PermitRecord, 'id' | 'type' | 'wo' | 'customer' | 'submittedBy' | 'status'>): PermitRecord {
  return {
    location: '—',
    job: row.type === 'PTW' ? 'PERMIT TO WORK' : 'JOB SAFETY ANALYSIS',
    submittedMeta: '',
    reviewer: '—',
    reviewerMeta: '',
    date: '',
    dateOn: '',
    hazards: 0,
    version: '',
    hardGate: false,
    expiring: false,
    expiry: '',
    expiresAt: '',
    // Worked out per request from expiresAt (permitWindow); these stored flags stay false.
    active: false,
    technician: row.submittedBy,
    truck: '',
    submittedWhen: '',
    overridden: false,
    nonCompliant: false,
    overrideReason: '',
    fields: [],
    sections: [],
    signoffs: [],
    history: [],
    priorOverrides: [],
    photos: [],
    source: 'handoff',
    ...row,
  };
}

/** Corrective actions the client's forms hold: what each incident form says was done, and each failed audit answer. */
export function correctiveActions(incidents: IncidentRecord[], audits: AuditRecord[], incidentDays = new Map<string, string>()): CorrectiveAction[] {
  const base = {
    due: '—',
    dueOn: '',
    overdueDays: 0,
    dueThisWeek: false,
    equipment: '—',
    evidence: [] as CorrectiveAction['evidence'],
    // Client records: read-only (whether they may be edited later is a client question).
    client: true,
  };
  const rows: CorrectiveAction[] = [];
  for (const incident of incidents) {
    for (const item of incident.detail.actions) {
      rows.push({
        ...base,
        // Stable code: the incident page links to /safety/corrective-actions/CA-<incident id>.
        id: `CA-${incident.id}`,
        source: 'INCIDENT',
        sourceRef: incident.id,
        description: item.text,
        owner: incident.investigator,
        ownerName: incident.names?.investigator,
        assignedOn: incidentDays.get(incident.id) ?? '',
        verification: 'NOT RECORDED',
        // Written on the form, never completed or verified in the app: not "closed".
        status: 'RECORDED',
        open: false,
        // Injury forms' actions can describe the treatment next to the employee's name.
        restricted: /INJURY|ILLNESS/i.test(incident.type),
        summary: item.text,
        note: 'Written on the incident form. The form has no due date, completion evidence or verification.',
        history: [{ text: 'LOADED FROM THE CLIENT HANDOFF', meta: incident.detail.summary.find((row) => row.label === 'SOURCE')?.value ?? '' }],
      });
    }
  }
  for (const audit of audits) {
    if (audit.status === 'CLOSED') continue;
    for (const finding of audit.items) {
      if (finding.status !== 'OPEN') continue;
      // The audit screens show the finding as linked to its corrective action.
      finding.action = `CA-${audit.id}-${finding.id}`;
      rows.push({
        ...base,
        id: finding.action,
        source: 'AUDIT',
        sourceRef: `${audit.id} · ${finding.id}`,
        description: finding.text,
        // The audit form names no owner for a failed answer.
        owner: '—',
        assignedOn: audit.dateOn,
        verification: '—',
        status: 'OPEN',
        open: true,
        summary: finding.text,
        note: `Failed answer (${finding.answer}) on the audit form. No corrective action was recorded for it.`,
        history: [{ text: 'LOADED FROM THE CLIENT HANDOFF', meta: audit.name }],
      });
    }
  }
  return rows;
}

type MeetingRow = { id: string; topic: string; day: string; instructor: string | null; name: string | null; roster: string | null; source: string | null; employeeId?: string; company: string | null };

export const ROSTER_READ_ONLY = "Client history: this meeting comes from the client's training rosters and is read-only.";

/** One toolbox talk per safety meeting in the training records (same course, date and instructor). */
export function toolboxTalks(rows: MeetingRow[]): ToolboxTalk[] {
  const groups = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = `${row.topic}|${row.day}|${row.instructor ?? ''}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const perYear = new Map<string, number>();
  return [...groups.values()]
    .sort((a, b) => a[0].day.localeCompare(b[0].day))
    .map((people) => {
      const first = people[0];
      const year = first.day.slice(0, 4);
      const n = (perYear.get(year) ?? 0) + 1;
      perYear.set(year, n);
      return {
        id: `TT-${year}-${String(n).padStart(4, '0')}`,
        date: yearLabel(first.day),
        dateOn: first.day,
        rosterNumber: first.roster ?? undefined,
        source: first.source?.toUpperCase() ?? undefined,
        readOnlyReason: ROSTER_READ_ONLY,
        topic: first.topic.toUpperCase(),
        location: '—',
        facilitator: first.instructor ? shortName(first.instructor) : '—',
        instructor: first.instructor ?? undefined,
        signed: people.length,
        // The rosters list who signed, not who was expected.
        expected: 0,
        status: 'COMPLETE',
        missing: false,
        absences: 0,
        requiredByOperator: false,
        inPacket: false,
        agenda: [],
        notes: 'From the training rosters: everyone listed signed the roster for this meeting.',
        attendance: people.map((person) => ({
          id: person.id,
          employeeId: person.employeeId,
          company: person.company?.toUpperCase() ?? undefined,
          name: shortName(person.name),
          signed: true,
          time: '—',
          gps: '—',
          method: 'TRAINING RECORD',
          role: 'ATTENDEE',
        })),
      };
    })
    .reverse();
}

type DashboardCounts = {
  hoursRolling: number;
  cycle: string;
  bbsTechs: number;
  activeTechs: number;
  inspectionsDone: number;
  inspectionsDue: number;
  trained: number;
  cycleWorkOrders: number;
  docsMissing: number;
};

/** The same day a year earlier (Feb 29 → Mar 1): the rolling 12 months are (that day, today]. */
function yearBefore(day: string) {
  const at = new Date(`${day}T12:00:00Z`);
  at.setUTCFullYear(at.getUTCFullYear() - 1);
  return at.toISOString().slice(0, 10);
}

/** Per request: rolling 12-month hours (yard days, duplicates left out) and this cycle's leading indicators. */
export async function dashboardCounts(prisma: PrismaService, now = new Date()): Promise<DashboardCounts> {
  const day = today(now);
  const [time] = await prisma.$queryRaw<Array<{ rolling: number }>>`
    SELECT COALESCE(SUM(hours), 0)::float AS rolling FROM "TimeEntry"
    WHERE "workDate" > ${yearBefore(day)}::date AND "workDate" <= ${day}::date AND "duplicateOfId" IS NULL`;
  // The cycle every screen opens on, and the payroll staff (NOT_STAFF in hr/employees/staff.ts).
  const { cycle: pay } = await dashboardCycle(prisma, now);
  const start = pay ? pay.startDate.toISOString().slice(0, 10) : addDays(day, -13);
  const end = pay ? pay.endDate.toISOString().slice(0, 10) : day;
  const [cycle] = await prisma.$queryRaw<Array<{ staff: number; bbs: number; done: number; due: number; trained: number }>>`
    WITH staff AS (
      SELECT id, "displayName" FROM "Employee"
      WHERE code NOT LIKE 'EXT-%' AND code NOT LIKE 'TRN-%' AND status <> 'OFFLINE'
    )
    SELECT
      (SELECT COUNT(*)::int FROM staff) AS staff,
      -- Card names map to payroll names through the person name map, as on the employee screens.
      (SELECT COUNT(DISTINCT s.id)::int FROM "HandoffRecord" b
        JOIN "HandoffRecord" m ON m.dataset = 'person_name_map' AND lower(m."recordKey") = lower(b.payload->>'employee_name')
        JOIN staff s ON s."displayName" = m.payload->>'employee_key'
        WHERE b.dataset = 'bbs' AND b.payload->>'date' BETWEEN ${start} AND ${end}) AS bbs,
      (SELECT COUNT(*)::int FROM "FleetInspection"
        WHERE "inspectedAt" >= ${start}::date AND "inspectedAt" < ${end}::date + 1 AND result <> 'NOT_DONE') AS done,
      (SELECT COUNT(*)::int FROM "FleetInspection"
        WHERE COALESCE("inspectedAt", "dueAt") >= ${start}::date AND COALESCE("inspectedAt", "dueAt") < ${end}::date + 1) AS due,
      (SELECT COUNT(*)::int FROM staff s
        WHERE EXISTS (SELECT 1 FROM "TrainingRecord" r WHERE r."employeeId" = s.id AND r."completedAt" IS NOT NULL
                        AND (r."expiryAt" IS NULL OR r."expiryAt" >= now()))) AS trained`;
  // Required docs: the cycle's work orders with their forms filed, as on the operations and HR dashboards.
  const docs = await cycleWorkOrderGaps(prisma, (await opsPayCycle(prisma)).inCycle);
  return {
    hoursRolling: time?.rolling ?? 0,
    cycle: pay?.code ?? `${start} – ${end}`,
    bbsTechs: cycle?.bbs ?? 0,
    activeTechs: cycle?.staff ?? 0,
    inspectionsDone: cycle?.done ?? 0,
    inspectionsDue: cycle?.due ?? 0,
    trained: cycle?.trained ?? 0,
    cycleWorkOrders: docs.total,
    docsMissing: docs.docsMissing,
  };
}

/** The safety dashboard as of this request: the live records (edits included) and this cycle's counts. */
export async function liveDashboard(prisma: PrismaService, now = new Date()) {
  return dashboardFigures(safetyIncidents(), safetyObservations(), safetyDocuments(), withForms(await appPermits(prisma)), await dashboardCounts(prisma, now), now);
}

/** Per request: the 300A year's hours and average headcount from the time entries, and the company details from Settings. */
export async function oshaFacts(prisma: PrismaService, year: number): Promise<OshaFacts> {
  const from = `${year}-01-01`;
  const to = `${year}-12-31`;
  const [time] = await prisma.$queryRaw<Array<{ hours: number; periods: number; average: number | null }>>`
    WITH entries AS (
      SELECT "employeeId", "workDate", hours FROM "TimeEntry"
      WHERE "workDate" BETWEEN ${from}::date AND ${to}::date AND "duplicateOfId" IS NULL
    ), periods AS (
      SELECT c.id, COUNT(DISTINCT e."employeeId") AS n FROM "PayCycle" c
      JOIN entries e ON e."workDate" BETWEEN c."startDate"::date AND c."endDate"::date
      GROUP BY c.id
    )
    SELECT (SELECT COALESCE(SUM(hours), 0)::float FROM entries) AS hours,
           (SELECT COUNT(*)::int FROM periods) AS periods,
           (SELECT AVG(n)::float FROM periods) AS average`;
  const profile = await prisma.companyProfile.findUnique({ where: { id: 'default' } });
  // The Settings placeholders (settings.defaults.ts) are not the client's details.
  const set = (value: string | undefined, placeholder = '') => (value?.trim() && value.trim() !== placeholder ? value.trim() : null);
  const typed = set(profile?.annualAverageEmployees, COMPANY_PROFILE.annualAverageEmployees);
  const periods = time?.periods ?? 0;
  return {
    name: set(profile?.establishmentName) ?? set(profile?.companyName, COMPANY_PROFILE.companyName),
    address: [set(profile?.streetAddress), set(profile?.cityStateZip)].filter(Boolean).join(' · ') || null,
    naics: set(profile?.naicsCode, COMPANY_PROFILE.naicsCode),
    executive: set(profile?.companyExecutive),
    employees: typed ?? (periods ? String(Math.round(time?.average ?? 0)) : null),
    employeesSource: typed ? 'FROM COMPANY PROFILE' : periods ? `CALCULATED · AVERAGE OF ${periods} PAY PERIODS WITH TIME ENTRIES` : 'NO TIME ENTRIES',
    hours: Math.round(time?.hours ?? 0),
  };
}

const datedIncidents = (incidents: IncidentRecord[], day: string) =>
  incidents.map((row) => ({ row, day: eventDay(row.detail.when) })).filter((item): item is { row: IncidentRecord; day: string } => Boolean(item.day && item.day <= day));
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

/** The newest incident marked recordable, and how many days ago it was; null when none is marked. */
export function lastRecordable(incidents: IncidentRecord[], now = new Date()) {
  const day = today(now);
  const last = datedIncidents(incidents, day).filter((item) => item.row.recordable).sort((a, b) => b.day.localeCompare(a.day))[0];
  return last ? { id: last.row.id, day: last.day, days: daysBetween(last.day, day) } : null;
}

/** The safety dashboard from the records as they are now; "this cycle" is the pay cycle every screen opens on (dashboardCycle()). */
export function dashboardFigures(
  incidents: IncidentRecord[],
  observations: BbsRecord[],
  documents: ComplianceDoc[],
  permits: PermitRecord[],
  counts: DashboardCounts,
  now = new Date(),
): SafetyDashboard {
  const day = today(now);
  const year = day.slice(0, 4);
  const from = yearBefore(day);
  const dated = datedIncidents(incidents, day);
  const rolling = dated.filter((item) => item.day > from);
  const recordable = rolling.filter((item) => item.row.recordable).map((item) => item.row);
  // Incidents nobody has classified yet: a rate of 0 would read as a clean record.
  const unclassified = rolling.filter((item) => !item.row.recordable && item.row.detail.osha.recordable !== 'NO').length;
  const dartCases = recordable.filter((row) => row.detail.osha.daysAway > 0 || row.detail.osha.daysRestricted > 0).length;
  const rated = recordable.length > 0 || unclassified === 0;
  const last = lastRecordable(incidents, now);
  // At-risk cards from the last 30 yard days, by the at-risk items ticked on them.
  const bbsFrom = addDays(day, -29);
  const cards = observations.filter((row) => row.atRisk && row.dateOn && row.dateOn >= bbsFrom && row.dateOn <= day);
  const behaviours = new Map<string, number>();
  for (const row of cards) {
    const items = (full(row).scorecard ?? []).flatMap((group) => group.rows.filter((item) => item.result === 'AT-RISK').map((item) => item.label));
    for (const name of new Set(items.length ? items : [row.behavior.toUpperCase()])) behaviours.set(name, (behaviours.get(name) ?? 0) + 1);
  }
  const thisYear = dated.filter((item) => item.day.startsWith(year)).map((item) => item.row);
  const open = thisYear.filter((row) => row.open).length;
  const closed = thisYear.filter((row) => !row.open && row.status === 'CLOSED').length;
  return {
    record: {
      daysSince: last?.days ?? null,
      since: last ? `${dayLabel(last.day)}, ${last.day.slice(0, 4)} · ${last.id}` : 'NO INCIDENT MARKED RECORDABLE',
      trir: rated ? oshaRate(recordable.length, counts.hoursRolling) : null,
      dart: rated ? oshaRate(dartCases, counts.hoursRolling) : null,
      recordables: recordable.length,
      ytd: thisYear.filter((row) => row.recordable).length,
      unclassified,
      hours: counts.hoursRolling > 0 ? `${Math.round(counts.hoursRolling).toLocaleString('en-US')} H` : null,
      dartCases,
    },
    incidents: {
      logged: thisYear.length,
      open,
      recordable: thisYear.filter((row) => row.recordable).length,
      closed,
      // Imported incidents carry no open / closed status on the source form.
      noStatus: thisYear.length - open - closed,
    },
    leading: {
      bbs: `${counts.bbsTechs}/${counts.activeTechs}`,
      inspections: counts.inspectionsDue ? `${Math.round((counts.inspectionsDone / counts.inspectionsDue) * 100)}%` : '—',
      training: `${counts.trained}/${counts.activeTechs}`,
      jsaRejected: permits.filter((row) => row.status === 'REJECTED').length,
      cycle: counts.cycle,
    },
    behaviours: {
      from: bbsFrom,
      to: day,
      cards: cards.length,
      items: [...behaviours.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 5)
        .map(([name, count]) => ({ name: name.toUpperCase(), count })),
    },
    documents: {
      // The imported records are all on file by definition; what can be missing is a work order's forms.
      submitted: counts.cycleWorkOrders
        ? `${Math.round(((counts.cycleWorkOrders - counts.docsMissing) / counts.cycleWorkOrders) * 100)}% ${counts.cycleWorkOrders - counts.docsMissing} of ${counts.cycleWorkOrders} work orders filed`
        : '—',
      missing: counts.docsMissing,
      // Same rule as the Safety Forms list's "Expired or due in 30 days", as of today (yard time).
      expiring: documents.filter((row) => row.expiresOn && row.expiresOn <= addDays(day, 30)).length,
      mismatch: documents.filter((row) => row.mismatch).length,
    },
  };
}

/** Other forms the handoff ties to this incident (e.g. the accident investigation of the same event). */
export function relatedRecords(list: unknown): Array<{ name: string; meta: string }> {
  if (!Array.isArray(list)) return [];
  return list
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .map((item) => ({
      name: [textOf(item.source_form) || 'RELATED FORM', textOf(item.submission_number)].filter(Boolean).join(' · '),
      meta: [textOf(item.relation).replace(/_/g, ' ').toUpperCase(), textOf(item.incident_date), textOf(item.incident_type)]
        .filter(Boolean)
        .join(' · '),
    }));
}

export function mapIncident(row: Record<string, unknown>, photos: PhotoMap): IncidentRecord {
  const id = String(row.incident_id || row.id || '');
  const gps = gpsOf(row) ?? '—';
  const investigator = row.investigator ? shortName(row.investigator) : '—';
  const source = String(row.source_form || 'HANDOFF');
  const flags = Array.isArray(row.qa_flags) ? row.qa_flags.map((flag) => String(flag).replace(/_/g, ' ').toUpperCase()).filter(Boolean) : [];
  // Signatures are sign-offs, not evidence photos; the form field says who signed (investigator, supervisor, HSE).
  const media = photos.get(id) ?? [];
  const cards = photoCards(photos, id);
  const signed = media.map((photo) => photo.kind === 'signature');
  return {
    id,
    source: 'handoff',
    location: String(row.location || row.customer_name || '—'),
    // Most forms name no site but carry the form's GPS.
    well: String(row.location || (gps !== '—' ? `GPS ${gps}` : '—')),
    customer: String(row.customer_name || '—'),
    type: String(row.incident_type || 'INCIDENT'),
    date: yearLabel(row.incident_date),
    severity: row.employee_hospitalized ? 'HIGH' : 'MEDIUM',
    // The form's investigator only; the employee involved is not the investigator.
    investigator,
    names: { investigator: plain(row.investigator) || undefined, supervisor: plain(row.supervisor) || undefined },
    rootCause: String(row.root_cause || '—'),
    action: String(row.corrective_actions || '—'),
    status: 'RECORDED',
    open: false,
    nearMiss: Boolean(row.near_miss),
    recordable: false,
    overdue: false,
    daysOpen: 0,
    detail: {
      headline: String(row.description || row.incident_type || id),
      when: String(row.incident_date || ''),
      reported: String(row.reported_date || ''),
      where: String(row.location || row.customer_name || ''),
      who: String(row.employee_name || ''),
      what: String(row.description || ''),
      // The forms have no immediate-action field (corrective_actions is listed under corrective actions).
      immediateAction: '',
      summary: [
        { label: 'TYPE', value: String(row.incident_type || '') },
        { label: 'CUSTOMER', value: String(row.customer_name || '—') },
        { label: 'INVESTIGATOR', value: investigator },
        ...(row.supervisor ? [{ label: 'SUPERVISOR', value: shortName(row.supervisor) }] : []),
        ...(row.classification ? [{ label: 'CLASSIFICATION', value: String(row.classification).toUpperCase() }] : []),
        { label: 'REPORTED', value: row.reported_date ? yearLabel(row.reported_date) : '—' },
        { label: 'SOURCE', value: source },
        ...flags.map((flag) => ({ label: 'QA FLAG', value: flag, tone: 'warning' })),
      ],
      people: row.employee_name ? [{ name: String(row.employee_name), role: 'EMPLOYEE' }] : [],
      witnesses: [],
      facility: row.body_parts_injured ? [{ label: 'BODY PART', value: String(row.body_parts_injured) }] : [],
      timeline: [
        { time: yearLabel(row.incident_date), text: 'INCIDENT DATE ON THE FORM' },
        ...(row.reported_date ? [{ time: yearLabel(row.reported_date), text: `REPORTED · ${source}` }] : []),
      ],
      findings: row.root_cause ? [{ text: String(row.root_cause), note: 'FROM THE SUBMITTED FORM', tone: 'warning' }] : [],
      // Same code and owner as the Corrective Actions list (correctiveActions above).
      actions: row.corrective_actions ? [{ code: `CA-${id}`, text: String(row.corrective_actions), meta: investigator, status: 'RECORDED' }] : [],
      rootCauseNote: String(row.root_cause || 'No root cause was written on the form.'),
      photos: cards.filter((_, index) => !signed[index]),
      signatures: cards.filter((_, index) => signed[index]),
      documents: relatedRecords(row.related_records),
      equipment: /[a-z0-9]{2}/i.test(String(row.equipment_involved || '')) ? [{ name: String(row.equipment_involved), meta: 'AS WRITTEN ON THE FORM', badge: '' }] : [],
      gps,
      osha: {
        banner: 'The incident forms have no OSHA recordable field, so this incident is not classified.',
        recordable: 'NOT CLASSIFIED',
        // No OSHA 300 case exists until one is added on the OSHA log.
        caseNumber: '—',
        outcome: String(row.classification || '').toUpperCase(),
        daysAway: 0,
        daysRestricted: 0,
        log: [],
        report: [],
        amendments: [],
      },
      audit: [{ text: 'LOADED FROM THE CLIENT HANDOFF', meta: [source, row.reported_date ? `REPORTED ${yearLabel(row.reported_date)}` : ''].filter(Boolean).join(' · '), badge: 'HANDOFF' }],
    },
  };
}

export const BBS_READ_ONLY = "Client history: this card comes from the client's BBS records and is read-only.";

export function mapObservation(row: Record<string, unknown>, photos: PhotoMap): BbsRecord {
  const atRisk = String(row.classification || '').toUpperCase() === 'AT-RISK';
  const labels = Array.isArray(row.at_risk_items) ? row.at_risk_items.map((item) => String(item || '')).filter(Boolean) : [];
  // The card lists only its at-risk items; safe ones are a count (safe_item_count).
  const safe = Math.max(0, Math.floor(Number(row.safe_item_count) || 0));
  const rows = labels.map((label) => ({ label: label.toUpperCase(), result: 'AT-RISK' as const }));
  const id = String(row.observation_id || row.id || '');
  const media = photos.get(id) ?? [];
  const cards = photoCards(photos, id);
  return {
    id,
    atRisk,
    // The card names the observer only (employee_name is the observer on every card).
    technician: '',
    truck: '',
    observer: shortName(row.observer || row.employee_name),
    observerName: plain(row.observer || row.employee_name) || undefined,
    customer: plain(row.customer_name) || undefined,
    site: plain(row.location) || undefined,
    date: yearLabel(row.date),
    dateOn: String(row.date || '').slice(0, 10),
    well: String(row.location || row.customer_name || '—'),
    behavior: String(row.observation_type || row.job_type || 'OBSERVATION'),
    followUp: atRisk ? 'NOT RECORDED' : 'NONE',
    followStatus: atRisk ? 'NOT RECORDED' : 'NONE',
    status: atRisk ? 'AT-RISK' : 'SAFE',
    closed: !atRisk,
    retrain: false,
    items: safe + rows.length,
    pass: safe,
    atRiskCount: rows.length,
    na: 0,
    scorecard: rows.length ? [{ group: String(row.job_type || 'OBSERVATION'), rows }] : [],
    follow: { type: 'NONE', assignedTo: '', dueDate: '', note: '' },
    readOnlyReason: BBS_READ_ONLY,
    jobType: row.job_type ? String(row.job_type).toUpperCase() : undefined,
    linked: row.customer_name ? [{ label: String(row.customer_name), meta: String(row.location || ''), badge: 'CUSTOMER' }] : [],
    photos: cards.filter((_, index) => media[index].kind !== 'signature'),
    signatures: cards.filter((_, index) => media[index].kind === 'signature'),
    gps: gpsOf(row) ?? '—',
    comment: String(row.comments || ''),
  };
}

// Questions where NO is the good answer, so YES is the failure. Client question: confirm the list.
const AUDIT_NO_IS_PASS = new Set(['IS THERE ANY ADDITIONAL EQUIPMENT REQUIRING INSPECTION?']);

/** A checklist answer is a finding only when it failed: NO, or YES on a question where NO is good. YES and N/A pass. */
export function auditAnswerStatus(question: string, answer: string) {
  const q = question.trim().toUpperCase();
  const a = answer.trim().toUpperCase();
  const fail = AUDIT_NO_IS_PASS.has(q) ? 'YES' : 'NO';
  if (a === fail) return 'OPEN';
  return a === 'YES' || a === 'NO' ? 'PASS' : 'N/A';
}

const SIGNER_FIELDS: Array<[string, string]> = [
  ['supervisor_name', 'SUPERVISOR'],
  ['operator_name', 'OPERATOR'],
  ['hunt_pic', 'CUSTOMER PIC'],
];

const fieldLabel = (key: string) => key.replace(/_\d+$/, '').replace(/_/g, ' ').toUpperCase();
const plain = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '');

export function mapAudit(row: Record<string, unknown>): AuditRecord {
  const findings = Array.isArray(row.findings) ? row.findings : [];
  const items = findings.map((item, index) => {
    const finding = asRecord(item);
    const text = String(finding.question || finding.text || '');
    const answer = String(finding.answer || '').toUpperCase();
    return { id: `F-${index + 1}`, text, answer, status: auditAnswerStatus(text, answer) };
  });
  const open = items.filter((item) => item.status === 'OPEN').length;
  const form = asRecord(row.form_fields);
  const checks = Array.isArray(row.equipment_checks) ? row.equipment_checks.map(asRecord) : [];
  return {
    id: String(row.audit_id || row.id || ''),
    name: String(row.source_form || row.audit_id || 'AUDIT'),
    type: String(row.audit_scope || '').toUpperCase() === 'INTERNAL' ? 'INTERNAL' : 'CUSTOMER',
    auditor: row.auditor ? shortName(row.auditor) : '—',
    dateOn: String(row.date || '').slice(0, 10),
    scope: String(row.location || row.audit_scope || ''),
    findings: open,
    questions: items.length,
    open,
    status: open ? 'OPEN' : 'CLOSED',
    formStatus: String(row.status || '').toUpperCase(),
    client: true,
    items,
    detail: {
      names: { auditor: plain(row.auditor) || undefined, employeeAudited: plain(row.employee_audited) || undefined },
      wo: plain(row.wo_number) || '—',
      employeeAudited: row.employee_audited ? shortName(row.employee_audited) : '—',
      asset: plain(row.asset_on_location) || '—',
      company: plain(row.company_audited) || '—',
      comments: plain(row.comments),
      issues: Array.isArray(row.issues) ? row.issues.map(plain).filter(Boolean) : [],
      // Signature links are images (shown through the media controller); the names are the signers.
      fields: Object.entries(form)
        .filter(([key, value]) => plain(value) && !/^https?:/i.test(plain(value)) && !SIGNER_FIELDS.some(([name]) => name === key))
        .map(([key, value]) => ({ label: fieldLabel(key), value: plain(value) })),
      signers: [
        ...(row.auditor ? [{ role: 'AUDITOR', name: shortName(row.auditor) }] : []),
        ...SIGNER_FIELDS.filter(([key]) => plain(form[key])).map(([key, role]) => ({ role, name: shortName(form[key]) })),
      ],
      checks: checks.map((check) => {
        const entries = Object.entries(check).filter(([key, value]) => key !== 'check' && plain(value));
        const pick = (pattern: RegExp) => plain(entries.find(([key]) => pattern.test(key))?.[1]);
        return {
          check: plain(check.check) || 'CHECK',
          serial: pick(/serial/),
          condition: pick(/^overall_condition/),
          answers: entries.filter(([key]) => !/serial|^overall_condition/.test(key)).map(([key, value]) => ({ label: fieldLabel(key), value: plain(value) })),
        };
      }),
    },
  };
}

/** Item conditions that mean the inspected equipment isn't fit for use until something is done. */
const ACTION_CONDITIONS = new Set(['OUT OF SERVICE', 'REQUIRES REPAIR', 'REQUIRES SERVICE', 'FAIL']);

function complianceDoc(row: {
  id: string;
  kind: ComplianceDoc['kind'];
  woNumber: string;
  documentType: string;
  customer: string;
  submittedAt: string;
  technician: string;
  gps: string | null;
  photos: ReturnType<typeof photoCards>;
  /** The client form the record came from. */
  source: string;
  /** Items marked OUT OF SERVICE / REQUIRES REPAIR / REQUIRES SERVICE / FAIL (forms with an item list only). */
  needsAction?: number;
  /** The form names a WO that isn't in the client's work order list. */
  woUnknown?: boolean;
  expiry?: { on: string; label: string } | null;
  extra?: Array<{ label: string; value: string }>;
  table?: ComplianceDoc['detail']['table'];
}): ComplianceDoc {
  const { photos, extra = [], table = null, needsAction, woUnknown = false, expiry = null, ...doc } = row;
  const noWo = !row.woNumber || row.woNumber === '—';
  const mismatch = noWo || woUnknown;
  const status = needsAction ? 'ACTION NEEDED' : 'SUBMITTED';
  return {
    ...doc,
    formNumber: row.id,
    status,
    blocksPayroll: false,
    missing: false,
    // At load; the lists and the dashboard work it out per request.
    expiring: Boolean(expiry && expiry.on <= addDays(today(), 30)),
    mismatch,
    expiresAt: expiry?.label ?? null,
    expiresOn: expiry?.on ?? null,
    detail: {
      subtitle: `${row.documentType} · ${row.woNumber} · ${row.customer}`,
      badges: [status, ...(mismatch ? ['WO MISMATCH'] : [])],
      payrollBanner: null,
      mismatchBanner: noWo ? 'NO WORK ORDER ON THIS FORM.' : woUnknown ? `WO ${row.woNumber} ISN'T IN THE CLIENT'S WORK ORDER LIST.` : null,
      fileName: row.documentType,
      preview: [
        { label: 'TECHNICIAN', value: row.technician || '—' },
        { label: 'DATE', value: row.submittedAt || '—' },
        ...extra.filter((item) => item.value),
      ],
      fields: [
        { label: 'DOCUMENT TYPE', value: row.documentType },
        { label: 'WORK ORDER', value: row.woNumber || '—', badge: mismatch ? 'WO MISMATCH' : undefined },
        { label: 'CUSTOMER', value: row.customer || '—' },
        { label: 'SOURCE', value: row.source },
        ...(needsAction === undefined ? [] : [{ label: 'ITEMS NEEDING ACTION', value: String(needsAction), badge: needsAction ? 'ACTION NEEDED' : undefined }]),
        ...(table || expiry ? [{ label: 'EARLIEST EXPIRY / DUE DATE', value: expiry?.label ?? 'NO READABLE DATE ON THE FORM' }] : []),
      ],
      versions: [],
      audit: [{ title: 'FORM SUBMITTED · CLIENT RECORD', meta: [row.submittedAt, row.technician && shortName(row.technician)].filter(Boolean).join(' · '), badge: 'CLIENT' }],
      photos,
      table,
    },
  };
}

/** Turns a form's repeated rows into one table, with a column for every field filled on any row. */
export function recordTable(title: string, list: unknown): ComplianceDoc['detail']['table'] {
  const rows = (Array.isArray(list) ? list : []).map(asRecord);
  const shown = (value: unknown) => value !== null && value !== undefined && String(value).trim() !== '';
  const keys = [...new Set(rows.flatMap((item) => Object.keys(item).filter((key) => shown(item[key]) && typeof item[key] !== 'object')))];
  if (!rows.length || !keys.length) return null;
  return {
    title: `${title} · ${rows.length}`,
    columns: keys.map((key) => key.replace(/_/g, ' ').toUpperCase()),
    rows: rows.map((item) => keys.map((key) => (shown(item[key]) ? String(item[key]) : '—'))),
  };
}

const textOf = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '');
const answer = (value: unknown) => (typeof value === 'boolean' ? (value ? 'YES' : 'NO') : textOf(value));

/**
 * An expiry or due date as the client typed it, read only when it names a day, or a month with a 4-digit year:
 * "2026-04-30", "4/30/2026", "4/30/26", "04/2027", "April 2026", "Apr-2026" (a month reads as its last day).
 * "8/24", "2020-2024", "N/A" and bare years stay unread (null): they could mean more than one date.
 */
export function expiryDate(value: unknown): string | null {
  const text = textOf(value).toUpperCase();
  const ymd = (y: number, m: number, d?: number) => {
    if (m < 1 || m > 12 || y < 1990 || y > 2100) return null;
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const day = d ?? last;
    if (day < 1 || day > last) return null;
    return `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  };
  let m = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})$/);
  if (m) return ymd(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[1], +m[2]);
  m = text.match(/^(\d{1,2})[/.-](\d{4})$/);
  if (m) return ymd(+m[2], +m[1]);
  m = text.match(/^([A-Z]{3,9})\.?[\s,-]*(\d{4})$/);
  const month = m ? MONTHS.indexOf(m[1].slice(0, 3)) : -1;
  return m && month >= 0 ? ymd(+m[2], month + 1) : null;
}

/** The earliest readable expiry / due date, shown as the client wrote it with the field it came from. */
export function formExpiry(values: Array<{ label: string; value: unknown }>) {
  let best: { on: string; label: string } | null = null;
  for (const { label, value } of values) {
    const on = expiryDate(value);
    if (on && (!best || on < best.on)) best = { on, label: `${textOf(value)} · ${label}` };
  }
  return best;
}

/** Which signatures the form carries ("TECHNICIAN · COMPANY REP"); the images are in the photos. */
function signedBy(other: Record<string, unknown>) {
  const names = Object.keys(other)
    .filter((key) => /signature/i.test(key) && textOf(other[key]))
    .map((key) => key.replace(/signature/gi, '').replace(/_+/g, ' ').trim().toUpperCase() || 'SIGNED');
  return [...new Set(names)].join(' · ');
}

function mapAir(row: Record<string, unknown>, photos: PhotoMap): ComplianceDoc {
  const id = String(row.report_id || row.id || '');
  return complianceDoc({
    id,
    kind: 'air',
    gps: gpsOf(row),
    photos: photoCards(photos, id),
    woNumber: String(row.wo_number || '—'),
    woUnknown: row.wo_in_seed === false,
    documentType: String(row.monitoring_type || 'AIR QUALITY'),
    customer: String(row.company || '—'),
    submittedAt: String(row.date || ''),
    technician: String(row.technician || ''),
    source: 'CLIENT FORM',
    extra: [
      { label: 'LOCATION', value: textOf(row.location) },
      { label: 'CONTACT', value: textOf(row.contact) },
      { label: 'EQUIPMENT', value: (Array.isArray(row.equipment) ? row.equipment : []).map(textOf).filter(Boolean).join(', ') },
      { label: 'EQUIPMENT INSPECTED AND CALIBRATED', value: answer(row.equipment_inspected_and_calibrated) },
      { label: 'SIGNED', value: signedBy(asRecord(row.other_fields)) },
      { label: 'COMMENTS', value: textOf(row.comments) },
    ],
    table: recordTable('Readings', row.readings),
  });
}

function mapEquipment(row: Record<string, unknown>, photos: PhotoMap): ComplianceDoc {
  const id = String(row.inspection_id || row.id || '');
  const items = (Array.isArray(row.items) ? row.items : []).map(asRecord);
  const other = asRecord(row.other_fields);
  const gas = [['O2', 'oxygen'], ['CO', 'carbon_monoxide'], ['H2S', 'hydrogen_sulfide'], ['METHANE', 'methane'], ['NITROGEN', 'nitrogen'], ['TEMP', 'temperature']]
    .filter(([, key]) => textOf(other[key]))
    .map(([label, key]) => `${label} ${textOf(other[key])}`)
    .join(' · ');
  return complianceDoc({
    id,
    kind: 'site',
    gps: gpsOf(row),
    photos: photoCards(photos, id),
    woNumber: String(row.wo_number || '—'),
    woUnknown: row.wo_in_seed === false,
    documentType: String(row.inspection_category || 'SITE EQUIPMENT INSPECTION'),
    customer: String(row.customer || '—'),
    submittedAt: String(row.date || ''),
    technician: String(row.technician || ''),
    source: 'CLIENT FORM',
    needsAction: items.filter((item) => ACTION_CONDITIONS.has(textOf(item.condition).toUpperCase().replace(/\s+/g, ' '))).length,
    // Hydro, six-year and manufacture dates are when a test was done, not when one is due.
    expiry: formExpiry([
      ...items.flatMap((item) => [
        { label: 'EXPIRATION DATE', value: item.expiration_date },
        { label: 'ANNUAL DUE DATE', value: item.annual_due_date },
      ]),
      { label: 'CAL GAS EXPIRATION', value: other.expiration_date },
    ]),
    extra: [
      { label: 'INSPECTION DATE', value: textOf(row.inspection_date) },
      { label: 'LOCATION', value: textOf(row.location) },
      { label: 'RIG', value: textOf(row.rig_number) },
      { label: 'JOB NUMBER', value: textOf(row.job_number) },
      { label: 'FORM VARIANT', value: textOf(row.customer_variant) },
      { label: 'CONTACT', value: textOf(row.contact) },
      { label: 'APPROVED BY', value: textOf(row.approved_by) },
      { label: 'CAL GAS LOT', value: textOf(other.lot_number) },
      { label: 'CAL GAS EXPIRATION', value: textOf(other.expiration_date) },
      { label: 'CAL GAS READINGS', value: gas },
      { label: 'SIGNED', value: signedBy(other) },
      { label: 'COMMENTS', value: textOf(row.comments) },
    ],
    table: recordTable('Items inspected', row.items),
  });
}

/** A DEVON / PAPER documentation submittal: photos of the paper JSA, H2S or confined space plan for a work order. */
function mapSubmittal(row: Record<string, unknown>, customer: string | null, seen: Map<string, number>): ComplianceDoc {
  const fields = asRecord(row.fields);
  const paper = /^PAPER/i.test(textOf(row.form_name));
  // A paper submittal lists one row per document, under one number.
  const base = `${paper ? 'PDS ' : ''}${textOf(row.submission_number)}`;
  const n = (seen.get(base) ?? 0) + 1;
  seen.set(base, n);
  const [lat, lng] = textOf(fields.LOCATION).split(',').map((part) => part.trim());
  const coord = /^-?\d+(\.\d+)?$/;
  return complianceDoc({
    id: n === 1 ? base : `${base}-${n}`,
    kind: 'submittal',
    gps: coord.test(lat ?? '') && coord.test(lng ?? '') ? `${lat}, ${lng}` : null,
    photos: (Array.isArray(row.photo_storage_keys) ? row.photo_storage_keys : []).flatMap((key, index) => {
      const url = r2ObjectUrl(textOf(key));
      return url ? [{ url, name: `DOCUMENT #${index + 1}`, meta: textOf(row.form_name).toUpperCase() }] : [];
    }),
    // As typed when it matches no work order (wo_number is then blank).
    woNumber: textOf(row.wo_number) || textOf(row.wo_raw) || '—',
    woUnknown: textOf(row.wo_match_status) === 'wo_not_in_seed',
    documentType: `${textOf(fields['DOCUMENTATION TYPE']).toUpperCase() || 'DOCUMENT'} · DOCUMENTATION SUBMITTAL`,
    customer: customer || '—',
    submittedAt: textOf(row.submission_date),
    technician: textOf(row.employee_name),
    source: paper ? 'PAPER SUBMITTAL' : 'DEVON SUBMITTAL',
    extra: [
      { label: 'TIME', value: textOf(fields.TIME) },
      { label: 'LOCATION', value: textOf(fields.LOCATION) },
      { label: 'COMMENTS', value: textOf(fields.COMMENTS) },
    ],
  });
}

function mapJsa(form: Record<string, unknown>, order: Record<string, unknown>, customer: string, location: string, job: string): PermitRecord {
  // The client's GoCanvas status as it is (COMPLETED / NOT COMPLETED / NOT APPLICABLE); there is no review or gate in the data.
  const status = textOf(form.status).toUpperCase() || 'NOT RECORDED';
  return permit({
    id: String(form.submission_number || ''),
    type: 'JSA',
    wo: String(order.wo_number || ''),
    customer,
    location,
    job: job || 'JOB SAFETY ANALYSIS',
    form: 'JOB SAFETY ANALYSIS',
    person: textOf(form.technician),
    submittedBy: shortName(form.technician),
    status,
    date: permitDay(form.date),
    dateOn: textOf(form.date),
    submittedWhen: permitDay(form.date),
    // The work order's approver (approved_by), not a JSA review: whether it is the JSA reviewer is a client question.
    reviewer: order.approved_by ? shortName(order.approved_by) : '—',
    reviewerMeta: order.approved_by ? 'WO APPROVER' : '',
    fields: [
      { label: 'JOB DESCRIPTION', value: job || 'JOB SAFETY ANALYSIS' },
      { label: 'LOCATION / WELL', value: location || '—' },
      { label: 'TECHNICIAN', value: String(form.technician || '—') },
    ],
    // The crew's own sign-offs come from the form's details when it is opened (JsaDetailsService).
    signoffs: form.technician ? [{ name: shortName(form.technician), role: 'TECHNICIAN', meta: permitDay(form.date), status: 'SUBMITTED' }] : [],
    history: [{ title: `SUBMITTED · ${form.submission_number}`, meta: `${shortName(form.technician)} · ${permitDay(form.date)}`, badge: status }],
    source: 'handoff',
  });
}

// The form's own answer (a YES can be a hazard that is present, so it is never turned into "complete").
const CHECK_ANSWERS: Record<string, string> = { YES: 'YES', COMPLETED: 'COMPLETED', COMPLETE: 'COMPLETED', TRUE: 'TRUE', NO: 'NO', 'NOT REQUIRED': 'NOT REQUIRED', NOTREQUIRED: 'NOT REQUIRED', 'N/A': 'N/A', NA: 'N/A', 'NOT APPLICABLE': 'NOT APPLICABLE' };
const listOf = (value: unknown) => (Array.isArray(value) ? value.map(asRecord) : []);

/**
 * A permit from the supplement's permit_to_work_details sheet (one row per crew member / gas reading / entrant,
 * the form's own answers repeated on every row) in the shape of a seed ptw_forms entry.
 */
export function ptwFromSheet(rows: Array<Record<string, unknown>>): Record<string, unknown> {
  if (!rows.length) return {};
  const on = (key: string) => rows.filter((row) => textOf(row[key]));
  const first = (key: string) => on(key)[0]?.[key];
  // The form's own answers are the fields every row carries.
  const shared = Object.fromEntries(Object.entries(rows[0]).filter(([key]) => key !== 'Section Name' && rows.every((row) => key in row)));
  return {
    ...shared,
    expiration_time: shared['EXPIRATION TIME'],
    entry_start_time: shared['START TIME'],
    name_of_supervisor_in_charge_of_crew_phone_number: shared['NAME OF SUPERVISOR ON SITE IN CHARGE OF CREW'],
    contact_name_phone_number: shared['CONTACT NAME & PHONE NUMBER'],
    purpose_of_entry: shared['PURPOSE OF PERMIT (JOB DESCRIPTION)'],
    comment_section: shared['NOTES & COMMENTS'],
    jsa_document: first('JSA DOCUMENT #'),
    make_model_serial_number: [first('MAKE & MODEL'), first('SERIAL NUMBER.1')].map(textOf).filter(Boolean).join(' · '),
    last_calibration_date: first('LAST CALIBRATION DATE'),
    weather: first('WHAT IS THE WEATHER CONDITION?'),
    space_information_tank: first('PROVIDE INFORMATION ON THE SPACE BEING ENTERED. TANK SERIAL #'),
    space_access: first('SPACE ACCESS'),
    portal_size: first('PORTAL SIZE'),
    elevation: first('ELEVATION'),
    summarization_of_on_site_rescue_plan: first('SUMMARIZATION OF ON-SITE RESCUE PLAN'),
    methods_of_rescue: first('METHODS OR RESCUE'),
    rescue_equipment_requirements: first('RESCUE EQUIPMENT REQUIRED'),
    technican_1_signature: first('DARK HORSE SAFETY TECHNICIAN #1'),
    technican_2_signature: first('DARK HORSE SAFETY TECHNICIAN #2'),
    fire_extinguishers: on('SIZE & AGENT').map((row) => ({ size: row['SIZE & AGENT'], serial: row['SERIAL NUMBER'], condition: row.CONDITION })),
    atmospheric_readings: on('O2 (19.5% - 23.5%)').map((row) => ({
      o2: row['O2 (19.5% - 23.5%)'], lel: row['LEL (10%-20%)'], h2s: row['H2S (0PPM - 10PPM)'], co: row['CO (35PPM - 200PPM)'],
      benzene: row['BENZENE (0PPM - 1PPM / 1PPM TWA)'], norm: row['NORM (<50 uR/Hr)'], testing_time: row['TESTING TIME'],
      sample_location: row['SAMPLE LOCATION'],
    })),
    personnel: on('NAME & COMPANY').map((row) => ({ name_company: row['NAME & COMPANY'], duty: row.DUTY, signature: row.SIGNATURE, time_stamp: row['TIME STAMP'] })),
    entry_log: on('NAME OF ENTRANT').map((row) => ({ name: row['NAME OF ENTRANT'], entry_time: row['ENTRY TIME'], exit_time: row['EXIT TIME'] })),
  };
}

/** What the crew filled in on a permit to work: the yes / no / completed checks, gas readings, entry log and the crew who signed. */
export function ptwDetail(form: Record<string, unknown>) {
  const conditions = Object.entries(form)
    .map(([key, value]) => ({ key, status: CHECK_ANSWERS[textOf(value).toUpperCase()] }))
    .filter((item) => item.status)
    .map((item) => ({ title: item.key.replace(/_/g, ' ').toUpperCase(), note: '', status: item.status }));
  const gas = listOf(form.atmospheric_readings).map((row, index) =>
    gasReading(row, [textOf(row.testing_time) || textOf(row.test_time) || `READING ${index + 1}`, textOf(row.sample_location).toUpperCase()].filter(Boolean).join(' · ')),
  );
  const outside = gas.filter((item) => item.status === 'OUT OF LIMIT').length;
  const entries = listOf(form.entry_log).map((row, index) => ({
    title: textOf(row.name) ? shortName(row.name) : `ENTRANT ${index + 1}`,
    note: `IN ${textOf(row.entry_time) || '—'} · OUT ${textOf(row.exit_time) || textOf(row.time_out) || '—'}`,
    status: 'RECORDED',
  }));
  const sections = [
    ...(conditions.length ? [{ title: `PERMIT CONDITIONS · ${conditions.length}`, items: conditions }] : []),
    ...(gas.length ? [{ title: `GAS READINGS · ${gas.length}${outside ? ` · ${outside} OUTSIDE THE FORM'S RANGE` : ''}`, items: gas }] : []),
    ...(entries.length ? [{ title: `ENTRY LOG · ${entries.length}`, items: entries }] : []),
  ];
  const signoffs = listOf(form.personnel)
    .filter((row) => textOf(row.name) || textOf(row.name_company))
    .map((row) => ({
      name: shortName(row.name || row.name_company),
      role: textOf(row.duty).toUpperCase() || 'CREW',
      meta: [textOf(row.time_stamp), textOf(row.is_confined_space_training_valid) ? `CS TRAINING ${textOf(row.is_confined_space_training_valid).toUpperCase()}` : ''].filter(Boolean).join(' · ') || '—',
      status: textOf(row.signature) ? 'SIGNED' : 'NOT SIGNED',
    }));
  // The form's own signature boxes (both spellings of "technician" occur), listed only when the form has the box.
  const box = (name: string, role: string, ...keys: string[]) => {
    const key = keys.find((item) => form[item] !== undefined);
    if (key) signoffs.push({ name, role, meta: key.replace(/_/g, ' ').toUpperCase(), status: textOf(form[key]) ? 'SIGNED' : 'NOT SIGNED' });
  };
  box(shortName(form.technician || form.technician_name), 'TECHNICIAN', 'technician_signature', 'technican_signature');
  for (const n of [1, 2, 3, 4, 5]) box(`DHS SAFETY TECHNICIAN #${n}`, 'DHS SAFETY TECHNICIAN', `technican_${n}_signature`);
  box(textOf(form.company_rep_name) ? shortName(form.company_rep_name) : 'COMPANY REP', 'COMPANY REP', 'company_rep_signature');
  return { sections, signoffs };
}

function mapPtw(form: Record<string, unknown>, order: Record<string, unknown>, customer: string, location: string): PermitRecord {
  const permitType = String(form.permit_type || form.source_form || 'permit').replace(/_/g, ' ').toUpperCase();
  const technician = form.technician || (Array.isArray(form.personnel) ? asRecord(form.personnel[0]).name : '');
  const { sections, signoffs } = ptwDetail(form);
  const field = (label: string, value: unknown) => ({ label, value: textOf(value) || '—' });
  const joined = (...values: unknown[]) => values.map(textOf).filter(Boolean).join(' · ');
  // The permit's start is the entry / job start on the form; the submission time is when it was sent.
  const start = textOf(form.entry_start_time) || textOf(form.job_start_time) || textOf(form.submission_time);
  const expiresAt = permitExpiresAt(form.date, start, form.expiration_time);
  const extinguishers = listOf(form.fire_extinguishers).map((row) => joined(row.size, row.agent, row.serial, row.condition)).filter(Boolean);
  return permit({
    id: String(form.submission_number || ''),
    type: 'PTW',
    wo: String(form.wo_number || order.wo_number || ''),
    customer: String(form.company_name || customer),
    location: String(form.location_name_well_number_rig || location),
    job: String(form.purpose_of_entry || permitType),
    form: textOf(form.source_form) || permitType,
    person: textOf(technician),
    submittedBy: shortName(technician),
    // The data has no status or approver for permits: it is on file as submitted (whether PTWs are approved is a client question).
    status: 'SUBMITTED',
    date: permitDay(form.date),
    dateOn: textOf(form.date),
    submittedMeta: form.submission_time ? `AT ${textOf(form.submission_time)}` : '',
    submittedWhen: joined(permitDay(form.date), form.submission_time),
    expiry: expiresAt ? yardStamp(expiresAt) : textOf(form.expiration_time),
    expiresAt,
    hazards: 0,
    truck: '',
    fields: [
      { label: 'PERMIT TYPE AND WORK', value: permitType },
      { label: 'LOCATION / WELL', value: String(form.location_name_well_number_rig || location || '—') },
      field('VALID FROM', joined(permitDay(form.date), start)),
      field('VALID UNTIL', joined(form.expiration_time, expiresAt && `READ AS ${yardStamp(expiresAt)}`)),
      field('SUBMITTED AT', form.submission_time),
      field('SUPERVISOR ON SITE', form.name_of_supervisor_in_charge_of_crew_phone_number),
      field('COMPANY REP', form.company_rep_name),
      field('CONTACT', form.contact_name_phone_number),
      field('PURPOSE OF ENTRY', form.purpose_of_entry),
      field('JSA DOCUMENT #', form.jsa_document),
      field('MONITOR MAKE / MODEL / SERIAL', joined(form.make_model_serial_number, form.make_model_serial_number_2)),
      field('MONITOR LAST CALIBRATION', form.last_calibration_date),
      field('SPACE / TANK', joined(form.space_information_tank, form.description_of_space)),
      field('SPACE ACCESS · PORTAL · ELEVATION', joined(form.space_access, form.portal_size, form.elevation, form.internal_configuration)),
      field('RESCUE PROCEDURES', form.rescue_procedures),
      field('RESCUE PLAN', form.summarization_of_on_site_rescue_plan),
      field('RESCUE METHOD', form.methods_of_rescue),
      field('RESCUE EQUIPMENT', joined(form.rescue_equipment_requirements, form.please_list_the_quantity_of_equipment_used_for_rescue && `QTY ${textOf(form.please_list_the_quantity_of_equipment_used_for_rescue)}`)),
      field('WEATHER', joined(form.weather, form.wind_speed_direction && `WIND ${textOf(form.wind_speed_direction)}`, form.outside_temperature && `TEMP ${textOf(form.outside_temperature)}`)),
      field('FIRE EXTINGUISHERS', extinguishers.join(' | ')),
      field('ENERGY SOURCE', form.energy_source),
      field('EQUIPMENT / LOCKOUT LOCATION', form.equipment_id_location),
      field('ADDITIONAL INFORMATION', joined(form.additional_information, form.additional_information_2)),
      field('COMMENTS', form.comment_section),
      field('GPS', form.submission_location),
    ].filter((item, index) => index < 4 || item.value !== '—'),
    sections,
    // The crew and the form's signature boxes; with neither, the technician who submitted it (no signature claimed).
    signoffs: signoffs.length ? signoffs : technician ? [{ name: shortName(technician), role: 'TECHNICIAN', meta: permitDay(form.date), status: 'SUBMITTED' }] : [],
    history: [{ title: `SUBMITTED · ${form.submission_number}`, meta: joined(permitType, permitDay(form.date), form.submission_time), badge: 'SUBMITTED' }],
    source: 'handoff',
  });
}
