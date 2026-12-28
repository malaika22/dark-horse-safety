import { NotFoundException } from '@nestjs/common';
import { PayCycleStatus } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { yardTodayYmd } from '../../common/utils/yard-time.util';
import { workOrdersWithFiledForms } from './filed-forms';

/**
 * The pay cycle the operations dashboard reports on: the asked one, else the one holding today (yard day), else the
 * open one, else the latest, else this yard month so far.
 */
export async function opsPayCycle(
  prisma: PrismaService,
  now = new Date(),
  cycleId?: string,
) {
  const today = new Date(`${yardTodayYmd(now)}T00:00:00.000Z`);
  const cycle = cycleId
    ? await prisma.payCycle.findUnique({ where: { id: cycleId } })
    : ((await prisma.payCycle.findFirst({
        where: { startDate: { lte: today }, endDate: { gte: today } },
      })) ??
      (await prisma.payCycle.findFirst({
        where: { status: PayCycleStatus.OPEN },
        orderBy: { startDate: 'desc' },
      })) ??
      (await prisma.payCycle.findFirst({ orderBy: { startDate: 'desc' } })));
  if (cycleId && !cycle) throw new NotFoundException('Pay cycle not found');
  const start =
    cycle?.startDate ??
    new Date(`${yardTodayYmd(now).slice(0, 8)}01T00:00:00.000Z`);
  const end = cycle?.endDate ?? today;
  const endExclusive = new Date(end.getTime() + 86_400_000);
  const inCycle = { archivedAt: null as null, serviceDate: { gte: start, lt: endExclusive } };
  return { cycle, start, end, endExclusive, inCycle };
}

/** Work orders of the cycle: all of them, those with no sales ticket, and those with no filed form (the WO Forms tab rule). */
export async function cycleWorkOrderGaps(
  prisma: PrismaService,
  inCycle: Awaited<ReturnType<typeof opsPayCycle>>['inCycle'],
) {
  const [total, noTicket, formsOpen] = await Promise.all([
    prisma.workOrder.count({ where: inCycle }),
    prisma.workOrder.count({ where: { ...inCycle, salesTickets: { none: {} } } }),
    prisma.workOrder.findMany({ where: { ...inCycle, formsCompletedAt: null }, select: { id: true, code: true } }),
  ]);
  const filed = await workOrdersWithFiledForms(prisma, formsOpen);
  return { total, noTicket, docsMissing: formsOpen.filter((w) => !filed.has(w.id)).length };
}
