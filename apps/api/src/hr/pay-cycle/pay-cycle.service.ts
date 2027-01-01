import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type PayCycle } from '@prisma/client';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { YARD_TZ, yardTodayYmd } from '../../common/utils/yard-time.util';
import { PrismaService } from '../../prisma/prisma.service';
import { NOT_STAFF } from '../employees/staff';
import { NOT_AVAILABLE, payAmounts } from '../payroll-review/cycle-checks';
import { PayrollReviewService } from '../payroll-review/payroll-review.service';
import {
  canLock,
  cycleStatus,
  cycleStatusLabel,
  daysRemaining,
  ensureCycles,
  isLocked,
  paidDates,
} from './cycle-calendar';
import { lockCycle, unlockCycle } from './cycle-lock';
import {
  AddHolidayDto,
  AddPayCycleNoteDto,
  UpdateCadenceDto,
  UpdateHolidayDto,
  UpdateOvertimeRulesDto,
  UpdatePtoRulesDto,
} from './dto/pay-cycle.dto';

const SETTINGS_ID = 'default';

function dec(v: Prisma.Decimal | number | null | undefined, fallback = 0) {
  if (v == null) return fallback;
  return Number(v);
}

function fmtRange(start: Date, end: Date) {
  const opts: Intl.DateTimeFormatOptions = {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  };
  return `${start.toLocaleDateString('en-US', opts)} – ${end.toLocaleDateString('en-US', opts)}`;
}

function fmtLock(d: Date | null | undefined) {
  if (!d) return '—';
  return d
    .toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone: YARD_TZ,
    })
    .toUpperCase()
    .replace(',', '');
}

/** When an unlocked cycle is due to lock: its last day at the cadence lock time ("11:59 PM CT"). */
function plannedLock(end: Date, lockTime: string) {
  const day = end
    .toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    })
    .toUpperCase()
    .replace(',', '');
  return lockTime ? `${day} ${lockTime} (PLANNED)` : '—';
}

function fmtHolidayDate(d: Date) {
  return d
    .toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    })
    .toUpperCase();
}

@Injectable()
export class PayCycleService {
  constructor(private readonly prisma: PrismaService) {}

  private async ensureSettings() {
    return this.prisma.payCycleSettings.upsert({
      where: { id: SETTINGS_ID },
      create: { id: SETTINGS_ID },
      update: {},
    });
  }

  /** Cycle totals (pay amounts): decrypted from the client's pay cycle rows, else the plain column not yet moved. */
  private async cycleAmounts(
    cycles: { code: string; totalAmount: Prisma.Decimal | null }[],
  ) {
    const keys = cycles.length
      ? await this.prisma.$queryRaw<{ recordKey: string; code: string }[]>`
          SELECT "recordKey", payload->>'code' AS code FROM "HandoffRecord"
          WHERE dataset = 'supp_pay_cycles' AND payload->>'code' = ANY(${cycles.map((c) => c.code)}::text[])`
      : [];
    const sealed = await payAmounts(
      this.prisma,
      'supp_pay_cycles',
      keys.map((k) => k.recordKey),
    );
    const byCode = new Map<string, number>();
    for (const k of keys) {
      const value = sealed?.get(k.recordKey)?.totalAmount;
      if (value != null && value !== '') byCode.set(k.code, Number(value));
    }
    for (const c of cycles)
      if (!byCode.has(c.code) && c.totalAmount != null)
        byCode.set(c.code, Number(c.totalAmount));
    return byCode;
  }

  /**
   * How many people each cycle holds: with a pay check once it is paid, before that the people Payroll lists.
   * shortcut: one Payroll read per started cycle without checks, a count of its own once there are many of those.
   */
  private async peopleIn(
    cycles: PayCycle[],
    paid: Map<string, string>,
    today: string,
  ) {
    const checked = new Map(
      (
        await this.prisma.$queryRaw<{ day: string; people: number }[]>`
          SELECT payload->>'check_date' AS day, count(DISTINCT payload->>'employee_name')::int AS people
          FROM "HandoffRecord" WHERE dataset = 'payroll_check' GROUP BY 1`
      ).map((r) => [r.day, r.people]),
    );
    const payroll = new PayrollReviewService(this.prisma);
    const people = new Map<string, number>();
    for (const c of cycles) {
      const day = paid.get(c.code);
      if (day) people.set(c.id, checked.get(day) ?? 0);
      else if (c.startDate.toISOString().slice(0, 10) <= today)
        people.set(
          c.id,
          (await payroll.buildRows({ ...c, paidOn: null })).length,
        );
    }
    return people;
  }

  private mapSettings(
    row: Awaited<ReturnType<PayCycleService['ensureSettings']>>,
  ) {
    return {
      dailyOtThresholdHrs: dec(row.dailyOtThresholdHrs, 8),
      weeklyOtThresholdHrs: dec(row.weeklyOtThresholdHrs, 40),
      otMultiplier: dec(row.otMultiplier, 1.5),
      doubleTimeAfterHrs: dec(row.doubleTimeAfterHrs, 12),
      minBillableBlock: row.minBillableBlock,
      roundTo: row.roundTo,
      annualPtoDays: dec(row.annualPtoDays, 20),
      accrualRatePerPeriod: dec(row.accrualRatePerPeriod, 0.77),
      annualSickDays: dec(row.annualSickDays, 10),
      carryoverCapDays: dec(row.carryoverCapDays, 5),
      noticeRequiredDays: row.noticeRequiredDays,
      blackout: row.blackout || 'NONE',
      cadence: row.cadence,
      cycleLengthDays: row.cycleLengthDays,
      lockTime: row.lockTime,
      autoApproveRules: row.autoApproveRules,
      gracePeriodDays: row.gracePeriodDays,
      notes: row.notes,
    };
  }

  async getOverview(year?: number) {
    await ensureCycles(this.prisma);
    const settings = await this.ensureSettings();
    const today = yardTodayYmd();
    const y = year ?? Number(today.slice(0, 4));
    const todayDate = new Date(`${today}T00:00:00.000Z`);

    const [cycles, holidays, activeEmployees, pendingEdits, years, currentDb] =
      await Promise.all([
        this.prisma.payCycle.findMany({
          where: { code: { startsWith: `${y}-` } },
          orderBy: { startDate: 'asc' },
        }),
        this.prisma.observedHoliday.findMany({
          where: { year: y },
          orderBy: [{ sortOrder: 'asc' }, { observedOn: 'asc' }],
        }),
        this.prisma.employee.count({
          where: { status: 'ACTIVE', archivedAt: null, NOT: NOT_STAFF },
        }),
        this.prisma.timeEditRequest.count({
          where: { status: { in: ['PENDING', 'NEEDS_CLARIFICATION'] } },
        }),
        this.prisma.$queryRaw<{ y: string }[]>`
          SELECT DISTINCT left(code, 4) AS y FROM "PayCycle" WHERE code ~ '^[0-9]{4}-' ORDER BY 1 DESC`,
        // Today's cycle, whatever year is shown (Dec 27, 2026 – Jan 9, 2027 is coded 2027-01).
        this.prisma.payCycle.findFirst({
          where: { startDate: { lte: todayDate }, endDate: { gte: todayDate } },
        }),
      ]);
    const [amounts, paid] = await Promise.all([
      this.cycleAmounts(cycles),
      paidDates(this.prisma),
    ]);
    const people = await this.peopleIn(cycles, paid, today);

    const mappedCycles = cycles.map((c) => {
      const paidOn = paid.get(c.code);
      const status = cycleStatus(c, today, paidOn);
      const isUpcoming = status === 'UPCOMING';
      const locked = isLocked(c);
      const amount = amounts.get(c.code);
      return {
        id: c.id,
        code: c.code,
        cycleLabel: c.code,
        dateRange: fmtRange(c.startDate, c.endDate),
        startDate: c.startDate.toISOString().slice(0, 10),
        endDate: c.endDate.toISOString().slice(0, 10),
        lockTime: locked
          ? fmtLock(c.lockAt)
          : plannedLock(c.endDate, settings.lockTime),
        status: cycleStatusLabel(status, paidOn),
        locked,
        canLock: canLock(status),
        canUnlock: status === 'LOCKED',
        /** The day on the client's pay checks; null until the cycle is paid. */
        checkDate: paidOn ?? null,
        people: people.get(c.id) ?? null,
        hours: isUpcoming || c.totalHours == null ? null : dec(c.totalHours),
        amount: amount ?? null,
        amountLabel:
          amount != null ? null : isUpcoming ? '—' : NOT_AVAILABLE,
        isCurrent: c.id === currentDb?.id,
      };
    });

    const currentPaidOn = currentDb && paid.get(currentDb.code);
    const currentStatus = currentDb
      ? cycleStatus(currentDb, today, currentPaidOn)
      : null;
    const lockedEntries = currentDb
      ? await this.prisma.timeEntry.count({
          where: {
            workDate: {
              gte: currentDb.startDate,
              lte: currentDb.endDate,
            },
            status: 'LOCKED',
          },
        })
      : 0;

    const mappedSettings = this.mapSettings(settings);
    const currentEnds = currentDb
      ? ` — CURRENT CYCLE ENDS ${currentDb.endDate.toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          timeZone: 'UTC',
        })}`
      : '';

    return {
      data: {
        year: y,
        years: [...new Set([...years.map((r) => Number(r.y)), y])].sort(
          (a, b) => b - a,
        ),
        cycleCount: mappedCycles.length,
        headerSubtitle:
          `${mappedSettings.cadence} CADENCE${currentEnds}`.toUpperCase(),
        cycles: mappedCycles,
        overtime: {
          dailyOtThresholdHrs: mappedSettings.dailyOtThresholdHrs,
          weeklyOtThresholdHrs: mappedSettings.weeklyOtThresholdHrs,
          otMultiplier: mappedSettings.otMultiplier,
          doubleTimeAfterHrs: mappedSettings.doubleTimeAfterHrs,
          minBillableBlock: mappedSettings.minBillableBlock,
          roundTo: mappedSettings.roundTo,
        },
        holidays: holidays.map((h) => ({
          id: h.id,
          dateLabel: fmtHolidayDate(h.observedOn),
          observedOn: h.observedOn.toISOString().slice(0, 10),
          name: h.name,
          hoursCredited: dec(h.hoursCredited, 8),
        })),
        holidaysMeta: `${holidays.length} SET FOR ${y}`,
        currentCycle: currentDb
          ? {
              id: currentDb.id,
              code: currentDb.code,
              dateRange: fmtRange(currentDb.startDate, currentDb.endDate),
              status:
                currentStatus && cycleStatusLabel(currentStatus, currentPaidOn),
              locked: isLocked(currentDb),
              canLock: currentStatus ? canLock(currentStatus) : false,
              canUnlock: currentStatus === 'LOCKED',
              activeEmployees,
              daysRemaining: daysRemaining(currentDb.endDate, today),
              totalHours:
                currentDb.totalHours == null ? 0 : dec(currentDb.totalHours),
              pendingEdits,
              lockedEntries,
            }
          : null,
        ptoRules: {
          annualPtoDays: mappedSettings.annualPtoDays,
          accrualRatePerPeriod: mappedSettings.accrualRatePerPeriod,
          annualSickDays: mappedSettings.annualSickDays,
          carryoverCapDays: mappedSettings.carryoverCapDays,
          noticeRequiredDays: mappedSettings.noticeRequiredDays,
          blackout: mappedSettings.blackout,
        },
        cadence: {
          cadence: mappedSettings.cadence,
          cycleLengthDays: mappedSettings.cycleLengthDays,
          lockTime: mappedSettings.lockTime,
          autoApproveRules: mappedSettings.autoApproveRules,
          gracePeriodDays: mappedSettings.gracePeriodDays,
        },
        notes: mappedSettings.notes,
      },
    };
  }

  async closeCycle(id: string, user: AuthUser) {
    const updated = await lockCycle(this.prisma, id, user);
    return { data: { id: updated.id, status: cycleStatusLabel('LOCKED') } };
  }

  async reopenCycle(id: string, reason: string, user: AuthUser) {
    const updated = await unlockCycle(this.prisma, id, reason, user);
    return {
      data: {
        id: updated.id,
        status: cycleStatusLabel(cycleStatus(updated)),
      },
    };
  }

  async updateOvertime(dto: UpdateOvertimeRulesDto) {
    await this.ensureSettings();
    const updated = await this.prisma.payCycleSettings.update({
      where: { id: SETTINGS_ID },
      data: {
        ...(dto.dailyOtThresholdHrs !== undefined
          ? { dailyOtThresholdHrs: dto.dailyOtThresholdHrs }
          : {}),
        ...(dto.weeklyOtThresholdHrs !== undefined
          ? { weeklyOtThresholdHrs: dto.weeklyOtThresholdHrs }
          : {}),
        ...(dto.otMultiplier !== undefined
          ? { otMultiplier: dto.otMultiplier }
          : {}),
        ...(dto.doubleTimeAfterHrs !== undefined
          ? { doubleTimeAfterHrs: dto.doubleTimeAfterHrs }
          : {}),
        ...(dto.minBillableBlock !== undefined
          ? { minBillableBlock: dto.minBillableBlock }
          : {}),
        ...(dto.roundTo !== undefined ? { roundTo: dto.roundTo } : {}),
      },
    });
    return { data: this.mapSettings(updated) };
  }

  async updatePto(dto: UpdatePtoRulesDto) {
    await this.ensureSettings();
    const updated = await this.prisma.payCycleSettings.update({
      where: { id: SETTINGS_ID },
      data: {
        ...(dto.annualPtoDays !== undefined
          ? { annualPtoDays: dto.annualPtoDays }
          : {}),
        ...(dto.accrualRatePerPeriod !== undefined
          ? { accrualRatePerPeriod: dto.accrualRatePerPeriod }
          : {}),
        ...(dto.annualSickDays !== undefined
          ? { annualSickDays: dto.annualSickDays }
          : {}),
        ...(dto.carryoverCapDays !== undefined
          ? { carryoverCapDays: dto.carryoverCapDays }
          : {}),
        ...(dto.noticeRequiredDays !== undefined
          ? { noticeRequiredDays: dto.noticeRequiredDays }
          : {}),
        ...(dto.blackout !== undefined ? { blackout: dto.blackout } : {}),
      },
    });
    return { data: this.mapSettings(updated) };
  }

  async updateCadence(dto: UpdateCadenceDto) {
    await this.ensureSettings();
    const updated = await this.prisma.payCycleSettings.update({
      where: { id: SETTINGS_ID },
      data: {
        ...(dto.cadence !== undefined ? { cadence: dto.cadence } : {}),
        ...(dto.cycleLengthDays !== undefined
          ? { cycleLengthDays: dto.cycleLengthDays }
          : {}),
        ...(dto.lockTime !== undefined ? { lockTime: dto.lockTime } : {}),
        ...(dto.autoApproveRules !== undefined
          ? { autoApproveRules: dto.autoApproveRules }
          : {}),
        ...(dto.gracePeriodDays !== undefined
          ? { gracePeriodDays: dto.gracePeriodDays }
          : {}),
      },
    });
    return { data: this.mapSettings(updated) };
  }

  async updateHoliday(id: string, dto: UpdateHolidayDto) {
    const row = await this.prisma.observedHoliday.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Holiday not found');
    const observedOn = dto.observedOn ? new Date(`${dto.observedOn}T00:00:00.000Z`) : undefined;
    const year = observedOn?.getUTCFullYear();
    if (observedOn && (await this.prisma.observedHoliday.count({ where: { observedOn, NOT: { id } } })))
      throw new BadRequestException('That day is already a holiday');
    const updated = await this.prisma.observedHoliday.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.hoursCredited !== undefined
          ? { hoursCredited: dto.hoursCredited }
          : {}),
        // The list is by year, so a day in another year moves with it.
        ...(observedOn ? { observedOn, year } : {}),
      },
    });
    return {
      data: {
        id: updated.id,
        dateLabel: fmtHolidayDate(updated.observedOn),
        observedOn: updated.observedOn.toISOString().slice(0, 10),
        name: updated.name,
        hoursCredited: dec(updated.hoursCredited, 8),
      },
    };
  }

  async addHoliday(dto: AddHolidayDto) {
    const day = dto.observedOn.slice(0, 10);
    const observedOn = new Date(`${day}T00:00:00.000Z`);
    const year = Number(day.slice(0, 4));
    const exists = await this.prisma.observedHoliday.findUnique({
      where: { year_observedOn: { year, observedOn } },
    });
    if (exists) throw new BadRequestException('That day is already a holiday');
    const created = await this.prisma.observedHoliday.create({
      data: {
        year,
        observedOn,
        name: dto.name.trim(),
        hoursCredited: dto.hoursCredited,
        sortOrder: await this.prisma.observedHoliday.count({ where: { year } }),
      },
    });
    return {
      data: {
        id: created.id,
        dateLabel: fmtHolidayDate(created.observedOn),
        observedOn: day,
        name: created.name,
        hoursCredited: dec(created.hoursCredited, 8),
      },
    };
  }

  async addNote(dto: AddPayCycleNoteDto) {
    const text = dto.text?.trim();
    if (!text) throw new BadRequestException('Note is required');
    await this.ensureSettings();
    const existing = await this.prisma.payCycleSettings.findUniqueOrThrow({
      where: { id: SETTINGS_ID },
    });
    const stamp = yardTodayYmd();
    const next = existing.notes
      ? `${existing.notes}\n[${stamp}] ${text}`
      : `[${stamp}] ${text}`;
    const updated = await this.prisma.payCycleSettings.update({
      where: { id: SETTINGS_ID },
      data: { notes: next },
    });
    return { data: { notes: updated.notes } };
  }
}
