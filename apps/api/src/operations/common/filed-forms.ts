import type { PrismaService } from '../../prisma/prisma.service';

// Same sources as the work order list's Docs column (crm/work-orders filedCounts): non-draft safety
// form submissions on the WO plus imported air-quality reports and site equipment inspections.

/** Work order ids (of the given rows) with at least one filed form. */
export async function workOrdersWithFiledForms(
  prisma: PrismaService,
  rows: Array<{ id: string; code: string }>,
): Promise<Set<string>> {
  if (!rows.length) return new Set();
  const [submissions, siteRecords] = await Promise.all([
    prisma.safetyFormSubmission.groupBy({
      by: ['workOrderId'],
      where: { workOrderId: { in: rows.map((r) => r.id) }, NOT: { status: 'DRAFT' } },
    }),
    prisma.$queryRaw<Array<{ code: string }>>`
      SELECT DISTINCT payload->>'wo_number' AS code FROM "HandoffRecord"
      WHERE dataset IN ('air_report', 'equipment_inspection') AND payload->>'wo_number' = ANY(${rows.map((r) => r.code)})`,
  ]);
  const filedCodes = new Set(siteRecords.map((r) => r.code));
  const filed = new Set(submissions.map((s) => s.workOrderId).filter((id): id is string => !!id));
  for (const r of rows) if (filedCodes.has(r.code)) filed.add(r.id);
  return filed;
}

/** Forms filed against one work order, as { name, status } rows. */
export async function filedForms(prisma: PrismaService, workOrderId: string, code: string) {
  const [submissions, siteRecords] = await Promise.all([
    prisma.safetyFormSubmission.findMany({
      where: { workOrderId },
      orderBy: { submittedAt: 'asc' },
      select: { status: true, meta: true, form: { select: { title: true } } },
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
      return { name: name.toUpperCase(), status: s.status === 'DRAFT' ? 'DRAFT' : 'SUBMITTED' };
    }),
    ...siteRecords.map((r) => ({
      name: r.dataset === 'air_report' ? 'AIR QUALITY REPORT' : 'SITE EQUIPMENT INSPECTION',
      status: 'SUBMITTED',
    })),
  ];
}
