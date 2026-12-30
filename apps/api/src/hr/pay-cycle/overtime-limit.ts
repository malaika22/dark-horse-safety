import type { PrismaService } from '../../prisma/prisma.service';

/**
 * The one overtime limit, in the words the phone and Settings show: "AFTER 40H / WEEK".
 * It is the weekly limit Payroll Review counts with (Settings, Payroll Rules, Pay cycles).
 */
export async function overtimeLimitWords(prisma: Pick<PrismaService, 'payCycleSettings'>) {
  const row = await prisma.payCycleSettings.findUnique({ where: { id: 'default' }, select: { weeklyOtThresholdHrs: true } });
  return `AFTER ${Number(row?.weeklyOtThresholdHrs ?? 40)}H / WEEK`;
}
