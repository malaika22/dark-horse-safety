import { BadRequestException } from '@nestjs/common';
import { PayCycleStatus, TimeEntryStatus } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { yardTodayYmd } from '../../common/utils/yard-time.util';

const DAY = 86400000;
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const utc = (day: string) => new Date(`${day}T00:00:00.000Z`);

export type CycleSeed = {
  code: string;
  label: string;
  cycleNumber: number;
  startDate: Date;
  endDate: Date;
};

/**
 * The cycles after `last` up to and including the one holding `today` (yard day), by the client's rule R1:
 * 14-day Sunday–Saturday cycles, coded "<year of the end date>-NN", numbered from 01 within that year.
 */
export function cyclesAfter(
  last: { code: string; endDate: Date },
  today: string,
): CycleSeed[] {
  const out: CycleSeed[] = [];
  let end = last.endDate;
  let year = Number(last.code.slice(0, 4));
  let n = Number(last.code.slice(5)) || 0;
  while (ymd(end) < today) {
    const start = new Date(end.getTime() + DAY);
    end = new Date(end.getTime() + 14 * DAY);
    const endYear = end.getUTCFullYear();
    n = endYear === year ? n + 1 : 1;
    year = endYear;
    const code = `${year}-${String(n).padStart(2, '0')}`;
    out.push({
      code,
      label: `${year} cycle ${n}: ${ymd(start)} to ${ymd(end)} (generated)`,
      cycleNumber: n,
      startDate: start,
      endDate: end,
    });
  }
  return out;
}

/** One vocabulary for a cycle on every screen: LOCKED (by HR, or imported as closed), UPCOMING, OPEN, or ENDED (past its end, not locked). */
export type CycleState = 'LOCKED' | 'UPCOMING' | 'OPEN' | 'ENDED';

export const isLocked = (c: { status: PayCycleStatus; closedAt: Date | null }) =>
  c.status === PayCycleStatus.CLOSED || Boolean(c.closedAt);

export function cycleStatus(
  c: {
    startDate: Date;
    endDate: Date;
    status: PayCycleStatus;
    closedAt: Date | null;
  },
  today = yardTodayYmd(),
): CycleState {
  if (isLocked(c)) return 'LOCKED';
  if (today < ymd(c.startDate)) return 'UPCOMING';
  if (today > ymd(c.endDate)) return 'ENDED';
  return 'OPEN';
}

/** What a state shows as. */
export const cycleStatusLabel = (s: CycleState) =>
  s === 'ENDED' ? 'ENDED – NOT LOCKED' : s;

/** A cycle can be locked once it has started and until it is locked. */
export const canLock = (s: CycleState) => s === 'OPEN' || s === 'ENDED';

/** Locks a cycle: the cycle is closed and its approved and pending time entries are locked. Pay Cycle and Payroll Review both lock through this. */
export async function lockCycleRow(
  prisma: PrismaService,
  cycle: {
    id: string;
    code: string;
    startDate: Date;
    endDate: Date;
    status: PayCycleStatus;
    closedAt: Date | null;
  },
) {
  const state = cycleStatus(cycle);
  if (!canLock(state))
    throw new BadRequestException(
      state === 'LOCKED'
        ? `Cycle ${cycle.code} is already locked`
        : `Cycle ${cycle.code} has not started yet`,
    );
  const now = new Date();
  const [updated] = await prisma.$transaction([
    prisma.payCycle.update({
      where: { id: cycle.id },
      data: {
        status: PayCycleStatus.CLOSED,
        closedAt: now,
        lockAt: now,
      },
    }),
    prisma.timeEntry.updateMany({
      where: {
        workDate: { gte: cycle.startDate, lte: cycle.endDate },
        status: { in: [TimeEntryStatus.APPROVED, TimeEntryStatus.PENDING] },
      },
      data: { locked: true, status: TimeEntryStatus.LOCKED },
    }),
  ]);
  return updated;
}

/** Whole yard days left in a cycle, counting today. */
export function daysRemaining(endDate: Date, today = yardTodayYmd()) {
  return Math.max(
    0,
    Math.round((endDate.getTime() - utc(today).getTime()) / DAY) + 1,
  );
}

/**
 * Adds the cycles the client's data stops short of (it ends 2026-10-03), up to the current one, and marks today's
 * cycle OPEN so "the open cycle" lookups find it. Idempotent: codes are unique.
 */
export async function ensureCycles(
  prisma: PrismaService,
  today = yardTodayYmd(),
) {
  const last = await prisma.payCycle.findFirst({
    orderBy: { endDate: 'desc' },
    select: { code: true, endDate: true },
  });
  if (!last || !/^\d{4}-\d{2}$/.test(last.code)) return 0;
  const add = cyclesAfter(last, today);
  let created = 0;
  if (add.length) {
    created = (
      await prisma.payCycle.createMany({
        data: add.map((c) => ({ ...c, status: PayCycleStatus.UPCOMING })),
        skipDuplicates: true,
      })
    ).count;
  }
  await prisma.payCycle.updateMany({
    where: {
      status: PayCycleStatus.UPCOMING,
      closedAt: null,
      startDate: { lte: utc(today) },
      endDate: { gte: utc(today) },
    },
    data: { status: PayCycleStatus.OPEN },
  });
  return created;
}

/** The cycle holding today (yard day), else the latest that has started. */
export async function currentCycle(
  prisma: PrismaService,
  today = yardTodayYmd(),
) {
  await ensureCycles(prisma, today);
  return (
    (await prisma.payCycle.findFirst({
      where: { startDate: { lte: utc(today) }, endDate: { gte: utc(today) } },
    })) ??
    (await prisma.payCycle.findFirst({
      where: { startDate: { lte: utc(today) } },
      orderBy: { startDate: 'desc' },
    }))
  );
}
