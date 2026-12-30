import { Prisma } from '@prisma/client';
import { recordFormId, type RecordKind } from '../forms/form-records';
import { PrismaService } from '../prisma/prisma.service';

export type HandoffFiling = {
  id: string;
  submittedLabel: string;
  formNumber: string;
  workOrder: string;
  customer: string;
  submittedBy: string;
  review: string;
  source: string;
  /** What /forms/<id> opens it by; null for the kinds that have no form page (stop cards, incidents, sales tickets). */
  formId: string | null;
};

export type HandoffTemplateSeed = {
  count: number;
  filings: HandoffFiling[];
};

const RECENT = 40;
const RECENT_PARENTS = 200;
const FRESH_MS = 6 * 60 * 60 * 1000;

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

type RawFiling = {
  form_number: string | null;
  submitted: string | null;
  work_order: string | null;
  customer: string | null;
  location: string | null;
  submitted_by: string | null;
  review: string | null;
};

let countsAt = 0;
let countsCache = new Map<string, number>();
const filingsCache = new Map<string, { at: number; seed: HandoffTemplateSeed }>();

function text(value: string | null | undefined) {
  const cleaned = (value || '').trim();
  return cleaned && cleaned.toLowerCase() !== 'null' ? cleaned : '';
}

function dateLabel(value: string | null) {
  const match = text(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return text(value).toUpperCase() || '—';
  return `${MONTHS[Number(match[2]) - 1] || match[2]} ${Number(match[3])}, ${match[1]}`;
}

function shortName(value: string | null) {
  const parts = text(value).split(/\s+/).filter(Boolean);
  if (!parts.length) return '—';
  if (parts.length === 1) return parts[0].toUpperCase();
  return `${parts[0][0]}. ${parts[parts.length - 1]}`.toUpperCase();
}

function reviewLabel(value: string | null) {
  const status = text(value).toUpperCase().replace(/_/g, ' ');
  if (!status) return 'SUBMITTED';
  if (['COMPLETED', 'COMPLETE', 'PASS', 'PASSED', 'APPROVED'].includes(status)) return 'APPROVED';
  if (['NOT COMPLETED', 'INCOMPLETE', 'PENDING', 'OPEN'].includes(status)) return 'PENDING REVIEW';
  if (['FAIL', 'FAILED', 'REJECTED'].includes(status)) return 'REJECTED';
  return status;
}

function place(customer: string | null, location: string | null) {
  const parts = [text(customer), text(location)].filter(Boolean);
  return parts.length ? parts.join(' · ').toUpperCase() : '—';
}

/** The templates whose filings are kept as the client's own records, by the kind the form page reads them as. */
const RECORD_KIND: Record<string, RecordKind> = {
  'gas-sampling': 'air',
  'noise-exposure': 'air',
  'fire-extinguisher': 'site',
  'rig-inspection': 'site',
  'customer-equipment': 'site',
  'calibration-report': 'calibration',
  'rental-equipment': 'asset',
};

/** JSAs and permits are form submissions in the app: their ids by the client's form number. */
async function submissionIds(prisma: PrismaService, templateId: string, rows: RawFiling[]) {
  if (templateId !== 'job-safety-analysis' && templateId !== 'permit-to-work') return new Map<string, string>();
  const found = await prisma.safetyFormSubmission.findMany({
    where: { submissionNumber: { in: rows.map((row) => text(row.form_number)).filter(Boolean) } },
    select: { id: true, submissionNumber: true },
  });
  return new Map(found.map((row) => [row.submissionNumber!, row.id]));
}

export function mapFilings(templateId: string, rows: RawFiling[], ids: Map<string, string>): HandoffFiling[] {
  const kind = RECORD_KIND[templateId];
  return rows
    .filter((row) => text(row.form_number))
    .map((row, index) => ({
      id: `handoff-${index}-${text(row.form_number)}`,
      submittedLabel: dateLabel(row.submitted),
      formNumber: text(row.form_number).toUpperCase(),
      workOrder: text(row.work_order).toUpperCase() || '—',
      customer: place(row.customer, row.location),
      submittedBy: shortName(row.submitted_by),
      review: reviewLabel(row.review),
      source: 'GOCANVAS',
      formId: kind ? recordFormId(kind, text(row.form_number)) : (ids.get(text(row.form_number)) ?? null),
    }));
}

function equipmentRows(category: string) {
  return Prisma.sql`
    SELECT payload->>'inspection_id' AS form_number,
           payload->>'date' AS submitted,
           NULLIF(payload->>'wo_number', '') AS work_order,
           payload->>'customer' AS customer,
           payload->>'location' AS location,
           payload->>'technician' AS submitted_by,
           CASE WHEN NULLIF(payload->>'approved_by', '') IS NOT NULL THEN 'APPROVED' ELSE NULL END AS review
    FROM "HandoffRecord"
    WHERE dataset = 'equipment_inspection' AND payload->>'inspection_category' = ${category}
    ORDER BY payload->>'date' DESC NULLS LAST
    LIMIT ${RECENT}
  `;
}

function airRows(monitoringType: string) {
  return Prisma.sql`
    SELECT payload->>'report_id' AS form_number,
           payload->>'date' AS submitted,
           NULLIF(payload->>'wo_number', '') AS work_order,
           payload->>'company' AS customer,
           payload->>'location' AS location,
           payload->>'technician' AS submitted_by,
           NULL AS review
    FROM "HandoffRecord"
    WHERE dataset = 'air_report' AND payload->>'monitoring_type' = ${monitoringType}
    ORDER BY payload->>'date' DESC NULLS LAST
    LIMIT ${RECENT}
  `;
}

const ROW_QUERIES: Record<string, Prisma.Sql> = {
  'fire-extinguisher': equipmentRows('fire_extinguisher_inspection'),
  'rig-inspection': equipmentRows('rig_inspection'),
  'customer-equipment': equipmentRows('customer_owned_equipment_inspection'),
  'gas-sampling': airRows('air_quality_testing'),
  'noise-exposure': airRows('noise_exposure'),
  'bbs-stop-card': Prisma.sql`
    SELECT payload->>'observation_id' AS form_number,
           payload->>'date' AS submitted,
           NULLIF(payload->>'wo_number', '') AS work_order,
           payload->>'customer_name' AS customer,
           payload->>'location' AS location,
           payload->>'observer' AS submitted_by,
           payload->>'classification' AS review
    FROM "HandoffRecord"
    WHERE dataset = 'bbs'
    ORDER BY payload->>'date' DESC NULLS LAST
    LIMIT ${RECENT}
  `,
  'incident-investigation': Prisma.sql`
    SELECT payload->>'incident_id' AS form_number,
           COALESCE(payload->>'incident_date', payload->>'reported_date') AS submitted,
           NULLIF(payload->>'wo_number', '') AS work_order,
           payload->>'customer_name' AS customer,
           payload->>'location' AS location,
           COALESCE(payload->>'employee_name', payload->>'investigator') AS submitted_by,
           NULL AS review
    FROM "HandoffRecord"
    WHERE dataset = 'incident' AND payload->>'source_form' ILIKE '%INVESTIGATION%'
    ORDER BY COALESCE(payload->>'incident_date', payload->>'reported_date', '') DESC
    LIMIT ${RECENT}
  `,
  'job-safety-analysis': Prisma.sql`
    WITH recent AS (
      SELECT payload->>'wo_number' AS wo_number,
             payload->>'customer_name' AS customer_name,
             payload->>'location_name' AS location_name,
             payload->>'tech_name' AS tech_name,
             payload->'jsa_forms' AS forms
      FROM "HandoffRecord"
      WHERE dataset = 'work_order'
        AND jsonb_typeof(payload->'jsa_forms') = 'array'
        AND jsonb_array_length(payload->'jsa_forms') > 0
      ORDER BY payload->>'job_date' DESC NULLS LAST
      LIMIT ${RECENT_PARENTS}
    )
    SELECT form->>'submission_number' AS form_number,
           form->>'date' AS submitted,
           COALESCE(NULLIF(form->>'wo_number', ''), NULLIF(wo_number, '')) AS work_order,
           customer_name AS customer,
           location_name AS location,
           COALESCE(form->>'technician', tech_name) AS submitted_by,
           form->>'status' AS review
    FROM recent
    CROSS JOIN LATERAL jsonb_array_elements(forms) AS form
    ORDER BY form->>'date' DESC NULLS LAST
    LIMIT ${RECENT}
  `,
  'permit-to-work': Prisma.sql`
    WITH recent AS (
      SELECT payload->>'wo_number' AS wo_number,
             payload->>'customer_name' AS customer_name,
             payload->>'location_name' AS location_name,
             payload->>'tech_name' AS tech_name,
             payload->'ptw_forms' AS forms
      FROM "HandoffRecord"
      WHERE dataset = 'work_order'
        AND jsonb_typeof(payload->'ptw_forms') = 'array'
        AND jsonb_array_length(payload->'ptw_forms') > 0
      ORDER BY payload->>'job_date' DESC NULLS LAST
      LIMIT ${RECENT_PARENTS}
    )
    SELECT form->>'submission_number' AS form_number,
           form->>'date' AS submitted,
           COALESCE(NULLIF(form->>'wo_number', ''), NULLIF(wo_number, '')) AS work_order,
           COALESCE(form->>'company_name', customer_name) AS customer,
           COALESCE(form->>'location_name_well_number_rig', location_name) AS location,
           COALESCE(form->>'technician', tech_name) AS submitted_by,
           form->>'status' AS review
    FROM recent
    CROSS JOIN LATERAL jsonb_array_elements(forms) AS form
    WHERE form->>'source_form' = 'PERMIT_TO_WORK'
    ORDER BY form->>'date' DESC NULLS LAST
    LIMIT ${RECENT}
  `,
  'sales-ticket': Prisma.sql`
    WITH recent AS (
      SELECT payload->>'job_date' AS job_date,
             payload->>'wo_number' AS wo_number,
             payload->>'customer_name' AS customer_name,
             payload->>'location_name' AS location_name,
             payload->>'tech_name' AS tech_name,
             payload->'sales_ticket_numbers' AS tickets
      FROM "HandoffRecord"
      WHERE dataset = 'work_order'
        AND jsonb_typeof(payload->'sales_ticket_numbers') = 'array'
        AND jsonb_array_length(payload->'sales_ticket_numbers') > 0
      ORDER BY payload->>'job_date' DESC NULLS LAST
      LIMIT ${RECENT_PARENTS}
    )
    SELECT ticket AS form_number,
           job_date AS submitted,
           NULLIF(wo_number, '') AS work_order,
           customer_name AS customer,
           location_name AS location,
           tech_name AS submitted_by,
           NULL AS review
    FROM recent
    CROSS JOIN LATERAL jsonb_array_elements_text(tickets) AS ticket
    WHERE ticket <> ''
    ORDER BY job_date DESC NULLS LAST
    LIMIT ${RECENT}
  `,
  'calibration-report': Prisma.sql`
    WITH recent AS (
      SELECT payload->>'asset_number' AS asset_number,
             payload->'calibration_history' AS history
      FROM "HandoffRecord"
      WHERE dataset = 'fleet_asset'
        AND jsonb_typeof(payload->'calibration_history') = 'array'
        AND jsonb_array_length(payload->'calibration_history') > 0
      ORDER BY payload->>'date' DESC NULLS LAST
      LIMIT ${RECENT_PARENTS}
    )
    SELECT cal->>'submission_number' AS form_number,
           cal->>'date' AS submitted,
           NULL AS work_order,
           cal->>'customer_name' AS customer,
           asset_number AS location,
           cal->>'technician' AS submitted_by,
           cal->>'result' AS review
    FROM recent
    CROSS JOIN LATERAL jsonb_array_elements(history) AS cal
    WHERE cal->>'source_form' IN ('CALIBATION REPORT', 'DETECTION CALIBATION REPORT')
    ORDER BY cal->>'date' DESC NULLS LAST
    LIMIT ${RECENT}
  `,
  'rental-equipment': Prisma.sql`
    WITH recent AS (
      SELECT payload->>'asset_number' AS asset_number,
             payload->'rental_usage' AS usage
      FROM "HandoffRecord"
      WHERE dataset = 'fleet_asset'
        AND jsonb_typeof(payload->'rental_usage') = 'array'
        AND jsonb_array_length(payload->'rental_usage') > 0
      ORDER BY payload->>'date' DESC NULLS LAST
      LIMIT ${RECENT_PARENTS}
    )
    SELECT rental->>'submission_number' AS form_number,
           rental->>'date' AS submitted,
           NULLIF(rental->>'wo_number', '') AS work_order,
           rental->>'customer_name' AS customer,
           asset_number AS location,
           NULL AS submitted_by,
           rental->>'condition' AS review
    FROM recent
    CROSS JOIN LATERAL jsonb_array_elements(usage) AS rental
    WHERE rental->>'source_form' = 'RENTAL EQUIPMENT REPORT'
    ORDER BY rental->>'date' DESC NULLS LAST
    LIMIT ${RECENT}
  `,
};

function rememberCounts(counts: Map<string, number>) {
  countsCache = counts;
  countsAt = Date.now();
  return counts;
}

/** Counts from HandoffRecord. Empty when the table has no rows for these forms. */
export async function handoffTemplateCounts(prisma: PrismaService) {
  if (countsAt && Date.now() - countsAt < FRESH_MS) return countsCache;
  try {
    const [air, gear, bbs, incidents, work, fleet] = await Promise.all([
      prisma.$queryRaw<Array<{ kind: string | null; n: number }>>`
        SELECT payload->>'monitoring_type' AS kind, count(*)::int AS n
        FROM "HandoffRecord" WHERE dataset = 'air_report' GROUP BY 1
      `,
      prisma.$queryRaw<Array<{ kind: string | null; n: number }>>`
        SELECT payload->>'inspection_category' AS kind, count(*)::int AS n
        FROM "HandoffRecord" WHERE dataset = 'equipment_inspection' GROUP BY 1
      `,
      prisma.$queryRaw<Array<{ n: number }>>`
        SELECT count(*)::int AS n FROM "HandoffRecord" WHERE dataset = 'bbs'
      `,
      prisma.$queryRaw<Array<{ n: number }>>`
        SELECT count(*)::int AS n FROM "HandoffRecord"
        WHERE dataset = 'incident' AND payload->>'source_form' ILIKE '%INVESTIGATION%'
      `,
      prisma.$queryRaw<Array<{ jsa: number; sales: number; ptw: number }>>`
        SELECT
          COALESCE(SUM(CASE WHEN jsonb_typeof(payload->'jsa_forms') = 'array' THEN jsonb_array_length(payload->'jsa_forms') ELSE 0 END), 0)::int AS jsa,
          COALESCE(SUM(CASE WHEN jsonb_typeof(payload->'sales_ticket_numbers') = 'array' THEN jsonb_array_length(payload->'sales_ticket_numbers') ELSE 0 END), 0)::int AS sales,
          COALESCE(SUM(CASE WHEN jsonb_typeof(payload->'ptw_forms') = 'array' THEN jsonb_array_length(payload->'ptw_forms') ELSE 0 END), 0)::int AS ptw
        FROM "HandoffRecord"
        WHERE dataset = 'work_order'
      `,
      prisma.$queryRaw<Array<{ calibration: number; rental: number }>>`
        SELECT
          COALESCE(SUM((
            SELECT count(*)::int
            FROM jsonb_array_elements(CASE WHEN jsonb_typeof(payload->'calibration_history') = 'array' THEN payload->'calibration_history' ELSE '[]'::jsonb END) AS cal
            WHERE cal->>'source_form' IN ('CALIBATION REPORT', 'DETECTION CALIBATION REPORT')
          )), 0)::int AS calibration,
          COALESCE(SUM((
            SELECT count(*)::int
            FROM jsonb_array_elements(CASE WHEN jsonb_typeof(payload->'rental_usage') = 'array' THEN payload->'rental_usage' ELSE '[]'::jsonb END) AS rental
            WHERE rental->>'source_form' = 'RENTAL EQUIPMENT REPORT'
          )), 0)::int AS rental
        FROM "HandoffRecord"
        WHERE dataset = 'fleet_asset'
      `,
    ]);
    const airCount = (kind: string) => Number(air.find((row) => row.kind === kind)?.n ?? 0);
    const gearCount = (kind: string) => Number(gear.find((row) => row.kind === kind)?.n ?? 0);
    const counts = new Map<string, number>([
      ['gas-sampling', airCount('air_quality_testing')],
      ['noise-exposure', airCount('noise_exposure')],
      ['fire-extinguisher', gearCount('fire_extinguisher_inspection')],
      ['rig-inspection', gearCount('rig_inspection')],
      ['customer-equipment', gearCount('customer_owned_equipment_inspection')],
      ['bbs-stop-card', Number(bbs[0]?.n ?? 0)],
      ['incident-investigation', Number(incidents[0]?.n ?? 0)],
      ['job-safety-analysis', Number(work[0]?.jsa ?? 0)],
      ['sales-ticket', Number(work[0]?.sales ?? 0)],
      ['permit-to-work', Number(work[0]?.ptw ?? 0)],
      ['calibration-report', Number(fleet[0]?.calibration ?? 0)],
      ['rental-equipment', Number(fleet[0]?.rental ?? 0)],
    ]);
    return rememberCounts(counts);
  } catch {
    return countsCache;
  }
}

/** Recent handoff filings for one template. Null when that form was not seeded. */
export async function handoffFilingsFor(prisma: PrismaService, templateId: string): Promise<HandoffTemplateSeed | null> {
  const query = ROW_QUERIES[templateId];
  if (!query) return null;
  const cached = filingsCache.get(templateId);
  if (cached && Date.now() - cached.at < FRESH_MS) return cached.seed.count > 0 ? cached.seed : null;
  try {
    const counts = await handoffTemplateCounts(prisma);
    const count = counts.get(templateId) ?? 0;
    if (!count) {
      filingsCache.set(templateId, { at: Date.now(), seed: { count: 0, filings: [] } });
      return null;
    }
    const rows = await prisma.$queryRaw<RawFiling[]>(query);
    const seed = { count, filings: mapFilings(templateId, rows, await submissionIds(prisma, templateId, rows)) };
    filingsCache.set(templateId, { at: Date.now(), seed });
    return seed.filings.length ? seed : null;
  } catch {
    return null;
  }
}

/** Top-level handoff datasets: where a template's filings live and which payload key is the form number. */
const RECORD_SOURCES: Record<string, { dataset: string; key: string }> = {
  'gas-sampling': { dataset: 'air_report', key: 'report_id' },
  'noise-exposure': { dataset: 'air_report', key: 'report_id' },
  'fire-extinguisher': { dataset: 'equipment_inspection', key: 'inspection_id' },
  'rig-inspection': { dataset: 'equipment_inspection', key: 'inspection_id' },
  'customer-equipment': { dataset: 'equipment_inspection', key: 'inspection_id' },
  'bbs-stop-card': { dataset: 'bbs', key: 'observation_id' },
  'incident-investigation': { dataset: 'incident', key: 'incident_id' },
};

/**
 * A filing listed on a template's Submissions tab, found by its form number, plus the raw
 * record when the form is a top-level handoff row. Null when no template lists that number.
 */
export async function handoffFilingByNumber(prisma: PrismaService, number: string) {
  const formNumber = number.trim().toUpperCase();
  if (!formNumber) return null;
  // Same cached lists the Submissions tab shows, so every row there resolves.
  const seeds = await Promise.all(Object.keys(ROW_QUERIES).map(async (templateId) => ({ templateId, seed: await handoffFilingsFor(prisma, templateId) })));
  for (const { templateId, seed } of seeds) {
    const filing = seed?.filings.find((row) => row.formNumber === formNumber);
    if (!filing) continue;
    const source = RECORD_SOURCES[templateId];
    let payload: Record<string, unknown> | null = null;
    if (source) {
      try {
        const rows = await prisma.$queryRaw<Array<{ payload: unknown }>>`
          SELECT payload FROM "HandoffRecord"
          WHERE dataset = ${source.dataset} AND upper(trim(payload->>${source.key})) = ${formNumber}
          LIMIT 1
        `;
        // Drop import bookkeeping (source file, raw copies, form version) and blank answers.
        payload = rows[0]
          ? Object.fromEntries(
              Object.entries(asRecordPayload(rows[0].payload)).filter(
                ([key, value]) => !/^source_|_raw$|^form_version$/.test(key) && (typeof value === 'string' ? value.trim() !== '' : value != null),
              ),
            )
          : null;
      } catch {
        payload = null;
      }
    }
    return { templateId, filing, payload };
  }
  return null;
}

export type HandoffJobKind = 'JSA' | 'PTW' | 'BBS' | 'AIR' | 'NOISE' | 'FIRE' | 'RIG' | 'CUSTOMER_EQUIPMENT' | 'SALES';

export type HandoffJobFiling = {
  id: string;
  code: string;
  kind: HandoffJobKind;
  title: string;
  status: string;
  submittedAt: string | null;
  workOrderCode: string;
  submittedBy: string | null;
  customer: string | null;
  location: string | null;
  values: Record<string, string>;
};

export type HandoffJobCoverage = {
  kinds: HandoffJobKind[];
  salesTicket: { code: string } | null;
  filings: HandoffJobFiling[];
};

const EMPTY_COVERAGE: HandoffJobCoverage = { kinds: [], salesTicket: null, filings: [] };

const JOB_PREFIX: Record<HandoffJobKind, string> = {
  JSA: 'hf-jsa-',
  PTW: 'hf-ptw-',
  BBS: 'hf-bbs-',
  AIR: 'hf-air-',
  NOISE: 'hf-noise-',
  FIRE: 'hf-fire-',
  RIG: 'hf-rig-',
  CUSTOMER_EQUIPMENT: 'hf-eq-',
  SALES: 'hf-st-',
};

const JOB_TITLE: Record<HandoffJobKind, string> = {
  JSA: 'Job Safety Analysis',
  PTW: 'Permit to Work',
  BBS: 'Behavior Based Safety',
  AIR: 'Air Quality Testing',
  NOISE: 'Noise Exposure Monitoring',
  FIRE: 'Fire Extinguisher Inspection',
  RIG: 'Rig Inspection',
  CUSTOMER_EQUIPMENT: 'Customer Owned Equipment Inspection',
  SALES: 'Sales Ticket',
};

/** Work-order codes the handoff stored as a bare number, a WO- code, or a submission number. */
export function woMatchKeys(code: string) {
  const raw = code.trim();
  const bare = raw.replace(/^WO-/i, '').replace(/\s+/g, '');
  return [...new Set([raw, bare, bare ? `WO-${bare}` : ''].filter((key) => key.length >= 4))];
}

/** True when a required-form name is already on file in the handoff for this job. */
export function handoffCoversForm(name: string, kinds: string[]) {
  const text = name.toUpperCase();
  const has = (kind: string) => kinds.includes(kind);
  if (has('JSA') && (text.includes('JSA') || text.includes('JOB SAFETY'))) return true;
  if (has('PTW') && (text.includes('PERMIT') || text.includes('PTW'))) return true;
  if (has('BBS') && (text.includes('BBS') || text.includes('STOP CARD') || text.includes('BEHAVIOR'))) return true;
  if (has('AIR') && (text.includes('AIR') || text.includes('GAS SAMPL'))) return true;
  if (has('NOISE') && text.includes('NOISE')) return true;
  if (has('FIRE') && text.includes('EXTINGUISH')) return true;
  if (has('RIG') && text.includes('RIG')) return true;
  if (has('CUSTOMER_EQUIPMENT') && (text.includes('CUSTOMER OWNED') || text.includes('CUSTOMER-OWNED'))) return true;
  if (has('SALES') && text.includes('SALES')) return true;
  return false;
}

function jobId(kind: HandoffJobKind, number: string) {
  return `${JOB_PREFIX[kind]}${number.trim().replace(/\s+/g, '~')}`;
}

export function parseHandoffFilingId(id: string) {
  const hit = (Object.entries(JOB_PREFIX) as Array<[HandoffJobKind, string]>).find(([, prefix]) => id.startsWith(prefix));
  if (!hit) return null;
  return { kind: hit[0], number: id.slice(hit[1].length).replace(/~/g, ' ').trim() };
}

function asObjects(value: unknown) {
  return Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') as Record<string, unknown>[] : [];
}

function asStrings(value: unknown) {
  return Array.isArray(value) ? value.map((item) => text(String(item ?? ''))).filter(Boolean) : [];
}

function isoDay(value: unknown) {
  const match = String(value || '').match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? `${match[1]}T00:00:00.000Z` : null;
}

function jobFiling(kind: HandoffJobKind, number: string, fields: {
  submitted?: unknown;
  workOrder?: unknown;
  submittedBy?: unknown;
  customer?: unknown;
  location?: unknown;
  status?: unknown;
  extra?: Record<string, unknown>;
}): HandoffJobFiling {
  const values: Record<string, string> = {};
  const put = (key: string, value: unknown) => {
    const cleaned = text(String(value ?? ''));
    if (cleaned) values[key] = cleaned;
  };
  put('status', fields.status);
  put('submitted_by', fields.submittedBy);
  put('customer', fields.customer);
  put('location', fields.location);
  put('work_order', fields.workOrder);
  for (const [key, value] of Object.entries(fields.extra ?? {})) put(key, value);
  return {
    id: jobId(kind, number),
    code: number.trim(),
    kind,
    title: JOB_TITLE[kind],
    status: reviewLabel(text(String(fields.status ?? '')) || null),
    submittedAt: isoDay(fields.submitted),
    workOrderCode: text(String(fields.workOrder ?? '')) || '—',
    submittedBy: text(String(fields.submittedBy ?? '')) || null,
    customer: text(String(fields.customer ?? '')) || null,
    location: text(String(fields.location ?? '')) || null,
    values,
  };
}

function filingsFromOrder(payload: Record<string, unknown>) {
  const wo = text(String(payload.wo_number ?? ''));
  const customer = text(String(payload.customer_name ?? ''));
  const location = text(String(payload.location_name ?? ''));
  const tech = text(String(payload.tech_name ?? ''));
  const filings: HandoffJobFiling[] = [];
  for (const form of asObjects(payload.jsa_forms)) {
    const number = text(String(form.submission_number ?? ''));
    if (!number) continue;
    filings.push(jobFiling('JSA', number, {
      submitted: form.date, workOrder: form.wo_number || wo, submittedBy: form.technician || tech,
      customer, location, status: form.status,
    }));
  }
  for (const form of asObjects(payload.ptw_forms)) {
    const number = text(String(form.submission_number ?? ''));
    if (!number) continue;
    filings.push(jobFiling('PTW', number, {
      submitted: form.date, workOrder: form.wo_number || wo, submittedBy: form.technician || tech,
      customer: form.company_name || customer, location: form.location_name_well_number_rig || location, status: form.status,
      extra: { permit_type: form.permit_type, source_form: form.source_form },
    }));
  }
  for (const number of asStrings(payload.sales_ticket_numbers)) {
    filings.push(jobFiling('SALES', number, {
      submitted: payload.job_date, workOrder: wo, submittedBy: tech, customer, location,
    }));
  }
  return filings;
}

function filingFromRecord(dataset: string, payload: Record<string, unknown>) {
  if (dataset === 'bbs') {
    const number = text(String(payload.observation_id ?? ''));
    if (!number) return null;
    return jobFiling('BBS', number, {
      submitted: payload.date, workOrder: payload.wo_number, submittedBy: payload.observer,
      customer: payload.customer_name, location: payload.location, status: payload.classification,
      extra: { observation_type: payload.observation_type },
    });
  }
  if (dataset === 'air_report') {
    const number = text(String(payload.report_id ?? ''));
    if (!number) return null;
    const kind: HandoffJobKind = payload.monitoring_type === 'noise_exposure' ? 'NOISE' : 'AIR';
    return jobFiling(kind, number, {
      submitted: payload.date, workOrder: payload.wo_number, submittedBy: payload.technician,
      customer: payload.company, location: payload.location, extra: { monitoring_type: payload.monitoring_type },
    });
  }
  if (dataset === 'equipment_inspection') {
    const number = text(String(payload.inspection_id ?? ''));
    const category = String(payload.inspection_category ?? '');
    const kind: HandoffJobKind | null = category === 'fire_extinguisher_inspection'
      ? 'FIRE'
      : category === 'rig_inspection'
        ? 'RIG'
        : category === 'customer_owned_equipment_inspection'
          ? 'CUSTOMER_EQUIPMENT'
          : null;
    if (!number || !kind) return null;
    return jobFiling(kind, number, {
      submitted: payload.date, workOrder: payload.wo_number, submittedBy: payload.technician,
      customer: payload.customer, location: payload.location, status: payload.approved_by ? 'APPROVED' : null,
    });
  }
  return null;
}

/** Forms already filed on this work order in the handoff. Empty when the job has none. */
export async function handoffCoverageForWorkOrder(prisma: PrismaService, code: string): Promise<HandoffJobCoverage> {
  const keys = woMatchKeys(code);
  if (!keys.length) return EMPTY_COVERAGE;
  const list = Prisma.join(keys);
  const numbered = keys.filter((key) => /^\d{5,}$/.test(key));
  const submissionMatch = numbered.length
    ? Prisma.sql`OR (${Prisma.join(numbered.map((key) => Prisma.sql`payload->>'submission_number' ILIKE ${`% ${key}-%`}`), ' OR ')})`
    : Prisma.empty;
  try {
    const [orders, related] = await Promise.all([
      prisma.$queryRaw<Array<{ payload: unknown }>>`
        SELECT payload FROM "HandoffRecord"
        WHERE dataset = 'work_order'
          AND (
            payload->>'wo_number' IN (${list})
            OR payload->>'submission_number' IN (${list})
            ${submissionMatch}
          )
        LIMIT 8
      `,
      prisma.$queryRaw<Array<{ dataset: string; payload: unknown }>>`
        SELECT dataset, payload FROM "HandoffRecord"
        WHERE dataset IN ('bbs', 'air_report', 'equipment_inspection')
          AND payload->>'wo_number' IN (${list})
        ORDER BY COALESCE(payload->>'date', '') DESC
        LIMIT 40
      `,
    ]);
    const found = [
      ...orders.flatMap((row) => filingsFromOrder(asRecordPayload(row.payload))),
      ...related.map((row) => filingFromRecord(row.dataset, asRecordPayload(row.payload))).filter((row): row is HandoffJobFiling => !!row),
    ];
    const sales = found.find((row) => row.kind === 'SALES');
    return {
      kinds: [...new Set(found.map((row) => row.kind))],
      salesTicket: sales ? { code: sales.code } : null,
      filings: found.slice(0, 40),
    };
  } catch {
    return EMPTY_COVERAGE;
  }
}

function asRecordPayload(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/** One handoff filing by the id the mobile forms list returns. */
export async function handoffFilingById(prisma: PrismaService, id: string): Promise<HandoffJobFiling | null> {
  const parsed = parseHandoffFilingId(id);
  if (!parsed?.number) return null;
  try {
    if (parsed.kind === 'JSA' || parsed.kind === 'PTW' || parsed.kind === 'SALES') {
      const rows = parsed.kind === 'SALES'
        ? await prisma.$queryRaw<Array<{ payload: unknown }>>`
            SELECT payload FROM "HandoffRecord"
            WHERE dataset = 'work_order' AND payload->'sales_ticket_numbers' @> ${JSON.stringify([parsed.number])}::jsonb
            LIMIT 1
          `
        : parsed.kind === 'JSA'
          ? await prisma.$queryRaw<Array<{ payload: unknown }>>`
              SELECT payload FROM "HandoffRecord"
              WHERE dataset = 'work_order'
                AND EXISTS (
                  SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(payload->'jsa_forms') = 'array' THEN payload->'jsa_forms' ELSE '[]'::jsonb END) AS form
                  WHERE form->>'submission_number' = ${parsed.number}
                )
              LIMIT 1
            `
          : await prisma.$queryRaw<Array<{ payload: unknown }>>`
              SELECT payload FROM "HandoffRecord"
              WHERE dataset = 'work_order'
                AND EXISTS (
                  SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(payload->'ptw_forms') = 'array' THEN payload->'ptw_forms' ELSE '[]'::jsonb END) AS form
                  WHERE form->>'submission_number' = ${parsed.number}
                )
              LIMIT 1
            `;
      return filingsFromOrder(asRecordPayload(rows[0]?.payload)).find((row) => row.id === id) ?? null;
    }
    const rows = parsed.kind === 'BBS'
      ? await prisma.$queryRaw<Array<{ dataset: string; payload: unknown }>>`
          SELECT dataset, payload FROM "HandoffRecord"
          WHERE dataset = 'bbs' AND payload->>'observation_id' = ${parsed.number}
          LIMIT 1
        `
      : parsed.kind === 'AIR' || parsed.kind === 'NOISE'
        ? await prisma.$queryRaw<Array<{ dataset: string; payload: unknown }>>`
            SELECT dataset, payload FROM "HandoffRecord"
            WHERE dataset = 'air_report' AND payload->>'report_id' = ${parsed.number}
            LIMIT 1
          `
        : await prisma.$queryRaw<Array<{ dataset: string; payload: unknown }>>`
            SELECT dataset, payload FROM "HandoffRecord"
            WHERE dataset = 'equipment_inspection' AND payload->>'inspection_id' = ${parsed.number}
            LIMIT 1
          `;
    const filing = rows[0] ? filingFromRecord(rows[0].dataset, asRecordPayload(rows[0].payload)) : null;
    return filing?.id === id ? filing : null;
  } catch {
    return null;
  }
}

/** Recent filings across every form the handoff seeded (the same lists each template's Submissions tab shows). */
export async function recentHandoffFilings(prisma: PrismaService) {
  const lists = await Promise.all(
    Object.keys(ROW_QUERIES).map(async (templateId) => ({ templateId, seed: await handoffFilingsFor(prisma, templateId) })),
  );
  return lists.flatMap(({ templateId, seed }) => (seed?.filings ?? []).map((filing) => ({ templateId, filing })));
}
