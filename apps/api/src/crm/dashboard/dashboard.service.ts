import { Injectable } from '@nestjs/common';
import { CrmRecordStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { yardYmd } from '../../common/utils/yard-time.util';
import { WAITING_FOR_DECISION } from '../../hr/time-off/time-off-status';
import { previousPeriod } from '../../common/utils/period.util';
import { loadBook } from '../common/customer-book';
import { APP_REMINDER, followUpDue, REP_ACTIVITY } from '../common/rep-activity';
import { yardDaySql } from '../common/job-billing';
import { allReceivables } from '../customers/receivables';
import { quotesToFollowUp } from '../quotes/quote-follow-up';
import { SalesActivitiesService } from '../sales-activities/sales-activities.service';
import { WorkOrdersService } from '../work-orders/work-orders.service';
import {
  buildSummary,
  NO_REP,
  repKey,
  summaryPeriod,
  type ActivityTotals,
  type QuotedMonth,
  type QuoteTotals,
  type SummaryQuery,
} from './crm-summary';

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activities: SalesActivitiesService,
    private readonly workOrders: WorkOrdersService,
  ) {}

  /** The CRM dashboard page. Everything is summed from the customer book, so its numbers and the lists agree. */
  async summary(query: SummaryQuery) {
    const book = await loadBook(this.prisma);
    const period = summaryPeriod(query, book);
    const before = previousPeriod(period, book.calendar) ?? { from: '', to: '' };
    const day = yardDaySql(Prisma.sql`"createdAt"`);
    const [customers, balances, followUps, quotes, quotedMonths, activities] = await Promise.all([
      this.prisma.customer.findMany({
        select: { id: true, name: true, archivedAt: true, assignedRepId: true, accountOwnerName: true },
      }),
      allReceivables(this.prisma),
      quotesToFollowUp(this.prisma, book),
      this.prisma.$queryRaw<(Omit<QuoteTotals, 'rep'> & { rep: string | null })[]>(Prisma.sql`
        SELECT COALESCE("ownerId", upper(trim("ownerName"))) AS rep,
          count(*) FILTER (WHERE day BETWEEN ${period.from} AND ${period.to})::int AS quotes,
          COALESCE(sum(amount) FILTER (WHERE day BETWEEN ${period.from} AND ${period.to}), 0)::float8 AS quoted,
          count(*) FILTER (WHERE day BETWEEN ${before.from} AND ${before.to})::int AS before,
          COALESCE(sum(amount) FILTER (WHERE day BETWEEN ${before.from} AND ${before.to}), 0)::float8 AS "quotedBefore"
        FROM (SELECT *, ${day} AS day FROM "Quote" WHERE "archivedAt" IS NULL) q GROUP BY 1`),
      this.prisma.$queryRaw<(Omit<QuotedMonth, 'rep'> & { rep: string | null })[]>(Prisma.sql`
        SELECT COALESCE("ownerId", upper(trim("ownerName"))) AS rep, left(${day}, 7) AS month, sum(amount)::float8 AS quoted
        FROM "Quote" WHERE "archivedAt" IS NULL GROUP BY 1, 2`),
      this.prisma.$queryRaw<(Omit<ActivityTotals, 'rep'> & { rep: string | null })[]>(Prisma.sql`
        SELECT COALESCE("repId", upper(trim("repName"))) AS rep, count(*) FILTER (WHERE inside)::int AS activities,
          count(*) FILTER (WHERE inside AND type = 'CALL')::int AS calls,
          count(*) FILTER (WHERE inside AND type = 'VISIT')::int AS visits
        FROM (SELECT *, ${yardDaySql(Prisma.sql`"activityAt"`)} BETWEEN ${period.from} AND ${period.to} AS inside
          FROM "SalesActivity" WHERE "archivedAt" IS NULL AND NOT "automatic") a GROUP BY 1`),
    ]);
    const owners = customers.map((c) => ({ id: c.id, name: c.name, archived: Boolean(c.archivedAt), rep: repKey(c.assignedRepId, c.accountOwnerName) }));
    const keyed = <T extends { rep: string | null }>(rows: T[]) => rows.map((r) => ({ ...r, rep: r.rep || NO_REP }));
    const known = new Set([...owners, ...keyed(quotes), ...keyed(activities)].map((r) => r.rep));
    // Names are matched in any case, as in the lists.
    const asked = query.rep?.trim() || null;
    const rep = asked && !known.has(asked) ? asked.toUpperCase() : asked;
    const mine = rep ? { assigneeId: rep } : {};
    const [users, latest, openTasks] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: [...known] } }, select: { id: true, firstName: true, lastName: true } }),
      this.activities.list({ page: 1, pageSize: 6, repId: rep ?? undefined }),
      this.prisma.crmTask.findMany({
        where: { archivedAt: null, status: { in: [CrmRecordStatus.OPEN, CrmRecordStatus.PENDING, CrmRecordStatus.IN_PROGRESS] }, ...mine },
        orderBy: [{ dueAt: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
        take: 5,
        select: { id: true, title: true, dueAt: true, customer: { select: { name: true } } },
      }),
    ]);
    const names = new Map(users.map((u) => [u.id, `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim() || 'User']));
    return {
      data: {
        ...buildSummary({
          book,
          period,
          rep,
          customers: owners,
          balances,
          followUps: followUps.map((q) => ({ ...q, rep: repKey(q.ownerId, q.ownerName) })),
          quotes: keyed(quotes),
          quotedMonths: keyed(quotedMonths),
          activities: keyed(activities),
          names,
        }),
        latest: {
          total: latest.data.total,
          rows: latest.data.items.map((a) => ({
            id: a.id,
            type: a.type,
            day: yardYmd(a.activityAt),
            customer: a.customer?.name ?? a.sourceCustomer,
            contact: a.contact?.fullName ?? a.sourceContact,
            rep: a.rep ? `${a.rep.firstName ?? ''} ${a.rep.lastName ?? ''}`.trim() : a.repName,
            note: a.subject,
            notes: a.notes,
            channel: a.sourceChannel,
          })),
        },
        tasks: openTasks.map((t) => ({ id: t.id, title: t.title, due: t.dueAt ? yardYmd(t.dueAt) : null, customer: t.customer?.name ?? null })),
      },
    };
  }

  /** `manager`: what technicians send is for admins and supervisors only. */
  async notifications(manager: boolean) {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const [pendingEod, followUps, expiringQuotes, reminders, scheduledQuotes, helpCalls, safetyCalls, messages, declined, unanswered, timeEdits, timeOff] =
      await Promise.all([
      this.prisma.eodReport.count({
        where: {
          status: {
            in: [CrmRecordStatus.PENDING, CrmRecordStatus.DRAFT],
          },
        },
      }),
      this.prisma.salesActivity.count({
        where: {
          ...REP_ACTIVITY,
          ...followUpDue(),
        },
      }),
      this.prisma.quote.count({
        where: {
          archivedAt: null,
          status: { in: [CrmRecordStatus.SENT, CrmRecordStatus.OPEN] },
          expiresAt: {
            lte: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
            gte: startOfToday,
          },
        },
      }),
      this.prisma.salesActivity.count({ where: APP_REMINDER }),
      this.prisma.quote.count({
        where: {
          archivedAt: null,
          sentAt: null,
          scheduledSendAt: { not: null, lte: new Date() },
        },
      }),
      manager ? this.prisma.supervisorMessage.count({ where: { kind: 'JOB_HELP', doneAt: null } }) : 0,
      manager ? this.prisma.supervisorMessage.count({ where: { kind: 'JOB_HELP', doneAt: null, issueType: 'SAFETY_ISSUE' } }) : 0,
      manager ? this.prisma.supervisorMessage.count({ where: { kind: 'MESSAGE', doneAt: null } }) : 0,
      // As the work order list counts them, so the link opens the same jobs.
      manager ? this.workOrders.count({ status: 'OPEN', exceptions: 'DECLINED' }) : 0,
      manager ? this.workOrders.count({ status: 'OPEN', exceptions: 'NOT ANSWERED IN TIME' }) : 0,
      // Waiting for the office: not the ones waiting for the technician's answer.
      manager ? this.prisma.timeEditRequest.count({ where: { status: 'PENDING' } }) : 0,
      manager ? this.prisma.timeOffRequest.count({ where: WAITING_FOR_DECISION }) : 0,
    ]);

    const items = [
      helpCalls > 0
        ? {
            id: 'help-calls',
            title: `${helpCalls} open call${helpCalls === 1 ? '' : 's'} for help from technicians${safetyCalls ? `, ${safetyCalls} about safety` : ''}`,
            href: '/operations/tech-messages?state=open&kind=HELP',
          }
        : null,
      messages > 0
        ? {
            id: 'tech-messages',
            title: `${messages} open message${messages === 1 ? '' : 's'} from technicians`,
            href: '/operations/tech-messages?state=open&kind=MESSAGE',
          }
        : null,
      declined > 0
        ? {
            id: 'jobs-declined',
            title: `${declined} job${declined === 1 ? '' : 's'} declined by the technician: assign someone else`,
            href: '/operations/work-orders?status=OPEN&exceptions=DECLINED',
          }
        : null,
      unanswered > 0
        ? {
            id: 'jobs-not-answered',
            title: `${unanswered} job${unanswered === 1 ? '' : 's'} not answered in time by the technician`,
            href: '/operations/work-orders?status=OPEN&exceptions=NOT%20ANSWERED%20IN%20TIME',
          }
        : null,
      timeEdits > 0
        ? {
            id: 'time-edits',
            title: `${timeEdits} time correction${timeEdits === 1 ? '' : 's'} from technicians to decide`,
            href: '/hr/time-entries?tab=edit-requests&status=OPEN',
          }
        : null,
      timeOff > 0
        ? {
            id: 'time-off',
            title: `${timeOff} time off request${timeOff === 1 ? '' : 's'} to decide`,
            href: '/hr/time-off?status=PENDING',
          }
        : null,
      pendingEod > 0
        ? {
            id: 'eod-pending',
            title: `${pendingEod} EOD report(s) need attention`,
            href: '/crm/accountability?tab=daily',
          }
        : null,
      reminders > 0
        ? {
            id: 'app-reminders',
            title: `${reminders} in-app reminder(s) to reps still open`,
            href: '/crm/sales?automatic=waiting&period=all',
          }
        : null,
      followUps > 0
        ? {
            id: 'sales-followups',
            title: `${followUps} follow-up(s) due soon`,
            href: '/crm/sales?followUpStatus=DUE&period=all',
          }
        : null,
      expiringQuotes > 0
        ? {
            id: 'quotes-expiring',
            title: `${expiringQuotes} quote(s) expiring within 7 days`,
            href: '/crm/quotes',
          }
        : null,
      scheduledQuotes > 0
        ? {
            id: 'quotes-scheduled',
            title: `${scheduledQuotes} scheduled quote send(s) due`,
            href: '/crm/quotes',
          }
        : null,
    ].filter(Boolean);

    return { data: { items, count: items.length } };
  }
}
