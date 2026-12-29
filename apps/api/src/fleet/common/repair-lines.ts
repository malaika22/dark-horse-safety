import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/** Repair requests with what was done and what it cost, newest first: the asset page's and the truck page's Repairs tab. */
export async function repairLines(prisma: PrismaService, where: Prisma.FleetRepairRequestWhereInput) {
  const found = await prisma.fleetRepairRequest.findMany({ where: { ...where, archivedAt: null }, orderBy: [{ reportedAt: 'desc' }, { id: 'asc' }] });
  const details = found.length
    ? await prisma.$queryRaw<Array<{ id: string; detail: Record<string, unknown> | null }>>`
        SELECT "repairId" AS id, detail FROM "FleetRepairDetail" WHERE "repairId" = ANY(${found.map((repair) => repair.id)}::text[])`
    : [];
  const detailOf = new Map(details.map((row) => [row.id, row.detail ?? {}]));
  return found.map((repair) => {
    const detail = detailOf.get(repair.id) ?? {};
    return {
      id: repair.id,
      code: repair.code,
      asset: repair.assetCode,
      assetName: repair.assetLabel,
      issue: repair.issue,
      status: repair.status,
      date: repair.reportedAt.toISOString(),
      vendor: repair.vendorName,
      done: text(detail.resolution) || null,
      cost: Number(detail.actualCost) > 0 ? Number(detail.actualCost) : null,
    };
  });
}
