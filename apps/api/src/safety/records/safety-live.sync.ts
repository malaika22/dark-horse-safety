import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { recordPhotosMap, type LinkedPhoto } from '../../common/r2-media';
import { applyLiveSafetyOps } from './safety-ops.service';
import { applyLiveSafetyRecords } from './safety-records.service';
import type { AuditRecord } from './safety-ops.data';
import type { BbsRecord, ComplianceDoc, IncidentRecord } from './safety-records.data';
import type { PermitRecord } from './permits.data';
import { restoreSaved } from './safety-store';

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
export class SafetyLiveSync implements OnModuleInit {
  private readonly log = new Logger(SafetyLiveSync.name);

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    void this.load();
  }

  private async load() {
    try {
      const [safetyPhotos, sitePhotos] = await Promise.all([
        recordPhotosMap(this.prisma, 'dhs_safety_seed'),
        recordPhotosMap(this.prisma, 'dhs_jobsite_compliance_seed'),
      ]);
      const [incidents, observations, audits, documents, permits, mobile] = await Promise.all([
        this.payloads('incident', 500),
        this.payloads('bbs', 1000),
        this.payloads('audit', 200),
        this.compliance(sitePhotos),
        this.permitsFromWorkOrders(),
        this.mobilePermits(),
      ]);
      applyLiveSafetyRecords({
        incidents: incidents.map((row) => mapIncident(row, safetyPhotos)),
        observations: observations.map((row) => mapObservation(row, safetyPhotos)),
        documents,
      });
      const byId = new Map<string, PermitRecord>();
      for (const row of [...mobile, ...permits]) byId.set(row.id, row);
      applyLiveSafetyOps({
        permits: [...byId.values()],
        audits: audits.map((row) => mapAudit(row, safetyPhotos)),
      });
      this.log.log(
        `Safety screens reading the database · incidents ${incidents.length} · bbs ${observations.length} · audits ${audits.length} · documents ${documents.length} · jsa/ptw ${byId.size}`,
      );
    } catch (error) {
      this.log.warn(`Safety database sync skipped: ${(error as Error).message}`);
    }
    // After the handoff data, so dashboard edits win over it.
    try {
      const saved = await restoreSaved(this.prisma);
      this.log.log(`Safety edits restored · ${saved}`);
    } catch (error) {
      this.log.error(`Safety edits not restored; saving is off until restart: ${(error as Error).message}`);
    }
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
    const permits: PermitRecord[] = [];
    for (const row of rows) {
      const order = asRecord(row.payload);
      const customer = String(order.customer_name || '');
      const location = String(order.location_name || '');
      const job = String(order.job_type || '');
      for (const form of Array.isArray(order.jsa_forms) ? order.jsa_forms : []) {
        permits.push(mapJsa(asRecord(form), order, customer, location, job));
      }
      for (const form of Array.isArray(order.ptw_forms) ? order.ptw_forms : []) {
        permits.push(mapPtw(asRecord(form), order, customer, location));
      }
    }
    return permits;
  }

  private async mobilePermits(): Promise<PermitRecord[]> {
    const rows = await this.prisma.safetyFormSubmission.findMany({
      where: {
        status: { in: ['SUBMITTED', 'LOCKED'] },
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
    location: String(row.location || row.customer_name || 'FIELD'),
    well: String(row.location || '—'),
    customer: String(row.customer_name || '—'),
    type: String(row.incident_type || 'INCIDENT'),
    date: monthLabel(row.incident_date),
    severity: row.employee_hospitalized ? 'HIGH' : 'MEDIUM',
    investigator: shortName(row.investigator || row.employee_name),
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
        { label: 'INVESTIGATOR', value: shortName(row.investigator) },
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
      equipment: [],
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

function mapPtw(form: Record<string, unknown>, order: Record<string, unknown>, customer: string, location: string): PermitRecord {
  const permitType = String(form.permit_type || form.source_form || 'permit').replace(/_/g, ' ').toUpperCase();
  const technician = form.technician || (Array.isArray(form.personnel) ? asRecord(form.personnel[0]).name : '');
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
    fields: [
      { label: 'PERMIT TYPE AND WORK', value: permitType },
      { label: 'LOCATION / WELL', value: String(form.location_name_well_number_rig || location || '—') },
    ],
    history: [{ title: `SUBMITTED · ${form.submission_number}`, meta: `${permitType} · ${form.date || ''}`, badge: 'APPROVED' }],
    source: 'handoff',
  });
}
