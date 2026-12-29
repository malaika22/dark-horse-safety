import { Injectable, NotFoundException } from '@nestjs/common';
import { CrmRecordStatus, Prisma, SalesActivityType } from '@prisma/client';
import { CodeGeneratorService } from '../../common/services/code-generator.service';
import {
  ExportService,
  userLabel,
} from '../../common/services/export.service';
import {
  containsCi,
  orderByFrom,
  paginate,
  parsePage,
} from '../../common/utils/pagination.util';
import { parseCrmRecordStatus } from '../../common/utils/crm-status.util';
import {
  yardDayRangeWhere,
  yardDayStart,
  yardTodayYmd,
  yardYmd,
} from '../../common/utils/yard-time.util';
import { PrismaService } from '../../prisma/prisma.service';
import { activityRepWhere } from '../common/rep.util';
import { splitQuoteContact } from '../quotes/quote-contact.util';
import {
  CreateSalesActivityDto,
  FollowUpDto,
  SalesActivityListQueryDto,
  UpdateSalesActivityDto,
} from './dto/sales-activity.dto';
import { activityOverview } from './sales-activity-overview';

/** What the rep typed on an imported call-log form. */
type Typed = {
  contact: string | null;
  customer: string | null;
  location: string | null;
  phone: string | null;
  email: string | null;
  /** "TEXT", "LINKEDIN", "IN-PERSON": more exact than the activity's type. */
  channel: string | null;
};

const SORT_MAP: Record<string, string> = {
  activityAt: 'activityAt',
  activityCode: 'activityCode',
  type: 'type',
  createdAt: 'createdAt',
  followUpAt: 'followUpAt',
  outcome: 'outcome',
  status: 'status',
};

@Injectable()
export class SalesActivitiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly codes: CodeGeneratorService,
    private readonly exportService: ExportService,
  ) {}

  private listOrderBy(
    sort?: string,
    direction?: 'asc' | 'desc',
  ): Prisma.SalesActivityOrderByWithRelationInput[] {
    const dir = direction === 'asc' ? 'asc' : 'desc';
    // Reps with no login are only a name; id breaks ties so pages never repeat or skip rows.
    if (sort === 'rep') return [{ repName: dir }, { rep: { lastName: dir } }, { id: 'asc' }];
    return orderByFrom(sort, direction, SORT_MAP, { activityAt: 'desc' }) as Prisma.SalesActivityOrderByWithRelationInput[];
  }

  /**
   * One page of ids sorted by the customer name the list shows: the linked customer, else the company typed on the form.
   * shortcut: reads the filtered ids (1.7k today) to sort in SQL; store the typed name on SalesActivity if this grows.
   */
  private async idsByCustomer(
    where: Prisma.SalesActivityWhereInput,
    direction: 'asc' | 'desc' | undefined,
    skip: number,
    take: number,
  ) {
    const ids = (await this.prisma.salesActivity.findMany({ where, select: { id: true } })).map((r) => r.id);
    if (!ids.length) return [];
    const dir = Prisma.raw(direction === 'asc' ? 'ASC' : 'DESC');
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT a.id FROM "SalesActivity" a
      LEFT JOIN "Customer" c ON c.id = a."customerId"
      LEFT JOIN "HandoffRecord" h ON h.dataset = 'supp_sales_activity' AND h.payload->>'activityCode' = a."activityCode"
      WHERE a.id = ANY(${ids}::text[])
      ORDER BY lower(COALESCE(c.name, NULLIF(trim(h.payload->>'customer_raw'), ''),
        NULLIF(trim(h.payload->'fields'->>'COMPANY NAME'), ''))) ${dir} NULLS LAST, a.id
      LIMIT ${take} OFFSET ${skip}`;
    return rows.map((r) => r.id);
  }

  /** Activity codes whose typed company or contact (imported form fields) contains `q`. */
  private async typedMatches(q: string) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const rows = await this.prisma.$queryRaw<{ code: string }[]>`
      SELECT payload->>'activityCode' AS code FROM "HandoffRecord"
      WHERE dataset = 'supp_sales_activity' AND (
        COALESCE(NULLIF(payload->>'customer_raw', ''), payload->'fields'->>'COMPANY NAME') ILIKE ${like}
        OR payload->>'contact_name_raw' ILIKE ${like})`;
    return rows.map((r) => r.code);
  }

  private async where(
    query: SalesActivityListQueryDto,
  ): Promise<Prisma.SalesActivityWhereInput> {
    const and: Prisma.SalesActivityWhereInput[] = [
      { archivedAt: null },
    ];
    if (query.customerId) and.push({ customerId: query.customerId });
    if (query.contactId) and.push({ contactId: query.contactId });
    if (query.locationId) and.push({ locationId: query.locationId });
    if (query.repId) and.push(activityRepWhere(query.repId));
    if (query.type) and.push({ type: query.type });
    const status = parseCrmRecordStatus(query.status);
    if (status) and.push({ status });
    if (query.outcome?.trim()) {
      const outcome = query.outcome.trim();
      // Potential scores are single digits: "3" must not match "13" or free text with a 3 in it.
      and.push({ outcome: /^\d$/.test(outcome) ? outcome : containsCi(outcome) });
    }
    if (query.hasLinkedQuote === true) {
      and.push({ linkedQuoteId: { not: null } });
    } else if (query.hasLinkedQuote === false) {
      and.push({ linkedQuoteId: null });
    }
    if (query.hasExpenseLogged === true) {
      and.push({ expenses: { some: { archivedAt: null } } });
    } else if (query.hasExpenseLogged === false) {
      and.push({ expenses: { none: { archivedAt: null } } });
    }
    if (query.followUpStatus) {
      const startOfToday = yardDayStart(yardTodayYmd());
      switch (query.followUpStatus) {
        case 'NONE':
          and.push({ followUpAt: null });
          break;
        case 'DONE':
          and.push({
            followUpAt: { not: null },
            status: CrmRecordStatus.COMPLETE,
          });
          break;
        case 'OVERDUE':
          and.push({
            followUpAt: { not: null, lt: startOfToday },
            status: { not: CrmRecordStatus.COMPLETE },
          });
          break;
        case 'OPEN':
          and.push({
            followUpAt: { not: null, gte: startOfToday },
            status: { not: CrmRecordStatus.COMPLETE },
          });
          break;
      }
    }
    if (query.from || query.to) {
      // Yard (Texas) days; an open end reaches the first or last stored activity.
      and.push(
        yardDayRangeWhere(
          'activityAt',
          query.from?.slice(0, 10) || '1900-01-01',
          query.to?.slice(0, 10) || '2999-12-31',
        ),
      );
    }
    if (query.q?.trim()) {
      const q = query.q.trim();
      const typedCodes = await this.typedMatches(q);
      and.push({
        OR: [
          { subject: containsCi(q) },
          { activityCode: containsCi(q) },
          { notes: containsCi(q) },
          { outcome: containsCi(q) },
          { repName: containsCi(q) },
          { rep: { OR: [{ firstName: containsCi(q) }, { lastName: containsCi(q) }] } },
          { customer: { name: containsCi(q) } },
          { contact: { fullName: containsCi(q) } },
          ...(typedCodes.length ? [{ activityCode: { in: typedCodes } }] : []),
        ],
      });
    }
    return { AND: and };
  }

  async list(query: SalesActivityListQueryDto) {
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const where = await this.where(query);
    const byCustomer =
      query.sort === 'customer' ? await this.idsByCustomer(where, query.direction, skip, take) : null;
    const [total, found] = await this.prisma.$transaction([
      this.prisma.salesActivity.count({ where }),
      this.prisma.salesActivity.findMany({
        where: byCustomer ? { id: { in: byCustomer } } : where,
        ...(byCustomer ? {} : { skip, take, orderBy: this.listOrderBy(query.sort, query.direction) }),
        include: {
          customer: { select: { id: true, name: true, code: true } },
          contact: { select: { id: true, fullName: true, code: true } },
          location: {
            select: { id: true, name: true, code: true, city: true, state: true },
          },
          rep: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
          linkedQuote: {
            select: {
              id: true,
              quoteNumber: true,
              amount: true,
              status: true,
              revision: true,
            },
          },
        },
      }),
    ]);
    const items = byCustomer
      ? byCustomer.map((id) => found.find((a) => a.id === id)!).filter(Boolean)
      : found;
    const typed = await this.typedSource(items.map((a) => a.activityCode));
    return {
      data: paginate(
        items.map((a) => ({ ...a, ...this.sourceFields(a, typed.get(a.activityCode)) })),
        total,
        page,
        pageSize,
      ),
    };
  }

  /** Imported activities: the contact, company and location typed on the form (supp_sales_activity). */
  private async typedSource(codes: string[]) {
    const found = new Map<string, Typed>();
    if (!codes.length) return found;
    const rows = await this.prisma.$queryRaw<
      {
        code: string;
        name: string | null;
        customer: string | null;
        location: string | null;
        phone: string | null;
        email: string | null;
        channel: string | null;
      }[]
    >`
      SELECT payload->>'activityCode' AS code, payload->>'contact_name_raw' AS name, payload->>'call_type_raw' AS channel,
        payload->>'contact_phone_raw' AS phone, payload->>'contact_email_raw' AS email,
        COALESCE(NULLIF(payload->>'customer_raw', ''), payload->'fields'->>'COMPANY NAME') AS customer,
        COALESCE(NULLIF(payload->>'location_raw', ''), payload->'fields'->>'LOCATION') AS location
      FROM "HandoffRecord"
      WHERE dataset = 'supp_sales_activity' AND payload->>'activityCode' IN (${Prisma.join(codes)})`;
    for (const r of rows) {
      found.set(r.code, {
        contact: splitQuoteContact(r.name).name || null,
        customer: r.customer?.trim() || null,
        location: r.location?.trim() || null,
        phone: r.phone?.trim() || null,
        email: r.email?.trim() || null,
        channel: r.channel?.trim() || null,
      });
    }
    return found;
  }

  /** Typed names only where no linked record exists. `t` is there for every activity from the client's call logs. */
  private sourceFields(
    a: { contact?: unknown; customer?: unknown; location?: unknown },
    t?: Typed,
  ) {
    return {
      clientRecord: Boolean(t),
      sourceChannel: t?.channel ?? null,
      sourceContact: a.contact ? null : t?.contact ?? null,
      sourcePhone: a.contact ? null : t?.phone ?? null,
      sourceEmail: a.contact ? null : t?.email ?? null,
      sourceCustomer: a.customer ? null : t?.customer ?? null,
      sourceLocation: a.location ? null : t?.location ?? null,
    };
  }

  async archive(id: string) {
    await this.ensureExists(id);
    const data = await this.prisma.salesActivity.update({
      where: { id },
      data: { archivedAt: new Date() },
    });
    return { data };
  }

  async kpi() {
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const startOfToday = yardDayStart(yardTodayYmd());
    const weekBase = { archivedAt: null, activityAt: { gte: weekAgo } };

    const [thisWeek, calls, visits, meetings, followUps] = await Promise.all([
      this.prisma.salesActivity.count({ where: weekBase }),
      this.prisma.salesActivity.count({
        // Same 7-day window as the other "this week" counts.
        where: { ...weekBase, type: SalesActivityType.CALL },
      }),
      this.prisma.salesActivity.count({
        where: { ...weekBase, type: SalesActivityType.VISIT },
      }),
      this.prisma.salesActivity.count({
        where: { ...weekBase, type: SalesActivityType.MEETING },
      }),
      this.prisma.salesActivity.count({
        where: {
          archivedAt: null,
          followUpAt: { not: null, gte: startOfToday },
        },
      }),
    ]);
    return { data: { thisWeek, calls, visits, meetings, followUps } };
  }

  async summary() {
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const now = new Date();
    const startOfToday = yardDayStart(yardTodayYmd());
    const weekBase = { archivedAt: null as null, activityAt: { gte: weekAgo } };

    const [
      thisWeek,
      calls,
      visits,
      meetings,
      followUpsPending,
      byRepRaw,
      outcomesRaw,
      overdueFollowUps,
      openTasks,
    ] = await Promise.all([
      this.prisma.salesActivity.count({ where: weekBase }),
      this.prisma.salesActivity.count({
        // Same 7-day window as the other "this week" counts.
        where: { ...weekBase, type: SalesActivityType.CALL },
      }),
      this.prisma.salesActivity.count({
        where: { ...weekBase, type: SalesActivityType.VISIT },
      }),
      this.prisma.salesActivity.count({
        where: { ...weekBase, type: SalesActivityType.MEETING },
      }),
      this.prisma.salesActivity.count({
        where: {
          archivedAt: null,
          followUpAt: { not: null, gte: startOfToday },
        },
      }),
      this.prisma.salesActivity.groupBy({
        by: ['repId', 'repName', 'type'],
        where: weekBase,
        _count: { _all: true },
      }),
      this.prisma.salesActivity.groupBy({
        by: ['outcome'],
        where: {
          ...weekBase,
          outcome: { not: null },
        },
        _count: { _all: true },
      }),
      this.prisma.salesActivity.findMany({
        where: {
          archivedAt: null,
          followUpAt: { not: null, lt: startOfToday },
          status: { not: CrmRecordStatus.COMPLETE },
        },
        take: 20,
        orderBy: { followUpAt: 'asc' },
        include: {
          customer: { select: { id: true, name: true, code: true } },
          location: { select: { id: true, name: true, code: true } },
        },
      }),
      this.prisma.crmTask.findMany({
        where: {
          archivedAt: null,
          status: { in: [CrmRecordStatus.OPEN, CrmRecordStatus.PENDING] },
        },
        take: 20,
        orderBy: { dueAt: 'asc' },
        include: {
          customer: { select: { id: true, name: true, code: true } },
          assignee: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
          salesActivity: {
            select: { id: true, activityCode: true },
          },
        },
      }),
    ]);

    const repIds = [
      ...new Set(byRepRaw.map((r) => r.repId).filter(Boolean) as string[]),
    ];
    const reps = repIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: repIds } },
          select: { id: true, firstName: true, lastName: true, email: true },
        })
      : [];
    const repName = (id: string | null) => {
      if (!id) return 'Unassigned';
      const r = reps.find((x) => x.id === id);
      if (!r) return 'Unassigned';
      const first = (r.firstName ?? '').trim();
      const last = (r.lastName ?? '').trim();
      if (first && last) return `${first.charAt(0)}. ${last}`.toUpperCase();
      return (last || first || r.email || 'Unassigned').toUpperCase();
    };

    const byRepMap = new Map<
      string,
      {
        repId: string | null;
        repName: string;
        calls: number;
        visits: number;
        emails: number;
        meetings: number;
        total: number;
      }
    >();
    for (const row of byRepRaw) {
      // A rep with no login (handoff v8.7) is known by name only.
      const name = row.repId ? null : row.repName?.trim().toUpperCase() || null;
      const key = row.repId ?? name ?? 'none';
      const cur = byRepMap.get(key) ?? {
        repId: row.repId ?? name,
        repName: name ?? repName(row.repId),
        calls: 0,
        visits: 0,
        emails: 0,
        meetings: 0,
        total: 0,
      };
      const n = row._count._all;
      cur.total += n;
      if (row.type === SalesActivityType.CALL) cur.calls += n;
      else if (row.type === SalesActivityType.VISIT) cur.visits += n;
      else if (row.type === SalesActivityType.EMAIL) cur.emails += n;
      else if (row.type === SalesActivityType.MEETING) cur.meetings += n;
      byRepMap.set(key, cur);
    }

    const outcomeTotal = outcomesRaw.reduce((s, o) => s + o._count._all, 0);
    const normalizeOutcome = (raw: string | null) => {
      const u = (raw ?? 'UNKNOWN').toUpperCase();
      if (u.includes('POSITIVE') || u.includes('WON')) return 'POSITIVE';
      if (u.includes('NO ANSWER') || u.includes('NOANSWER')) return 'NO ANSWER';
      if (u.includes('NEUTRAL') || u.includes('CALLBACK')) return 'NEUTRAL';
      if (u.includes('NEGATIVE') || u.includes('LOST')) return 'NEGATIVE';
      return u || 'UNKNOWN';
    };
    const outcomeMap = new Map<string, number>();
    for (const o of outcomesRaw) {
      const key = normalizeOutcome(o.outcome);
      outcomeMap.set(key, (outcomeMap.get(key) ?? 0) + o._count._all);
    }
    const outcomes = [...outcomeMap.entries()].map(([label, count]) => ({
      label,
      count,
      percent: outcomeTotal
        ? Math.round((count / outcomeTotal) * 100)
        : 0,
    }));

    const followUpTracked = overdueFollowUps.length + followUpsPending;
    const onTrack = followUpsPending;
    const overdueTyped = await this.typedSource(
      overdueFollowUps.filter((a) => !a.customer && !a.location).map((a) => a.activityCode),
    );
    const overdueItems = overdueFollowUps.map((a) => {
      const due = a.followUpAt ? new Date(a.followUpAt) : now;
      const days = Math.max(
        1,
        Math.ceil((startOfToday.getTime() - due.getTime()) / 86400000),
      );
      return {
        id: a.id,
        activityCode: a.activityCode,
        customerName:
          a.customer?.name ??
          a.location?.name ??
          overdueTyped.get(a.activityCode)?.customer ??
          overdueTyped.get(a.activityCode)?.location ??
          '—',
        subject: a.subject ?? a.type,
        daysOverdue: days,
        followUpAt: a.followUpAt,
      };
    });

    const tasks = openTasks.map((t) => {
      const overdue =
        t.dueAt != null && t.dueAt.getTime() < now.getTime() && t.status === 'OPEN';
      return {
        ...t,
        displayStatus: overdue ? 'OVERDUE' : t.status,
      };
    });

    return {
      data: {
        kpi: {
          thisWeek,
          calls,
          visits,
          meetings,
          followUps: followUpsPending,
        },
        byRep: [...byRepMap.values()].sort((a, b) => b.total - a.total),
        outcomes,
        followUpCompliance: {
          onTrack,
          total: followUpTracked || overdueItems.length,
          percent:
            followUpTracked > 0
              ? Math.round((onTrack / followUpTracked) * 100)
              : 100,
          overdueCount: overdueItems.length,
          overdueItems,
        },
        tasks,
      },
    };
  }

  async getById(id: string) {
    const activity = await this.prisma.salesActivity.findUnique({
      where: { id },
      include: {
        customer: { select: { id: true, name: true, code: true } },
        contact: {
          select: { id: true, fullName: true, code: true, roleTitle: true, email: true, mobile: true, officePhone: true },
        },
        location: {
          select: { id: true, name: true, code: true, city: true, state: true },
        },
        rep: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        linkedQuote: {
          select: {
            id: true,
            quoteNumber: true,
            amount: true,
            status: true,
            notes: true,
            terms: true,
          },
        },
        expenses: {
          where: { archivedAt: null },
          orderBy: { expenseDate: 'desc' },
          take: 20,
          select: {
            id: true,
            code: true,
            merchant: true,
            amount: true,
            status: true,
            expenseDate: true,
            category: true,
          },
        },
        tasks: {
          where: { archivedAt: null },
          orderBy: { dueAt: 'asc' },
          take: 50,
          include: {
            assignee: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
              },
            },
          },
        },
      },
    });
    if (!activity) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Sales activity not found',
      });
    }
    const now = new Date();
    const tasks = activity.tasks.map((t) => ({
      ...t,
      displayStatus:
        t.status === CrmRecordStatus.OPEN &&
        t.dueAt &&
        t.dueAt.getTime() < now.getTime()
          ? 'OVERDUE'
          : t.status,
    }));
    const typed = (await this.typedSource([activity.activityCode])).get(activity.activityCode);
    return { data: { ...activity, tasks, ...this.sourceFields(activity, typed) } };
  }

  /** The activity page: the activity, its customer, what else happened with the company and what came after. */
  async overview(id: string) {
    const { data: activity } = await this.getById(id);
    return { data: { ...activity, ...(await activityOverview(this.prisma, activity)) } };
  }

  async create(dto: CreateSalesActivityDto) {
    const activityCode = await this.codes.next('salesActivity');
    const createFollowUpTask = Boolean(dto.createFollowUpTask);
    let followUpAt = dto.followUpAt ? new Date(dto.followUpAt) : undefined;
    if (createFollowUpTask && !followUpAt) {
      followUpAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    }
    const activity = await this.prisma.salesActivity.create({
      data: {
        activityCode,
        type: dto.type ?? SalesActivityType.CALL,
        subject: dto.subject,
        outcome: dto.outcome,
        duration: dto.duration,
        notes: dto.notes,
        nextAction: dto.nextAction,
        followUpAt,
        createFollowUpTask,
        logExpense: Boolean(dto.logExpense),
        attendees: dto.attendees
          ? (dto.attendees as unknown as Prisma.InputJsonValue)
          : undefined,
        customerId: dto.customerId,
        contactId: dto.contactId,
        locationId: dto.locationId,
        repId: dto.repId,
        repName: dto.repId ? undefined : dto.repName?.trim() || undefined,
        activityAt: dto.activityAt ? new Date(dto.activityAt) : undefined,
        linkedQuoteId: dto.linkedQuoteId,
        status: (dto.status as CrmRecordStatus) ?? CrmRecordStatus.COMPLETE,
      },
      include: {
        customer: { select: { id: true, name: true, code: true } },
        contact: { select: { id: true, fullName: true, code: true } },
        location: {
          select: { id: true, name: true, code: true, city: true, state: true },
        },
        linkedQuote: {
          select: { id: true, quoteNumber: true, amount: true, status: true },
        },
      },
    });

    if (createFollowUpTask && followUpAt) {
      const taskCode = await this.codes.next('task');
      await this.prisma.crmTask.create({
        data: {
          code: taskCode,
          title: dto.subject?.trim() || `Follow-up · ${activityCode}`,
          taskType: 'FOLLOW-UP',
          priority: 'MEDIUM',
          status: CrmRecordStatus.OPEN,
          dueAt: followUpAt,
          reminder: '1 DAY BEFORE',
          notes: dto.notes,
          relatedLabel: [
            activity.customer?.name,
            activityCode,
            activity.linkedQuote?.quoteNumber,
          ]
            .filter(Boolean)
            .join(' · '),
          salesActivityId: activity.id,
          customerId: activity.customerId,
          quoteId: activity.linkedQuoteId,
          assigneeId: activity.repId,
        },
      });
    }

    return { data: activity };
  }

  async update(id: string, dto: UpdateSalesActivityDto) {
    await this.ensureExists(id);
    const createFollowUpTask =
      dto.createFollowUpTask !== undefined
        ? Boolean(dto.createFollowUpTask)
        : undefined;
    let followUpAt: Date | null | undefined;
    if (dto.followUpAt !== undefined) {
      followUpAt = dto.followUpAt ? new Date(dto.followUpAt) : null;
    } else if (createFollowUpTask === true) {
      followUpAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    } else if (createFollowUpTask === false) {
      followUpAt = null;
    }
    const activity = await this.prisma.salesActivity.update({
      where: { id },
      data: {
        ...(dto.type !== undefined ? { type: dto.type } : {}),
        ...(dto.subject !== undefined ? { subject: dto.subject } : {}),
        ...(dto.outcome !== undefined ? { outcome: dto.outcome } : {}),
        ...(dto.duration !== undefined ? { duration: dto.duration } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
        ...(dto.nextAction !== undefined
          ? { nextAction: dto.nextAction }
          : {}),
        ...(followUpAt !== undefined ? { followUpAt } : {}),
        ...(createFollowUpTask !== undefined
          ? { createFollowUpTask }
          : {}),
        ...(dto.logExpense !== undefined
          ? { logExpense: Boolean(dto.logExpense) }
          : {}),
        ...(dto.attendees !== undefined
          ? { attendees: dto.attendees as unknown as Prisma.InputJsonValue }
          : {}),
        ...(dto.customerId !== undefined
          ? { customerId: dto.customerId }
          : {}),
        ...(dto.contactId !== undefined ? { contactId: dto.contactId } : {}),
        ...(dto.locationId !== undefined
          ? { locationId: dto.locationId || null }
          : {}),
        ...(dto.repId !== undefined ? { repId: dto.repId } : {}),
        ...(dto.repName !== undefined ? { repName: dto.repName.trim() || null } : {}),
        ...(dto.activityAt !== undefined
          ? { activityAt: new Date(dto.activityAt) }
          : {}),
        ...(dto.linkedQuoteId !== undefined
          ? { linkedQuoteId: dto.linkedQuoteId || null }
          : {}),
        ...(dto.status !== undefined
          ? { status: dto.status as CrmRecordStatus }
          : {}),
      },
      include: {
        customer: { select: { id: true, name: true, code: true } },
        contact: { select: { id: true, fullName: true, code: true } },
        location: {
          select: { id: true, name: true, code: true, city: true, state: true },
        },
        linkedQuote: {
          select: { id: true, quoteNumber: true, amount: true, status: true },
        },
      },
    });
    return { data: activity };
  }

  async followUp(id: string, dto: FollowUpDto) {
    await this.ensureExists(id);
    const activity = await this.prisma.salesActivity.update({
      where: { id },
      data: {
        followUpAt: new Date(dto.followUpAt),
        ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
      },
    });
    return { data: activity };
  }

  async exportCsv(
    query: SalesActivityListQueryDto & {
      ids?: string;
      format?: 'csv' | 'pdf' | 'xlsx';
    },
  ) {
    const ids = this.exportService.parseIds(query.ids);
    const where: Prisma.SalesActivityWhereInput = ids?.length
      ? { id: { in: ids } }
      : await this.where(query);
    const found = await this.prisma.salesActivity.findMany({
      where,
      orderBy: this.listOrderBy(query.sort === 'customer' ? undefined : query.sort, query.direction),
      take: 5000,
      include: {
        customer: { select: { id: true, name: true, code: true } },
        contact: { select: { id: true, fullName: true, code: true } },
        rep: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    });
    // Same names as the list: the typed company / contact where nothing is linked.
    const typed = await this.typedSource(found.filter((a) => !a.contact || !a.customer).map((a) => a.activityCode));
    const rows = found.map((a) => ({ ...a, ...this.sourceFields(a, typed.get(a.activityCode)) }));
    if (query.sort === 'customer') {
      const name = (r: (typeof rows)[number]) => (r.customer?.name ?? r.sourceCustomer ?? '').toLowerCase();
      const sign = query.direction === 'asc' ? 1 : -1;
      rows.sort((a, b) => (!name(a) ? 1 : !name(b) ? -1 : sign * name(a).localeCompare(name(b))));
    }
    type Row = (typeof rows)[number];
    const columns = [
      {
        key: 'activityCode',
        header: 'Activity Code',
        value: (r: Row) => r.activityCode,
      },
      {
        key: 'date',
        header: 'Date',
        value: (r: Row) => (r.activityAt ? yardYmd(r.activityAt) : ''),
      },
      { key: 'type', header: 'Type', value: (r: Row) => r.type },
      {
        key: 'customer',
        header: 'Customer',
        value: (r: Row) => r.customer?.name ?? r.sourceCustomer,
      },
      {
        key: 'contact',
        header: 'Contact',
        value: (r: Row) => r.contact?.fullName ?? r.sourceContact,
      },
      {
        key: 'rep',
        header: 'Rep',
        value: (r: Row) => userLabel(r.rep) || r.repName || '',
      },
      { key: 'subject', header: 'Subject', value: (r: Row) => r.subject },
      { key: 'outcome', header: 'Outcome', value: (r: Row) => r.outcome },
      { key: 'duration', header: 'Duration', value: (r: Row) => r.duration },
      {
        key: 'followUp',
        header: 'Follow-up',
        value: (r: Row) => (r.followUpAt ? yardYmd(r.followUpAt) : ''),
      },
      { key: 'status', header: 'Status', value: (r: Row) => r.status },
      {
        key: 'createdAt',
        header: 'Created At',
        value: (r: Row) => yardYmd(r.createdAt),
      },
    ];
    return this.exportService.buildExport(
      'Sales Activities',
      'sales-activities',
      rows,
      columns,
      query.format ?? 'csv',
    );
  }

  private async ensureExists(id: string) {
    const found = await this.prisma.salesActivity.findUnique({ where: { id } });
    if (!found) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Sales activity not found',
      });
    }
  }
}
