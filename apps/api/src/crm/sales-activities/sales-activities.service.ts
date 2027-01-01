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
import { periodCalendar, periodInfo, resolvePeriod } from '../../common/utils/period.util';
import {
  yardDayRangeWhere,
  yardDayStart,
  yardTodayYmd,
  yardYmd,
} from '../../common/utils/yard-time.util';
import { filingIn, isFilingFact } from '../../forms/filing-facts';
import { PrismaService } from '../../prisma/prisma.service';
import { APP_REMINDER, followUpDue, REP_ACTIVITY } from '../common/rep-activity';
import { activityRepWhere } from '../common/rep.util';
import { splitQuoteContact } from '../quotes/quote-contact.util';
import {
  CreateSalesActivityDto,
  FollowUpDto,
  SalesActivityListQueryDto,
  UpdateSalesActivityDto,
} from './dto/sales-activity.dto';
import { countActivities, loadActivityFacts, NO_REP, pickActivities, repsOf, summarizeActivities } from './sales-activity-list';
import { activityOverview } from './sales-activity-overview';

/** Follow-ups and tasks on the Summary tab. shortcut: 100 of each, soonest first; page them if there are ever more. */
const SOON = 100;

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

  /** Sales work only, unless the app's own notes are asked for. */
  private rows({ automatic }: SalesActivityListQueryDto): Prisma.SalesActivityWhereInput {
    if (automatic === 'waiting') return APP_REMINDER;
    return automatic === 'all' ? { archivedAt: null } : REP_ACTIVITY;
  }

  private async where(
    query: SalesActivityListQueryDto,
  ): Promise<Prisma.SalesActivityWhereInput> {
    const and: Prisma.SalesActivityWhereInput[] = [this.rows(query)];
    if (query.customerId) and.push({ customerId: query.customerId });
    if (query.contactId) and.push({ contactId: query.contactId });
    if (query.locationId) and.push({ locationId: query.locationId });
    const reps = repsOf(query.repId);
    if (reps.length) and.push({ OR: reps.map((rep) => (rep === NO_REP ? { repId: null, OR: [{ repName: null }, { repName: '' }] } : activityRepWhere(rep))) });
    if (query.nextAction) and.push({ nextAction: { equals: query.nextAction, mode: 'insensitive' } });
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
        case 'DUE':
          and.push(followUpDue());
          break;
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
    if (query.period && query.period !== 'all') {
      const { from, to } = resolvePeriod({ period: query.period }, await this.calendar());
      and.push(yardDayRangeWhere('activityAt', from, to));
    } else if (query.from || query.to) {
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
    // Last: a figure is worked out over the rows that the other filters leave.
    if (query.way || query.show) {
      const picked = pickActivities(await this.facts({ AND: [...and] }), { way: query.way, show: query.show });
      and.push({ id: { in: picked.map(({ id }) => id) } });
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
        // The phone's position is no place's name; the page has it as a map link.
        location: isFilingFact('LOCATION', r.location, filingIn([{ LOCATION: r.location }])) ? null : r.location?.trim() || null,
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

  /** The period choices: they count back from the last day a rep logged anything, so one new activity brings them to today. */
  private async calendar() {
    const rows = await this.prisma.salesActivity.findMany({ where: REP_ACTIVITY, select: { activityAt: true } });
    return periodCalendar(rows.map(({ activityAt }) => ({ day: yardYmd(activityAt), n: 1 })), yardTodayYmd(), 1);
  }

  /** The rows of `where` with what is known about each: how, by whom, with which company, and what came after. */
  private async facts(where: Prisma.SalesActivityWhereInput) {
    const [found, facts] = await Promise.all([this.prisma.salesActivity.findMany({ where, select: { id: true } }), loadActivityFacts(this.prisma)]);
    const ids = new Set(found.map(({ id }) => id));
    return facts.filter(({ id }) => ids.has(id));
  }

  /** The figures and the filter choices of the list. Every number is the number of rows that choice gives. */
  async filters(query: SalesActivityListQueryDto) {
    const { repId, nextAction, way, show, ...rest } = query;
    const [facts, calendar] = await Promise.all([this.where(rest).then((where) => this.facts(where)), this.calendar()]);
    const picked = query.period !== 'all' && Boolean(query.period || query.from || query.to);
    const period = picked
      ? resolvePeriod(query, calendar)
      : { id: 'all', label: 'All dates', from: calendar.firstDay ?? calendar.today, to: calendar.months.length ? calendar.anchor : calendar.today };
    return { data: { ...countActivities(facts, { repId, nextAction, way, show }), period: periodInfo(period, calendar) } };
  }

  /** The Summary tab: the rows of the list without its figure, by rep and by next step, whom to call back, and what is due. */
  async summary(query: SalesActivityListQueryDto) {
    const { way: _way, show: _show, ...rest } = query;
    const today = yardDayStart(yardTodayYmd());
    const followUps: Prisma.SalesActivityWhereInput = {
      ...REP_ACTIVITY,
      OR: [{ followUpAt: { gte: today } }, { followUpAt: { lt: today }, status: { not: CrmRecordStatus.COMPLETE } }],
    };
    const openTasks: Prisma.CrmTaskWhereInput = { archivedAt: null, status: { in: [CrmRecordStatus.OPEN, CrmRecordStatus.PENDING] } };
    const [facts, due, tasks] = await Promise.all([
      this.where(rest).then((where) => this.facts(where)),
      this.prisma.salesActivity.findMany({
        where: followUps,
        orderBy: [{ followUpAt: 'asc' }, { id: 'asc' }],
        take: SOON,
        select: { id: true, activityCode: true, subject: true, type: true, followUpAt: true, customer: { select: { name: true } } },
      }),
      this.prisma.crmTask.findMany({
        where: openTasks,
        orderBy: [{ dueAt: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
        take: SOON,
        select: { id: true, title: true, dueAt: true, customer: { select: { name: true } } },
      }),
    ]);
    const { callBack, ...summary } = summarizeActivities(facts);
    const notes = await this.prisma.salesActivity.findMany({ where: { id: { in: callBack.rows.map(({ id }) => id) } }, select: { id: true, notes: true } });
    const noteOf = new Map(notes.map((row) => [row.id, row.notes]));
    return {
      data: {
        ...summary,
        callBack: { total: callBack.total, rows: callBack.rows.map((row) => ({ ...row, notes: noteOf.get(row.id) ?? null })) },
        /** Of everything, not of the period: they are still to do. Soonest first. */
        followUps: due.map(({ customer, followUpAt, ...row }) => ({ ...row, customer: customer?.name ?? null, due: yardYmd(followUpAt!), late: followUpAt! < today })),
        tasks: tasks.map(({ customer, dueAt, ...task }) => ({ ...task, customer: customer?.name ?? null, due: dueAt ? yardYmd(dueAt) : null, late: Boolean(dueAt && dueAt < today) })),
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
    const existing = await this.ensureExists(id);
    const createFollowUpTask =
      dto.createFollowUpTask !== undefined
        ? Boolean(dto.createFollowUpTask)
        : undefined;
    let followUpAt: Date | null | undefined;
    if (dto.followUpAt !== undefined) {
      followUpAt = dto.followUpAt ? new Date(dto.followUpAt) : null;
    } else if (createFollowUpTask === true && !existing.followUpAt) {
      // The edit form always sends the tick but not the date: one already set stays.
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
        ...(dto.repName !== undefined ? { repName: dto.repName?.trim() || null } : {}),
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
      ? { AND: [this.rows(query), { id: { in: ids } }] }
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
    return found;
  }
}
