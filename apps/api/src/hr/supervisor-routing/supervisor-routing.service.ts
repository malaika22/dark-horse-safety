import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  ManagerTier,
  Prisma,
  SupervisorRouteStatus,
} from '@prisma/client';
import { paginate, parsePage } from '../../common/utils/pagination.util';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CreateSupervisorRouteDto,
  SupervisorRoutingQueryDto,
} from './dto/supervisor-routing.dto';
import { currentStaffWhere } from '../employees/staff';
import { nextCode } from '../../common/services/next-code';

// Where each part of the structure is used. Escalation, backups and coverage windows are not automated yet.
const STRUCTURE_DRIVES = [
  {
    id: 'time-edit',
    label: 'Time Edit Approval Routing',
    href: '/hr/time-entries?tab=edit-requests',
    description: "Time correction requests are reviewed by admins and supervisors. Automatic escalation is not set up.",
  },
  {
    id: 'time-off',
    label: 'Time Off Approval Routing',
    href: '/hr/time-off',
    description: 'Time off requests are approved by admins and supervisors. Staff with no supervisor stay in the shared queue.',
  },
  {
    id: 'training',
    label: 'Training Notifications',
    href: '/hr/training',
    description: 'Certification and BBS reminders. Backup supervisor alerts are not set up.',
  },
  {
    id: 'gps',
    label: 'GPS Flag Escalation',
    href: '/hr/time-entries?tab=gps-flags',
    description: 'GPS flags are reviewed by admins and supervisors. Escalation to the manager tier is not set up.',
  },
  {
    id: 'notifications',
    label: 'Notification Recipients',
    href: '/settings/notification-recipients',
    description: 'Who receives each alert is set in Settings.',
  },
];

const shortName = (first: string, last: string) => `${first.trim().charAt(0)}. ${last.trim()}`.toUpperCase();

@Injectable()
export class SupervisorRoutingService {
  constructor(private readonly prisma: PrismaService) {}

  private mapRow(
    row: Prisma.SupervisorRouteGetPayload<{
      include: {
        supervisorEmployee: {
          select: { id: true; code: true; firstName: true; lastName: true };
        };
      };
    }>,
  ) {
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      status: row.status,
      managerTier: row.managerTier,
      region: row.region,
      crew: row.crew,
      locationLabel: [row.region, row.crew].filter(Boolean).join(' · ') || '—',
      escalatesTo: row.escalatesTo,
      escalateDelay: row.escalateDelay,
      // Blank when the route was saved without them (older rows carry the column defaults).
      escalateLabel: row.escalatesTo
        ? `${row.escalatesTo}${row.escalateDelay ? ` (${row.escalateDelay})` : ''}`
        : '—',
      backupName: row.backupName,
      coverageWindow: row.coverageWindow || null,
      onCall: row.onCall,
      approvesTimeEdit: row.approvesTimeEdit,
      approvesTimeOff: row.approvesTimeOff,
      memberCount: row.memberCount,
      crewSummary: `${row.memberCount} MEMBERS${row.crew ? ` · ${row.crew}` : ''}`,
      supervisorEmployeeId: row.supervisorEmployeeId,
      supervisorName: row.supervisorEmployee
        ? shortName(row.supervisorEmployee.firstName, row.supervisorEmployee.lastName)
        : null,
    };
  }

  async kpi() {
    // Current staff, as on the Employees page (not every imported person, not "no recent paycheck").
    const staff = await currentStaffWhere(this.prisma);
    const [routes, unassignedMembers, supervised, crews, regions] = await Promise.all([
      this.prisma.supervisorRoute.findMany(),
      this.prisma.employee.count({
        where: { ...staff, supervisorId: null },
      }),
      this.prisma.employee.findMany({
        where: { ...staff, supervisorId: { not: null } },
        select: { supervisorId: true },
      }),
      this.prisma.supervisorRoute.findMany({
        where: { crew: { not: null } },
        distinct: ['crew'],
        select: { crew: true },
      }),
      this.prisma.supervisorRoute.findMany({
        where: { region: { not: null } },
        distinct: ['region'],
        select: { region: true },
      }),
    ]);

    const supervisors = routes.filter(
      (r) => r.status === SupervisorRouteStatus.ACTIVE,
    ).length;
    const unrouted = routes.filter(
      (r) => r.status === SupervisorRouteStatus.UNROUTED,
    ).length;
    // No routes set up yet: count the supervisors set on employee records instead.
    const fromRecords = supervisors === 0;
    const members = fromRecords ? supervised.length : routes.reduce((s, r) => s + r.memberCount, 0);

    return {
      data: {
        supervisors: fromRecords ? new Set(supervised.map((e) => e.supervisorId)).size : supervisors,
        supervisorsMeta: fromRecords ? 'From employee records' : 'Active routes',
        crews: crews.length,
        crewsMeta: crews.length ? 'On routes' : 'No crews set',
        members,
        membersMeta: `${unassignedMembers} without a supervisor`,
        regions: regions.length,
        regionsMeta: regions.length ? 'On routes' : 'No regions set',
        // With no routes, the gap is staff with no supervisor (as on the HR dashboard).
        unrouted: fromRecords ? unassignedMembers : unrouted,
        unroutedMeta: fromRecords ? 'No supervisor set' : 'Routes without a supervisor',
      },
    };
  }

  async overview(query: SupervisorRoutingQueryDto) {
    const tier = query.managerTier ?? ManagerTier.OPS_MGR;
    const where: Prisma.SupervisorRouteWhereInput = { managerTier: tier };
    if (query.q?.trim()) {
      const q = query.q.trim();
      where.OR = [
        { name: { contains: q, mode: 'insensitive' } },
        { code: { contains: q, mode: 'insensitive' } },
        { crew: { contains: q, mode: 'insensitive' } },
        { region: { contains: q, mode: 'insensitive' } },
      ];
    }

    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const [total, rows, anyRoute] = await Promise.all([
      this.prisma.supervisorRoute.count({ where }),
      this.prisma.supervisorRoute.findMany({
        where,
        include: {
          supervisorEmployee: {
            select: {
              id: true,
              code: true,
              firstName: true,
              lastName: true,
            },
          },
        },
        orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
        skip,
        take,
      }),
      this.prisma.supervisorRoute.findFirst({ select: { id: true } }),
    ]);

    return {
      data: {
        managerTier: tier,
        // No routes set up anywhere: show the supervisors set on employee records instead (read-only).
        fromRecords: anyRoute ? [] : await this.recordGroups(),
        routes: paginate(
          rows.map((r) => this.mapRow(r)),
          total,
          page,
          pageSize,
        ),
        structureDrives: STRUCTURE_DRIVES,
      },
    };
  }

  /** Supervisors and their current staff, from Employee.supervisorId. */
  private async recordGroups() {
    const groups = await this.prisma.employee.groupBy({
      by: ['supervisorId'],
      where: { ...(await currentStaffWhere(this.prisma)), supervisorId: { not: null } },
      _count: { _all: true },
    });
    const supervisors = await this.prisma.employee.findMany({
      where: { id: { in: groups.map((g) => g.supervisorId!) } },
      select: { id: true, code: true, firstName: true, lastName: true, roleTitle: true, status: true },
    });
    const byId = new Map(supervisors.map((e) => [e.id, e]));
    return groups
      .map((g) => {
        const e = byId.get(g.supervisorId!);
        return {
          supervisorId: g.supervisorId!,
          code: e?.code ?? '—',
          name: e ? shortName(e.firstName, e.lastName) : '—',
          roleTitle: e?.roleTitle || null,
          status: e?.status ?? null,
          memberCount: g._count._all,
        };
      })
      .sort((a, b) => b.memberCount - a.memberCount || a.code.localeCompare(b.code));
  }

  /** Who can lead a route: current staff, as on the Employees page. */
  async supervisorOptions() {
    const rows = await this.prisma.employee.findMany({
      where: await currentStaffWhere(this.prisma),
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      select: { id: true, code: true, firstName: true, lastName: true, roleTitle: true },
    });
    return {
      data: rows.map((e) => ({ id: e.id, code: e.code, name: shortName(e.firstName, e.lastName), roleTitle: e.roleTitle || null })),
    };
  }

  async create(dto: CreateSupervisorRouteDto) {
    if (dto.supervisorEmployeeId) {
      const sup = await this.prisma.employee.findFirst({
        where: { ...(await currentStaffWhere(this.prisma)), id: dto.supervisorEmployeeId },
        select: { id: true },
      });
      if (!sup) throw new BadRequestException('Supervisor must be a current employee');
    }
    const count = await this.prisma.supervisorRoute.count();
    const code =
      dto.code?.trim().toUpperCase() ||
      (await nextCode(this.prisma, 'supervisorRoute'));
    if (await this.prisma.supervisorRoute.findFirst({ where: { code }, select: { id: true } })) {
      throw new ConflictException(`Route code ${code} is already used`);
    }

    const created = await this.prisma.supervisorRoute.create({
      data: {
        code,
        name: dto.name.trim().toUpperCase(),
        status: dto.status ?? SupervisorRouteStatus.ACTIVE,
        managerTier: dto.managerTier ?? ManagerTier.OPS_MGR,
        region: dto.region?.trim().toUpperCase() || null,
        crew: dto.crew?.trim().toUpperCase() || null,
        // Not filled in stays blank (shown as "—"), never a made-up default.
        escalatesTo: dto.escalatesTo?.trim().toUpperCase() || '',
        escalateDelay: dto.escalateDelay?.trim().toUpperCase() || '',
        backupName: dto.backupName?.trim().toUpperCase() || null,
        coverageWindow: dto.coverageWindow?.trim().toUpperCase() || '',
        onCall: dto.onCall ?? false,
        approvesTimeEdit: dto.approvesTimeEdit ?? false,
        approvesTimeOff: dto.approvesTimeOff ?? false,
        memberCount: dto.memberCount ?? 0,
        sortOrder: count + 1,
        supervisorEmployeeId: dto.supervisorEmployeeId || null,
      },
      include: {
        supervisorEmployee: {
          select: {
            id: true,
            code: true,
            firstName: true,
            lastName: true,
          },
        },
      },
    });

    return { data: this.mapRow(created) };
  }

  async getOne(id: string) {
    const row = await this.prisma.supervisorRoute.findUnique({
      where: { id },
      include: {
        supervisorEmployee: {
          select: {
            id: true,
            code: true,
            firstName: true,
            lastName: true,
          },
        },
      },
    });
    if (!row) throw new NotFoundException('Route not found');
    return { data: this.mapRow(row) };
  }
}
