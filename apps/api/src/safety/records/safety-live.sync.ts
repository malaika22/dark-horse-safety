import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { recordPhotosMap, type LinkedPhoto } from '../../common/r2-media';
import { applyLiveSafetyOps } from './safety-ops.service';
import { applyLiveSafetyRecords } from './safety-records.service';
import type { AuditRecord, CorrectiveAction, SafetyDashboard, ToolboxTalk } from './safety-ops.data';
import type { BbsRecord, ComplianceDoc, IncidentRecord } from './safety-records.data';
import type { PermitRecord } from './permits.data';
import { exclusive, pack, restoreSaved } from './safety-store';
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

function shortName(name: unknown) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'UNASSIGNED';
  if (parts.length === 1) return parts[0].toUpperCase();
  return `${parts[0][0]}. ${parts[parts.length - 1]}`.toUpperCase();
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
      const [incidents, observations, audits, documents, permits, mobile, talks, counts] = await Promise.all([
        this.payloads('incident', 500),
        this.payloads('bbs', 1000),
        this.payloads('audit', 200),
        this.compliance(sitePhotos),
        this.permitsFromWorkOrders(),
        this.mobilePermits(),
        this.safetyMeetings(),
        this.counts(),
      ]);
      const incidentRows = incidents.map((row) => mapIncident(row, safetyPhotos));
      const observationRows = observations.map((row) => mapObservation(row, safetyPhotos));
      const auditRows = audits.map((row) => mapAudit(row, safetyPhotos));
      // Lists, filters and figures read only the other fields; the detail is unpacked when a record is shown.
      for (const row of documents) pack(row, ['detail']);
      applyLiveSafetyRecords({ incidents: incidentRows, observations: observationRows, documents, company: counts.company });
      const byId = new Map<string, PermitRecord>();
      for (const row of [...mobile, ...permits]) byId.set(row.id, row);
      const permitRows = [...byId.values()].map((row) => pack(row, PERMIT_DETAIL));
      applyLiveSafetyOps({
        permits: permitRows,
        audits: auditRows,
        actions: correctiveActions(incidentRows, auditRows),
        talks,
        dashboard: dashboardFigures(incidentRows, observationRows, documents, permitRows, counts.dashboard),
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
    const rows = await this.prisma.$queryRaw<Array<{ topic: string; day: string; instructor: string | null; name: string | null }>>`
      SELECT r.topic, to_char(r."completedAt", 'YYYY-MM-DD') AS day, r.instructor, e."displayName" AS name
      FROM "TrainingRecord" r JOIN "Employee" e ON e.id = r."employeeId"
      WHERE (r.topic ILIKE '%safety meeting%' OR r.topic ILIKE '%toolbox%') AND r."completedAt" IS NOT NULL
      ORDER BY day, name`;
    return toolboxTalks(rows);
  }

  /** Hours worked and headcount for TRIR / DART and the OSHA 300A, plus this cycle's leading indicators. */
  private async counts() {
    const [time] = await this.prisma.$queryRaw<
      Array<{ rolling: number; ytd: number; employees: number }>
    >`
      SELECT COALESCE(SUM(hours) FILTER (WHERE "workDate" >= now() - interval '12 months'), 0)::float AS rolling,
             COALESCE(SUM(hours) FILTER (WHERE "workDate" >= date_trunc('year', now())), 0)::float AS ytd,
             COUNT(DISTINCT "employeeId") FILTER (WHERE "workDate" >= now() - interval '12 months')::int AS employees
      FROM "TimeEntry"`;
    // The cycle the HR screens use (the open pay cycle, else the latest) and the payroll staff (NOT_STAFF in hr/employees/staff.ts).
    const pay =
      (await this.prisma.payCycle.findFirst({ where: { status: 'OPEN' }, orderBy: { startDate: 'desc' } })) ??
      (await this.prisma.payCycle.findFirst({ orderBy: { startDate: 'desc' } }));
    const start = (pay?.startDate ?? new Date(Date.now() - 13 * 86400000)).toISOString().slice(0, 10);
    const end = (pay?.endDate ?? new Date()).toISOString().slice(0, 10);
    const [cycle] = await this.prisma.$queryRaw<Array<{ staff: number; bbs: number; done: number; due: number; trained: number }>>`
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
    const docs = await cycleWorkOrderGaps(this.prisma, (await opsPayCycle(this.prisma)).inCycle);
    const profile = await this.prisma.companyProfile.findUnique({ where: { id: 'default' } });
    return {
      company: {
        ...(profile
          ? {
              name: profile.establishmentName || profile.companyName || '—',
              address: [profile.streetAddress, profile.cityStateZip].filter(Boolean).join(' · ') || '—',
              naics: profile.naicsCode || '—',
            }
          : {}),
        employees: time?.employees ?? 0,
        hoursYtd: Math.round(time?.ytd ?? 0),
        hoursRolling: Math.round(time?.rolling ?? 0),
      },
      dashboard: {
        hoursRolling: time?.rolling ?? 0,
        cycle: pay?.code ?? `${start} – ${end}`,
        bbsTechs: cycle?.bbs ?? 0,
        activeTechs: cycle?.staff ?? 0,
        inspectionsDone: cycle?.done ?? 0,
        inspectionsDue: cycle?.due ?? 0,
        trained: cycle?.trained ?? 0,
        cycleWorkOrders: docs.total,
        docsMissing: docs.docsMissing,
      },
    };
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
    return [
      ...air.map((row) => mapAir(asRecord(row.payload), photos)),
      ...gear.map((row) => mapEquipment(asRecord(row.payload), photos)),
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

  private async mobilePermits(): Promise<PermitRecord[]> {
    const rows = await this.prisma.safetyFormSubmission.findMany({
      where: {
        status: { in: ['SUBMITTED', 'LOCKED'] },
        // The handoff's own JSA / PTW copies (load-handoff-links) are already listed from the work orders.
        form: { code: { notIn: ['SF-HANDOFF-JSA', 'SF-HANDOFF-PTW'] } },
        OR: [
          { form: { title: { contains: 'JSA', mode: 'insensitive' } } },
          { form: { title: { contains: 'PERMIT', mode: 'insensitive' } } },
          { form: { title: { contains: 'PTW', mode: 'insensitive' } } },
          { form: { code: { contains: 'JSA', mode: 'insensitive' } } },
          { form: { code: { contains: 'PTW', mode: 'insensitive' } } },
        ],
      },
      include: { form: { select: { title: true, code: true } } },
      orderBy: { submittedAt: 'desc' },
      take: 8000,
    });
    return rows.map((row) => {
      const title = `${row.form.title} ${row.form.code}`.toUpperCase();
      const type: 'JSA' | 'PTW' = title.includes('PERMIT') || title.includes('PTW') ? 'PTW' : 'JSA';
      const when = (row.submittedAt ?? row.createdAt).toISOString().slice(0, 10);
      return permit({
        id: row.code || row.id,
        type,
        wo: row.workOrderCode || '—',
        customer: row.customerName || '—',
        location: row.locationLabel || '—',
        job: row.form.title,
        submittedBy: shortName(row.submittedByName),
        status: row.status === 'LOCKED' ? 'APPROVED' : 'PENDING',
        date: monthLabel(when),
        dateOn: when,
        submittedWhen: when,
        source: 'mobile',
        hardGate: row.status !== 'LOCKED',
        fields: [
          { label: type === 'PTW' ? 'PERMIT TYPE AND WORK' : 'JOB DESCRIPTION', value: row.form.title },
          { label: 'LOCATION / WELL', value: row.locationLabel || '—' },
        ],
        history: [{ title: `SUBMITTED FROM MOBILE · ${row.code}`, meta: row.submittedByName || '', badge: row.status }],
      });
    });
  }
}

function permit(row: Partial<PermitRecord> & Pick<PermitRecord, 'id' | 'type' | 'wo' | 'customer' | 'submittedBy' | 'status'>): PermitRecord {
  return {
    location: '—',
    job: row.type === 'PTW' ? 'PERMIT TO WORK' : 'JOB SAFETY ANALYSIS',
    submittedMeta: row.dateOn || '',
    reviewer: 'UNASSIGNED',
    reviewerMeta: row.status === 'APPROVED' ? 'COMPLETED' : 'IN QUEUE',
    date: '',
    dateOn: '2020-01-01',
    hazards: 0,
    version: '',
    hardGate: false,
    expiring: false,
    expiry: '',
    active: true,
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
export function correctiveActions(incidents: IncidentRecord[], audits: AuditRecord[]): CorrectiveAction[] {
  const base = {
    due: '—',
    dueOn: '',
    overdueDays: 0,
    dueThisWeek: false,
    verification: '—',
    equipment: '—',
    evidence: [] as CorrectiveAction['evidence'],
  };
  const rows: CorrectiveAction[] = [];
  for (const incident of incidents) {
    for (const item of incident.detail.actions) {
      rows.push({
        ...base,
        id: `CA-${incident.id}`,
        source: 'INCIDENT',
        sourceRef: incident.id,
        description: item.text,
        owner: incident.investigator,
        assigned: incident.date,
        status: 'RECORDED',
        open: false,
        summary: item.text,
        note: 'Written on the incident form. The form has no due date or sign-off.',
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
        owner: audit.auditor,
        assigned: audit.date,
        status: 'OPEN',
        open: true,
        summary: finding.text,
        note: 'Failed answer on the audit form. No corrective action was recorded for it.',
        history: [{ text: 'LOADED FROM THE CLIENT HANDOFF', meta: audit.name }],
      });
    }
  }
  return rows;
}

/** One toolbox talk per safety meeting in the training records (same course, date and instructor). */
export function toolboxTalks(rows: Array<{ topic: string; day: string; instructor: string | null; name: string | null }>): ToolboxTalk[] {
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
        date: monthLabel(first.day),
        dateOn: first.day,
        topic: first.topic.toUpperCase(),
        location: '—',
        facilitator: first.instructor ? shortName(first.instructor) : '—',
        signed: people.length,
        expected: people.length,
        status: 'COMPLETE',
        missing: false,
        absences: 0,
        requiredByOperator: false,
        inPacket: false,
        agenda: [],
        notes: 'From the training records: everyone listed has a signed-off record for this meeting.',
        attendance: people.map((person) => ({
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

/** The safety dashboard from real records; "this cycle" is the HR pay cycle (the open one, else the latest). */
export function dashboardFigures(
  incidents: IncidentRecord[],
  observations: BbsRecord[],
  documents: ComplianceDoc[],
  permits: PermitRecord[],
  counts: DashboardCounts,
): SafetyDashboard {
  const recordable = incidents.filter((row) => row.recordable);
  const dartCases = recordable.filter((row) => row.detail.osha.daysAway > 0 || row.detail.osha.daysRestricted > 0).length;
  const rate = (cases: number) => (cases && counts.hoursRolling ? Math.round(((cases * 200000) / counts.hoursRolling) * 10) / 10 : 0);
  const last = [...recordable].sort((a, b) => b.detail.when.localeCompare(a.detail.when))[0];
  const lastAt = last ? Date.parse(last.detail.when) : NaN;
  const behaviours = new Map<string, number>();
  for (const row of observations) {
    if (!row.atRisk) continue;
    behaviours.set(row.behavior, (behaviours.get(row.behavior) ?? 0) + (row.closed ? 0 : 1));
  }
  const year = String(new Date().getFullYear());
  const thisYear = incidents.filter((row) => row.detail.when.startsWith(year));
  return {
    blocked: [],
    record: {
      daysSince: Number.isNaN(lastAt) ? null : Math.max(0, Math.floor((Date.now() - lastAt) / 86400000)),
      since: last ? `${last.date} · ${last.id}` : 'NO RECORDABLE ON FILE',
      trir: rate(recordable.length),
      recordables: recordable.length,
      hours: `${Math.round(counts.hoursRolling).toLocaleString('en-US')} H`,
      dart: rate(dartCases),
      dartCases,
    },
    incidents: {
      logged: thisYear.length,
      investigating: thisYear.filter((row) => row.open).length,
      recordable: thisYear.filter((row) => row.recordable).length,
      closed: thisYear.filter((row) => !row.open).length,
    },
    leading: {
      bbs: `${counts.bbsTechs}/${counts.activeTechs}`,
      inspections: counts.inspectionsDue ? `${Math.round((counts.inspectionsDone / counts.inspectionsDue) * 100)}%` : '—',
      training: `${counts.trained}/${counts.activeTechs}`,
      jsaRejected: permits.filter((row) => row.status === 'REJECTED').length,
      cycle: counts.cycle,
    },
    behaviours: [...behaviours.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, open]) => ({ name: name.toUpperCase(), open, state: open ? 'OPEN' : 'CLOSED' })),
    documents: {
      // The imported records are all on file by definition; what can be missing is a work order's forms.
      submitted: counts.cycleWorkOrders
        ? `${Math.round(((counts.cycleWorkOrders - counts.docsMissing) / counts.cycleWorkOrders) * 100)}% ${counts.cycleWorkOrders - counts.docsMissing} of ${counts.cycleWorkOrders} work orders filed`
        : '—',
      missing: counts.docsMissing,
      expiring: documents.filter((row) => row.expiring).length,
      mismatch: documents.filter((row) => row.mismatch).length,
    },
    reports: [],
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

function mapIncident(row: Record<string, unknown>, photos: PhotoMap): IncidentRecord {
  const id = String(row.incident_id || row.id || '');
  const gps = gpsOf(row) ?? '—';
  return {
    id,
    location: String(row.location || row.customer_name || '—'),
    // Most forms name no site but carry the form's GPS.
    well: String(row.location || (gps !== '—' ? `GPS ${gps}` : '—')),
    customer: String(row.customer_name || '—'),
    type: String(row.incident_type || 'INCIDENT'),
    date: monthLabel(row.incident_date),
    severity: row.employee_hospitalized ? 'HIGH' : 'MEDIUM',
    // The form's investigator only; the employee involved is not the investigator.
    investigator: row.investigator ? shortName(row.investigator) : '—',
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
      when: String(row.reported_date || row.incident_date || ''),
      where: String(row.location || row.customer_name || ''),
      who: String(row.employee_name || ''),
      what: String(row.description || ''),
      immediateAction: String(row.corrective_actions || ''),
      summary: [
        { label: 'TYPE', value: String(row.incident_type || '') },
        { label: 'CUSTOMER', value: String(row.customer_name || '—') },
        { label: 'INVESTIGATOR', value: row.investigator ? shortName(row.investigator) : '—' },
        { label: 'SOURCE', value: String(row.source_form || 'HANDOFF') },
      ],
      people: row.employee_name ? [{ name: String(row.employee_name), role: 'EMPLOYEE' }] : [],
      witnesses: [],
      facility: row.body_parts_injured ? [{ label: 'BODY PART', value: String(row.body_parts_injured) }] : [],
      timeline: [{ time: monthLabel(row.incident_date), text: String(row.description || 'Reported on the form') }],
      findings: row.root_cause ? [{ text: String(row.root_cause), note: 'FROM THE SUBMITTED FORM', tone: 'warning' }] : [],
      actions: row.corrective_actions ? [{ code: id, text: String(row.corrective_actions), meta: shortName(row.employee_name), status: 'RECORDED' }] : [],
      rootCauseNote: String(row.root_cause || 'No root cause was written on the form.'),
      photos: photoCards(photos, id),
      documents: relatedRecords(row.related_records),
      equipment: /[a-z0-9]{2}/i.test(String(row.equipment_involved || '')) ? [{ name: String(row.equipment_involved), meta: 'AS WRITTEN ON THE FORM', badge: '' }] : [],
      gps,
      osha: {
        banner: 'The source form did not mark this OSHA recordable.',
        recordable: 'UNKNOWN',
        caseNumber: id,
        outcome: String(row.incident_type || ''),
        daysAway: 0,
        daysRestricted: 0,
        log: [],
        report: [],
        amendments: [],
      },
      audit: [{ text: 'LOADED FROM THE CLIENT HANDOFF', meta: String(row.source_form || ''), badge: 'HANDOFF' }],
    },
  };
}

function mapObservation(row: Record<string, unknown>, photos: PhotoMap): BbsRecord {
  const atRisk = String(row.classification || '').toUpperCase() === 'AT-RISK';
  const labels = Array.isArray(row.at_risk_items) ? row.at_risk_items.map((item) => String(item || '')).filter(Boolean) : [];
  const rows = (labels.length ? labels : ['OBSERVATION']).map((label) => ({
    label: label.toUpperCase(),
    result: (atRisk ? 'AT-RISK' : 'PASS') as 'AT-RISK' | 'PASS' | 'N/A',
  }));
  return {
    id: String(row.observation_id || row.id || ''),
    atRisk,
    technician: shortName(row.observer || row.employee_name),
    truck: '',
    observer: shortName(row.observer || row.employee_name),
    date: monthLabel(row.date),
    dateOn: String(row.date || '').slice(0, 10),
    well: String(row.location || row.customer_name || '—'),
    behavior: String(row.observation_type || row.job_type || 'OBSERVATION'),
    followUp: atRisk ? 'COACHING' : 'NONE',
    followStatus: atRisk ? 'OPEN' : 'NONE',
    status: atRisk ? 'AT-RISK' : 'SAFE',
    closed: !atRisk,
    retrain: false,
    items: rows.length,
    pass: atRisk ? 0 : rows.length,
    atRiskCount: atRisk ? rows.length : 0,
    na: 0,
    scorecard: [{ group: String(row.job_type || 'OBSERVATION'), rows }],
    follow: {
      type: atRisk ? 'COACHING' : 'NONE',
      assignedTo: shortName(row.observer),
      dueDate: monthLabel(row.date),
      note: String(row.comments || ''),
    },
    linked: row.customer_name ? [{ label: String(row.customer_name), meta: String(row.location || ''), badge: atRisk ? 'OPEN' : 'SAFE' }] : [],
    photos: photoCards(photos, String(row.observation_id || row.id || '')),
    gps: gpsOf(row) ?? '—',
    comment: String(row.comments || ''),
  };
}

function mapAudit(row: Record<string, unknown>, photos: PhotoMap): AuditRecord {
  const findings = Array.isArray(row.findings) ? row.findings : [];
  const open = findings.filter((item) => String(asRecord(item).answer || '').toUpperCase() === 'NO').length;
  const status = String(row.status || '').toUpperCase();
  const closed = status.includes('NO ISSUE') || open === 0;
  return {
    id: String(row.audit_id || row.id || ''),
    photos: photoCards(photos, String(row.audit_id || row.id || '')).map(({ url, name }) => ({ url, name })),
    name: String(row.source_form || row.audit_id || 'AUDIT'),
    type: String(row.audit_scope || '').toUpperCase() === 'INTERNAL' ? 'INTERNAL' : 'CUSTOMER',
    auditor: shortName(row.auditor),
    date: monthLabel(row.date),
    dateOn: String(row.date || ''),
    scope: String(row.location || row.audit_scope || ''),
    findings: findings.length,
    open: closed ? 0 : open || findings.length,
    status: closed ? 'CLOSED' : 'OPEN',
    overdue: false,
    items: findings.map((item, index) => {
      const finding = asRecord(item);
      const answer = String(finding.answer || '').toUpperCase();
      return {
        id: `F-${index + 1}`,
        text: String(finding.question || finding.text || 'FINDING'),
        clause: '',
        severity: answer === 'NO' ? 'MAJOR' : 'MINOR',
        owner: shortName(row.auditor),
        due: monthLabel(row.date),
        status: answer === 'NO' ? 'OPEN' : 'CLOSED',
      };
    }),
  };
}

function complianceDoc(row: {
  id: string;
  woNumber: string;
  documentType: string;
  customer: string;
  submittedAt: string;
  technician: string;
  gps: string | null;
  photos: ReturnType<typeof photoCards>;
  extra?: Array<{ label: string; value: string }>;
  table?: ComplianceDoc['detail']['table'];
}): ComplianceDoc {
  const { photos, extra = [], table = null, ...doc } = row;
  return {
    ...doc,
    formNumber: row.id,
    source: 'INTERNAL',
    status: 'COMPLETE',
    blocksPayroll: false,
    missing: false,
    expiring: false,
    mismatch: false,
    expiresAt: null,
    expiresOn: null,
    detail: {
      subtitle: `${row.documentType} · ${row.woNumber} · ${row.customer}`,
      badges: ['ON FILE'],
      payrollBanner: null,
      mismatchBanner: null,
      fileName: row.documentType,
      preview: [
        { label: 'TECHNICIAN', value: row.technician || '—' },
        { label: 'DATE', value: row.submittedAt || '—' },
        ...extra.filter((item) => item.value),
      ],
      fields: [
        { label: 'DOCUMENT TYPE', value: row.documentType },
        { label: 'WORK ORDER', value: row.woNumber || '—' },
        { label: 'CUSTOMER', value: row.customer || '—' },
      ],
      versions: [],
      audit: [{ title: 'LOADED FROM THE CLIENT HANDOFF', meta: row.submittedAt, badge: 'HANDOFF' }],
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

function mapAir(row: Record<string, unknown>, photos: PhotoMap): ComplianceDoc {
  const id = String(row.report_id || row.id || '');
  return complianceDoc({
    id,
    gps: gpsOf(row),
    photos: photoCards(photos, id),
    woNumber: String(row.wo_number || '—'),
    documentType: String(row.monitoring_type || 'AIR QUALITY'),
    customer: String(row.company || '—'),
    submittedAt: String(row.date || ''),
    technician: String(row.technician || ''),
    extra: [
      { label: 'LOCATION', value: textOf(row.location) },
      { label: 'CONTACT', value: textOf(row.contact) },
      { label: 'EQUIPMENT', value: (Array.isArray(row.equipment) ? row.equipment : []).map(textOf).filter(Boolean).join(', ') },
      { label: 'COMMENTS', value: textOf(row.comments) },
    ],
    table: recordTable('Readings', row.readings),
  });
}

function mapEquipment(row: Record<string, unknown>, photos: PhotoMap): ComplianceDoc {
  const id = String(row.inspection_id || row.id || '');
  return complianceDoc({
    id,
    gps: gpsOf(row),
    photos: photoCards(photos, id),
    woNumber: String(row.wo_number || '—'),
    documentType: String(row.inspection_category || 'SITE EQUIPMENT INSPECTION'),
    customer: String(row.customer || '—'),
    submittedAt: String(row.date || ''),
    technician: String(row.technician || ''),
    extra: [
      { label: 'LOCATION', value: textOf(row.location) },
      { label: 'RIG', value: textOf(row.rig_number) },
      { label: 'CONTACT', value: textOf(row.contact) },
      { label: 'APPROVED BY', value: textOf(row.approved_by) },
      { label: 'COMMENTS', value: textOf(row.comments) },
    ],
    table: recordTable('Items inspected', row.items),
  });
}

function mapJsa(form: Record<string, unknown>, order: Record<string, unknown>, customer: string, location: string, job: string): PermitRecord {
  const status = form.status === 'NOT COMPLETED' ? 'PENDING' : form.status === 'NOT APPLICABLE' ? 'NOT APPLICABLE' : 'APPROVED';
  return permit({
    id: String(form.submission_number || ''),
    type: 'JSA',
    wo: String(order.wo_number || ''),
    customer,
    location,
    job: job || 'JOB SAFETY ANALYSIS',
    submittedBy: shortName(form.technician),
    status,
    date: monthLabel(form.date),
    dateOn: String(form.date || '2020-01-01'),
    submittedWhen: String(form.date || ''),
    hardGate: status === 'PENDING',
    reviewer: order.approved_by ? shortName(order.approved_by) : 'UNASSIGNED',
    fields: [
      { label: 'JOB DESCRIPTION', value: job || 'JOB SAFETY ANALYSIS' },
      { label: 'LOCATION / WELL', value: location || '—' },
      { label: 'TECHNICIAN', value: String(form.technician || '—') },
    ],
    signoffs: form.technician ? [{ name: shortName(form.technician), role: 'TECHNICIAN', meta: String(form.date || ''), status: status === 'APPROVED' ? 'SIGNED' : 'PENDING' }] : [],
    history: [{ title: `SUBMITTED · ${form.submission_number}`, meta: `${form.technician || ''} · ${form.date || ''}`, badge: status }],
    source: 'handoff',
  });
}

const CHECK_ANSWERS: Record<string, string> = { YES: 'COMPLETE', COMPLETED: 'COMPLETE', COMPLETE: 'COMPLETE', TRUE: 'COMPLETE', NO: 'NO', 'NOT REQUIRED': 'NOT APPLICABLE', NOTREQUIRED: 'NOT APPLICABLE', 'N/A': 'NOT APPLICABLE', NA: 'NOT APPLICABLE' };
const listOf = (value: unknown) => (Array.isArray(value) ? value.map(asRecord) : []);

/**
 * A permit from the supplement's permit_to_work_details sheet (one row per crew member / gas reading / entrant,
 * the form's own answers repeated on every row) in the shape of a seed ptw_forms entry.
 */
export function ptwFromSheet(rows: Array<Record<string, unknown>>): Record<string, unknown> {
  if (!rows.length) return {};
  const on = (key: string) => rows.filter((row) => textOf(row[key]));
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
    atmosphere_monitoring_device_s: on('MAKE & MODEL')[0]?.['MAKE & MODEL'],
    atmospheric_readings: on('O2 (19.5% - 23.5%)').map((row) => ({
      o2: row['O2 (19.5% - 23.5%)'], lel: row['LEL (10%-20%)'], h2s: row['H2S (0PPM - 10PPM)'], co: row['CO (35PPM - 200PPM)'],
      benzene: row['BENZENE (0PPM - 1PPM / 1PPM TWA)'], norm: row['NORM (<50 uR/Hr)'], testing_time: row['TESTING TIME'],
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
  const gas = listOf(form.atmospheric_readings).map((row, index) => ({
    title: textOf(row.testing_time) || textOf(row.test_time) || `READING ${index + 1}`,
    note: (['o2', 'lel', 'h2s', 'co', 'benzene', 'norm'] as const)
      .filter((k) => textOf(row[k]))
      .map((k) => `${k.toUpperCase()} ${textOf(row[k])}`)
      .join(' · '),
    status: 'RECORDED',
  }));
  const entries = listOf(form.entry_log).map((row, index) => ({
    title: textOf(row.name) ? shortName(row.name) : `ENTRANT ${index + 1}`,
    note: `IN ${textOf(row.entry_time) || '—'} · OUT ${textOf(row.exit_time) || textOf(row.time_out) || '—'}`,
    status: 'RECORDED',
  }));
  const sections = [
    ...(conditions.length ? [{ title: `PERMIT CONDITIONS · ${conditions.length}`, items: conditions }] : []),
    ...(gas.length ? [{ title: `GAS READINGS · ${gas.length}`, items: gas }] : []),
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
  return { sections, signoffs };
}

function mapPtw(form: Record<string, unknown>, order: Record<string, unknown>, customer: string, location: string): PermitRecord {
  const permitType = String(form.permit_type || form.source_form || 'permit').replace(/_/g, ' ').toUpperCase();
  const technician = form.technician || (Array.isArray(form.personnel) ? asRecord(form.personnel[0]).name : '');
  const { sections, signoffs } = ptwDetail(form);
  const field = (label: string, value: unknown) => ({ label, value: textOf(value) || '—' });
  return permit({
    id: String(form.submission_number || ''),
    type: 'PTW',
    wo: String(form.wo_number || order.wo_number || ''),
    customer: String(form.company_name || customer),
    location: String(form.location_name_well_number_rig || location),
    job: String(form.purpose_of_entry || permitType),
    submittedBy: shortName(technician),
    status: 'APPROVED',
    date: monthLabel(form.date),
    dateOn: String(form.date || '2020-01-01'),
    submittedWhen: [form.date, form.submission_time].filter(Boolean).join(' · '),
    expiry: String(form.expiration_time || ''),
    reviewerMeta: form.expiration_time ? `UNTIL ${form.expiration_time}` : '',
    hazards: 0,
    truck: '—',
    fields: [
      { label: 'PERMIT TYPE AND WORK', value: permitType },
      { label: 'LOCATION / WELL', value: String(form.location_name_well_number_rig || location || '—') },
      field('VALID FROM', [textOf(form.date), textOf(form.submission_time) || textOf(form.entry_start_time)].filter(Boolean).join(' · ')),
      field('VALID UNTIL', form.expiration_time),
      field('SUPERVISOR ON SITE', form.name_of_supervisor_in_charge_of_crew_phone_number),
      field('COMPANY REP', form.company_rep_name),
      field('CONTACT', form.contact_name_phone_number),
      field('PURPOSE OF ENTRY', form.purpose_of_entry),
      field('MONITORING DEVICE', form.atmosphere_monitoring_device_s),
      field('COMMENTS', form.comment_section),
    ].filter((item, index) => index < 4 || item.value !== '—'),
    sections,
    // Crew sign-offs from the form; with no crew list, the technician who submitted it.
    signoffs: signoffs.length ? signoffs : technician ? [{ name: shortName(technician), role: 'TECHNICIAN', meta: String(form.date || ''), status: 'SIGNED' }] : [],
    history: [{ title: `SUBMITTED · ${form.submission_number}`, meta: `${permitType} · ${form.date || ''}`, badge: 'APPROVED' }],
    source: 'handoff',
  });
}
