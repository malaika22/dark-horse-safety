import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PayCycleStatus, Prisma } from '@prisma/client';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { YARD_TZ, yardTodayYmd } from '../../common/utils/yard-time.util';
import { PrismaService } from '../../prisma/prisma.service';
import { NOT_STAFF } from '../employees/staff';
import { MASKED, auditPay, payAmounts } from '../payroll-review/cycle-checks';
import { cycleStatus, daysRemaining, ensureCycles } from './cycle-calendar';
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

  async getOverview(
    year: number | undefined,
    reveal: boolean,
    actor: AuthUser,
  ) {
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
    if (reveal)
      await auditPay(
        this.prisma,
        actor,
        'PAY AMOUNTS REVEALED',
        `PAY CYCLES ${y}`,
      );
    const amounts = await this.cycleAmounts(cycles);

    const mappedCycles = cycles.map((c) => {
      const status = cycleStatus(c, today);
      const isUpcoming = status === PayCycleStatus.UPCOMING;
      const amount = amounts.get(c.code);
      return {
        id: c.id,
        code: c.code,
        cycleLabel: c.code,
        dateRange: fmtRange(c.startDate, c.endDate),
        startDate: c.startDate.toISOString().slice(0, 10),
        endDate: c.endDate.toISOString().slice(0, 10),
        lockTime: fmtLock(c.lockAt),
        status,
        hours: isUpcoming || c.totalHours == null ? null : dec(c.totalHours),
        amount: reveal && amount != null ? amount : null,
        amountLabel: amount == null ? '—' : reveal ? null : MASKED,
        isCurrent: c.id === currentDb?.id,
      };
    });

    const currentStatus = currentDb ? cycleStatus(currentDb, today) : null;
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
        payRevealed: reveal,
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
              status: currentStatus,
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

  async closeCycle(id: string) {
    const row = await this.prisma.payCycle.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Pay cycle not found');
    const status = cycleStatus(row);
    if (status === PayCycleStatus.CLOSED) {
      throw new BadRequestException('Cycle is already closed');
    }
    if (status === PayCycleStatus.UPCOMING) {
      throw new BadRequestException('Cannot close an upcoming cycle');
    }

    const updated = await this.prisma.payCycle.update({
      where: { id },
      data: {
        status: PayCycleStatus.CLOSED,
        closedAt: new Date(),
        lockAt: row.lockAt ?? new Date(),
      },
    });

    // Promote next upcoming cycle to OPEN if none open
    const next = await this.prisma.payCycle.findFirst({
      where: {
        startDate: { gt: row.endDate },
        closedAt: null,
        status: { not: PayCycleStatus.CLOSED },
      },
      orderBy: { startDate: 'asc' },
    });
    if (next) {
      await this.prisma.payCycle.update({
        where: { id: next.id },
        data: { status: PayCycleStatus.OPEN },
      });
    }

    return { data: { id: updated.id, status: PayCycleStatus.CLOSED } };
  }

  async reopenCycle(id: string) {
    const row = await this.prisma.payCycle.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Pay cycle not found');

    const status = cycleStatus(row);

    // Already open — treat as success (UI shows both actions on current cycle)
    if (status === PayCycleStatus.OPEN && !row.closedAt) {
      return { data: { id: row.id, status: PayCycleStatus.OPEN } };
    }

    // Only one OPEN cycle at a time — close any other currently open cycle
    const others = await this.prisma.payCycle.findMany({
      where: {
        id: { not: id },
        closedAt: null,
        status: PayCycleStatus.OPEN,
      },
    });
    if (others.length > 0) {
      await this.prisma.payCycle.updateMany({
        where: { id: { in: others.map((o) => o.id) } },
        data: { status: PayCycleStatus.CLOSED, closedAt: new Date() },
      });
    }

    const updated = await this.prisma.payCycle.update({
      where: { id },
      data: {
        status: PayCycleStatus.OPEN,
        closedAt: null,
      },
    });

    return { data: { id: updated.id, status: PayCycleStatus.OPEN } };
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
    const updated = await this.prisma.observedHoliday.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.hoursCredited !== undefined
          ? { hoursCredited: dto.hoursCredited }
          : {}),
        ...(dto.observedOn
          ? {
              observedOn: new Date(
                `${dto.observedOn.slice(0, 10)}T12:00:00.000Z`,
              ),
            }
          : {}),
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
