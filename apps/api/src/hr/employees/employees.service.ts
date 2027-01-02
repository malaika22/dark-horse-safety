import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EmployeeStatus, Prisma } from '@prisma/client';
import {
  containsCi,
  orderByFrom,
  paginate,
  parsePage,
} from '../../common/utils/pagination.util';
import { AuthService } from '../../auth/auth.service';
import { emailNotSent } from '../../auth/mail.service';
import { AssetsService } from '../../fleet/assets/assets.service';
import { knownValue } from '../../common/utils/known-value.util';
import { PrismaService } from '../../prisma/prisma.service';
import { cycleChecks, payAmounts } from '../payroll-review/cycle-checks';
import { csvCell } from '../payroll-review/payroll-review.service';
import { dashboardCycle } from '../pay-cycle/cycle-calendar';
import { addDays, today as yardToday, weekStart } from '../../safety/records/safety-input';
import { NOT_CLIENT, isClientRecord } from '../../common/client-record';
import { canResetPassword } from '../../common/utils/user-lookup.util';
import { yardTodayYmd } from '../../common/utils/yard-time.util';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { WAITING_FOR_DECISION } from '../time-off/time-off-status';
import { EmployeeRecordService, jobsOf, ticketsOf, timeOf, truckOf } from './employee-record.service';
import { EmployeeAccessService } from './employee-access.service';
import { RestrictedService, cleanEdits, profileEdits } from './restricted.service';
import {
  AddNoteDto,
  AddTrainingDto,
  BulkAssignDto,
  CreateEmployeeDto,
  EmployeeQueryDto,
  StartOffboardingDto,
  UpdateEmployeeDto,
  UpdateOffboardingDto,
} from './dto/employee.dto';
import { NOT_STAFF } from './staff';
import { nextCode } from '../../common/services/next-code';

const SORT_MAP: Record<string, string> = {
  name: 'lastName',
  code: 'code',
  role: 'roleTitle',
  status: 'status',
  hours: 'hoursThisCycle',
  truck: 'assignedTruck',
  createdAt: 'createdAt',
};

type JsonObj = Record<string, unknown>;

/** Who is reading: supervisors and admins are managers. */
export type Viewer = { manager: boolean; admin: boolean };

/** Shown (and filterable) status for payroll people the client's profile marks "no recent paycheck"; never stored. */
const NO_RECENT_PAYCHECK = 'NO_RECENT_PAYCHECK';

export type OffboardingTask = {
  id: string;
  category: string;
  label: string;
  blocking: boolean;
  dueDate: string;
  status: 'PENDING' | 'COMPLETE' | 'BLOCKED';
};

export type OutstandingItem = {
  id: string;
  label: string;
  badge: string;
  badgeTone: 'warning' | 'pending' | 'error';
  amount: number | null;
};

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

const ymd = (date: Date | null | undefined) => date?.toISOString().slice(0, 10) ?? null;

function dec(n: Prisma.Decimal | number | null | undefined) {
  return Number(n ?? 0);
}

function defaultOffboardingTasks(lastDay: Date): OffboardingTask[] {
  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  const shift = (days: number) => {
    const d = new Date(lastDay);
    d.setDate(d.getDate() + days);
    return fmt(d);
  };
  const last = fmt(lastDay);
  return [
    {
      id: 'fleet-return-equip',
      category: 'FLEET',
      label: 'Return assigned equipment',
      blocking: true,
      dueDate: last,
      status: 'PENDING',
    },
    {
      id: 'fleet-manifest',
      category: 'FLEET',
      label: 'Reconcile truck manifest',
      blocking: false,
      dueDate: shift(-1),
      status: 'PENDING',
    },
    {
      id: 'fleet-reassign-truck',
      category: 'FLEET',
      label: 'Reassign or park truck',
      blocking: false,
      dueDate: shift(-3),
      status: 'PENDING',
    },
    {
      id: 'fleet-return-vehicle',
      category: 'FLEET',
      label: 'Return company vehicle',
      blocking: true,
      dueDate: last,
      status: 'PENDING',
    },
    {
      id: 'ops-work-orders',
      category: 'OPERATIONS',
      label: 'Reassign open work orders',
      blocking: false,
      dueDate: shift(-2),
      status: 'PENDING',
    },
    {
      id: 'ops-jobs',
      category: 'OPERATIONS',
      label: 'Reassign dispatched jobs',
      blocking: false,
      dueDate: shift(-3),
      status: 'PENDING',
    },
    {
      id: 'hr-time-entries',
      category: 'HR',
      label: 'Approve outstanding time entries',
      blocking: false,
      dueDate: shift(-1),
      status: 'PENDING',
    },
    {
      id: 'hr-time-edits',
      category: 'HR',
      label: 'Resolve open time edit requests',
      blocking: true,
      dueDate: shift(-1),
      status: 'PENDING',
    },
    {
      id: 'hr-oncall',
      category: 'HR',
      label: 'Fill on-call rotation gaps',
      blocking: false,
      dueDate: shift(1),
      status: 'PENDING',
    },
    {
      id: 'hr-leave-payout',
      category: 'HR',
      label: 'Final leave payout calculation',
      blocking: false,
      dueDate: shift(2),
      status: 'PENDING',
    },
    {
      id: 'hr-exit',
      category: 'HR',
      label: 'Exit interview',
      blocking: false,
      dueDate: shift(-5),
      status: 'PENDING',
    },
    {
      id: 'exp-submit',
      category: 'EXPENSES',
      label: 'Submit outstanding expenses',
      blocking: true,
      dueDate: shift(-2),
      status: 'PENDING',
    },
    {
      id: 'exp-card',
      category: 'EXPENSES',
      label: 'Return company card',
      blocking: false,
      dueDate: last,
      status: 'PENDING',
    },
    {
      id: 'exp-statement',
      category: 'EXPENSES',
      label: 'Reconcile final statement',
      blocking: false,
      dueDate: shift(3),
      status: 'PENDING',
    },
    {
      id: 'bonus-calc',
      category: 'BONUS',
      label: 'Calculate final partial bonus',
      blocking: false,
      dueDate: shift(2),
      status: 'PENDING',
    },
    {
      id: 'bonus-deduct',
      category: 'BONUS',
      label: 'Apply outstanding deductions',
      blocking: false,
      dueDate: shift(2),
      status: 'PENDING',
    },
    {
      id: 'access-revoke',
      category: 'ACCESS',
      label: 'Revoke system access',
      blocking: true,
      dueDate: last,
      status: 'PENDING',
    },
    {
      id: 'access-device',
      category: 'ACCESS',
      label: 'Deactivate mobile device',
      blocking: false,
      dueDate: last,
      status: 'PENDING',
    },
    {
      id: 'access-transfer',
      category: 'ACCESS',
      label: 'Transfer owned records',
      blocking: false,
      dueDate: shift(-4),
      status: 'PENDING',
    },
  ];
}

/** The person's expenses: the ones on their name, else the ones their login made. As expenses/expense-rows.ts decides it. */
const expensesOf = (employee: { id: string; userId: string | null }): Prisma.ExpenseWhereInput => ({
  OR: [{ employeeId: employee.id }, ...(employee.userId ? [{ employeeId: null, repId: employee.userId }] : [])],
});

@Injectable()
export class EmployeesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly assets: AssetsService,
    private readonly restricted: RestrictedService,
    private readonly records: EmployeeRecordService,
    private readonly access: EmployeeAccessService,
  ) {}

  /** What the employee still holds or owes, read live from fleet, expenses and BBS. */
  private async outstandingFor(row: {
    id: string;
    firstName: string;
    lastName: string;
    displayName: string | null;
    code: string;
    userId: string | null;
    missingBbs: boolean;
    assignedTruck: string | null;
  }): Promise<OutstandingItem[]> {
    const first = row.firstName.trim();
    const last = row.lastName.trim();
    // Fleet stores the holder as typed at checkout: full name, "J. SMITH" or the employee code.
    const names = new Set(
      [`${first} ${last}`, `${first[0] ?? ''}. ${last}`, row.displayName ?? '', row.code]
        .map((name) => name.trim().toUpperCase())
        .filter(Boolean),
    );
    const [catalog, expenses] = await Promise.all([
      this.assets.catalog().catch((): Awaited<ReturnType<AssetsService['catalog']>> => []),
      // The client's card history was settled long ago; only what was made in the app can be open.
      this.prisma.expense.aggregate({
        where: { archivedAt: null, status: { not: 'APPROVED' }, ...NOT_CLIENT.EXPENSE, ...expensesOf(row) },
        _count: { _all: true },
        _sum: { amount: true },
      }),
    ]);
    const items: OutstandingItem[] = catalog
      .filter((asset) => asset.holder && names.has(asset.holder.trim().toUpperCase()))
      .map((asset) => ({
        id: `asset-${asset.assetCode}`,
        label: `${asset.assetCode} · ${asset.assetLabel}`,
        badge: asset.exceptions.includes('MISSING') ? 'MISSING' : 'NEEDS RETURN',
        badgeTone: asset.exceptions.includes('MISSING') ? 'error' : 'warning',
        amount: asset.replacementValue,
      }));
    if (row.assignedTruck?.trim()) {
      items.push({ id: 'truck', label: `Company vehicle · ${row.assignedTruck.trim().toUpperCase()}`, badge: 'NEEDS RETURN', badgeTone: 'warning', amount: null });
    }
    const openExpenses = expenses._count._all;
    if (openExpenses > 0) {
      items.push({
        id: 'expenses',
        label: `Open expenses · ${openExpenses} not approved`,
        badge: 'PENDING',
        badgeTone: 'pending',
        amount: Number(expenses._sum.amount ?? 0),
      });
    }
    if (row.missingBbs) {
      items.push({ id: 'bbs', label: 'Final BBS weekly submission', badge: 'MISSING', badgeTone: 'error', amount: null });
    }
    return items;
  }

  private displayName(firstName: string, lastName: string, displayName?: string | null) {
    if (displayName?.trim()) return displayName.trim().toUpperCase();
    const f = firstName.trim();
    const l = lastName.trim();
    if (f && l) return `${f.charAt(0)}. ${l}`.toUpperCase();
    return (l || f || 'UNKNOWN').toUpperCase();
  }

  private mapListRow(row: {
    id: string;
    code: string;
    firstName: string;
    lastName: string;
    displayName: string | null;
    roleTitle: string;
    status: EmployeeStatus;
    assignedTruck: string | null;
    hoursThisCycle: Prisma.Decimal;
    certExpiringLabel: string | null;
    certExpiringTone: string | null;
    bbsThisWeek: string;
    crew: string | null;
    certificationHeld: string | null;
    hasOpenTimeEdit: boolean;
    missingBbs: boolean;
    onLeave: boolean;
    supervisor: {
      id: string;
      firstName: string;
      lastName: string;
      code: string;
      displayName: string | null;
    } | null;
  }) {
    return {
      id: row.id,
      code: row.code,
      firstName: row.firstName,
      lastName: row.lastName,
      name: this.displayName(row.firstName, row.lastName, row.displayName),
      roleTitle: row.roleTitle.toUpperCase(),
      status: row.status,
      assignedTruck: row.assignedTruck?.toUpperCase() ?? null,
      hoursThisCycle: dec(row.hoursThisCycle),
      certExpiringLabel: (row.certExpiringLabel || 'NONE').toUpperCase(),
      certExpiringTone: (row.certExpiringTone || 'none').toLowerCase(),
      bbsThisWeek: row.bbsThisWeek.toUpperCase(),
      crew: row.crew,
      certificationHeld: row.certificationHeld,
      hasOpenTimeEdit: row.hasOpenTimeEdit,
      missingBbs: row.missingBbs,
      onLeave: row.onLeave,
      supervisor: row.supervisor
        ? {
            id: row.supervisor.id,
            code: row.supervisor.code,
            name: this.displayName(
              row.supervisor.firstName,
              row.supervisor.lastName,
              row.supervisor.displayName,
            ),
          }
        : null,
    };
  }

  private listSelect() {
    return {
      id: true,
      code: true,
      firstName: true,
      lastName: true,
      displayName: true,
      roleTitle: true,
      status: true,
      assignedTruck: true,
      hoursThisCycle: true,
      certExpiringLabel: true,
      certExpiringTone: true,
      bbsThisWeek: true,
      crew: true,
      certificationHeld: true,
      hasOpenTimeEdit: true,
      missingBbs: true,
      onLeave: true,
      supervisor: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          code: true,
          displayName: true,
        },
      },
    } as const;
  }

  /** Payroll names of people whose other spellings (job tickets, nicknames) contain the search text. */
  private async payrollNamesSpelled(q?: string) {
    const text = q?.trim();
    if (!text) return [];
    const rows = await this.prisma.$queryRaw<Array<{ name: string }>>`
      SELECT DISTINCT COALESCE(payload->>'employee_key', payload->>'adp_name') AS name
      FROM "HandoffRecord"
      WHERE dataset IN ('person_name_map', 'payroll_name_alias')
        AND COALESCE(payload->>'employee_key', payload->>'adp_name') IS NOT NULL
        AND "recordKey" ILIKE ${`%${text.replace(/[\\%_]/g, "\\$&")}%`}
      UNION
      -- People whose name-only supervisor (shown in the list, not linked) matches, e.g. "JAKE".
      SELECT payload->>'person_key' FROM "HandoffRecord"
      WHERE dataset = 'supp_profile' AND payload->>'usual_supervisor' ILIKE ${`%${text.replace(/[\\%_]/g, "\\$&")}%`}
      LIMIT 50`;
    return rows.map((row) => row.name);
  }

  /** Other ways the person's name is written in the client's files, from the person name map and payroll aliases. */
  private async otherSpellings(payrollName: string | null, ownNames: string[]) {
    if (!payrollName) return [];
    const rows = await this.prisma.$queryRaw<Array<{ name: string }>>`
      SELECT "recordKey" AS name FROM "HandoffRecord"
      WHERE dataset IN ('person_name_map', 'payroll_name_alias')
        AND COALESCE(payload->>'employee_key', payload->>'adp_name') = ${payrollName}
      ORDER BY "recordKey"`;
    const own = ownNames.map(nameKey);
    const seen = new Set<string>();
    return rows
      .map((row) => row.name.trim())
      .filter((name) => {
        const key = nameKey(name);
        if (!key || own.includes(key) || seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 8);
  }

  private where(query: EmployeeQueryDto, payrollNames: string[] = [], noRecent: string[] = []): Prisma.EmployeeWhereInput {
    const and: Prisma.EmployeeWhereInput[] = [
      { archivedAt: null, NOT: { code: { startsWith: 'EXT-' } } },
    ];

    if (query.q?.trim()) {
      const q = query.q.trim();
      and.push({
        OR: [
          ...(payrollNames.length ? [{ displayName: { in: payrollNames } }] : []),
          { firstName: containsCi(q) },
          { lastName: containsCi(q) },
          { code: containsCi(q) },
          { roleTitle: containsCi(q) },
          { assignedTruck: containsCi(q) },
          { crew: containsCi(q) },
          { email: containsCi(q) },
          { displayName: containsCi(q) },
        ],
      });
    }

    const status = (query.status ?? '').trim().toUpperCase();
    const noRecentPay: Prisma.EmployeeWhereInput = { code: { startsWith: 'PAY-' }, displayName: { in: noRecent } };
    if (status === NO_RECENT_PAYCHECK) {
      and.push({ status: EmployeeStatus.ACTIVE, ...noRecentPay });
    } else if (status && status !== 'ANY') {
      and.push({ status: knownValue(status, EmployeeStatus, 'status') });
      if (status === EmployeeStatus.ACTIVE) and.push({ NOT: noRecentPay });
    }
    if (query.role?.trim() && query.role.toUpperCase() !== 'ANY') {
      and.push({ roleTitle: { equals: query.role.trim(), mode: 'insensitive' } });
    }
    if (query.crew?.trim() && query.crew.toUpperCase() !== 'ANY') {
      and.push({ crew: { equals: query.crew.trim(), mode: 'insensitive' } });
    }
    // TRN- rows come from the training file: people Dark Horse lists as staff who are not in the payroll file.
    // Default (and STAFF) = employees only, so each person is listed once; ANY adds the TRN- rows.
    const staffType = (query.staffType ?? '').trim().toUpperCase();
    if (staffType === 'NOT_ON_PAYROLL') and.push({ code: { startsWith: 'TRN-' } });
    else if (staffType !== 'ANY') and.push({ NOT: { code: { startsWith: 'TRN-' } } });
    if (query.supervisorId?.trim()) {
      and.push({ supervisorId: query.supervisorId.trim() });
    }
    if (
      query.assignedTruck?.trim() &&
      query.assignedTruck.toUpperCase() !== 'ANY'
    ) {
      and.push({
        assignedTruck: {
          equals: query.assignedTruck.trim(),
          mode: 'insensitive',
        },
      });
    }
    if (query.unassignedTruck === 'true') {
      and.push({ OR: [{ assignedTruck: null }, { assignedTruck: '' }] });
    }
    if (
      query.certificationHeld?.trim() &&
      query.certificationHeld.toUpperCase() !== 'ANY'
    ) {
      and.push({
        certificationHeld: {
          equals: query.certificationHeld.trim(),
          mode: 'insensitive',
        },
      });
    }
    if (query.hasOpenTimeEdit === 'true') and.push({ hasOpenTimeEdit: true });
    if (query.missingBbs === 'true') and.push({ missingBbs: true });
    // Off on a day = an approved time-off request that covers it (the onLeave flag is never set).
    const offOn = (day: Date): Prisma.EmployeeWhereInput => ({
      timeOffRequests: {
        some: { archivedAt: null, status: 'APPROVED', startDate: { lte: day }, endDate: { gte: day } },
      },
    });
    // Date columns hold the yard day at UTC midnight.
    const today = new Date(`${yardTodayYmd()}T00:00:00.000Z`);
    if (query.onLeave === 'true') and.push(offOn(today));

    const days = Number(query.certExpiringWithinDays);
    if (Number.isFinite(days) && days > 0) {
      and.push({
        trainingRecords: {
          some: { expiryAt: { gte: today, lte: new Date(today.getTime() + days * 86_400_000) } },
        },
      });
    }

    const availableOn = new Date(`${query.availableOnDate?.trim()}T00:00:00.000Z`);
    if (query.availableOnDate?.trim() && !Number.isNaN(availableOn.getTime())) {
      and.push({ status: { not: EmployeeStatus.OFFLINE }, NOT: offOn(availableOn) });
    }

    return { AND: and };
  }

  async kpi() {
    // Hire dates are stored at UTC midnight of the yard day.
    const monthStart = new Date(`${yardTodayYmd().slice(0, 8)}01T00:00:00.000Z`);
    const noRecentPay: Prisma.EmployeeWhereInput = {
      code: { startsWith: 'PAY-' },
      displayName: { in: await this.noRecentPay() },
    };

    const [active, newThisMonth, pendingEdits, timeOff, trainingFlags] =
      await this.prisma.$transaction([
        this.prisma.employee.count({
          where: { archivedAt: null, status: EmployeeStatus.ACTIVE, AND: [{ NOT: NOT_STAFF }, { NOT: noRecentPay }] },
        }),
        this.prisma.employee.count({
          where: {
            archivedAt: null,
            status: EmployeeStatus.ACTIVE,
            // Hired this month (createdAt is the import day, not a hire).
            hireDate: { gte: monthStart },
            NOT: NOT_STAFF,
          },
        }),
        this.prisma.employee.count({
          where: { archivedAt: null, hasOpenTimeEdit: true },
        }),
        this.prisma.timeOffRequest.count({ where: WAITING_FOR_DECISION }),
        this.prisma.employee.count({
          where: { archivedAt: null, missingBbs: true },
        }),
      ]);

    const needReview = await this.prisma.employee.count({
      where: { archivedAt: null, status: EmployeeStatus.NEED_REVIEW },
    });

    // Same per-person cycle hours the list rows show.
    const { hours: byPerson, period } = await this.cycleHours();
    const cycleHours = [...byPerson.values()];
    const hours = cycleHours.reduce((sum, h) => sum + h, 0);
    const avg = cycleHours.length ? hours / cycleHours.length : 0;

    return {
      data: {
        active,
        activeDelta: newThisMonth,
        /** The pay cycle the hours are from. */
        period,
        hoursThisCycle: Number(hours.toFixed(1)),
        hoursAvg: Number(avg.toFixed(1)),
        pendingRequests: pendingEdits + timeOff + needReview,
        pendingEdits,
        pendingTimeOff: timeOff,
        trainingFlags,
        trainingFlagsMeta: trainingFlags > 0 ? 'BBS Missing' : 'Clear',
      },
    };
  }

  async list(query: EmployeeQueryDto) {
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const [spelled, noRecent, { hours }] = await Promise.all([
      this.payrollNamesSpelled(query.q),
      this.noRecentPay(),
      this.cycleHours(),
    ]);
    const where = this.where(query, spelled, noRecent);
    const dir: 'asc' | 'desc' = query.direction === 'asc' ? 'asc' : 'desc';
    // Name sorts by last, then first name; the id keeps paging stable on ties.
    const orderBy =
      !query.sort || query.sort === 'name'
        ? [{ lastName: query.sort ? dir : 'asc' }, { firstName: query.sort ? dir : 'asc' }, { id: 'asc' as const }]
        : orderByFrom(query.sort, query.direction, SORT_MAP, { lastName: 'asc' });
    let total: number;
    let rows: Prisma.EmployeeGetPayload<{ select: ReturnType<EmployeesService['listSelect']> }>[];
    if (query.sort === 'hours') {
      // Sort by the hours the rows show (cycleHours), not the stored column. Ids only, then one page of rows.
      const ids = await this.prisma.employee.findMany({ where, select: { id: true, lastName: true }, orderBy: [{ lastName: 'asc' }, { id: 'asc' }] });
      const sign = dir === 'asc' ? 1 : -1;
      const pageIds = ids
        .map((r, i) => ({ id: r.id, h: hours.get(r.id) ?? 0, i }))
        .sort((a, b) => sign * (a.h - b.h) || a.i - b.i)
        .slice(skip, skip + take)
        .map((r) => r.id);
      const found = await this.prisma.employee.findMany({ where: { id: { in: pageIds } }, select: this.listSelect() });
      const byId = new Map(found.map((r) => [r.id, r]));
      total = ids.length;
      rows = pageIds.map((id) => byId.get(id)!).filter(Boolean);
    } else {
      [total, rows] = await this.prisma.$transaction([
        this.prisma.employee.count({ where }),
        this.prisma.employee.findMany({ where, skip, take, orderBy, select: this.listSelect() }),
      ]);
    }

    const noRecentSet = new Set(noRecent);
    const [bbs, usual] = await Promise.all([
      this.bbsThisWeek(rows.map((r) => r.displayName ?? '')),
      this.usualSupervisors(rows.filter((r) => !r.supervisor).map((r) => r.displayName ?? '')),
    ]);
    return {
      data: paginate(
        rows.map((r) => {
          const card = bbs.get(r.displayName ?? '');
          const bbsThisWeek = card?.week ? 'SUBMITTED' : card && r.bbsThisWeek === 'N/A' ? 'NONE' : r.bbsThisWeek;
          const mapped = {
            ...this.mapListRow({ ...r, hoursThisCycle: new Prisma.Decimal(hours.get(r.id) ?? 0), bbsThisWeek }),
            status: this.shownStatus(r, noRecentSet),
          };
          const usualName = usual.get(r.displayName ?? '');
          // Not linkable to an employee record: show the name the payroll file gives (no id, so no link).
          return !mapped.supervisor && usualName ? { ...mapped, supervisor: { id: '', code: '', name: usualName } } : mapped;
        }),
        total,
        page,
        pageSize,
      ),
    };
  }

  /** CSV of every employee matching the list filters and sort (the list's own rows, read in pages of 200). */
  async exportCsv(query: EmployeeQueryDto) {
    // A cell starting with = + - @ is a formula in a spreadsheet: prefix it with ' so it stays text.
    const cell = (v: string | number | null | undefined) => csvCell(/^[=+\-@]/.test(String(v ?? '')) ? `'${v}` : v);
    const header = ['Name', 'Code', 'Role', 'Status', 'Supervisor', 'Truck', 'Hours', 'Certs', 'BBS'];
    const lines = [header.join(',')];
    for (let page = 1; ; page += 1) {
      const { data } = await this.list({ ...query, page, pageSize: 200 });
      for (const r of data.items) {
        lines.push([r.name, r.code, r.roleTitle, r.status, r.supervisor?.name, r.assignedTruck, r.hoursThisCycle, r.certExpiringLabel, r.bbsThisWeek].map(cell).join(','));
      }
      if (page * data.pageSize >= data.total || !data.items.length) break;
    }
    return { data: { csv: lines.join('\n'), filename: 'employees.csv', count: lines.length - 1 } };
  }

  /**
   * Hours per employee id for the dashboards' pay cycle (dashboardCycle(): the current one, or the latest worked one
   * while that is empty), with that cycle's dates: timesheet hours, or that cycle's pay checks when it has no timesheets (the HR cockpit's rule). Employee.hoursThisCycle holds each person's own
   * latest check, whatever cycle that was, so it is not used here.
   */
  private async cycleHours() {
    const { cycle, period } = await dashboardCycle(this.prisma);
    const hours = new Map<string, number>();
    if (cycle) for (const [id, t] of await this.cycleTotals(cycle)) hours.set(id, t.rt + t.ot + t.pto);
    return { hours, period };
  }

  /** RT / OT / PTO per employee id. */
  private async cycleTotals(cycle: { code: string; startDate: Date; endDate: Date }) {
    const totals = new Map<string, { rt: number; ot: number; pto: number }>();
    const add = (id: string, rt: number, ot: number, pto: number) => {
      const t = totals.get(id) ?? { rt: 0, ot: 0, pto: 0 };
      totals.set(id, { rt: t.rt + rt, ot: t.ot + ot, pto: t.pto + pto });
    };
    const entries = await this.prisma.timeEntry.groupBy({
      by: ['employeeId', 'category'],
      where: { workDate: { gte: cycle.startDate, lte: cycle.endDate }, duplicateOfId: null, archivedAt: null },
      _sum: { hours: true },
    });
    // Timesheets have no PTO category: overtime is OT, every other category is regular time.
    for (const e of entries) {
      const h = Number(e._sum.hours ?? 0);
      if (e.category === 'OVERTIME') add(e.employeeId, 0, h, 0);
      else add(e.employeeId, h, 0, 0);
    }
    if (entries.length) return totals;
    const checks = await cycleChecks(this.prisma, cycle.code);
    const people = await this.prisma.employee.findMany({
      where: { archivedAt: null, code: { startsWith: 'PAY-' }, displayName: { in: checks.map((c) => c.employeeName) } },
      select: { id: true, displayName: true },
    });
    const idOf = new Map(people.map((p) => [p.displayName, p.id]));
    for (const c of checks) {
      const id = idOf.get(c.employeeName);
      if (id) add(id, c.regularHours, c.overtimeHours, c.ptoHours);
    }
    return totals;
  }

  /** Payroll names the client's profile marks "no recent paycheck" (supp_profile.status_proxy). */
  private async noRecentPay() {
    const rows = await this.prisma.$queryRaw<Array<{ k: string }>>`
      SELECT payload->>'person_key' k FROM "HandoffRecord"
      WHERE dataset = 'supp_profile' AND payload->>'status_proxy' = 'no recent paycheck'`;
    return rows.map((r) => r.k);
  }

  /** Payroll people still ACTIVE in the app but with no recent paycheck in the client's profile show that instead. */
  private shownStatus(row: { code: string; displayName: string | null; status: EmployeeStatus }, noRecent: Set<string>) {
    return row.status === EmployeeStatus.ACTIVE && row.code.startsWith('PAY-') && noRecent.has(row.displayName ?? '')
      ? NO_RECENT_PAYCHECK
      : row.status;
  }

  /** BBS cards per payroll name: this week (Monday on) and ever. Card names map to payroll names through the person name map. */
  private async bbsThisWeek(names: string[]) {
    const wanted = names.filter(Boolean);
    if (!wanted.length) return new Map<string, { week: number; total: number }>();
    const rows = await this.prisma.$queryRaw<Array<{ name: string; week: number; total: number }>>`
      SELECT m.payload->>'employee_key' AS name,
             COUNT(*) FILTER (WHERE b.payload->>'date' >= ${weekStart(yardToday())})::int AS week,
             COUNT(*)::int AS total
      FROM "HandoffRecord" b
      JOIN "HandoffRecord" m ON m.dataset = 'person_name_map' AND lower(m."recordKey") = lower(b.payload->>'employee_name')
      WHERE b.dataset = 'bbs' AND m.payload->>'employee_key' = ANY(${wanted})
      GROUP BY 1`;
    return new Map(rows.map((r) => [r.name, { week: r.week, total: r.total }]));
  }

  /** The latest expenses of this person and what they all add up to: the rows Operations → Expenses shows for ?person=. */
  async expenses(id: string) {
    const employee = await this.prisma.employee.findFirst({ where: { id, archivedAt: null }, select: { id: true, userId: true } });
    if (!employee) throw new NotFoundException('Employee not found');
    const where: Prisma.ExpenseWhereInput = { archivedAt: null, ...expensesOf(employee) };
    const [rows, agg] = await Promise.all([
      this.prisma.expense.findMany({
        where,
        orderBy: [{ expenseDate: 'desc' }, { id: 'asc' }],
        take: 8,
        select: { id: true, code: true, expenseDate: true, merchant: true, category: true, notes: true, amount: true },
      }),
      this.prisma.expense.aggregate({ where, _count: { _all: true }, _sum: { amount: true } }),
    ]);
    return {
      data: rows.map(({ notes, ...r }) => ({ ...r, category: r.category.trim() || (isClientRecord('EXPENSE', r) ? notes : null), expenseDate: r.expenseDate.toISOString().slice(0, 10), amount: Number(r.amount) })),
      total: agg._count._all,
      totalAmount: Number(agg._sum.amount ?? 0),
    };
  }

  /**
   * Pay checks from the client's payroll export (handoff `payroll_check`), newest first, matched by payroll name.
   * Gross is a pay amount, read from the encrypted copy: null when it is not on file or cannot be read. Callers must
   * be admins.
   */
  async payChecks(id: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { id },
      select: { code: true, displayName: true },
    });
    if (!employee) throw new NotFoundException('Employee not found');
    if (!employee.code.startsWith('PAY-') || !employee.displayName)
      return { data: [] };
    const rows = await this.prisma.handoffRecord.findMany({
      where: {
        dataset: 'payroll_check',
        payload: { path: ['employee_name'], equals: employee.displayName },
      },
      select: { id: true, recordKey: true, payload: true },
    });
    const pay = await payAmounts(this.prisma, 'payroll_check', rows.map((r) => r.recordKey));
    const hours = (v: unknown) => Number(v) || 0;
    const data = rows
      .map(({ id: rowId, recordKey, payload }) => {
        const p = payload as Record<string, string | number | null>;
        const gross = pay?.get(recordKey)?.gross_pay ?? p.gross_pay;
        return {
          id: rowId,
          checkDate: String(p.check_date ?? ''),
          regularHours: hours(p.regular_hours) + hours(p.unclassified_hours),
          overtimeHours: hours(p.overtime_hours),
          ptoHours: hours(p.pto_hours),
          gross: gross != null ? hours(gross) : null,
        };
      })
      .sort((a, b) => b.checkDate.localeCompare(a.checkDate));
    return { data };
  }

  /**
   * The employee page's header and Overview, and the edit form. Each tab is its own read (EmployeeRecordService), and
   * the restricted fields (pay, SSN, birth date, address, phones, card) are never here: only GET :id/restricted has them.
   * Everyone gets who the person is; `manager` adds the office notes and the edit form's fields.
   */
  async getOne(id: string, viewer: Viewer = { manager: true, admin: false }) {
    const person = { id: true, code: true, firstName: true, lastName: true, displayName: true } as const;
    const row = await this.prisma.employee.findUnique({
      where: { id },
      include: {
        supervisor: { select: person },
        reports: { where: { archivedAt: null, terminatedAt: null }, select: person, orderBy: [{ lastName: 'asc' }, { id: 'asc' }] },
        user: { select: { email: true, passwordHash: true, status: true } },
      },
    });
    if (!row) throw new NotFoundException('Employee not found');
    const { manager, admin } = viewer;
    const today = new Date(`${yardTodayYmd()}T00:00:00.000Z`);
    const [otherNames, usual, noRecent, profile, company, off, jobs, tickets, time, forms, training, timeOff, history, equipment] = await Promise.all([
      this.otherSpellings(row.displayName, [`${row.firstName} ${row.lastName}`, row.displayName ?? '']),
      row.supervisor ? new Map<string, string>() : this.usualSupervisors([row.displayName ?? '']),
      this.noRecentPay(),
      this.payrollProfile(row.displayName),
      this.traineeCompany(row),
      this.prisma.timeOffRequest.findFirst({
        where: { employeeId: id, archivedAt: null, status: 'APPROVED', startDate: { lte: today }, endDate: { gte: today } },
        orderBy: { endDate: 'desc' },
        select: { endDate: true },
      }),
      this.prisma.workOrder.count({ where: jobsOf(id) }),
      this.prisma.salesTicket.count({ where: ticketsOf(id) }),
      manager ? this.prisma.timeEntry.count({ where: timeOf(id) }) : 0,
      this.records.formCount(id, row.displayName, manager),
      Promise.all([
        this.prisma.trainingRecord.count({ where: { employeeId: id } }),
        this.prisma.trainingCertificate.count({ where: { employeeId: id, fileUrl: { not: null } } }),
      ]).then(([records, certificates]) => records + certificates),
      this.prisma.timeOffRequest.count({ where: { employeeId: id, archivedAt: null } }),
      admin ? this.prisma.recordEvent.count({ where: { recordType: { in: ['EMPLOYEE_ACCESS', 'EMPLOYEE'] }, recordId: id } }) : 0,
      this.records.equipmentCount(row),
    ]);
    const link = (p: { id: string; code: string; firstName: string; lastName: string; displayName: string | null }) => ({
      id: p.id,
      code: p.code,
      name: this.displayName(p.firstName, p.lastName, p.displayName),
    });
    const usualName = usual.get(row.displayName ?? '');
    const login = row.user;
    // Changes noted on the employee itself (created, note added, offboarding): their ids hold the time, "audit-<ms>".
    const recorded = asArray<JsonObj>(row.auditHistory).map((a) => ({
      id: String(a.id),
      at: new Date(Number(String(a.id).split('-')[1]) || row.updatedAt).toISOString(),
      label: String(a.label),
    }));
    return {
      data: {
        id: row.id,
        code: row.code,
        firstName: row.firstName,
        lastName: row.lastName,
        name: this.displayName(row.firstName, row.lastName, row.displayName),
        // As stored: the payroll name is the join key to pay checks, so it is never upper-cased or rewritten.
        displayName: row.displayName,
        otherNames,
        /** Loaded from the client's files, not added in the app. */
        imported: /^(PAY|TRN|EXT)-/.test(row.code),
        status: this.shownStatus(row, new Set(noRecent)),
        archivedAt: row.archivedAt?.toISOString() ?? null,
        roleTitle: row.roleTitle.toUpperCase(),
        jobTitle: row.jobTitle,
        email: row.email,
        crew: row.crew,
        hireDate: ymd(row.hireDate),
        lastDay: ymd(row.lastDay),
        terminatedAt: row.terminatedAt?.toISOString() ?? null,
        offboardingStartedAt: row.offboardingStartedAt?.toISOString() ?? null,
        offUntil: ymd(off?.endDate),
        // Not linkable to an employee record: the name the payroll file gives, without an id.
        supervisor: row.supervisor ? link(row.supervisor) : usualName ? { id: '', code: '', name: usualName } : null,
        reports: row.reports.map(link),
        assignedTruck: row.assignedTruck?.toUpperCase() ?? null,
        truck: truckOf(row.assignedTruck),
        payrollProfile: profile,
        company,
        /** How many rows each tab holds for this viewer. */
        counts: {
          jobs,
          tickets,
          time,
          forms,
          training: training + asArray(row.trainingCerts).length,
          timeOff,
          equipment,
          history: admin ? history + recorded.length : 0,
        },
        ...(manager
          ? {
              notes: asArray<JsonObj>(row.notes),
              // The same checks as resetPassword().
              canEmailResetLink: Boolean(login?.passwordHash && login.email && canResetPassword(login.status)),
              employmentType: (row.employmentType || 'FULL-TIME').toUpperCase(),
              payType: (row.payType || 'HOURLY').toUpperCase(),
              emergencyContactName: row.emergencyContactName,
              overtimeEligible: row.overtimeEligible,
              adpEmployeeId: row.adpEmployeeId,
              defaultTimeCategory: row.defaultTimeCategory ?? 'REGULAR',
              mobileAppAccess: row.mobileAppAccess,
              sseEnabled: row.sseEnabled,
              sseMentorId: row.sseMentorId,
              ssePeriodDays: row.ssePeriodDays ?? 90,
              sseEvaluationSchedule: row.sseEvaluationSchedule ?? 'WEEKLY',
              companyCreditCard: row.companyCreditCard,
              assignedEquipment: asArray<string>(row.assignedEquipment),
              ppeIssued: asArray<string>(row.ppeIssued),
              certificationHeld: row.certificationHeld,
              certReminderLeadDays: row.certReminderLeadDays ?? 30,
              certIssuingBody: row.certIssuingBody,
              certIssueDate: ymd(row.certIssueDate),
              certExpiryDate: ymd(row.certExpiryDate),
            }
          : {}),
        // When a pay rate was changed and by whom, never the amounts.
        ...(admin ? { payHistory: asArray<JsonObj>(row.payHistory), recorded } : {}),
      },
    };
  }

  /** The companies an outside trainee came from: the loader keeps them on the training records it made. */
  private async traineeCompany(row: { id: string; code: string }) {
    if (!row.code.startsWith('EXT-')) return null;
    const latest = await this.prisma.trainingRecord.findFirst({
      where: { employeeId: row.id, topicCode: { startsWith: 'HO-' }, notes: { not: null } },
      orderBy: [{ completedAt: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }],
      select: { notes: true },
    });
    return latest?.notes?.trim() || null;
  }

  /** What the client's payroll profile says about the person (supp_profile); null when they are not in it. */
  private async payrollProfile(name: string | null) {
    if (!name) return null;
    const [row] = await this.prisma.$queryRaw<Array<{ p: Record<string, unknown> }>>`
      SELECT payload p FROM "HandoffRecord" WHERE dataset = 'supp_profile' AND payload->>'person_key' = ${name} LIMIT 1`;
    if (!row) return null;
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    return {
      department: str(row.p.department_latest),
      firstPaycheck: str(row.p.first_paycheck),
      lastPaycheck: str(row.p.last_paycheck),
      statusNote: str(row.p.status_proxy),
      periodNote: str(row.p.employment_period_note),
    };
  }

  /** The supervisor the client's profile names most often (supp_profile.usual_supervisor), by payroll name. */
  private async usualSupervisors(names: string[]) {
    const keys = names.filter(Boolean);
    if (!keys.length) return new Map<string, string>();
    // Never the person themself: their own name, or a spelling the person name map gives for them.
    const rows = await this.prisma.$queryRaw<Array<{ k: string; s: string }>>`
      SELECT h.payload->>'person_key' k, h.payload->>'usual_supervisor' s FROM "HandoffRecord" h
      WHERE h.dataset = 'supp_profile' AND h.payload->>'person_key' = ANY(${keys}) AND COALESCE(h.payload->>'usual_supervisor', '') <> ''
        AND lower(trim(h.payload->>'usual_supervisor')) <> lower(trim(h.payload->>'person_key'))
        AND NOT EXISTS (
          SELECT 1 FROM "HandoffRecord" m
          WHERE m.dataset IN ('person_name_map', 'payroll_name_alias') AND lower(m."recordKey") = lower(trim(h.payload->>'usual_supervisor'))
            AND COALESCE(m.payload->>'employee_key', m.payload->>'adp_name') = h.payload->>'person_key')`;
    return new Map(rows.map((r) => [r.k, r.s.trim().toUpperCase()]));
  }

  async create(dto: CreateEmployeeDto, actor: AuthUser) {
    // Restricted inputs go only to the encrypted edits row; check the actor may write them before anything is saved.
    const restricted = profileEdits(dto);
    const hasRestricted = Object.values(restricted).some(Boolean);
    if (hasRestricted) await this.restricted.assertCanEdit(actor);
    const code = await nextCode(this.prisma, 'employee');
    const certName = dto.certificationHeld?.trim() || null;
    const equipmentTags = (dto.assignedEquipment ?? []).filter(Boolean);
    const ppeTags = (dto.ppeIssued ?? []).filter(Boolean);
    const trainingCerts = certName
      ? [
          {
            id: `cert-${Date.now()}`,
            name: certName,
            expiresAt: dto.certExpiryDate ?? null,
            status: 'PENDING',
          },
        ]
      : [];
    const equipmentRows = [
      ...(dto.assignedTruck
        ? [
            {
              id: 'eq-truck',
              label: 'Assigned Truck',
              value: dto.assignedTruck.trim(),
              action: 'VIEW TRUCK',
              href: '/fleet/assets',
            },
          ]
        : []),
      ...equipmentTags.map((label, i) => ({
        id: `eq-${i}`,
        label: 'Assigned equipment',
        value: label,
        badge: 'ASSIGNED',
        badgeTone: 'muted',
      })),
      ...ppeTags.map((label, i) => ({
        id: `ppe-${i}`,
        label: 'PPE Issued',
        value: label,
        badge: 'ISSUED',
        badgeTone: 'muted',
      })),
    ];

    const created = await this.prisma.employee.create({
      data: {
        code,
        firstName: dto.firstName.trim(),
        lastName: dto.lastName.trim(),
        displayName: dto.displayName?.trim() || null,
        roleTitle: dto.roleTitle.trim(),
        jobTitle: dto.jobTitle?.trim() || dto.roleTitle.trim(),
        status: dto.status ?? EmployeeStatus.ACTIVE,
        supervisorId: dto.supervisorId || null,
        assignedTruck: dto.assignedTruck?.trim() || null,
        crew: dto.crew?.trim() || null,
        email: dto.email?.trim() || null,
        emergencyContactName: dto.emergencyContactName?.trim() || null,
        hireDate: dto.hireDate
          ? new Date(`${dto.hireDate}T12:00:00.000Z`)
          : null,
        employmentType: dto.employmentType?.trim() || 'FULL-TIME',
        payType: dto.payType?.trim() || 'HOURLY',
        overtimeEligible: dto.overtimeEligible ?? true,
        adpEmployeeId: dto.adpEmployeeId?.trim() || null,
        defaultTimeCategory: dto.defaultTimeCategory?.trim() || 'REGULAR',
        certificationHeld: certName,
        certIssueDate: dto.certIssueDate
          ? new Date(`${dto.certIssueDate}T12:00:00.000Z`)
          : null,
        certExpiryDate: dto.certExpiryDate
          ? new Date(`${dto.certExpiryDate}T12:00:00.000Z`)
          : null,
        certIssuingBody: dto.certIssuingBody?.trim() || null,
        certReminderLeadDays: dto.certReminderLeadDays ?? 30,
        certExpiringLabel: certName ? 'NONE' : 'N/A',
        certExpiringTone: certName ? 'none' : 'na',
        bbsThisWeek: 'N/A',
        assignedEquipment: equipmentTags,
        ppeIssued: ppeTags,
        companyCreditCard: dto.companyCreditCard ?? false,
        roleTemplate: dto.roleTemplate?.trim() || null,
        moduleOverrides: dto.moduleOverrides?.trim() || null,
        mobileAppAccess: dto.mobileAppAccess ?? true,
        sendInvite: dto.sendInvite ?? true,
        sseEnabled: dto.sseEnabled ?? false,
        sseMentorId: dto.sseMentorId?.trim() || null,
        ssePeriodDays: dto.ssePeriodDays ?? 90,
        sseEvaluationSchedule: dto.sseEvaluationSchedule?.trim() || 'WEEKLY',
        trainingCerts: trainingCerts,
        equipment: equipmentRows,
        auditHistory: [
          {
            id: `audit-${Date.now()}`,
            when: 'Just now',
            label: 'Employee created',
          },
        ],
      },
      select: this.listSelect(),
    });
    if (hasRestricted) await this.restricted.update(created.id, actor, restricted);
    return { data: this.mapListRow(created) };
  }

  async update(id: string, dto: UpdateEmployeeDto, actor: AuthUser) {
    const existing = await this.prisma.employee.findFirst({
      where: { id, archivedAt: null },
    });
    if (!existing) throw new NotFoundException('Employee not found');
    // The payroll name joins the person to their pay checks, time off, SSE, BBS and restricted rows (exact match).
    if (
      dto.displayName !== undefined &&
      !existing.code.startsWith('EMP-') &&
      (dto.displayName?.trim() || null) !== existing.displayName
    )
      throw new BadRequestException(
        'The payroll name links this person to their pay checks and cannot be changed here',
      );
    // The one field every person has; many of the client's rows have no last name, role or email.
    if (dto.firstName !== undefined && !dto.firstName?.trim()) throw new BadRequestException('Enter a first name');
    if (dto.supervisorId && dto.supervisorId === id)
      throw new BadRequestException('An employee cannot be their own supervisor');
    // Only when it changes: the form always sends it, and an old loop must not block every other edit.
    if (dto.supervisorId && dto.supervisorId !== existing.supervisorId)
      await this.refuseSupervisorLoop([id], dto.supervisorId);

    // Restricted inputs go only to the encrypted edits row (admins; the interceptor drops them for anyone else).
    const restricted = profileEdits(dto);
    const hasRestricted = Object.keys(restricted).length > 0;
    if (hasRestricted) {
      await this.restricted.assertCanEdit(actor);
      cleanEdits(restricted); // validate before anything is saved
    }

    // The change log keeps when and by whom, never the amounts (pay rates are restricted data).
    let payHistory = asArray<JsonObj>(existing.payHistory);
    if (restricted.pay_rate) {
      payHistory = [
        {
          id: `pay-${Date.now()}`,
          date: dto.payRateEffectiveDate || yardTodayYmd(),
          by: 'Admin',
          label: 'Pay rate changed',
        },
        ...payHistory,
      ];
    }

    // Why and from when a status changed has no column of its own; the history keeps it.
    const statusNote = [
      dto.status && dto.status !== existing.status ? `Status changed to ${dto.status.replaceAll('_', ' ').toLowerCase()}` : '',
      dto.statusChangeReason?.trim() ? `reason: ${dto.statusChangeReason.trim().toLowerCase()}` : '',
      dto.statusEffectiveDate ? `effective ${dto.statusEffectiveDate}` : '',
    ].filter(Boolean);
    // Back to work after employment ended: the old end date and checklist no longer apply.
    const rehired = dto.status === EmployeeStatus.ACTIVE && existing.terminatedAt !== null && existing.terminatedAt !== undefined;

    const equipmentTags = dto.assignedEquipment;
    const ppeTags = dto.ppeIssued;

    await this.prisma.employee.update({
      where: { id },
      data: {
        ...(dto.firstName !== undefined
          ? { firstName: dto.firstName.trim() }
          : {}),
        ...(dto.lastName !== undefined
          ? { lastName: dto.lastName?.trim() ?? '' }
          : {}),
        ...(dto.displayName !== undefined
          ? { displayName: dto.displayName?.trim() || null }
          : {}),
        ...(dto.roleTitle !== undefined
          ? { roleTitle: dto.roleTitle?.trim() ?? '' }
          : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.supervisorId !== undefined
          ? { supervisorId: dto.supervisorId }
          : {}),
        ...(dto.assignedTruck !== undefined
          ? { assignedTruck: dto.assignedTruck?.trim() || null }
          : {}),
        ...(dto.crew !== undefined ? { crew: dto.crew?.trim() || null } : {}),
        ...(dto.email !== undefined
          ? { email: dto.email?.trim() || null }
          : {}),
        ...(dto.hireDate !== undefined
          ? {
              hireDate: dto.hireDate
                ? new Date(`${dto.hireDate}T12:00:00.000Z`)
                : null,
            }
          : {}),
        ...(dto.employmentType !== undefined
          ? { employmentType: dto.employmentType?.trim() || null }
          : {}),
        ...(dto.payType !== undefined
          ? { payType: dto.payType?.trim() || null }
          : {}),
        ...(dto.onLeave !== undefined ? { onLeave: dto.onLeave } : {}),
        ...(dto.bbsThisWeek !== undefined
          ? { bbsThisWeek: dto.bbsThisWeek }
          : {}),
        ...(dto.missingBbs !== undefined
          ? { missingBbs: dto.missingBbs }
          : {}),
        ...(dto.maxClockInRadiusEnabled !== undefined
          ? { maxClockInRadiusEnabled: dto.maxClockInRadiusEnabled }
          : {}),
        ...(dto.maxClockInRadius !== undefined
          ? { maxClockInRadius: dto.maxClockInRadius }
          : {}),
        ...(dto.minBillableBlock !== undefined
          ? { minBillableBlock: dto.minBillableBlock }
          : {}),
        ...(dto.autoFlagNoShow !== undefined
          ? { autoFlagNoShow: dto.autoFlagNoShow }
          : {}),
        ...(dto.emergencyContactName !== undefined
          ? {
              emergencyContactName: dto.emergencyContactName?.trim() || null,
            }
          : {}),
        ...(dto.jobTitle !== undefined
          ? { jobTitle: dto.jobTitle?.trim() || null }
          : {}),
        ...(dto.overtimeEligible !== undefined
          ? { overtimeEligible: dto.overtimeEligible }
          : {}),
        ...(dto.adpEmployeeId !== undefined
          ? { adpEmployeeId: dto.adpEmployeeId?.trim() || null }
          : {}),
        ...(dto.defaultTimeCategory !== undefined
          ? { defaultTimeCategory: dto.defaultTimeCategory?.trim() || null }
          : {}),
        ...(dto.certificationHeld !== undefined
          ? { certificationHeld: dto.certificationHeld?.trim() || null }
          : {}),
        ...(dto.certIssueDate !== undefined
          ? {
              certIssueDate: dto.certIssueDate
                ? new Date(`${dto.certIssueDate}T12:00:00.000Z`)
                : null,
            }
          : {}),
        ...(dto.certExpiryDate !== undefined
          ? {
              certExpiryDate: dto.certExpiryDate
                ? new Date(`${dto.certExpiryDate}T12:00:00.000Z`)
                : null,
            }
          : {}),
        ...(dto.certIssuingBody !== undefined
          ? { certIssuingBody: dto.certIssuingBody?.trim() || null }
          : {}),
        ...(dto.certReminderLeadDays !== undefined
          ? { certReminderLeadDays: dto.certReminderLeadDays }
          : {}),
        ...(equipmentTags !== undefined
          ? {
              assignedEquipment:
                equipmentTags,
            }
          : {}),
        ...(ppeTags !== undefined
          ? { ppeIssued: ppeTags }
          : {}),
        ...(dto.companyCreditCard !== undefined
          ? { companyCreditCard: dto.companyCreditCard }
          : {}),
        ...(dto.roleTemplate !== undefined
          ? { roleTemplate: dto.roleTemplate?.trim() || null }
          : {}),
        ...(dto.moduleOverrides !== undefined
          ? { moduleOverrides: dto.moduleOverrides?.trim() || null }
          : {}),
        ...(dto.mobileAppAccess !== undefined
          ? { mobileAppAccess: dto.mobileAppAccess }
          : {}),
        ...(dto.sendInvite !== undefined
          ? { sendInvite: dto.sendInvite }
          : {}),
        ...(dto.sseEnabled !== undefined
          ? { sseEnabled: dto.sseEnabled }
          : {}),
        ...(dto.sseMentorId !== undefined
          ? { sseMentorId: dto.sseMentorId?.trim() || null }
          : {}),
        ...(dto.ssePeriodDays !== undefined
          ? { ssePeriodDays: dto.ssePeriodDays }
          : {}),
        ...(dto.sseEvaluationSchedule !== undefined
          ? {
              sseEvaluationSchedule:
                dto.sseEvaluationSchedule?.trim() || null,
            }
          : {}),
        ...(restricted.pay_rate ? { payHistory: payHistory as unknown as Prisma.InputJsonValue } : {}),
        ...(rehired ? { terminatedAt: null, lastDay: null, offboardingStartedAt: null, offboardingTasks: [] } : {}),
        ...(statusNote.length
          ? {
              auditHistory: [
                { id: `audit-${Date.now()}`, label: statusNote.join(', ').replace(/^./, (c) => c.toUpperCase()) },
                ...asArray<JsonObj>(existing.auditHistory),
              ] as Prisma.InputJsonValue,
            }
          : {}),
      },
    });
    if (hasRestricted) await this.restricted.update(id, actor, restricted);
    return this.getOne(id, { manager: true, admin: actor.role === 'ADMIN' });
  }

  /** Nobody may end up above their own supervisor: two people reporting to each other have no one over them. */
  private async refuseSupervisorLoop(ids: string[], supervisorId: string) {
    const seen = new Set<string>();
    let next: string | null = supervisorId;
    while (next && !seen.has(next)) {
      seen.add(next);
      const above: { supervisorId: string | null; displayName: string | null; firstName: string; lastName: string } | null =
        await this.prisma.employee.findUnique({
          where: { id: next },
          select: { supervisorId: true, displayName: true, firstName: true, lastName: true },
        });
      if (!above) {
        if (next === supervisorId) throw new BadRequestException('This supervisor does not exist');
        return;
      }
      if (next !== supervisorId && ids.includes(next)) {
        const name = above.displayName ?? `${above.firstName} ${above.lastName}`.trim();
        throw new BadRequestException(
          `${name} is above this supervisor already, so they would end up reporting to each other. Change the supervisor's own supervisor first.`,
        );
      }
      next = above.supervisorId;
    }
  }

  async bulkAssign(dto: BulkAssignDto) {
    if (!dto.ids?.length) throw new BadRequestException('No employees selected');

    if (!dto.supervisorId && !dto.crew && !dto.trainingLabel) {
      throw new BadRequestException('Nothing to assign');
    }
    // Before anything is saved, so a refusal leaves nobody half assigned.
    if (dto.supervisorId) await this.refuseSupervisorLoop(dto.ids, dto.supervisorId);

    let updated = 0;
    for (const id of dto.ids) {
      const result = await this.prisma.employee.updateMany({
        where: { id, archivedAt: null },
        data: {
          ...(dto.crew ? { crew: dto.crew.trim() } : {}),
          // Nobody is their own supervisor: the supervisor stays as is when they are in the selection.
          ...(dto.supervisorId && dto.supervisorId !== id ? { supervisorId: dto.supervisorId } : {}),
          ...(dto.trainingLabel
            ? {
                certificationHeld: dto.trainingLabel.trim(),
                missingBbs: false,
                bbsThisWeek: 'PENDING',
              }
            : {}),
        },
      });
      updated += result.count;
    }
    return { data: { updated } };
  }

  async addNote(id: string, dto: AddNoteDto) {
    const row = await this.prisma.employee.findFirst({
      where: { id, archivedAt: null },
    });
    if (!row) throw new NotFoundException('Employee not found');
    const notes = asArray<JsonObj>(row.notes);
    const note = {
      id: `note-${Date.now()}`,
      text: dto.text.trim(),
      createdAt: new Date().toISOString(),
    };
    notes.unshift(note);
    const audit = asArray<JsonObj>(row.auditHistory);
    audit.unshift({
      id: `audit-${Date.now()}`,
      when: 'Just now',
      label: 'Note added',
    });
    await this.prisma.employee.update({
      where: { id },
      data: {
        notes: notes as Prisma.InputJsonValue,
        auditHistory: audit as Prisma.InputJsonValue,
      },
    });
    return this.getOne(id);
  }

  async addTraining(id: string, dto: AddTrainingDto) {
    const row = await this.prisma.employee.findFirst({
      where: { id, archivedAt: null },
    });
    if (!row) throw new NotFoundException('Employee not found');
    const certs = asArray<JsonObj>(row.trainingCerts);
    certs.unshift({
      id: `cert-${Date.now()}`,
      name: dto.name.trim(),
      expiresAt: dto.expiresAt ?? null,
      // Not verified until someone reviews it.
      status: (dto.status || 'PENDING').toUpperCase(),
    });
    await this.prisma.employee.update({
      where: { id },
      data: {
        trainingCerts: certs as Prisma.InputJsonValue,
        certificationHeld: dto.name.trim(),
        missingBbs: false,
        bbsThisWeek: 'PENDING',
      },
    });
    return this.getOne(id);
  }

  async resetPassword(id: string) {
    const row = await this.prisma.employee.findFirst({
      where: { id, archivedAt: null },
      include: { user: { select: { email: true, passwordHash: true, status: true } } },
    });
    if (!row) throw new NotFoundException('Employee not found');
    if (!row.user?.passwordHash || !canResetPassword(row.user.status)) {
      throw new BadRequestException(
        'Employee has no working login that can reset a password. An admin can give one under Access.',
      );
    }
    const email = row.user.email;
    if (!email) {
      throw new BadRequestException(
        'This login has no email to send a link to. An admin can give a new temporary password under Access.',
      );
    }
    const result = await this.auth.emailResetLink(email);
    if (result && !result.sent) throw emailNotSent(result.reason);
    return {
      data: {
        message: `Password reset link sent to ${email}`,
        email,
      },
    };
  }

  private async offboardingPayload(row: {
    id: string;
    firstName: string;
    lastName: string;
    displayName: string | null;
    roleTitle: string;
    lastDay: Date | null;
    offboardingStartedAt: Date | null;
    offboardingTasks: Prisma.JsonValue;
    code: string;
    userId: string | null;
    missingBbs: boolean;
    assignedTruck: string | null;
  }) {
    const lastDay =
      row.lastDay ??
      new Date(`${addDays(yardTodayYmd(), 14)}T12:00:00.000Z`);
    let tasks = asArray<OffboardingTask>(row.offboardingTasks);
    if (!tasks.length) tasks = defaultOffboardingTasks(lastDay);
    const complete = tasks.filter((t) => t.status === 'COMPLETE').length;
    const categories = [
      'FLEET',
      'OPERATIONS',
      'HR',
      'EXPENSES',
      'BONUS',
      'ACCESS',
    ].map((category) => {
      const items = tasks.filter((t) => t.category === category);
      return {
        category,
        complete: items.filter((t) => t.status === 'COMPLETE').length,
        total: items.length,
        tasks: items,
      };
    });
    return {
      employeeId: row.id,
      name: this.displayName(row.firstName, row.lastName, row.displayName),
      roleTitle: row.roleTitle.toUpperCase(),
      lastDay: lastDay.toISOString().slice(0, 10),
      startedAt: row.offboardingStartedAt?.toISOString() ?? null,
      progress: { complete, total: tasks.length },
      categories,
      tasks,
      outstandingItems: await this.outstandingFor(row),
    };
  }

  async startOffboarding(id: string, dto: StartOffboardingDto) {
    const row = await this.prisma.employee.findFirst({
      where: { id, archivedAt: null },
    });
    if (!row) throw new NotFoundException('Employee not found');
    // Started before: the same checklist, with what is already ticked off.
    if (row.offboardingStartedAt && asArray(row.offboardingTasks).length) {
      return dto.lastDay ? this.updateOffboarding(id, { lastDay: dto.lastDay }) : { data: await this.offboardingPayload(row) };
    }

    const lastDay = dto.lastDay
      ? new Date(`${dto.lastDay}T12:00:00.000Z`)
      : new Date(`${addDays(yardTodayYmd(), 14)}T12:00:00.000Z`);

    const tasks = defaultOffboardingTasks(lastDay);
    const audit = asArray<JsonObj>(row.auditHistory);
    audit.unshift({
      id: `audit-${Date.now()}`,
      when: 'Just now',
      label: 'Offboarding started',
    });

    const updated = await this.prisma.employee.update({
      where: { id },
      data: {
        lastDay,
        offboardingStartedAt: new Date(),
        status: EmployeeStatus.NEED_REVIEW,
        onLeave: true,
        offboardingTasks: tasks,
        auditHistory: audit as Prisma.InputJsonValue,
      },
    });

    return { data: await this.offboardingPayload(updated) };
  }

  async getOffboarding(id: string) {
    const row = await this.prisma.employee.findFirst({
      where: { id, archivedAt: null },
    });
    if (!row) throw new NotFoundException('Employee not found');
    if (!row.offboardingStartedAt && !asArray(row.offboardingTasks).length) {
      throw new BadRequestException('Offboarding has not been started');
    }
    return { data: await this.offboardingPayload(row) };
  }

  async updateOffboarding(id: string, dto: UpdateOffboardingDto) {
    const row = await this.prisma.employee.findFirst({
      where: { id, archivedAt: null },
    });
    if (!row) throw new NotFoundException('Employee not found');

    let tasks = asArray<OffboardingTask>(row.offboardingTasks);
    if (!tasks.length) {
      tasks = defaultOffboardingTasks(
        row.lastDay ?? new Date(Date.now() + 14 * 86400000),
      );
    }

    if (dto.tasks?.length) {
      const map = new Map(dto.tasks.map((t) => [t.id, t.status]));
      tasks = tasks.map((t) => {
        const next = map.get(t.id);
        if (!next) return t;
        const status = next.toUpperCase();
        if (
          status !== 'PENDING' &&
          status !== 'COMPLETE' &&
          status !== 'BLOCKED'
        ) {
          return t;
        }
        return { ...t, status };
      });
    }

    const lastDay = dto.lastDay
      ? new Date(`${dto.lastDay}T12:00:00.000Z`)
      : row.lastDay;
    if (dto.lastDay && lastDay && lastDay.getTime() !== row.lastDay?.getTime()) {
      // The due dates count from the last day.
      const due = new Map(defaultOffboardingTasks(lastDay).map((t) => [t.id, t.dueDate]));
      tasks = tasks.map((t) => ({ ...t, dueDate: due.get(t.id) ?? t.dueDate }));
    }

    const updated = await this.prisma.employee.update({
      where: { id },
      data: {
        lastDay,
        offboardingTasks: tasks,
      },
    });

    return { data: await this.offboardingPayload(updated) };
  }

  async terminationPreview(id: string) {
    const row = await this.prisma.employee.findFirst({
      where: { id, archivedAt: null },
    });
    if (!row) throw new NotFoundException('Employee not found');
    const payload = await this.offboardingPayload(row);
    const total = payload.outstandingItems.reduce(
      (sum, item) => sum + (item.amount ?? 0),
      0,
    );
    return {
      data: {
        ...payload,
        totalLiability: Number(total.toFixed(2)),
        warnings: [
          'Access will be revoked immediately.',
          'Records will be retained per retention policy.',
          'Outstanding items will be listed below.',
        ],
      },
    };
  }

  async terminate(id: string, actor: AuthUser) {
    const row = await this.prisma.employee.findFirst({
      where: { id, archivedAt: null },
    });
    if (!row) throw new NotFoundException('Employee not found');
    if (row.terminatedAt && row.status === EmployeeStatus.OFFLINE) throw new BadRequestException('This person’s employment has already ended');

    const audit = asArray<JsonObj>(row.auditHistory);
    audit.unshift({
      id: `audit-${Date.now()}`,
      when: 'Just now',
      label: 'Employment terminated',
    });

    // The login goes in the same step: nobody who left can still sign in.
    await this.access.endEmployment(id, actor, (tx) =>
      tx.employee.update({
        where: { id },
        data: {
          status: EmployeeStatus.OFFLINE,
          onLeave: false,
          terminatedAt: new Date(),
          assignedTruck: null,
          auditHistory: audit as Prisma.InputJsonValue,
        },
      }),
    );
    return this.getOne(id);
  }

  async filterOptions() {
    // Same rows the list shows: EXT- trainees are never listed, so their values would match nothing.
    const listed = { archivedAt: null, NOT: { code: { startsWith: 'EXT-' } } };
    const [roles, crews, trucks, certs, supervisors] = await Promise.all([
      this.prisma.employee.findMany({
        where: listed,
        distinct: ['roleTitle'],
        select: { roleTitle: true },
        orderBy: { roleTitle: 'asc' },
      }),
      this.prisma.employee.findMany({
        where: { ...listed, crew: { not: null } },
        distinct: ['crew'],
        select: { crew: true },
        orderBy: { crew: 'asc' },
      }),
      this.prisma.employee.findMany({
        where: { ...listed, assignedTruck: { not: null } },
        distinct: ['assignedTruck'],
        select: { assignedTruck: true },
        orderBy: { assignedTruck: 'asc' },
      }),
      this.prisma.employee.findMany({
        where: { ...listed, certificationHeld: { not: null } },
        distinct: ['certificationHeld'],
        select: { certificationHeld: true },
        orderBy: { certificationHeld: 'asc' },
      }),
      this.prisma.employee.findMany({
        where: {
          ...listed,
          OR: [
            { roleTitle: { contains: 'Supervisor', mode: 'insensitive' } },
            { reports: { some: {} } },
          ],
        },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          code: true,
          displayName: true,
        },
      }),
    ]);

    return {
      data: {
        statuses: [
          { value: 'ANY', label: 'Any' },
          { value: 'ACTIVE', label: 'Active' },
          { value: 'NEED_REVIEW', label: 'Need Review' },
          { value: 'OFFLINE', label: 'Offline' },
          { value: NO_RECENT_PAYCHECK, label: 'No Recent Paycheck' },
        ],
        roles: [
          { value: 'ANY', label: 'Any' },
          ...roles.filter((r) => r.roleTitle.trim()).map((r) => ({
            value: r.roleTitle,
            label: r.roleTitle.toUpperCase(),
          })),
        ],
        crews: [
          { value: 'ANY', label: 'Any' },
          ...crews
            .filter((c) => c.crew)
            .map((c) => ({ value: c.crew!, label: c.crew!.toUpperCase() })),
        ],
        trucks: [
          { value: 'ANY', label: 'Any' },
          ...trucks
            .filter((t) => t.assignedTruck)
            .map((t) => ({
              value: t.assignedTruck!,
              label: t.assignedTruck!.toUpperCase(),
            })),
        ],
        certifications: [
          { value: 'ANY', label: 'Any' },
          ...certs
            .filter((c) => c.certificationHeld)
            .map((c) => ({
              value: c.certificationHeld!,
              label: c.certificationHeld!.toUpperCase(),
            })),
        ],
        supervisors: [
          { value: '', label: 'Any' },
          ...supervisors.map((s) => ({
            value: s.id,
            label: this.displayName(s.firstName, s.lastName, s.displayName),
          })),
        ],
        wizard: {
          roles: [
            'TECHNICIAN',
            'TECH II · LEAD',
            'SUPERVISOR',
            'FIELD TECHNICIAN',
          ],
          employmentTypes: ['FULL-TIME', 'PART-TIME', 'CONTRACT'],
          payTypes: ['HOURLY', 'SALARY'],
          timeCategories: ['REGULAR', 'TRAVEL', 'TRAINING'],
          roleTemplates: [
            'FIELD TECHNICIAN',
            'SUPERVISOR',
            'DISPATCHER',
            'ADMIN',
          ],
          certificationTypes: [
            'H2S AWARENESS',
            'FIRST AID / CPR',
            'FIT TEST',
            'CONFINED SPACE',
            'FALL PROTECTION',
          ],
          reminderLeadDays: [
            { value: '14', label: '14 DAYS BEFORE EXPIRY' },
            { value: '30', label: '30 DAYS BEFORE EXPIRY' },
            { value: '60', label: '60 DAYS BEFORE EXPIRY' },
          ],
          equipmentOptions: [
            'H2S MONITOR',
            'FALL HARNESS',
            'GAS DETECTOR',
            'RADIO',
          ],
          ppeOptions: ['HARD HAT', 'FR COVERALLS', 'STEEL TOES', 'GLOVES'],
          trucks: trucks
            .map((t) => t.assignedTruck)
            .filter((v): v is string => Boolean(v))
            .map((v) => v.toUpperCase()),
          crews: crews
            .map((c) => c.crew)
            .filter((v): v is string => Boolean(v))
            .map((v) => v.toUpperCase()),
          ssePeriods: [
            { value: '30', label: '30 DAYS' },
            { value: '60', label: '60 DAYS' },
            { value: '90', label: '90 DAYS' },
          ],
          sseSchedules: ['WEEKLY', 'BIWEEKLY', 'MONTHLY'],
        },
      },
    };
  }
}

/** Same person whatever the word order or punctuation: "AGUILAR, AARON" and "aaron aguilar". */
export function nameKey(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean).sort().join(' ');
}
