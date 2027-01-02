import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  type TimeEntry,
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
import { askAboutHours, hoursApproved, hoursChanged, hoursRejected } from '../../mobile/notices';
import { ticketTotals } from '../../crm/common/job-billing';
import { ticketValue } from '../../operations/common/ticket-packet';
import { PrismaService } from '../../prisma/prisma.service';
import { dashboardCycle } from '../pay-cycle/cycle-calendar';
import { APP_ENTRY, isClientRow, refuseClientRow } from './client-rows';
import { sheetKind, sheetOf, type SheetRow } from './timesheet-origin';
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
const codeOf = (typed: string) => TYPED_WO.exec(typed)?.[1] ?? typed;

const NO_NUMBER = 'WO field holds no WO number';
/** The client's own checks on a timesheet row, by the short name the address uses. */
const FLAGS: Record<string, Prisma.TimeEntryWhereInput> = {
  repeated: { duplicateOfId: { not: null } },
  week: { importFlags: { has: 'work date outside its pay week' } },
  number: { importFlags: { has: NO_NUMBER } },
  several: { importFlags: { has: 'several WO numbers typed' } },
  unknown: { importFlags: { has: 'WO number not in dhs_seed' } },
};

/** Nothing typed for the job, or words such as "Office" instead of a number. */
const NO_JOB: Prisma.TimeEntryWhereInput = {
  OR: [
    { workOrderCode: null },
    { workOrderCode: '' },
    // Some odd texts still name a job; the entry then has its customer.
    { importFlags: { has: NO_NUMBER }, customerName: null },
  ],
};
/** Time that should name a job and does not. */
const JOB_MISSING: Prisma.TimeEntryWhereInput = {
  AND: [
    {
      category: { in: [TimeEntryCategory.REGULAR, TimeEntryCategory.OVERTIME] },
    },
    NO_JOB,
  ],
};
const REJECTED = 'Rejected by admin';
/** The history lines that are a decision on the entry, by the status they gave it. */
const DECISIONS: Partial<Record<TimeEntryStatus, string[]>> = {
  APPROVED: ['Approved by admin', 'Correction approved'],
  LOCKED: ['Approved by admin', 'Correction approved'],
  REJECTED: [REJECTED],
};
/** Who gave the entry its status and when; null while it waits for a decision. */
function decisionOf(row: Pick<TimeEntry, 'status' | 'editHistory'>) {
  const labels = DECISIONS[row.status];
  const line = labels && asHistory(row.editHistory).find(({ label }) => labels.includes(label));
  return line ? { by: line.actor ?? null, at: line.at } : null;
}
const yes = (value?: string) => value === 'true' || value === '1';
const utcDay = (day: string) => new Date(`${day}T00:00:00.000Z`);
const ymd = (day: Date) => day.toISOString().slice(0, 10);
const round2 = (n: number) => Math.round(n * 100) / 100;

type Range = Prisma.DateTimeFilter | undefined;
/** The filters by name, so a figure or a choice can be counted without its own one. */
type FilterName =
  | 'q'
  | 'status'
  | 'technicianId'
  | 'customer'
  | 'jobType'
  | 'category'
  | 'billable'
  | 'wo'
  | 'flag'
  | 'gpsFlagged'
  | 'missingClockOut'
  | 'locked';
/** The filters the figures on top of the list set. */
const FIGURE_FILTERS: FilterName[] = [
  'status',
  'billable',
  'wo',
  'flag',
  'missingClockOut',
  'gpsFlagged',
];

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
    .toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    })
    .toUpperCase();
}

function shortTechName(
  firstName: string,
  lastName: string,
  displayName?: string | null,
) {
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

/** Sent from the phone and waiting for a decision. */
export const TO_APPROVE: Prisma.TimeEntryWhereInput = {
  ...APP_ENTRY,
  status: { in: [TimeEntryStatus.PENDING, TimeEntryStatus.MISSING_CO] },
};

@Injectable()
export class TimeEntriesService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The days the list covers: the dates asked for, every day (cycle "all"), else the asked pay cycle or the one every
   * screen opens on. `period` names the cycle for the screen.
   */
  private async days(query: TimeEntryQueryDto) {
    if (query.dateFrom || query.dateTo) {
      const range: Range = {
        ...(query.dateFrom ? { gte: utcDay(query.dateFrom) } : {}),
        ...(query.dateTo ? { lte: utcDay(query.dateTo) } : {}),
      };
      return { range, period: null };
    }
    if (query.cycle === 'all') return { range: undefined, period: null };
    const { cycle, period } = await dashboardCycle(
      this.prisma,
      new Date(),
      query.cycle || undefined,
    );
    const range: Range = cycle
      ? { gte: cycle.startDate, lte: cycle.endDate }
      : undefined;
    return { range, period };
  }

  private filters(
    query: TimeEntryQueryDto,
  ): Partial<Record<FilterName, Prisma.TimeEntryWhereInput>> {
    const picked = (value?: string) => (value && value !== 'ANY' ? value : '');
    const word = (value?: string) =>
      picked(value)
        .toUpperCase()
        .replace(/\./g, '')
        .replace(/[-\s]+/g, '_');
    const q = containsCi(query.q);
    const status = word(query.status);
    const category = word(query.category);
    const billable = word(query.billable);
    const locked = word(query.locked);
    return {
      ...(q
        ? {
            q: {
              OR: [
                { code: q },
                { workOrderShort: q },
                { workOrderCode: q },
                { cycleLabel: q },
                { customerName: q },
                { jobLocation: q },
                { employee: { firstName: q } },
                { employee: { lastName: q } },
                { employee: { displayName: q } },
                { employee: { code: q } },
              ],
            },
          }
        : {}),
      // Missing C.O means the same as the missing clock-out filter: imported entries stay APPROVED with no clock-out.
      ...(['MISSING_CO', 'MISSING_C_O', 'MISSINGCO'].includes(status)
        ? { status: MISSING_CLOCK_OUT }
        : status in TimeEntryStatus
          ? { status: { status: status as TimeEntryStatus } }
          : status === 'TO_APPROVE'
            ? { status: TO_APPROVE }
            : {}),
      ...(picked(query.technicianId)
        ? { technicianId: { employeeId: query.technicianId } }
        : {}),
      ...(picked(query.customer)
        ? { customer: { customerName: query.customer } }
        : {}),
      ...(picked(query.jobType) ? { jobType: { jobType: query.jobType } } : {}),
      ...(category in TimeEntryCategory
        ? { category: { category: category as TimeEntryCategory } }
        : {}),
      ...(billable === 'BILLABLE' || billable === 'NON_BILLABLE'
        ? { billable: { billable: billable === 'BILLABLE' } }
        : {}),
      ...(query.wo === 'yes'
        ? { wo: { NOT: NO_JOB } }
        : query.wo === 'no'
          ? { wo: NO_JOB }
          : query.wo === 'missing'
            ? { wo: JOB_MISSING }
            : {}),
      ...(query.flag && Object.hasOwn(FLAGS, query.flag)
        ? { flag: FLAGS[query.flag] }
        : {}),
      ...(yes(query.gpsFlagged) ? { gpsFlagged: { gpsFlagged: true } } : {}),
      ...(yes(query.missingClockOut)
        ? { missingClockOut: MISSING_CLOCK_OUT }
        : {}),
      ...(['LOCKED', 'TRUE', 'UNLOCKED', 'FALSE'].includes(locked)
        ? { locked: { locked: locked === 'LOCKED' || locked === 'TRUE' } }
        : {}),
    };
  }

  private where(
    query: TimeEntryQueryDto,
    range: Range,
    leaveOut: FilterName[] = [],
  ): Prisma.TimeEntryWhereInput {
    const filters = this.filters(query);
    for (const name of leaveOut) delete filters[name];
    return {
      AND: [
        { archivedAt: null },
        ...(range ? [{ workDate: range }] : []),
        ...Object.values(filters),
      ],
    };
  }

  private mapRow(
    row: TimeEntryWithEmployee,
    workOrderId: string | null = null,
  ) {
    const requiredDocuments = asDocs(row.requiredDocuments);
    const docsSubmitted =
      row.docsSubmitted ||
      requiredDocuments.filter((d) => d.status === 'SUBMITTED').length;
    const docsRequired = row.docsRequired || requiredDocuments.length;
    return {
      id: row.id,
      code: row.code,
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
      gpsLabel:
        !row.gpsFlagged && row.clockInLat == null && row.gpsLabel === 'CLEAR'
          ? 'N/A'
          : row.gpsLabel,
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
      /** From the client's timesheets: read-only. */
      clientRecord: isClientRow(row),
    };
  }

  /** Work order ids for the typed WO codes on these rows: for an entry whose link (workOrderId) is not filled in. */
  private async workOrderIdsFor(rows: { workOrderCode: string | null }[]) {
    const codes = [
      ...new Set(
        rows
          .map((r) => r.workOrderCode)
          .filter((c): c is string => !!c)
          .map(codeOf),
      ),
    ];
    const found = codes.length
      ? await this.prisma.workOrder.findMany({
          where: { code: { in: codes } },
          select: { id: true, code: true },
        })
      : [];
    const byCode = new Map(found.map((w) => [w.code, w.id]));
    return (typed: string | null) =>
      typed ? (byCode.get(codeOf(typed)) ?? null) : null;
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
      const approved: TimeEntry[] = [];
      for (let i = 0; i < ids.length; i += 5000) {
        // Read again under the lock: of two people approving at once, only the first tells the technicians.
        await tx.$queryRaw`SELECT id FROM "TimeEntry" WHERE id = ANY(${ids.slice(i, i + 5000)}) ORDER BY id FOR UPDATE`;
        const rows = await tx.timeEntry.findMany({ where: { AND: [where, { id: { in: ids.slice(i, i + 5000) } }] } });
        approved.push(...rows);
        const batch = rows.map((row) => row.id);
        count += (await tx.timeEntry.updateMany({ where: { id: { in: batch } }, data })).count;
        await tx.$executeRaw`
          UPDATE "TimeEntry"
          SET "editHistory" = ${event}::jsonb || CASE WHEN jsonb_typeof("editHistory") = 'array' THEN "editHistory" ELSE '[]'::jsonb END
          WHERE id = ANY(${batch})`;
      }
      await hoursApproved(tx, userId ?? null, approved);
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
    return {
      ...this.mapRow(row, row.workOrderId ?? woId(row.workOrderCode)),
      salesTicketCode: ticket?.code ?? null,
    };
  }

  private async loadRow(id: string, db: Prisma.TransactionClient = this.prisma) {
    const row = await db.timeEntry.findFirst({
      where: { id, archivedAt: null },
      include: employeeInclude,
    });
    if (!row) throw new NotFoundException('Time entry not found');
    return row;
  }

  /**
   * One decision on an open entry, and what the technician is told about it: both are kept or neither. Two people
   * deciding at once come one after the other, each on the entry as it then is.
   */
  private async decide(
    id: string,
    whenLocked: string,
    data: (row: TimeEntryWithEmployee) => Prisma.TimeEntryUpdateInput,
    told: (tx: Prisma.TransactionClient, row: TimeEntryWithEmployee, updated: TimeEntryWithEmployee) => Promise<void>,
  ) {
    await this.refuseClientRows([id]);
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "TimeEntry" WHERE id = ${id} FOR UPDATE`;
      const row = await this.loadRow(id, tx);
      if (row.locked || row.status === TimeEntryStatus.LOCKED) throw new BadRequestException(whenLocked);
      const saved = await tx.timeEntry.update({ where: { id }, data: data(row), include: employeeInclude });
      await told(tx, row, saved);
      return saved;
    });
    return { data: await this.mapOne(updated) };
  }

  /** First in every write: rows from the client's timesheets are read-only. */
  private async refuseClientRows(ids: string[]) {
    const rows = await this.prisma.timeEntry.findMany({
      where: { id: { in: ids } },
      select: { source: true, importKey: true },
    });
    rows.forEach(refuseClientRow);
  }

  /**
   * The figures on top of the list, for the shown days and filters. A repeated client row is counted only as repeated,
   * never in the hours.
   */
  async kpi(query: TimeEntryQueryDto = {}) {
    const { range, period } = await this.days(query);
    const all = this.where(query, range, FIGURE_FILTERS);
    const counted: Prisma.TimeEntryWhereInput = {
      AND: [all, { duplicateOfId: null }],
    };
    const count = (extra: Prisma.TimeEntryWhereInput) =>
      this.prisma.timeEntry.count({ where: { AND: [all, extra] } });
    const [
      byBillable,
      people,
      toApprove,
      missingClockOut,
      jobMissing,
      gpsFlagged,
      repeated,
    ] = await Promise.all([
      this.prisma.timeEntry.groupBy({
        by: ['billable'],
        where: counted,
        _sum: { hours: true },
        _count: { _all: true },
      }),
      this.prisma.timeEntry.groupBy({ by: ['employeeId'], where: counted }),
      count(TO_APPROVE),
      count(MISSING_CLOCK_OUT),
      count(JOB_MISSING),
      count({ gpsFlagged: true }),
      count(FLAGS.repeated),
    ]);
    const sum = (rows: typeof byBillable) =>
      round2(rows.reduce((total, row) => total + dec(row._sum.hours), 0));
    const billable = byBillable.filter((row) => row.billable);
    return {
      data: {
        entries: byBillable.reduce((n, row) => n + row._count._all, 0),
        hours: sum(byBillable),
        billableEntries: billable.reduce((n, row) => n + row._count._all, 0),
        billableHours: sum(billable),
        people: people.length,
        toApprove,
        missingClockOut,
        jobMissing,
        gpsFlagged,
        repeated,
        period,
      },
    };
  }

  /** What each filter can be set to for the shown days, with how many entries it gives next to the other filters. */
  async filterOptions(query: TimeEntryQueryDto = {}) {
    const { range } = await this.days(query);
    const without = (name: FilterName) => this.where(query, range, [name]);
    const _count = { _all: true } as const;
    const flags = Object.entries(FLAGS);
    const [
      cycles,
      people,
      customers,
      jobTypes,
      categories,
      billable,
      withJob,
      noJob,
      checks,
      statuses,
    ] = await Promise.all([
      this.prisma.$queryRaw<
        Array<{ id: string; code: string; startDate: Date; endDate: Date }>
      >`
          SELECT c.id, c.code, c."startDate", c."endDate" FROM "PayCycle" c
          WHERE EXISTS (SELECT 1 FROM "TimeEntry" t WHERE t."archivedAt" IS NULL AND t."workDate" BETWEEN c."startDate" AND c."endDate")
          ORDER BY c."startDate" DESC`,
      this.prisma.timeEntry.groupBy({
        by: ['employeeId'],
        where: without('technicianId'),
        _count,
      }),
      this.prisma.timeEntry.groupBy({
        by: ['customerName'],
        where: without('customer'),
        _count,
      }),
      this.prisma.timeEntry.groupBy({
        by: ['jobType'],
        where: without('jobType'),
        _count,
      }),
      this.prisma.timeEntry.groupBy({
        by: ['category'],
        where: without('category'),
        _count,
      }),
      this.prisma.timeEntry.groupBy({
        by: ['billable'],
        where: without('billable'),
        _count,
      }),
      this.prisma.timeEntry.count({
        where: { AND: [without('wo'), { NOT: NO_JOB }] },
      }),
      this.prisma.timeEntry.count({ where: { AND: [without('wo'), NO_JOB] } }),
      Promise.all(
        flags.map(([, flag]) =>
          this.prisma.timeEntry.count({
            where: { AND: [without('flag'), flag] },
          }),
        ),
      ),
      // Every client row is approved, so a status only tells app entries apart.
      this.prisma.timeEntry.groupBy({
        by: ['status'],
        where: { AND: [without('status'), APP_ENTRY] },
        _count,
      }),
    ]);
    const names = await this.prisma.employee.findMany({
      where: { id: { in: people.map((p) => p.employeeId) } },
      select: { id: true, firstName: true, lastName: true, displayName: true },
    });
    const nameOf = new Map(
      names.map((p) => [
        p.id,
        shortTechName(p.firstName, p.lastName, p.displayName),
      ]),
    );
    const byLabel = (a: { label: string }, b: { label: string }) =>
      a.label.localeCompare(b.label);
    const words = (value: string | null, n: number) =>
      value ? [{ value, label: value, n }] : [];
    return {
      data: {
        cycles: cycles.map((c) => ({
          id: c.id,
          code: c.code,
          startDate: c.startDate.toISOString(),
          endDate: c.endDate.toISOString(),
        })),
        technicians: people
          .map((p) => ({
            value: p.employeeId,
            label: nameOf.get(p.employeeId) ?? p.employeeId,
            n: p._count._all,
          }))
          .sort(byLabel),
        customers: customers
          .flatMap((c) => words(c.customerName, c._count._all))
          .sort(byLabel),
        jobTypes: jobTypes
          .flatMap((j) => words(j.jobType, j._count._all))
          .sort(byLabel),
        categories: categories
          .flatMap((c) => words(c.category, c._count._all))
          .sort((a, b) => b.n - a.n),
        billable: billable.map((b) => {
          const value = b.billable ? 'BILLABLE' : 'NON_BILLABLE';
          return { value, label: value, n: b._count._all };
        }),
        workOrder: [
          { value: 'yes', label: 'yes', n: withJob },
          { value: 'no', label: 'no', n: noJob },
        ].filter((choice) => choice.n),
        flags: flags
          .map(([value], index) => ({ value, label: value, n: checks[index] }))
          .filter((choice) => choice.n),
        statuses: statuses.flatMap((s) => words(s.status, s._count._all)),
      },
    };
  }

  async list(query: TimeEntryQueryDto) {
    const { page, pageSize, skip, take } = parsePage(
      query.page,
      query.pageSize,
    );
    const { range } = await this.days(query);
    const where = this.where(query, range);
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
    const [woId, tickets] = await Promise.all([
      this.workOrderIdsFor(rows),
      this.ticketCodes(rows),
    ]);

    return {
      data: paginate(
        rows.map((r) => ({
          ...this.mapRow(r, r.workOrderId ?? woId(r.workOrderCode)),
          salesTicketCode: tickets.get(r.salesTicketId ?? '') ?? null,
        })),
        total,
        page,
        pageSize,
      ),
    };
  }

  /** Ticket number (else its code) by ticket id: salesTicketId is a plain id, not a relation. */
  private async ticketCodes(rows: { salesTicketId: string | null }[]) {
    const ids = [...new Set(rows.flatMap((r) => r.salesTicketId ?? []))];
    const found = ids.length
      ? await this.prisma.salesTicket.findMany({
          where: { id: { in: ids } },
          select: { id: true, code: true, submissionNumber: true },
        })
      : [];
    return new Map(found.map((t) => [t.id, t.submissionNumber ?? t.code]));
  }

  /** Same-day entries in clock-in order, so a day reads as it was worked. */
  private orderBy(query: TimeEntryQueryDto) {
    const [primary, byId] = orderByFrom(query.sort, query.direction, SORT_MAP, {
      workDate: 'desc',
    });
    if (query.sort === 'person') {
      const dir =
        query.direction === 'desc' ? ('desc' as const) : ('asc' as const);
      return [
        { employee: { displayName: dir } },
        { employee: { lastName: dir } },
        { workDate: 'desc' as const },
        { clockIn: 'asc' as const },
        byId,
      ];
    }
    return [primary, { clockIn: 'asc' as const }, byId];
  }

  /** CSV of every entry matching the list filters, read in pages. */
  async exportCsv(query: TimeEntryQueryDto) {
    const { range } = await this.days(query);
    const where = this.where(query, range);
    const header = [
      'Date',
      'Cycle',
      'Person',
      'Code',
      'Work order',
      'Customer',
      'Site',
      'Job type',
      'Sales ticket',
      'Category',
      'Reason',
      'Clock in',
      'Clock out',
      'Hours',
      'Billable',
      'Status',
      'Repeated row',
    ];
    const lines = [header.join(',')];
    for (let skip = 0; ; skip += 500) {
      const rows = await this.prisma.timeEntry.findMany({
        where,
        orderBy: this.orderBy(query),
        skip,
        take: 500,
        include: employeeInclude,
      });
      const tickets = await this.ticketCodes(rows);
      for (const r of rows.map((row) => this.mapRow(row))) {
        lines.push(
          [
            r.date,
            r.cycleLabel,
            r.technician.name,
            r.technician.code,
            r.workOrderCode ?? r.workOrderShort ?? '',
            r.customerName ?? '',
            r.jobLocation ?? '',
            r.jobType ?? '',
            tickets.get(r.salesTicketId ?? '') ?? '',
            r.category,
            r.nonBillableReason ?? '',
            r.clockIn ?? '',
            r.clockOut ?? '',
            r.hours,
            r.billable ? 'Yes' : 'No',
            r.clientRecord ? 'Client timesheet' : r.status,
            r.duplicateOfId ? 'Yes, not counted' : '',
          ]
            .map((v) => `"${String(v).replace(/"/g, '""')}"`)
            .join(','),
        );
      }
      if (rows.length < 500) break;
    }
    return {
      data: {
        csv: lines.join('\n'),
        filename: 'time-entries.csv',
        count: lines.length - 1,
      },
    };
  }

  /** One entry with its job, who else was on it, the person's other time of the cycle, and the sheet it came from. */
  async getOne(id: string) {
    const row = await this.loadRow(id);
    const entry = await this.mapOne(row);
    const [job, ticket, cycle, sheet, pauses, original, editRequest, gpsFlags] = await Promise.all([
      entry.workOrderId
        ? this.prisma.workOrder.findUnique({
            where: { id: entry.workOrderId },
            select: {
              id: true,
              code: true,
              jobType: true,
              customer: { select: { id: true, name: true } },
              location: { select: { id: true, name: true } },
            },
          })
        : null,
      row.salesTicketId
        ? this.prisma.salesTicket.findUnique({
            where: { id: row.salesTicketId },
            select: {
              id: true,
              code: true,
              submissionNumber: true,
              adjustedValue: true,
              submittedValue: true,
            },
          })
        : null,
      this.prisma.payCycle.findFirst({
        where: {
          startDate: { lte: row.workDate },
          endDate: { gte: row.workDate },
        },
        select: { id: true, code: true, startDate: true, endDate: true },
      }),
      this.sheet(row),
      this.prisma.timeEntryPause.findMany({
        where: { timeEntryId: id },
        orderBy: { startedAt: 'asc' },
        select: {
          id: true,
          reason: true,
          note: true,
          photoUrl: true,
          startedAt: true,
          endedAt: true,
        },
      }),
      row.duplicateOfId
        ? this.prisma.timeEntry.findUnique({
            where: { id: row.duplicateOfId },
            select: { id: true, workDate: true, hours: true },
          })
        : null,
      this.prisma.timeEditRequest.findFirst({
        where: {
          timeEntryId: id,
          status: { in: ['PENDING', 'NEEDS_CLARIFICATION'] },
        },
        orderBy: { createdAt: 'desc' },
        select: { id: true, status: true },
      }),
      this.prisma.hrGpsFlag.findMany({
        where: {
          timeEntryId: id,
          decision: { in: ['PENDING', 'MORE_INFO'] },
        },
        orderBy: { eventAt: 'asc' },
        select: { id: true, type: true, eventType: true },
      }),
    ]);
    const [crew, period] = await Promise.all([
      job ? this.crewOf(row, job.code) : [],
      this.periodOf(row, cycle),
    ]);
    // Why there is no ticket to open: the job has none, or several and nothing says which one this time is on.
    const jobTickets = job && !ticket
      ? await this.prisma.salesTicket.count({ where: { workOrderId: job.id, archivedAt: null, status: { not: 'CANCELLED' } } })
      : null;
    const total = ticket && ((await ticketTotals(this.prisma, [ticket.id])).get(ticket.id) ?? ticketValue(ticket));
    return {
      data: {
        ...entry,
        job,
        ticket: ticket && {
          id: ticket.id,
          number: ticket.submissionNumber ?? ticket.code,
          total: total == null ? null : dec(total),
        },
        jobTickets,
        crew,
        period: {
          cycle: cycle && {
            id: cycle.id,
            code: cycle.code,
            startDate: cycle.startDate.toISOString(),
            endDate: cycle.endDate.toISOString(),
          },
          ...period,
        },
        sheet,
        /** What the office still has to decide about the phone's position. */
        gpsFlags: gpsFlags.map((flag) => ({
          id: flag.id,
          noGps: flag.type === 'GPS_UNAVAILABLE',
          notAssigned: flag.type === 'NOT_ASSIGNED',
          at: flag.eventType === 'CLOCK-OUT' ? 'CLOCK_OUT' : 'CLOCK_IN',
        })),
        pauses: pauses.map((p) => ({
          ...p,
          startedAt: p.startedAt.toISOString(),
          endedAt: p.endedAt?.toISOString() ?? null,
        })),
        original: original && {
          id: original.id,
          date: ymd(original.workDate),
          hours: dec(original.hours),
        },
        /** The time change the technician asked for, while it is not decided. */
        editRequest,
        decided: isClientRow(row) ? null : decisionOf(row),
      },
    };
  }

  /** Everybody else with time on the job, person by person: that day first, then the job's other days. */
  private async crewOf(row: TimeEntryWithEmployee, code: string) {
    const found = await this.prisma.timeEntry.findMany({
      where: {
        archivedAt: null,
        // A repeated row would double the person's hours.
        duplicateOfId: null,
        employeeId: { not: row.employeeId },
        // The job's number, also typed as "2026 46006514-WO".
        OR: [
          { workOrderCode: code },
          { workOrderCode: { endsWith: `${code}-WO` } },
        ],
      },
      orderBy: [{ workDate: 'asc' }, { clockIn: 'asc' }],
      include: employeeInclude,
    });
    const day = ymd(row.workDate);
    const people = new Map<
      string,
      {
        id: string;
        name: string;
        sameDay: boolean;
        date: string;
        hours: number;
        clockIn: string | null;
        clockOut: string | null;
        entryId: string;
        entries: number;
      }
    >();
    for (const entry of found) {
      const date = ymd(entry.workDate);
      const key = `${entry.employeeId}|${date}`;
      const known = people.get(key);
      if (known) {
        known.hours = round2(known.hours + dec(entry.hours));
        known.clockOut = entry.clockOut ?? known.clockOut;
        known.entries += 1;
        continue;
      }
      people.set(key, {
        id: entry.employeeId,
        name: shortTechName(
          entry.employee.firstName,
          entry.employee.lastName,
          entry.employee.displayName,
        ),
        sameDay: date === day,
        date,
        hours: dec(entry.hours),
        clockIn: entry.clockIn,
        clockOut: entry.clockOut,
        entryId: entry.id,
        entries: 1,
      });
    }
    return [...people.values()].sort(
      (a, b) => Number(b.sameDay) - Number(a.sameDay),
    );
  }

  /** The person's time in the pay cycle of this entry (its Sunday to Saturday week when no cycle covers the day). */
  private async periodOf(
    row: TimeEntryWithEmployee,
    cycle: { startDate: Date; endDate: Date } | null,
  ) {
    const sunday = new Date(
      row.workDate.getTime() - row.workDate.getUTCDay() * 86_400_000,
    );
    const from = cycle?.startDate ?? sunday;
    const to = cycle?.endDate ?? new Date(sunday.getTime() + 6 * 86_400_000);
    const rows = await this.prisma.timeEntry.findMany({
      where: {
        archivedAt: null,
        employeeId: row.employeeId,
        workDate: { gte: from, lte: to },
      },
      orderBy: [{ workDate: 'asc' }, { clockIn: 'asc' }, { id: 'asc' }],
      include: employeeInclude,
    });
    const woId = await this.workOrderIdsFor(rows);
    return {
      startDate: ymd(from),
      endDate: ymd(to),
      hours: round2(
        rows.reduce((sum, r) => sum + (r.duplicateOfId ? 0 : dec(r.hours)), 0),
      ),
      entries: rows.map((r) => ({
        id: r.id,
        date: ymd(r.workDate),
        hours: dec(r.hours),
        category: r.category,
        nonBillableReason: r.nonBillableReason,
        clockIn: r.clockIn,
        clockOut: r.clockOut,
        workOrderCode: r.workOrderCode,
        workOrderId: r.workOrderId ?? woId(r.workOrderCode),
        customerName: r.customerName,
        repeated: Boolean(r.duplicateOfId),
      })),
    };
  }

  /** The timesheet a client row came from, and the form it was sent in on with its supervisor, as far as known. */
  private async sheet(row: TimeEntryWithEmployee) {
    if (!isClientRow(row)) return null;
    const unknown = {
      kind: sheetKind(row.importKey),
      number: null,
      date: null,
      supervisor: null,
      byDay: false,
    };
    const person = row.employee.displayName;
    if (!person) return unknown;
    const rows = await this.prisma.$queryRaw<SheetRow[]>`
      SELECT payload->>'source_file' file, payload->>'source_row' "row", payload->>'person_key' person, payload->>'work_date' "day",
             payload->>'submission_number' number, payload->>'submission_date' date, payload->>'supervisor_name' supervisor,
             payload->>'supervisor_person_key' "supervisorKey"
      FROM "HandoffRecord"
      WHERE dataset = 'supp_supervisor_by_timesheet_row' AND upper(payload->>'person_key') = ${person.trim().toUpperCase()}
      ORDER BY "recordKey"`;
    const found = sheetOf(
      { importKey: row.importKey, person, day: ymd(row.workDate) },
      rows,
    );
    if (!found) return unknown;
    const { line, byDay } = found;
    const supervisor = line.supervisorKey
      ? await this.prisma.employee.findMany({
          where: { displayName: line.supervisorKey, archivedAt: null },
          select: { id: true },
          take: 2,
        })
      : [];
    return {
      ...unknown,
      byDay,
      number: line.number,
      date: line.date,
      supervisor: line.supervisor?.trim()
        ? {
            name: line.supervisor.trim(),
            id: supervisor.length === 1 ? supervisor[0].id : null,
          }
        : null,
    };
  }

  async bulkApprove(dto: BulkApproveTimeEntriesDto, userId?: string) {
    if (!dto.ids?.length) {
      throw new BadRequestException('Select at least one entry');
    }
    await this.refuseClientRows(dto.ids);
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
      data: {
        updated: result.count,
        message: `Approved ${result.count} entries`,
      },
    };
  }

  async approveAllClean(userId?: string) {
    const result = await this.approveMany(
      {
        ...APP_ENTRY,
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
    const actor = await this.actorName(userId);
    return this.decide(
      id,
      'Locked entries cannot be approved',
      (row) => ({
        status: TimeEntryStatus.APPROVED,
        correctionRequested: false,
        editHistory: this.pushHistory(row.editHistory, 'Approved by admin', undefined, actor),
      }),
      (tx, row) => hoursApproved(tx, userId ?? null, [row]),
    );
  }

  async reject(id: string, dto: RejectTimeEntryDto, userId?: string) {
    await this.refuseClientRows([id]);
    const reason = dto.reason?.trim();
    if (!reason)
      throw new BadRequestException('Give the reason for rejecting this entry');
    const actor = await this.actorName(userId);
    return this.decide(
      id,
      'Locked entries cannot be rejected',
      (row) => ({
        status: TimeEntryStatus.REJECTED,
        editHistory: this.pushHistory(row.editHistory, REJECTED, reason, actor),
      }),
      async (tx, row) => {
        // The same button pressed twice says nothing new; another reason does.
        const last = asHistory(row.editHistory).find((line) => line.label === REJECTED);
        if (row.status !== TimeEntryStatus.REJECTED || last?.detail !== reason) await hoursRejected(tx, userId ?? null, row, reason);
      },
    );
  }

  async updateAdmin(id: string, dto: UpdateTimeEntryAdminDto, userId?: string) {
    await this.refuseClientRows([id]);
    const reason = dto.correctionReason?.trim();
    if (!reason)
      throw new BadRequestException('Give the reason for this change');
    const actor = await this.actorName(userId);
    return this.decide(
      id,
      'Locked entries cannot be edited',
      (row) => ({
        hours: dto.hours ?? undefined,
        payrollHours: dto.payrollHours ?? undefined,
        billableHours: dto.billableHours ?? undefined,
        correctionApplied: dto.correctionApplied ?? undefined,
        correctionReason: reason,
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
          // The old value stays readable in the history.
          dto.hours != null && dto.hours !== dec(row.hours)
            ? `${dec(row.hours)} to ${dto.hours} hours: ${reason}`
            : reason,
          actor,
        ),
      }),
      (tx, row, updated) => hoursChanged(tx, userId ?? null, row, updated, reason),
    );
  }

  async saveAdminNote(id: string, dto: SaveAdminNoteDto, userId?: string) {
    await this.refuseClientRows([id]);
    const row = await this.loadRow(id);
    const updated = await this.prisma.timeEntry.update({
      where: { id },
      data: {
        adminNote: dto.adminNote.trim(),
        editHistory: this.pushHistory(
          row.editHistory,
          'Admin note saved',
          undefined,
          await this.actorName(userId),
        ),
      },
      include: employeeInclude,
    });
    return { data: await this.mapOne(updated) };
  }

  async requestCorrection(
    id: string,
    dto: RequestCorrectionDto,
    userId?: string,
  ) {
    const reason =
      dto.reason?.trim() ||
      dto.nonBillableContext?.trim() ||
      dto.nonBillableReason?.trim();
    if (!reason)
      throw new BadRequestException('Write down what the technician must correct');
    const actor = await this.actorName(userId);
    return this.decide(
      id,
      'Locked entries cannot be corrected',
      (row) => ({
        correctionRequested: true,
        nonBillableReason: dto.nonBillableReason ?? row.nonBillableReason,
        nonBillableHours: dto.nonBillableHours ?? row.nonBillableHours,
        nonBillableContext: dto.nonBillableContext ?? row.nonBillableContext,
        status:
          row.status === TimeEntryStatus.APPROVED
            ? TimeEntryStatus.PENDING
            : row.status,
        notes: [
          {
            id: `n-${Date.now()}`,
            text: `Correction requested: ${reason}`,
            createdAt: new Date().toISOString(),
          },
          ...asNotes(row.notes),
        ],
        editHistory: this.pushHistory(row.editHistory, 'Correction requested', reason, actor),
      }),
      async (tx, row) => {
        await askAboutHours(tx, userId ?? null, row, 'CORRECTION', reason);
        await tx.employee.update({
          where: { id: row.employeeId },
          data: { hasOpenTimeEdit: true },
        });
      },
    );
  }

  async addNote(id: string, dto: AddTimeEntryNoteDto, userId?: string) {
    await this.refuseClientRows([id]);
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
        editHistory: this.pushHistory(
          row.editHistory,
          'Note added',
          text,
          await this.actorName(userId),
        ),
      },
      include: employeeInclude,
    });
    return { data: await this.mapOne(updated) };
  }
}
