import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  TimeEditRequestStatus,
  TimeEditRequestType,
  TimeEntryStatus,
} from '@prisma/client';
import { orderByFrom, paginate, parsePage } from '../../common/utils/pagination.util';
import { PrismaService } from '../../prisma/prisma.service';
import { dashboardCycle } from '../pay-cycle/cycle-calendar';
import { APP_ENTRY, refuseClientRow } from '../time-entries/client-rows';
import { filterForms, formChoices, loadForms, personValue } from './correction-forms';
import { tell, timeEditsDecided } from '../../mobile/notices';
import { changedTime, hoursData } from '../../mobile/shift-instants';
import { moneyLabel } from '../payroll-review/payroll-review.service';
import {
  AddTimeEditNoteDto,
  AdminOverrideTimeEditDto,
  ClarifyTimeEditRequestDto,
  CorrectionFormQueryDto,
  RejectTimeEditRequestDto,
  SaveTimeEditAdminNoteDto,
  TimeEditRequestQueryDto,
} from './dto/time-edit-request.dto';

const SORT_MAP: Record<string, string> = {
  createdAt: 'createdAt',
  workDate: 'workDate',
  status: 'status',
  type: 'type',
};

const employeeInclude = {
  employee: {
    select: {
      id: true,
      code: true,
      firstName: true,
      lastName: true,
      displayName: true,
    },
  },
} as const;

type Row = Prisma.TimeEditRequestGetPayload<{ include: typeof employeeInclude }>;

function dec(n: Prisma.Decimal | number | null | undefined) {
  return Number(n ?? 0);
}

function typeLabel(type: TimeEditRequestType) {
  // Figma: "CLOCK-IN CHANGE", "ADMIN OVERRIDE".
  return type.replace(/^CLOCK_(IN|OUT)/, 'CLOCK-$1').replaceAll('_', ' ');
}

/** "3H AGO" / "2D AGO" since the request was sent. */
export function ageLabel(createdAt: Date, now = Date.now()) {
  const hours = Math.max(0, Math.floor((now - createdAt.getTime()) / 3_600_000));
  if (hours < 1) return 'JUST NOW';
  return hours < 24 ? `${hours}H AGO` : `${Math.floor(hours / 24)}D AGO`;
}

const OPEN = [TimeEditRequestStatus.PENDING, TimeEditRequestStatus.NEEDS_CLARIFICATION];
const DECIDED = [TimeEditRequestStatus.APPROVED, TimeEditRequestStatus.REJECTED];

/** Pay amounts are admin-only: anyone else gets the request without its dollar delta. */
export function hideDollarDelta(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(hideDollarDelta);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, inner]) =>
      key === 'dollarDelta' || key === 'dollarDeltaLabel' ? [key, null] : [key, key === 'data' || key === 'items' ? hideDollarDelta(inner) : inner],
    ),
  );
}

function techName(row: Row) {
  return (
    row.employee.displayName ||
    `${row.employee.firstName} ${row.employee.lastName}`.trim()
  );
}

/** "First Last" of the signed-in user, for "decided by". */
export async function userName(prisma: PrismaService, userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { firstName: true, lastName: true, email: true },
  });
  const name = [user?.firstName, user?.lastName]
    .filter(Boolean)
    .join(' ')
    .trim();
  return name || user?.email || userId;
}

/** A decision or question without words tells the technician nothing. */
function required(value: string | undefined, message: string) {
  const text = value?.trim();
  if (!text) throw new BadRequestException({ code: 'REASON_REQUIRED', message });
  return text;
}

@Injectable()
export class TimeEditRequestsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Includes the pay effect; the controller's interceptor removes it for anyone but an admin. */
  private mapRow(row: Row) {
    return {
      id: row.id,
      employeeId: row.employeeId,
      technician: {
        id: row.employee.id,
        code: row.employee.code,
        name: techName(row),
      },
      timeEntryId: row.timeEntryId,
      workDate: row.workDate.toISOString().slice(0, 10),
      dateLabel: row.dateLabel,
      cycleLabel: row.cycleLabel,
      workOrderCode: row.workOrderCode,
      customerName: row.customerName,
      type: row.type,
      typeLabel: typeLabel(row.type),
      status: row.status,
      deltaHours: dec(row.deltaHours),
      deltaLabel: row.deltaLabel,
      differenceKind: row.differenceKind,
      relativeTime: ageLabel(row.createdAt),
      originalClockIn: row.originalClockIn,
      originalClockOut: row.originalClockOut,
      originalHours: row.originalHours != null ? dec(row.originalHours) : null,
      requestedClockIn: row.requestedClockIn,
      requestedClockOut: row.requestedClockOut,
      requestedHours:
        row.requestedHours != null ? dec(row.requestedHours) : null,
      technicianReason: row.technicianReason,
      gpsContext: row.gpsContext,
      adminNote: row.adminNote,
      needsClarification: row.needsClarification,
      lockedCycle: row.lockedCycle,
      payrollCycleLabel: row.payrollCycleLabel,
      cycleClosedLabel: row.cycleClosedLabel,
      dollarDelta: row.dollarDelta != null ? dec(row.dollarDelta) : null,
      dollarDeltaLabel:
        row.dollarDeltaLabel ||
        (row.dollarDelta != null ? moneyLabel(dec(row.dollarDelta)) : null),
      auditWarning: row.auditWarning,
      offCycleRunLabel: row.offCycleRunLabel,
      decidedByName: row.decidedByName ?? row.overrideByName,
      attachments: (row.attachments ?? []) as Array<{ url: string; at: string }>,
      overrideByName: row.overrideByName,
      overrideAt: row.overrideAt?.toISOString() ?? null,
      resolvedAt: row.resolvedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async load(id: string) {
    const row = await this.prisma.timeEditRequest.findUnique({
      where: { id },
      include: employeeInclude,
    });
    if (!row) throw new NotFoundException('Time edit request not found');
    return row;
  }

  /**
   * Pending counts every open request (same scope as the list and the HR dashboard). Approved / rejected and the
   * turnaround cover the pay cycle every screen opens on (dashboardCycle()), by its code.
   */
  async kpi() {
    const { cycle } = await dashboardCycle(this.prisma);
    // No cycle at all: nothing counts as "this cycle".
    const inCycle: Prisma.TimeEditRequestWhereInput = cycle
      ? { cycleLabel: cycle.code }
      : { id: { in: [] } };

    const [pending, needsClarification, approved, rejected, approvedRows] =
      await Promise.all([
        this.prisma.timeEditRequest.count({ where: { status: { in: OPEN } } }),
        this.prisma.timeEditRequest.count({
          where: { status: TimeEditRequestStatus.NEEDS_CLARIFICATION },
        }),
        this.prisma.timeEditRequest.count({
          where: { ...inCycle, status: TimeEditRequestStatus.APPROVED },
        }),
        this.prisma.timeEditRequest.count({
          where: { ...inCycle, status: TimeEditRequestStatus.REJECTED },
        }),
        this.prisma.timeEditRequest.findMany({
          where: {
            ...inCycle,
            status: TimeEditRequestStatus.APPROVED,
            resolvedAt: { not: null },
          },
          select: { createdAt: true, resolvedAt: true },
        }),
      ]);

    let avgTurnaroundHours: number | null = null;
    if (approvedRows.length > 0) {
      const totalMs = approvedRows.reduce((sum, r) => {
        if (!r.resolvedAt) return sum;
        return sum + (r.resolvedAt.getTime() - r.createdAt.getTime());
      }, 0);
      avgTurnaroundHours = Math.round(totalMs / approvedRows.length / 36e5);
    }

    return {
      data: {
        pending,
        needsClarification,
        approvedCycle: approved,
        avgTurnaroundHours,
        rejectedCycle: rejected,
        lockedCycle: cycle
          ? cycle.status === 'CLOSED' ||
            (cycle.lockAt != null && cycle.lockAt <= new Date())
          : null,
        cycleLabel: cycle?.code ?? null,
      },
    };
  }

  async list(query: TimeEditRequestQueryDto) {
    const { page, pageSize, skip, take } = parsePage(
      query.page,
      query.pageSize,
    );
    const and: Prisma.TimeEditRequestWhereInput[] = [];

    if (query.status === 'ALL') {
      // every status
    } else if (query.status === 'DECIDED') {
      and.push({ status: { in: DECIDED } });
    } else if (query.status && query.status !== 'ANY') {
      and.push({ status: query.status as TimeEditRequestStatus });
    } else {
      and.push({ status: { in: OPEN } });
    }

    if (query.type && query.type !== 'ANY') {
      and.push({ type: query.type as TimeEditRequestType });
    }

    if (query.q?.trim()) {
      const q = query.q.trim();
      and.push({
        OR: [
          { employee: { displayName: { contains: q, mode: 'insensitive' } } },
          { employee: { firstName: { contains: q, mode: 'insensitive' } } },
          { employee: { lastName: { contains: q, mode: 'insensitive' } } },
          { workOrderCode: { contains: q, mode: 'insensitive' } },
          { customerName: { contains: q, mode: 'insensitive' } },
        ],
      });
    }

    const where: Prisma.TimeEditRequestWhereInput =
      and.length > 0 ? { AND: and } : {};

    const [total, rows] = await Promise.all([
      this.prisma.timeEditRequest.count({ where }),
      this.prisma.timeEditRequest.findMany({
        where,
        include: employeeInclude,
        orderBy: orderByFrom(query.sort, query.direction, SORT_MAP, {
          createdAt: 'desc',
        }),
        skip,
        take,
      }),
    ]);

    return {
      data: paginate(
        rows.map((r) => this.mapRow(r)),
        total,
        page,
        pageSize,
      ),
    };
  }

  /** The client's old correction forms: what was asked for. The file does not say what became of them. */
  async forms(query: CorrectionFormQueryDto) {
    const { page, pageSize, skip, take } = parsePage(
      query.page,
      query.pageSize,
    );
    const all = await loadForms(this.prisma);
    const found = filterForms(all, query);
    return {
      data: {
        ...paginate(
          found.slice(skip, skip + take),
          found.length,
          page,
          pageSize,
        ),
        all: all.length,
        choices: formChoices(all, query),
      },
    };
  }

  async form(id: string) {
    const all = await loadForms(this.prisma);
    const form = all.find((f) => f.id === id);
    if (!form) throw new NotFoundException('Correction form not found');
    const { person, day, number } = form;
    const entries =
      person.id && day
        ? await this.prisma.timeEntry.findMany({
            where: {
              employeeId: person.id,
              archivedAt: null,
              workDate: new Date(`${day.slice(0, 10)}T00:00:00.000Z`),
            },
            orderBy: [{ clockIn: 'asc' }, { id: 'asc' }],
            select: {
              id: true,
              clockIn: true,
              clockOut: true,
              hours: true,
              customerName: true,
              duplicateOfId: true,
            },
          })
        : [];
    return {
      data: {
        ...form,
        entries: entries.map(({ duplicateOfId, ...entry }) => ({
          ...entry,
          hours: dec(entry.hours),
          repeated: Boolean(duplicateOfId),
        })),
        // One form can ask for several days.
        sameForm: number
          ? all.filter((f) => f.number === number && f.id !== id)
          : [],
        personForms: filterForms(all, { tech: personValue(form) }).length,
      },
    };
  }

  /** A client row is read-only, whatever a request asks for. */
  private async refuseClientEntry(timeEntryId: string | null) {
    const entry = timeEntryId
      ? await this.prisma.timeEntry.findUnique({
          where: { id: timeEntryId },
          select: { source: true, importKey: true },
        })
      : null;
    if (entry) refuseClientRow(entry);
  }

  async getOne(id: string) {
    return { data: this.mapRow(await this.load(id)) };
  }

  /** Saves the office's answer in `tx`, unless the request changed since it was read (two people answering at once). */
  private async answer(
    tx: Prisma.TransactionClient,
    row: Row,
    data: Prisma.TimeEditRequestUncheckedUpdateManyInput,
  ) {
    const { count } = await tx.timeEditRequest.updateMany({
      where: { id: row.id, updatedAt: row.updatedAt },
      data,
    });
    if (!count) {
      throw new BadRequestException('This request just changed. Open it again.');
    }
  }

  /**
   * Writes the approved times on the entry, with the hours they give (without the pauses) in every field that holds
   * hours, so what is paid follows what was approved.
   */
  private async applyToEntry(tx: Prisma.TransactionClient, row: Row, actor: string, more: Prisma.TimeEntryUpdateInput = {}) {
    const entry = row.timeEntryId ? await tx.timeEntry.findUnique({ where: { id: row.timeEntryId } }) : null;
    if (!entry) return;
    const pauses = await tx.timeEntryPause.findMany({ where: { timeEntryId: entry.id } });
    const change = { clockIn: row.requestedClockIn, clockOut: row.requestedClockOut };
    // A request for other hours only keeps the times.
    const time = ((change.clockIn || change.clockOut) && changedTime(entry, change, pauses)) || {
      clockIn: change.clockIn ?? undefined,
      clockOut: change.clockOut ?? undefined,
      ...(row.requestedHours == null ? { hours: undefined } : hoursData(entry, dec(row.requestedHours))),
    };
    const history = Array.isArray(entry.editHistory) ? entry.editHistory : [];
    await tx.timeEntry.update({
      where: { id: entry.id },
      data: {
        ...time,
        correctionApplied: true,
        correctionReason: row.technicianReason ?? undefined,
        correctionRequested: false,
        // Still without a clock-out it is not finished, so it is not approved either.
        status: entry.clockIn && !entry.clockOut && !change.clockOut ? undefined : TimeEntryStatus.APPROVED,
        ...more,
        editHistory: [
          {
            id: `h-${Date.now()}`,
            at: new Date().toISOString(),
            label: 'Time change approved',
            detail: `${dec(entry.hours)} to ${time.hours ?? dec(entry.hours)} hours`,
            actor,
          },
          ...history,
        ],
      },
    });
  }

  async approve(id: string, userId: string, adminNote?: string) {
    const row = await this.load(id);
    if (
      row.status === TimeEditRequestStatus.APPROVED ||
      row.status === TimeEditRequestStatus.REJECTED
    ) {
      throw new BadRequestException('Request already resolved');
    }
    if (row.lockedCycle || row.type === TimeEditRequestType.ADMIN_OVERRIDE) {
      throw new BadRequestException(
        'Locked-cycle request requires admin override',
      );
    }

    await this.refuseClientEntry(row.timeEntryId);
    const note = adminNote?.trim();
    const decidedByName = await userName(this.prisma, userId);
    await this.prisma.$transaction(async (tx) => {
      await this.answer(tx, row, {
        status: TimeEditRequestStatus.APPROVED,
        needsClarification: false,
        resolvedAt: new Date(),
        decidedByName,
        adminNote: note ?? row.adminNote,
      });
      await this.applyToEntry(tx, row, decidedByName);
      // Without the office note: the page promises that only the office reads it.
      await timeEditsDecided(tx, userId, [row], 'APPROVED');
    });

    await this.syncEmployeeOpenFlag(row.employeeId);
    return { data: this.mapRow(await this.load(id)) };
  }

  async adminOverride(
    id: string,
    dto: AdminOverrideTimeEditDto,
    userId: string,
  ) {
    const row = await this.load(id);
    if (
      row.status === TimeEditRequestStatus.APPROVED ||
      row.status === TimeEditRequestStatus.REJECTED
    ) {
      throw new BadRequestException('Request already resolved');
    }
    if (!row.lockedCycle && row.type !== TimeEditRequestType.ADMIN_OVERRIDE) {
      throw new BadRequestException(
        'Admin override is only for locked-cycle requests',
      );
    }

    const now = new Date();
    await this.refuseClientEntry(row.timeEntryId);
    const note = required(dto.adminNote, 'Write down why this locked cycle is changed.');
    // The audit trail names whoever confirmed it, never a name sent by the page.
    const overrideByName = await userName(this.prisma, userId);
    await this.prisma.$transaction(async (tx) => {
      await this.answer(tx, row, {
        status: TimeEditRequestStatus.APPROVED,
        needsClarification: false,
        resolvedAt: now,
        overrideAt: now,
        overrideByName,
        decidedByName: overrideByName,
        adminNote: note,
      });
      await this.applyToEntry(tx, row, overrideByName, { locked: false });
      // Without the office note: the page promises that only the office reads it.
      await timeEditsDecided(tx, userId, [row], 'APPROVED');
    });

    await this.syncEmployeeOpenFlag(row.employeeId);
    return { data: this.mapRow(await this.load(id)) };
  }

  async reject(id: string, dto: RejectTimeEditRequestDto, userId: string) {
    const row = await this.load(id);
    if (
      row.status === TimeEditRequestStatus.APPROVED ||
      row.status === TimeEditRequestStatus.REJECTED
    ) {
      throw new BadRequestException('Request already resolved');
    }

    const note = required(dto.reason, 'Give the reason for rejecting this request.');
    const decidedByName = await userName(this.prisma, userId);
    await this.prisma.$transaction(async (tx) => {
      await this.answer(tx, row, {
        status: TimeEditRequestStatus.REJECTED,
        needsClarification: false,
        resolvedAt: new Date(),
        decidedByName,
        adminNote: [row.adminNote, note].filter(Boolean).join('\n'),
      });
      if (row.timeEntryId) {
        await tx.timeEntry.updateMany({
          where: { id: row.timeEntryId, ...APP_ENTRY },
          data: { correctionRequested: false },
        });
      }
      await timeEditsDecided(tx, userId, [row], 'REJECTED', note);
    });

    await this.syncEmployeeOpenFlag(row.employeeId);
    return { data: this.mapRow(await this.load(id)) };
  }

  async clarify(id: string, dto: ClarifyTimeEditRequestDto, userId: string) {
    const row = await this.load(id);
    if (
      row.status === TimeEditRequestStatus.APPROVED ||
      row.status === TimeEditRequestStatus.REJECTED
    ) {
      throw new BadRequestException('Request already resolved');
    }

    const message = required(dto.message, 'Write the question for the technician.');
    await this.prisma.$transaction(async (tx) => {
      await this.answer(tx, row, {
        status: TimeEditRequestStatus.NEEDS_CLARIFICATION,
        needsClarification: true,
        adminNote: [row.adminNote, `Clarification: ${message}`]
          .filter(Boolean)
          .join('\n'),
      });
      await tell(tx, userId, [
        {
          to: row.employeeId,
          thread: `tecl:${id}`,
          at: new Date(),
          type: 'TIME_CORRECTION_NEEDS_INFO',
          title: 'More information needed',
          body: `Your time edit for ${row.dateLabel} needs a reply: ${message}`,
          actionLabel: 'Reply',
          reference: { type: 'EDIT_REQUEST', id },
        },
      ]);
    });

    return { data: this.mapRow(await this.load(id)) };
  }

  async saveAdminNote(id: string, dto: SaveTimeEditAdminNoteDto) {
    const updated = await this.prisma.timeEditRequest.update({
      where: { id },
      data: { adminNote: dto.adminNote },
      include: employeeInclude,
    });
    return { data: this.mapRow(updated) };
  }

  async addNote(dto: AddTimeEditNoteDto) {
    const text = dto.text.trim();
    if (!text) throw new BadRequestException('Note text is required');
    const row = await this.load(dto.requestId);
    const updated = await this.prisma.timeEditRequest.update({
      where: { id: dto.requestId },
      data: {
        adminNote: [row.adminNote, text].filter(Boolean).join('\n'),
      },
      include: employeeInclude,
    });
    return { data: this.mapRow(updated) };
  }

  async exportLog() {
    const rows = await this.prisma.timeEditRequest.findMany({
      include: employeeInclude,
      orderBy: { createdAt: 'desc' },
    });
    const header = [
      'id',
      'technician',
      'date',
      'type',
      'status',
      'delta',
      'workOrder',
      'customer',
      'original',
      'requested',
      'reason',
    ];
    const lines = rows.map((r) => {
      const m = this.mapRow(r);
      return [
        m.id,
        m.technician.name,
        m.dateLabel,
        m.typeLabel,
        m.status,
        m.deltaLabel,
        m.workOrderCode ?? '',
        m.customerName ?? '',
        `${m.originalClockIn ?? ''} -> ${m.originalClockOut ?? ''}`,
        `${m.requestedClockIn ?? ''} -> ${m.requestedClockOut ?? ''}`,
        (m.technicianReason ?? '').replaceAll('"', '""'),
      ]
        .map((v) => `"${String(v)}"`)
        .join(',');
    });
    return {
      data: {
        csv: [header.join(','), ...lines].join('\n'),
        filename: 'time-edit-requests.csv',
      },
    };
  }

  private async syncEmployeeOpenFlag(employeeId: string) {
    const open = await this.prisma.timeEditRequest.count({
      where: {
        employeeId,
        status: {
          in: [
            TimeEditRequestStatus.PENDING,
            TimeEditRequestStatus.NEEDS_CLARIFICATION,
          ],
        },
      },
    });
    await this.prisma.employee.update({
      where: { id: employeeId },
      data: { hasOpenTimeEdit: open > 0 },
    });
  }
}
