import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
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

/** One vocabulary for a cycle on every screen: PAID (the client's pay checks for it are here), LOCKED (by HR, or imported as closed), UPCOMING, OPEN, or ENDED (past its end, not locked). */
export type CycleState = 'PAID' | 'LOCKED' | 'UPCOMING' | 'OPEN' | 'ENDED';

/** The check date ("2026-09-25") of every cycle the client's payroll has pay checks for, by cycle code. */
export async function paidDates(prisma: PrismaService) {
  const rows = await prisma.$queryRaw<{ code: string; checkDate: string }[]>`
    SELECT payload->>'code' AS code, payload->>'check_date' AS "checkDate" FROM "HandoffRecord"
    WHERE dataset = 'supp_pay_cycles' AND payload->>'check_date' IN (
      SELECT payload->>'check_date' FROM "HandoffRecord" WHERE dataset = 'payroll_check')`;
  return new Map(rows.map((r) => [r.code, r.checkDate]));
}

/** "Sep 25, 2026" */
const checkDay = (day: string) =>
  utc(day).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });

/** 409 for anything that would approve, lock, unlock or export a cycle the client has already paid. */
export async function refusePaid(
  prisma: PrismaService,
  cycle: { code: string },
  action: 'approved' | 'locked' | 'unlocked' | 'exported',
) {
  const paidOn = (await paidDates(prisma)).get(cycle.code);
  if (paidOn)
    throw new ConflictException({
      code: 'CYCLE_PAID',
      message: `Cycle ${cycle.code} is already paid: the client's pay checks are dated ${checkDay(paidOn)}. It cannot be ${action}.`,
    });
}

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
  paidOn?: string | null,
): CycleState {
  if (paidOn) return 'PAID';
  if (isLocked(c)) return 'LOCKED';
  if (today < ymd(c.startDate)) return 'UPCOMING';
  if (today > ymd(c.endDate)) return 'ENDED';
  return 'OPEN';
}

/** What a state shows as. */
export const cycleStatusLabel = (s: CycleState, paidOn?: string | null) =>
  s === 'ENDED'
    ? 'ENDED – NOT LOCKED'
    : s === 'PAID' && paidOn
      ? `PAID ${checkDay(paidOn).toUpperCase()}`
      : s;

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
  await refusePaid(prisma, cycle, 'locked');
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

type CycleCounts = { id: string; jobs: number; time: number };

// shortcut: fewer than 5 jobs or 5 time entries reads as a stray or test entry (the client's cycles have 43+ and 21+); lower it if real cycles get that small.
const WORKED_CYCLE_MIN = 5;

/**
 * The dashboards' automatic cycle: the current one with anything in it, else the latest really worked one, else the
 * latest with both jobs and time, else with either. `withData`: cycles up to the current one, newest first.
 */
export function latestCycleWithData(
  currentId: string,
  withData: CycleCounts[],
) {
  const pick =
    withData.find((c) => c.id === currentId) ??
    withData.find((c) => Math.min(c.jobs, c.time) >= WORKED_CYCLE_MIN) ??
    withData.find((c) => c.jobs && c.time) ??
    withData[0];
  return pick?.id ?? currentId;
}

/**
 * The cycle every screen opens on: the picked one, else the current one, else (nothing in it yet) the latest with
 * data. Actions that change a cycle must be told which one: they never use this default.
 */
export async function dashboardCycle(
  prisma: PrismaService,
  now = new Date(),
  cycleId?: string,
) {
  const today = yardTodayYmd(now);
  const current = await currentCycle(prisma, today);
  // Jobs and time entries as the dashboards count them: not archived, and no repeated timesheet rows.
  const withData = current
    ? await prisma.$queryRaw<CycleCounts[]>`
      SELECT c.id, SUM(d.jobs)::int AS jobs, SUM(d."time")::int AS "time"
      FROM "PayCycle" c
      JOIN (
        SELECT "serviceDate"::date AS day, COUNT(*) AS jobs, 0 AS "time" FROM "WorkOrder"
        WHERE "archivedAt" IS NULL AND "serviceDate" IS NOT NULL GROUP BY 1
        UNION ALL
        SELECT "workDate", 0, COUNT(*) FROM "TimeEntry"
        WHERE "archivedAt" IS NULL AND "duplicateOfId" IS NULL GROUP BY 1
      ) d ON d.day BETWEEN c."startDate" AND c."endDate"
      WHERE c."startDate" <= ${current.startDate}
      GROUP BY c.id
      ORDER BY c."startDate" DESC`
    : [];
  const latestId = current && latestCycleWithData(current.id, withData);
  const id = cycleId ?? latestId;
  const cycle =
    id && id !== current?.id
      ? await prisma.payCycle.findUnique({ where: { id } })
      : current;
  if (cycleId && !cycle) throw new NotFoundException('Pay cycle not found');
  const paidOn = (cycle && (await paidDates(prisma)).get(cycle.code)) ?? null;
  return {
    cycle,
    /** The client's check date when the cycle is paid. */
    paidOn,
    /** What the dashboards' heading needs. */
    period: cycle &&
      current && {
        id: cycle.id,
        startDate: cycle.startDate.toISOString(),
        endDate: cycle.endDate.toISOString(),
        state: cycleStatusLabel(cycleStatus(cycle, today, paidOn), paidOn),
        isCurrent: cycle.id === current.id,
        latestId,
        current: {
          id: current.id,
          startDate: current.startDate.toISOString(),
          endDate: current.endDate.toISOString(),
        },
      },
  };
}
