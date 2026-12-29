import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  TimeEntryCategory,
  TimeEntrySource,
  TimeEntryStatus,
} from '@prisma/client';
import {
  containsCi,
  orderByFrom,
  paginate,
  parsePage,
} from '../../common/utils/pagination.util';
import { yardDayStart, yardTodayYmd } from '../../common/utils/yard-time.util';
import { PrismaService } from '../../prisma/prisma.service';
import {
  AddTimeEntryNoteDto,
  BulkApproveTimeEntriesDto,
  RejectTimeEntryDto,
  RequestCorrectionDto,
  SaveAdminNoteDto,
  TimeEntryQueryDto,
  UpdateTimeEntryAdminDto,
} from './dto/time-entry.dto';

const SORT_MAP: Record<string, string> = {
  date: 'workDate',
  hours: 'hours',
  status: 'status',
  category: 'category',
  createdAt: 'createdAt',
};

type NoteRow = { id: string; text: string; createdAt: string };
type DocRow = {
  id: string;
  name: string;
  impact: string;
  status: string;
};
type HistoryRow = {
  id: string;
  at: string;
  label: string;
  detail?: string;
  /** Who did it; missing on entries from before names were kept. */
  actor?: string;
};
/** The mobile app writes `{ at, what }`; the portal writes `{ id, at, label, detail }`. */
type StoredHistoryRow = Partial<HistoryRow> & { what?: string };

function dec(n: Prisma.Decimal | number | null | undefined) {
  return Number(n ?? 0);
}

function asNotes(value: unknown): NoteRow[] {
  return Array.isArray(value) ? (value as NoteRow[]) : [];
}

function asDocs(value: unknown): DocRow[] {
  return Array.isArray(value) ? (value as DocRow[]) : [];
}

function asHistory(value: unknown): HistoryRow[] {
  if (!Array.isArray(value)) return [];
  return (value as StoredHistoryRow[]).map((h, i) => ({
    id: h.id ?? `h-${i}-${h.at ?? ''}`,
    at: h.at ?? '',
    label: h.label ?? h.what ?? '',
    ...(h.detail ? { detail: h.detail } : {}),
    ...(h.actor ? { actor: h.actor } : {}),
  }));
}

/** "2026 46006514-WO" / "202646006514-WO" typed in the WO field: the WO is 46006514 (same rule as the v8 time entry links). */
const TYPED_WO = /^20[0-9]{2} ?([0-9]{8})-WO$/;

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

type TimeEntryWithEmployee = Prisma.TimeEntryGetPayload<{
  include: typeof employeeInclude;
}>;

/** "JAN 7, 2026": entries span more than one year. */
function fmtDateLabel(d: Date) {
  return d
    .toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
    .toUpperCase();
}

function shortTechName(firstName: string, lastName: string, displayName?: string | null) {
  if (displayName?.trim()) return displayName.trim();
  const f = firstName?.trim() ?? '';
  const l = lastName?.trim() ?? '';
  if (!f && !l) return '—';
  return `${f.charAt(0)}. ${l}`.toUpperCase();
}

/** Clocked in and never clocked out. Imported hours-only rows (no clock times at all) are not missing a clock-out. */
export const MISSING_CLOCK_OUT: Prisma.TimeEntryWhereInput = {
  OR: [
    { status: TimeEntryStatus.MISSING_CO },
    {
      AND: [
        { clockIn: { not: null } },
        { NOT: { clockIn: '' } },
        { OR: [{ clockOut: null }, { clockOut: '' }] },
      ],
    },
  ],
};

@Injectable()
export class TimeEntriesService {
  constructor(private readonly prisma: PrismaService) {}

  private where(query: TimeEntryQueryDto): Prisma.TimeEntryWhereInput {
    const and: Prisma.TimeEntryWhereInput[] = [{ archivedAt: null }];

    if (query.q?.trim()) {
      const q = query.q.trim();
      and.push({
        OR: [
          { workOrderShort: containsCi(q) },
          { workOrderCode: containsCi(q) },
          { cycleLabel: containsCi(q) },
          { customerName: containsCi(q) },
          { jobLocation: containsCi(q) },
          { employee: { firstName: containsCi(q) } },
          { employee: { lastName: containsCi(q) } },
          { employee: { displayName: containsCi(q) } },
          { employee: { code: containsCi(q) } },
        ],
      });
    }

    if (query.status && query.status !== 'ANY') {
      const s = query.status.toUpperCase().replace(/\s+/g, '_').replace(/\./g, '');
      const map: Record<string, TimeEntryStatus> = {
        APPROVED: TimeEntryStatus.APPROVED,
        PENDING: TimeEntryStatus.PENDING,
        REJECTED: TimeEntryStatus.REJECTED,
        MISSING_CO: TimeEntryStatus.MISSING_CO,
        'MISSING_C_O': TimeEntryStatus.MISSING_CO,
        MISSINGCO: TimeEntryStatus.MISSING_CO,
        LOCKED: TimeEntryStatus.LOCKED,
      };
      // Missing C.O means the same as the Missing Clock-Out toggle: imported entries stay APPROVED with no clock-out.
      if (map[s] === TimeEntryStatus.MISSING_CO) and.push(MISSING_CLOCK_OUT);
      else if (map[s]) and.push({ status: map[s] });
    }

    if (query.technicianId && query.technicianId !== 'ANY') {
      and.push({ employeeId: query.technicianId });
    }

    if (query.category && query.category !== 'ANY') {
      const c = query.category.toUpperCase().replace(/[-\s]+/g, '_');
      const map: Record<string, TimeEntryCategory> = {
        REGULAR: TimeEntryCategory.REGULAR,
        OVERTIME: TimeEntryCategory.OVERTIME,
        NON_BILLABLE: TimeEntryCategory.NON_BILLABLE,
        ON_JOB_TRAINING: TimeEntryCategory.ON_JOB_TRAINING,
      };
      if (map[c]) and.push({ category: map[c] });
    }

    if (query.dateFrom || query.dateTo) {
      const workDate: Prisma.DateTimeFilter = {};
      if (query.dateFrom) workDate.gte = new Date(`${query.dateFrom}T00:00:00.000Z`);
      if (query.dateTo) workDate.lte = new Date(`${query.dateTo}T23:59:59.999Z`);
      and.push({ workDate });
    }

    if (query.gpsFlagged === 'true' || query.gpsFlagged === '1') {
      and.push({ gpsFlagged: true });
    }

    if (query.missingClockOut === 'true' || query.missingClockOut === '1') {
      and.push(MISSING_CLOCK_OUT);
    }

    if (query.billable === 'BILLABLE') and.push({ billable: true });
    if (query.billable === 'NON_BILLABLE' || query.billable === 'NON-BILLABLE') {
      and.push({ billable: false });
    }

    if (query.locked === 'LOCKED' || query.locked === 'true') {
      and.push({ locked: true });
    }
    if (query.locked === 'UNLOCKED' || query.locked === 'false') {
      and.push({ locked: false });
    }

    return { AND: and };
  }

  private mapRow(row: TimeEntryWithEmployee, workOrderId: string | null = null) {
    const requiredDocuments = asDocs(row.requiredDocuments);
    const docsSubmitted =
      row.docsSubmitted ||
      requiredDocuments.filter((d) => d.status === 'SUBMITTED').length;
    const docsRequired = row.docsRequired || requiredDocuments.length;
    return {
      id: row.id,
      date: row.workDate.toISOString().slice(0, 10),
      dateLabel: fmtDateLabel(row.workDate),
      cycleLabel: row.cycleLabel,
      technician: {
        id: row.employee.id,
        code: row.employee.code,
        name: shortTechName(
          row.employee.firstName,
          row.employee.lastName,
          row.employee.displayName,
        ),
      },
      workOrderShort: row.workOrderShort,
      workOrderCode: row.workOrderCode,
      workOrderId,
      category: row.category,
      clockIn: row.clockIn,
      clockOut: row.clockOut,
      source: row.source,
      hours: dec(row.hours),
      workHours: row.workHours == null ? null : dec(row.workHours),
      travelHours: row.travelHours == null ? null : dec(row.travelHours),
      billable: row.billable,
      gpsFlagged: row.gpsFlagged,
      // No clock-in position was recorded (legacy timesheets): nothing was checked, so not "CLEAR".
      gpsLabel: !row.gpsFlagged && row.clockInLat == null && row.gpsLabel === 'CLEAR' ? 'N/A' : row.gpsLabel,
      status: row.status,
      locked: row.locked,
      correctionRequested: row.correctionRequested,
      systemSuggestedHours:
        row.systemSuggestedHours == null ? null : dec(row.systemSuggestedHours),
      correctionApplied: row.correctionApplied,
      correctionReason: row.correctionReason,
      jobLocation: row.jobLocation,
      jobType: row.jobType,
      salesTicketId: row.salesTicketId,
      customerName: row.customerName,
      missingDocs: row.missingDocs,
      docsSubmitted,
      docsRequired,
      payrollBlockCount: row.payrollBlockCount,
      gpsStatusLabel: row.gpsStatusLabel,
      clockInLat: row.clockInLat,
      clockInLng: row.clockInLng,
      clockInDistanceMi: row.clockInDistanceMi,
      clockOutLat: row.clockOutLat,
      clockOutLng: row.clockOutLng,
      clockOutDistanceMi: row.clockOutDistanceMi,
      jobLat: row.jobLat,
      jobLng: row.jobLng,
      jobSiteLabel: row.jobSiteLabel,
      payrollHours:
        row.payrollHours == null ? dec(row.hours) : dec(row.payrollHours),
      // Same rule as the mobile app: with no split recorded, a non-billable entry bills nothing.
      billableHours:
        row.billableHours == null
          ? row.workHours == null
            ? row.billable
              ? dec(row.hours)
              : 0
            : dec(row.workHours)
          : dec(row.billableHours),
      nonBillableReason: row.nonBillableReason,
      nonBillableHours:
        row.nonBillableHours == null ? null : dec(row.nonBillableHours),
      nonBillableContext: row.nonBillableContext,
      adminNote: row.adminNote,
      requiredDocuments,
      editHistory: asHistory(row.editHistory),
      notes: asNotes(row.notes),
      gpsTrail: Array.isArray(row.gpsTrail) ? row.gpsTrail : [],
      importFlags: row.importFlags ?? [],
      duplicateOfId: row.duplicateOfId,
    };
  }

  /** Work order ids for the typed WO codes on these rows (TimeEntry keeps the code, not a relation). */
  private async workOrderIdsFor(rows: { workOrderCode: string | null }[]) {
    const codeOf = (typed: string) => TYPED_WO.exec(typed)?.[1] ?? typed;
    const codes = [...new Set(rows.map((r) => r.workOrderCode).filter((c): c is string => !!c).map(codeOf))];
    const found = codes.length
      ? await this.prisma.workOrder.findMany({ where: { code: { in: codes } }, select: { id: true, code: true } })
      : [];
    const byCode = new Map(found.map((w) => [w.code, w.id]));
    return (typed: string | null) => (typed ? byCode.get(codeOf(typed)) ?? null : null);
  }

  private pushHistory(
    existing: unknown,
    label: string,
    detail?: string,
    actor?: string,
  ): HistoryRow[] {
    const history = asHistory(existing);
    history.unshift({
      id: `h-${Date.now()}`,
      at: new Date().toISOString(),
      label,
      detail,
      ...(actor ? { actor } : {}),
    });
    return history;
  }

  private async actorName(userId?: string) {
    if (!userId) return undefined;
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { firstName: true, lastName: true, email: true },
    });
    const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim();
    return name || user?.email?.split('@')[0] || undefined;
  }

  /** Approve every matching entry and record who did it, newest first like pushHistory. */
  private async approveMany(where: Prisma.TimeEntryWhereInput, data: Prisma.TimeEntryUpdateManyMutationInput, userId?: string) {
    const actor = await this.actorName(userId);
    return this.prisma.$transaction(async (tx) => {
      const ids = (await tx.timeEntry.findMany({ where, select: { id: true } })).map((r) => r.id);
      const now = new Date();
      const event = JSON.stringify([{ id: `h-${now.getTime()}`, at: now.toISOString(), label: 'Approved by admin', ...(actor ? { actor } : {}) }]);
      let count = 0;
      for (let i = 0; i < ids.length; i += 5000) {
        const batch = ids.slice(i, i + 5000);
        count += (await tx.timeEntry.updateMany({ where: { AND: [where, { id: { in: batch } }] }, data })).count;
        await tx.$executeRaw`
          UPDATE "TimeEntry"
          SET "editHistory" = ${event}::jsonb || CASE WHEN jsonb_typeof("editHistory") = 'array' THEN "editHistory" ELSE '[]'::jsonb END
          WHERE id = ANY(${batch})`;
      }
      return { count };
    }, { timeout: 60_000 });
  }

  /** One entry with its sales ticket's code: salesTicketId is a plain id, not a relation. */
  private async mapOne(row: TimeEntryWithEmployee) {
    const ticket = row.salesTicketId
      ? await this.prisma.salesTicket.findUnique({
          where: { id: row.salesTicketId },
          select: { code: true },
        })
      : null;
    const woId = await this.workOrderIdsFor([row]);
    return { ...this.mapRow(row, woId(row.workOrderCode)), salesTicketCode: ticket?.code ?? null };
  }

  private async loadRow(id: string) {
    const row = await this.prisma.timeEntry.findFirst({
      where: { id, archivedAt: null },
      include: employeeInclude,
    });
    if (!row) throw new NotFoundException('Time entry not found');
    return row;
  }

  async kpi() {
    const base = { archivedAt: null as null };
    const todayStart = yardDayStart(yardTodayYmd());

    const [
      totalEntries,
      distinctTechs,
      pending,
      missingCo,
      approved,
      locked,
      gpsFlagged,
      gpsToday,
      editRequests,
    ] = await this.prisma.$transaction([
      this.prisma.timeEntry.count({ where: base }),
      this.prisma.timeEntry.findMany({
        where: base,
        distinct: ['employeeId'],
        select: { employeeId: true },
      }),
      this.prisma.timeEntry.count({
        where: { ...base, status: TimeEntryStatus.PENDING },
      }),
      this.prisma.timeEntry.count({
        where: { ...base, ...MISSING_CLOCK_OUT },
      }),
      this.prisma.timeEntry.count({
        where: { ...base, status: TimeEntryStatus.APPROVED },
      }),
      this.prisma.timeEntry.count({
        where: {
          ...base,
          OR: [{ locked: true }, { status: TimeEntryStatus.LOCKED }],
        },
      }),
      this.prisma.timeEntry.count({
        where: { ...base, gpsFlagged: true },
      }),
      this.prisma.timeEntry.count({
        where: {
          ...base,
          gpsFlagged: true,
          updatedAt: { gte: todayStart },
        },
      }),
      this.prisma.timeEditRequest.count({
        where: {
          status: {
            in: ['PENDING', 'NEEDS_CLARIFICATION'],
          },
        },
      }),
    ]);

    const pct =
      totalEntries > 0 ? Math.round((approved / totalEntries) * 100) : 0;

    return {
      data: {
        totalEntries,
        techCount: distinctTechs.length,
        pending,
        missingClockOut: missingCo,
        approved,
        approvedPct: pct,
        locked,
        gpsFlagged,
        gpsFlaggedToday: gpsToday,
        editRequests,
      },
    };
  }

  async filterOptions() {
    // Everyone with a live entry, and nobody else, so every row's technician can be picked.
    const techs = await this.prisma.employee.findMany({
      where: { archivedAt: null, timeEntryRecords: { some: { archivedAt: null } } },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      select: {
        id: true,
        code: true,
        firstName: true,
        lastName: true,
        displayName: true,
      },
    });

    return {
      data: {
        statuses: [
          { value: 'ANY', label: 'Any' },
          { value: 'APPROVED', label: 'Approved' },
          { value: 'PENDING', label: 'Pending' },
          { value: 'MISSING_CO', label: 'Missing C.O' },
          { value: 'REJECTED', label: 'Rejected' },
          { value: 'LOCKED', label: 'Locked' },
        ],
        categories: [
          { value: 'ANY', label: 'Any' },
          { value: 'REGULAR', label: 'Regular' },
          { value: 'OVERTIME', label: 'Overtime' },
          { value: 'NON_BILLABLE', label: 'Non-Billable' },
          { value: 'ON_JOB_TRAINING', label: 'On-Job Training' },
        ],
        billable: [
          { value: 'ANY', label: 'Any' },
          { value: 'BILLABLE', label: 'Billable' },
          { value: 'NON_BILLABLE', label: 'Non-Billable' },
        ],
        locked: [
          { value: 'ANY', label: 'Any' },
          { value: 'LOCKED', label: 'Locked' },
          { value: 'UNLOCKED', label: 'Unlocked' },
        ],
        technicians: [
          { value: 'ANY', label: 'Any' },
          ...techs.map((t) => ({
            value: t.id,
            label: `${shortTechName(t.firstName, t.lastName, t.displayName)} · ${t.code}`,
          })),
        ],
      },
    };
  }

  async list(query: TimeEntryQueryDto) {
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const where = this.where(query);
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.timeEntry.count({ where }),
      this.prisma.timeEntry.findMany({
        where,
        skip,
        take,
        orderBy: this.orderBy(query),
        include: employeeInclude,
      }),
    ]);
    const woId = await this.workOrderIdsFor(rows);

    return {
      data: paginate(
        rows.map((r) => this.mapRow(r, woId(r.workOrderCode))),
        total,
        page,
        pageSize,
      ),
    };
  }

  /** Same-day entries in clock-in order, so a day reads as it was worked. */
  private orderBy(query: TimeEntryQueryDto) {
    const [primary, byId] = orderByFrom(query.sort, query.direction, SORT_MAP, { workDate: 'desc' });
    return [primary, { clockIn: 'asc' as const }, byId];
  }

  /** CSV of every entry matching the list filters, read in pages. */
  async exportCsv(query: TimeEntryQueryDto) {
    const where = this.where(query);
    const header = ['Date', 'Cycle', 'Technician', 'Code', 'Work Order', 'Category', 'Clock In', 'Clock Out', 'Source', 'Hours', 'Billable', 'GPS', 'Status'];
    const lines = [header.join(',')];
    for (let skip = 0; ; skip += 500) {
      const rows = await this.prisma.timeEntry.findMany({ where, orderBy: this.orderBy(query), skip, take: 500, include: employeeInclude });
      for (const r of rows.map((row) => this.mapRow(row))) {
        lines.push(
          [r.date, r.cycleLabel, r.technician.name, r.technician.code, r.workOrderCode ?? r.workOrderShort ?? '', r.category, r.clockIn ?? '', r.clockOut ?? '', r.source, r.hours, r.billable ? 'BILLABLE' : 'NON-BILLABLE', r.gpsLabel, r.status]
            .map((v) => `"${String(v).replace(/"/g, '""')}"`)
            .join(','),
        );
      }
      if (rows.length < 500) break;
    }
    return { data: { csv: lines.join('\n'), filename: 'time-entries.csv', count: lines.length - 1 } };
  }

  async getOne(id: string) {
    return { data: await this.mapOne(await this.loadRow(id)) };
  }

  async bulkApprove(dto: BulkApproveTimeEntriesDto, userId?: string) {
    if (!dto.ids?.length) {
      throw new BadRequestException('Select at least one entry');
    }
    const result = await this.approveMany(
      {
        id: { in: dto.ids },
        archivedAt: null,
        locked: false,
        status: { not: TimeEntryStatus.LOCKED },
      },
      { status: TimeEntryStatus.APPROVED, correctionRequested: false },
      userId,
    );
    return {
      data: { updated: result.count, message: `Approved ${result.count} entries` },
    };
  }

  async approveAllClean(userId?: string) {
    const result = await this.approveMany(
      {
        archivedAt: null,
        locked: false,
        gpsFlagged: false,
        missingDocs: false,
        status: TimeEntryStatus.PENDING,
        clockOut: { not: null },
        NOT: { clockOut: '' },
      },
      { status: TimeEntryStatus.APPROVED },
      userId,
    );
    return {
      data: {
        updated: result.count,
        message: `Approved ${result.count} clean entries`,
      },
    };
  }

  async approve(id: string, userId?: string) {
    const row = await this.loadRow(id);
    if (row.locked || row.status === TimeEntryStatus.LOCKED) {
      throw new BadRequestException('Locked entries cannot be approved');
    }
    const updated = await this.prisma.timeEntry.update({
      where: { id },
      data: {
        status: TimeEntryStatus.APPROVED,
        correctionRequested: false,
        editHistory: this.pushHistory(row.editHistory, 'Approved by admin', undefined, await this.actorName(userId)),
      },
      include: employeeInclude,
    });
    return { data: await this.mapOne(updated) };
  }

  async reject(id: string, dto: RejectTimeEntryDto, userId?: string) {
    const row = await this.loadRow(id);
    if (row.locked || row.status === TimeEntryStatus.LOCKED) {
      throw new BadRequestException('Locked entries cannot be rejected');
    }
    const reason = dto.reason?.trim();
    const updated = await this.prisma.timeEntry.update({
      where: { id },
      data: {
        status: TimeEntryStatus.REJECTED,
        editHistory: this.pushHistory(
          row.editHistory,
          'Rejected by admin',
          reason,
          await this.actorName(userId),
        ),
      },
      include: employeeInclude,
    });
    return { data: await this.mapOne(updated) };
  }

  async updateAdmin(id: string, dto: UpdateTimeEntryAdminDto, userId?: string) {
    const row = await this.loadRow(id);
    if (row.locked || row.status === TimeEntryStatus.LOCKED) {
      throw new BadRequestException('Locked entries cannot be edited');
    }
    const updated = await this.prisma.timeEntry.update({
      where: { id },
      data: {
        hours: dto.hours ?? undefined,
        payrollHours: dto.payrollHours ?? undefined,
        billableHours: dto.billableHours ?? undefined,
        correctionApplied: dto.correctionApplied ?? undefined,
        correctionReason: dto.correctionReason ?? undefined,
        clockIn: dto.clockIn ?? undefined,
        clockOut: dto.clockOut ?? undefined,
        adminNote: dto.adminNote ?? undefined,
        nonBillableReason: dto.nonBillableReason ?? undefined,
        nonBillableHours: dto.nonBillableHours ?? undefined,
        nonBillableContext: dto.nonBillableContext ?? undefined,
        source: TimeEntrySource.CORRECTED,
        editHistory: this.pushHistory(
          row.editHistory,
          'Edited as admin',
          dto.correctionReason ?? undefined,
          await this.actorName(userId),
        ),
      },
      include: employeeInclude,
    });
    return { data: await this.mapOne(updated) };
  }

  async saveAdminNote(id: string, dto: SaveAdminNoteDto, userId?: string) {
    const row = await this.loadRow(id);
    const updated = await this.prisma.timeEntry.update({
      where: { id },
      data: {
        adminNote: dto.adminNote.trim(),
        editHistory: this.pushHistory(row.editHistory, 'Admin note saved', undefined, await this.actorName(userId)),
      },
      include: employeeInclude,
    });
    return { data: await this.mapOne(updated) };
  }

  async requestCorrection(id: string, dto: RequestCorrectionDto, userId?: string) {
    const row = await this.loadRow(id);
    if (row.locked || row.status === TimeEntryStatus.LOCKED) {
      throw new BadRequestException('Locked entries cannot be corrected');
    }

    const notes = asNotes(row.notes);
    const reason =
      dto.reason?.trim() ||
      dto.nonBillableContext?.trim() ||
      dto.nonBillableReason?.trim();
    if (reason) {
      notes.unshift({
        id: `n-${Date.now()}`,
        text: `Correction requested: ${reason}`,
        createdAt: new Date().toISOString(),
      });
    }

    const updated = await this.prisma.timeEntry.update({
      where: { id },
      data: {
        correctionRequested: true,
        nonBillableReason: dto.nonBillableReason ?? row.nonBillableReason,
        nonBillableHours: dto.nonBillableHours ?? row.nonBillableHours,
        nonBillableContext: dto.nonBillableContext ?? row.nonBillableContext,
        status:
          row.status === TimeEntryStatus.APPROVED
            ? TimeEntryStatus.PENDING
            : row.status,
        notes,
        editHistory: this.pushHistory(
          row.editHistory,
          'Correction requested',
          reason,
          await this.actorName(userId),
        ),
      },
      include: employeeInclude,
    });

    await this.prisma.employee.update({
      where: { id: row.employeeId },
      data: { hasOpenTimeEdit: true },
    });

    return { data: await this.mapOne(updated) };
  }

  async addNote(id: string, dto: AddTimeEntryNoteDto, userId?: string) {
    const text = dto.text?.trim();
    if (!text) throw new BadRequestException('Note text is required');

    const row = await this.loadRow(id);
    const notes = asNotes(row.notes);
    notes.unshift({
      id: `n-${Date.now()}`,
      text,
      createdAt: new Date().toISOString(),
    });

    const updated = await this.prisma.timeEntry.update({
      where: { id },
      data: {
        notes,
        editHistory: this.pushHistory(row.editHistory, 'Note added', text, await this.actorName(userId)),
      },
      include: employeeInclude,
    });
    return { data: await this.mapOne(updated) };
  }
}
