import { CrmRecordStatus } from '@prisma/client';
import { yardTodayYmd } from '../../common/utils/yard-time.util';
import type { PrismaService } from '../../prisma/prisma.service';

/** How many prices are agreed with each customer and in force today (CRM, Customer prices). A customer with none is not in it. */
export async function agreedPrices(prisma: Pick<PrismaService, 'pricingRule'>, customerIds: string[]) {
  const today = new Date(`${yardTodayYmd()}T00:00:00.000Z`);
  const rows = await prisma.pricingRule.groupBy({
    by: ['customerId'],
    where: {
      customerId: { in: customerIds }, status: CrmRecordStatus.ACTIVE, archivedAt: null, approvalStatus: 'APPROVED',
      AND: [{ OR: [{ effectiveFrom: null }, { effectiveFrom: { lte: today } }] }, { OR: [{ effectiveTo: null }, { effectiveTo: { gte: today } }] }],
    },
    _count: true,
  });
  return new Map(rows.map((row) => [row.customerId, row._count]));
}
