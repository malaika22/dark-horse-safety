import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ExportService } from '../../common/services/export.service';
import { yardYmd } from '../../common/utils/yard-time.util';
import { recordFormId, type RecordKind } from '../../forms/form-records';
import { readyFiledKind } from '../../forms/ready-forms';
import { PrismaService } from '../../prisma/prisma.service';
import type { FiledListQueryDto } from './dto/safety-form.dto';

/** The kinds of client forms the list holds. The ids are those of the old Settings pages, which lead here. */
const KINDS: Record<string, { title: string; record?: RecordKind }> = {
  'job-safety-analysis': { title: 'Job Safety Analysis' },
  'permit-to-work': { title: 'Permit to Work' },
  'gas-sampling': { title: 'Air Quality Testing', record: 'air' },
  'noise-exposure': { title: 'Noise Exposure Monitoring', record: 'air' },
  'bbs-stop-card': { title: 'BBS Stop Card' },
  'incident-investigation': { title: 'Incident Investigation' },
  'fire-extinguisher': {
    title: 'Fire Extinguisher Inspection',
    record: 'site',
  },
  'rig-inspection': { title: 'Rig Inspection', record: 'site' },
  'customer-equipment': {
    title: 'Customer Owned Equipment Inspection',
    record: 'site',
  },
  'calibration-report': { title: 'Calibration Report', record: 'calibration' },
  'rental-equipment': { title: 'Rental Equipment Report', record: 'asset' },
  'sales-ticket': { title: 'Sales Ticket' },
};

type Row = {
  id: string;
  kind: string;
  /** The form's own name: the client's ("HOT_WORK_PERMIT"), or the title of a form filed in the app. */
  name: string;
  number: string;
  day: string | null;
  wo: string | null;
  job: string | null;
  customer: string | null;
  place: string | null;
  person: string | null;
  /** What the form itself says ("PASS", "NOT COMPLETED"); on a form filed in the app, what the office decided. */
  result: string | null;
  client: boolean;
  /** The sales ticket it became. */
  ticket: string | null;
};
type Count = { value: string; n: number };

const items = (list: Prisma.Sql) =>
  Prisma.sql`jsonb_array_elements(CASE WHEN jsonb_typeof(${list}) = 'array' THEN ${list} ELSE '[]'::jsonb END)`;

/**
 * Every filed form as one list. `ref`: the code a submission or a sales ticket has in the app.
 * JSAs and permits are submissions, with whatever is filed on the phones; the rest is read
 * from the client's own records, each opened once (jsonb_to_record): a `payload->>` per column opens a big one again each
 * time. A form made from a ready template stands with the client's of its kind. A calibration or rental report has one line per asset on it, as the client counted them.
 */
const FILED = Prisma.sql`
  SELECT s.id, CASE f.code WHEN 'SF-HANDOFF-JSA' THEN 'job-safety-analysis' WHEN 'SF-HANDOFF-PTW' THEN 'permit-to-work'
      ELSE COALESCE(${readyFiledKind(Prisma.sql`f.code`)}, f.code) END AS kind,
    CASE f.code WHEN 'SF-HANDOFF-JSA' THEN CASE WHEN s."submissionNumber" LIKE '%-JSA' THEN 'JSA' ELSE 'JSA-NEW' END
      WHEN 'SF-HANDOFF-PTW' THEN COALESCE(s."formName", f.title) ELSE f.title END AS name,
    COALESCE(s."submissionNumber", s.code) AS number,
    to_char(CASE WHEN s.at::time = '00:00' THEN s.at ELSE s.at AT TIME ZONE 'UTC' AT TIME ZONE 'America/Chicago' END, 'YYYY-MM-DD') AS day,
    s."workOrderCode" AS wo, (SELECT w.id FROM "WorkOrder" w WHERE w.id = s."workOrderId") AS job, s."customerName" AS customer, s."locationLabel" AS place, s."submittedByName" AS person,
    CASE WHEN f.code LIKE 'SF-HANDOFF-%' THEN s.values->>'status' WHEN s.status = 'DRAFT' THEN 'NOT SENT YET'
      ELSE COALESCE((SELECT r.decision::text FROM "FormReview" r WHERE r."submissionId" = s.id AND r."endedAt" IS NULL LIMIT 1),
        CASE WHEN s."needsApproval" OR EXISTS (SELECT 1 FROM "FormReview" r WHERE r."submissionId" = s.id) THEN 'WAITING FOR REVIEW' ELSE 'SUBMITTED' END) END AS result,
    f.code LIKE 'SF-HANDOFF-%' AS client, s.code AS ref
  FROM (SELECT *, COALESCE("submittedAt", "createdAt") AS at FROM "SafetyFormSubmission") s JOIN "SafetyForm" f ON f.id = s."formId"
  UNION ALL
  SELECT h.id, CASE r.monitoring_type WHEN 'noise_exposure' THEN 'noise-exposure' ELSE 'gas-sampling' END, r.source_form,
    r.report_id, r.date, r.wo_number, NULL, r.company, r.location, r.technician, NULL, true, NULL
  FROM "HandoffRecord" h, jsonb_to_record(h.payload) AS r(monitoring_type text, source_form text, report_id text, date text, wo_number text, company text, location text, technician text)
  WHERE h.dataset = 'air_report' AND r.monitoring_type IN ('air_quality_testing', 'noise_exposure')
  UNION ALL
  SELECT h.id, CASE r.inspection_category WHEN 'fire_extinguisher_inspection' THEN 'fire-extinguisher' WHEN 'rig_inspection' THEN 'rig-inspection' ELSE 'customer-equipment' END,
    r.source_form, r.inspection_id, r.date, r.wo_number, NULL, r.customer, r.location, r.technician,
    CASE WHEN r.approved_by <> '' THEN 'APPROVED' END, true, NULL
  FROM "HandoffRecord" h, jsonb_to_record(h.payload) AS r(inspection_category text, source_form text, inspection_id text, date text, wo_number text, customer text, location text, technician text, approved_by text)
  WHERE h.dataset = 'equipment_inspection'
    AND r.inspection_category IN ('fire_extinguisher_inspection', 'rig_inspection', 'customer_owned_equipment_inspection')
  UNION ALL
  SELECT id, 'bbs-stop-card', payload->>'source_form', payload->>'observation_id', payload->>'date', payload->>'wo_number', NULL,
    payload->>'customer_name', payload->>'location', payload->>'observer', payload->>'classification', true, NULL
  FROM "HandoffRecord" WHERE dataset = 'bbs'
  UNION ALL
  SELECT id, 'incident-investigation', payload->>'source_form', payload->>'incident_id', COALESCE(payload->>'incident_date', payload->>'reported_date'),
    payload->>'wo_number', NULL, payload->>'customer_name', payload->>'location', COALESCE(payload->>'employee_name', payload->>'investigator'), NULL, true, NULL
  FROM "HandoffRecord" WHERE dataset = 'incident' AND payload->>'source_form' ILIKE '%INVESTIGATION%'
  UNION ALL
  SELECT h.id || '~' || line.n, 'calibration-report', cal->>'source_form', cal->>'submission_number', cal->>'date', NULL, NULL,
    cal->>'customer_name', h.payload->>'asset_number', cal->>'technician', cal->>'result', true, NULL
  FROM "HandoffRecord" h, ${items(Prisma.sql`h.payload->'calibration_history'`)} WITH ORDINALITY AS line(cal, n)
  WHERE h.dataset = 'fleet_asset' AND cal->>'source_form' IN ('CALIBATION REPORT', 'DETECTION CALIBATION REPORT')
  UNION ALL
  SELECT h.id || '~r' || line.n, 'rental-equipment', rental->>'source_form', rental->>'submission_number', rental->>'date', rental->>'wo_number', NULL,
    rental->>'customer_name', h.payload->>'asset_number', NULL, rental->>'condition', true, NULL
  FROM "HandoffRecord" h, ${items(Prisma.sql`h.payload->'rental_usage'`)} WITH ORDINALITY AS line(rental, n)
  WHERE h.dataset = 'fleet_asset' AND rental->>'source_form' = 'RENTAL EQUIPMENT REPORT'
  UNION ALL
  SELECT h.id || '~' || t.number, 'sales-ticket', 'SALES TICKET', t.number, h.day, h.wo, NULL, h.customer, h.place, h.person, NULL, true,
    'ST-' || COALESCE(NULLIF(h.wo, ''), 'SUB-' || replace(h.submission, ' ', '-'))
  FROM (SELECT o.id, r.job_date AS day, r.wo_number AS wo, r.submission_number AS submission, r.customer_name AS customer,
      r.location_name AS place, r.tech_name AS person, r.sales_ticket_numbers AS tickets
    FROM "HandoffRecord" o,
      jsonb_to_record(o.payload) AS r(job_date text, wo_number text, submission_number text, customer_name text, location_name text, tech_name text, sales_ticket_numbers jsonb)
    WHERE o.dataset = 'work_order') h,
    jsonb_array_elements_text(CASE WHEN jsonb_typeof(h.tickets) = 'array' THEN h.tickets ELSE '[]'::jsonb END) AS t(number)`;

/** Where one opens: a form's own page, or the page of the client's stop card, incident or sales ticket it became. */
export function filedHref({
  id,
  kind,
  number,
  ticket,
  job,
  client,
}: Pick<Row, 'id' | 'kind' | 'number' | 'ticket' | 'job' | 'client'>): string {
  const at = (path: string, ref: string) =>
    `${path}/${encodeURIComponent(ref)}`;
  if (client && kind === 'bbs-stop-card') return at('/safety/bbs', number);
  if (client && kind === 'incident-investigation')
    return at('/safety/incidents', number);
  if (kind === 'sales-ticket') {
    if (ticket) return at('/operations/sales-tickets', ticket);
    // A few client tickets were never made into one of the app's: their job shows them.
    return job
      ? at('/operations/work-orders', job)
      : `/operations/sales-tickets?q=${encodeURIComponent(number)}`;
  }
  const record = client ? KINDS[kind]?.record : undefined;
  return at('/forms', record ? recordFormId(record, number) : id);
}

/** Safety → Form templates: everything that was filed, and the client's old forms by name. */
@Injectable()
export class FiledListService {
  constructor(private readonly prisma: PrismaService) {}

  /** `limit` null: all of them. */
  private async read(
    query: FiledListQueryDto,
    limit: number | null,
    offset = 0,
  ) {
    const q = query.q?.trim().toLowerCase();
    const all: Prisma.Sql[] = [Prisma.sql`TRUE`];
    if (q) {
      const kinds = Object.keys(KINDS).filter((id) =>
        KINDS[id].title.toLowerCase().includes(q),
      );
      all.push(
        Prisma.sql`(kind = ANY(${kinds}) OR lower(ref) = ${q} OR position(${q} IN lower(concat_ws(chr(10), number, name, replace(name, '_', ' '), wo, customer, place, person))) > 0)`,
      );
    }
    if (query.from) all.push(Prisma.sql`day >= ${query.from}`);
    if (query.to) all.push(Prisma.sql`day <= ${query.to}`);
    const kind = query.kind
      ? Prisma.sql`kind = ${query.kind}`
      : Prisma.sql`TRUE`;
    const name = query.form
      ? Prisma.sql`name = ${query.form}`
      : Prisma.sql`TRUE`;
    const result = query.result
      ? Prisma.sql`COALESCE(result, 'NONE') = ${query.result}`
      : Prisma.sql`TRUE`;
    const counts = (value: Prisma.Sql, where: Prisma.Sql) =>
      Prisma.sql`COALESCE((SELECT json_agg(c ORDER BY c.n DESC, c.value) FROM (SELECT ${value} AS value, count(*)::int AS n FROM hit WHERE ${where} GROUP BY 1) c), '[]')`;
    const order =
      query.dir === 'asc'
        ? Prisma.sql`day ASC NULLS LAST, number ASC, id ASC`
        : Prisma.sql`day DESC NULLS LAST, number DESC, id DESC`;
    const [found] = await this.prisma.$queryRaw<
      Array<{
        total: number;
        rows: Row[];
        kinds: Count[];
        names: Count[];
        results: Count[];
      }>
    >`
      WITH filed AS (${FILED}),
      hit AS MATERIALIZED (
        SELECT * FROM (
          SELECT id, kind, name, trim(number) AS number, CASE WHEN day ~ '^\\d{4}-\\d{2}-\\d{2}' THEN left(day, 10) END AS day, NULLIF(trim(wo), '') AS wo, job,
            NULLIF(trim(customer), '') AS customer, NULLIF(trim(place), '') AS place, NULLIF(trim(person), '') AS person, NULLIF(trim(result), '') AS result, client, ref
          FROM filed
        ) clean WHERE ${Prisma.join(all, ' AND ')}
      ),
      page AS (SELECT row_number() OVER (ORDER BY ${order}) AS at, * FROM hit WHERE ${kind} AND ${name} AND ${result} ORDER BY at LIMIT ${limit} OFFSET ${offset})
      SELECT (SELECT count(*)::int FROM hit WHERE ${kind} AND ${name} AND ${result}) AS total,
        ${counts(Prisma.sql`kind`, result)} AS kinds,
        ${counts(Prisma.sql`name`, Prisma.sql`${query.kind ? kind : Prisma.sql`FALSE`} AND ${result}`)} AS names,
        ${counts(Prisma.sql`COALESCE(result, 'NONE')`, Prisma.sql`${kind} AND ${name}`)} AS results,
        COALESCE((
          SELECT json_agg(json_build_object('id', p.id, 'kind', p.kind, 'name', p.name, 'number', p.number, 'day', p.day, 'wo', p.wo, 'job', COALESCE(p.job, w.id),
            'customer', p.customer, 'place', p.place, 'person', p.person, 'result', p.result, 'client', p.client, 'ticket', t.id) ORDER BY p.at)
          FROM page p LEFT JOIN "WorkOrder" w ON w.code = p.wo LEFT JOIN "SalesTicket" t ON t.code = p.ref AND t."archivedAt" IS NULL
        ), '[]') AS rows`;
    return found;
  }

  /** A form made in the app from no template is its own kind, by its code. */
  private async titles() {
    const own = await this.prisma.safetyForm.findMany({
      select: { code: true, title: true },
    });
    const titles = new Map([
      ...own.map(({ code, title }) => [code, title] as const),
      ...Object.entries(KINDS).map(([id, { title }]) => [id, title] as const),
    ]);
    return (kind: string) => titles.get(kind) ?? kind;
  }

  async list(query: FiledListQueryDto) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 25));
    const [found, title] = await Promise.all([
      this.read(query, pageSize, (page - 1) * pageSize),
      this.titles(),
    ]);
    return {
      data: {
        items: found.rows.map((row) => ({
          id: row.id,
          title: title(row.kind),
          name: row.name,
          number: row.number,
          day: row.day,
          workOrder: row.wo ? { id: row.job, code: row.wo } : null,
          customer: row.customer,
          place: row.place,
          person: row.person,
          result: row.result,
          client: row.client,
          href: filedHref(row),
        })),
        total: found.total,
        page,
        pageSize,
        choices: {
          kinds: found.kinds.map((one) => ({
            ...one,
            label: title(one.value),
          })),
          names: found.names.map((one) => ({ ...one, label: one.value })),
          results: found.results.map((one) => ({ ...one, label: one.value })),
        },
      },
    };
  }

  /** The filtered list, all pages. */
  async csv(query: FiledListQueryDto) {
    const [{ rows }, title] = await Promise.all([
      this.read(query, null),
      this.titles(),
    ]);
    const csv = new ExportService().toCsv(rows, [
      { key: 'day', header: 'Submitted', value: (row) => row.day },
      { key: 'title', header: 'Form type', value: (row) => title(row.kind) },
      { key: 'name', header: 'Form name', value: (row) => row.name },
      { key: 'number', header: 'Form #', value: (row) => row.number },
      { key: 'customer', header: 'Customer', value: (row) => row.customer },
      { key: 'place', header: 'Location or asset', value: (row) => row.place },
      { key: 'person', header: 'Submitted by', value: (row) => row.person },
      { key: 'result', header: 'Result', value: (row) => row.result },
      {
        key: 'source',
        header: 'Source',
        value: (row) => (row.client ? 'Client history' : 'Phone'),
      },
      { key: 'wo', header: 'Work order', value: (row) => row.wo },
    ]);
    return {
      data: {
        filename: `filed-forms-${yardYmd(new Date())}.csv`,
        csv,
        count: rows.length,
      },
    };
  }

  /**
   * The client's old forms by name, with how many the client filed on each. `kind`: the filed list holds `filed` of them,
   * under that kind; null when it has none. The `filed` next to the items is how many forms that list holds in all.
   */
  async clientForms() {
    const [names, filed] = await Promise.all([
      this.prisma.archivedCanvas.findMany({ orderBy: { name: 'asc' } }),
      this.prisma.$queryRaw<
        Array<{
          kind: string;
          name: string;
          client: boolean;
          n: number;
          last: string | null;
        }>
      >`
        WITH filed AS (${FILED}) SELECT kind, name, client, count(*)::int AS n, left(max(day), 10) AS last FROM filed GROUP BY 1, 2, 3`,
    ]);
    const byName = new Map(
      filed.filter((one) => one.client).map((one) => [one.name, one]),
    );
    // JSAs and sales tickets are not among the client's archived names.
    const unlisted = [...byName.values()].filter(
      (one) => !names.some(({ name }) => name === one.name),
    );
    return {
      data: {
        filed: filed.reduce((sum, one) => sum + one.n, 0),
        items: [
          ...names.map(({ id, name, category, subs, lastLabel }) => ({
            id,
            name,
            category,
            count: subs,
            last: lastLabel,
            kind: byName.get(name)?.kind ?? null,
            filed: byName.get(name)?.n ?? null,
          })),
          ...unlisted.map(({ name, kind, n, last }) => ({
            id: name,
            name,
            category: kind === 'sales-ticket' ? 'OPERATIONS' : 'SAFETY',
            count: n,
            last,
            kind,
            filed: n,
          })),
        ].sort((a, b) => b.count - a.count),
      },
    };
  }
}
