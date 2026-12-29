import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';

type Rows = Array<{ id: string; code: string }>;

/** A form the office sent back that was not sent again yet (forms/form-review). It counts as not filed. */
export const returnedForm = { reviews: { some: { decision: 'RETURNED', endedAt: null } } } satisfies Prisma.SafetyFormSubmissionWhereInput;
export const filedForm = { status: { not: 'DRAFT' }, NOT: returnedForm } satisfies Prisma.SafetyFormSubmissionWhereInput;

/**
 * How many of the client's own forms each job has, by work order code: air reports, site inspections, audits, submittals,
 * calibration reports, and equipment forms, one per form number. The same forms as the job page's Forms tab
 * (crm/work-orders filedDocuments); JSAs and permits are counted apart. For the given jobs, or for all of them.
 */
export async function recordFormCounts(prisma: PrismaService, codes?: string[]): Promise<Map<string, number>> {
  if (codes && !codes.length) return new Map();
  const on = (code: Prisma.Sql) => (codes ? Prisma.sql`AND ${code} = ANY(${codes})` : Prisma.empty);
  const wo = Prisma.sql`payload->>'wo_number'`;
  const rows = await prisma.$queryRaw<Array<{ code: string; n: number }>>(Prisma.sql`
    SELECT code, count(DISTINCT ref)::int AS n FROM (
      SELECT ${wo} AS code, COALESCE(payload->>'report_id', payload->>'inspection_id', id) AS ref FROM "HandoffRecord"
      WHERE dataset IN ('air_report', 'equipment_inspection', 'audit', 'supp_document_submittals') ${on(wo)}
      UNION ALL
      SELECT ${wo}, payload->>'submission_number' FROM "HandoffRecord"
      WHERE dataset IN ('supp_fleet_inspection_details', 'supp_calibration_gas_readings') ${on(wo)}
      UNION ALL
      SELECT ${wo}, service->>'submission_number' FROM "HandoffRecord",
        jsonb_array_elements(CASE WHEN jsonb_typeof(payload->'customer_equipment_services') = 'array' THEN payload->'customer_equipment_services' ELSE '[]' END) service
      WHERE dataset = 'work_order' ${on(wo)}
      UNION ALL
      SELECT w.code, COALESCE(i."submissionNumber", i.id) FROM "FleetInspection" i JOIN "WorkOrder" w ON w.id = i."workOrderId"
      WHERE i."archivedAt" IS NULL ${on(Prisma.sql`w.code`)}
    ) form WHERE code <> '' GROUP BY code`);
  return new Map(rows.map((row) => [row.code, row.n]));
}

/** Forms filed per job, by work order id: what its Forms tab lists, drafts and returned forms left out. */
export async function filedFormCounts(prisma: PrismaService, rows: Rows): Promise<Map<string, number>> {
  if (!rows.length) return new Map();
  const [submissions, records] = await Promise.all([
    prisma.safetyFormSubmission.groupBy({
      by: ['workOrderId'],
      where: { workOrderId: { in: rows.map((r) => r.id) }, ...filedForm },
      _count: { _all: true },
    }),
    recordFormCounts(prisma, rows.map((r) => r.code)),
  ]);
  const sent = new Map(submissions.map((s) => [s.workOrderId, s._count._all]));
  return new Map(rows.map((r) => [r.id, (sent.get(r.id) ?? 0) + (records.get(r.code) ?? 0)]));
}

/** Work order ids (of the given rows) with at least one filed form. */
export async function workOrdersWithFiledForms(prisma: PrismaService, rows: Rows): Promise<Set<string>> {
  const counts = await filedFormCounts(prisma, rows);
  return new Set([...counts].filter(([, n]) => n > 0).map(([id]) => id));
}

/** Forms filed against one work order, as { name, status } rows. */
export async function filedForms(prisma: PrismaService, workOrderId: string, code: string) {
  const [submissions, siteRecords] = await Promise.all([
    prisma.safetyFormSubmission.findMany({
      where: { workOrderId },
      orderBy: { submittedAt: 'asc' },
      select: { status: true, meta: true, form: { select: { title: true } }, reviews: { where: { decision: 'RETURNED', endedAt: null }, select: { id: true } } },
    }),
    prisma.$queryRaw<Array<{ dataset: string }>>`
      SELECT dataset FROM "HandoffRecord"
      WHERE dataset IN ('air_report', 'equipment_inspection') AND payload->>'wo_number' = ${code}`,
  ]);
  return [
    ...submissions.map((s) => {
      const meta = (s.meta ?? {}) as { kind?: string; permitType?: string | null };
      const name =
        meta.kind === 'JSA'
          ? 'Job Safety Analysis'
          : meta.kind === 'PERMIT'
            ? `Permit · ${(meta.permitType ?? 'Work permit').replace(/_/g, ' ')}`
            : s.form.title;
      return { name: name.toUpperCase(), status: s.status === 'DRAFT' ? 'DRAFT' : s.reviews.length ? 'RETURNED' : 'SUBMITTED' };
    }),
    ...siteRecords.map((r) => ({
      name: r.dataset === 'air_report' ? 'AIR QUALITY REPORT' : 'SITE EQUIPMENT INSPECTION',
      status: 'SUBMITTED',
    })),
  ];
}
