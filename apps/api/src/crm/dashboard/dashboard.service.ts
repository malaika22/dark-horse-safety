import { Injectable } from '@nestjs/common';
import {
  CrmRecordStatus,
  QuoteApprovalStatus,
  Prisma,
  SalesActivityType,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { yardYmd } from '../../common/utils/yard-time.util';
import { openWorkOrderWhere } from '../common/open-jobs.util';
import { previousPeriod } from '../../common/utils/period.util';
import { loadBook } from '../common/customer-book';
import { yardDaySql } from '../common/job-billing';
import { allReceivables } from '../customers/receivables';
import { quotesToFollowUp } from '../quotes/quote-follow-up';
import { SalesActivitiesService } from '../sales-activities/sales-activities.service';
import {
  buildSummary,
  NO_REP,
  repKey,
  summaryPeriod,
  type ActivityTotals,
  type QuoteTotals,
  type SummaryQuery,
} from './crm-summary';
import { NetSuiteCustomerMappingService } from '../netsuite-customer-mapping/netsuite-customer-mapping.service';

function startOfDay(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

function shortRepName(firstName?: string | null, lastName?: string | null) {
  const first = (firstName ?? '').trim();
  const last = (lastName ?? '').trim();
  if (first && last) return `${first.charAt(0)}. ${last}`.toUpperCase();
  if (last) return last.toUpperCase();
  if (first) return first.toUpperCase();
  return 'UNKNOWN';
}

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly netsuiteMapping: NetSuiteCustomerMappingService,
    private readonly activities: SalesActivitiesService,
  ) {}

  async overview() {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const [
      syncState,
      customersTotal,
      customersActive,
      customersArchived,
      customersNeedsReview,
      eodToday,
      eodSubmittedWeek,
      eodPending,
      activitiesWeek,
      callsWeek,
      visitsWeek,
      meetingsWeek,
      followUpsPending,
      quotesDraft,
      quotesSent,
      quotesApproved,
      quotesExpired,
      quotesWon,
      recentActivities,
      openPipeline,
      msaCustomers,
      weekActivitiesByRep,
      customersOpenJobs,
    ] = await Promise.all([
      this.prisma.crmSyncState.findUnique({ where: { id: 'crm' } }),
      this.prisma.customer.count({ where: { archivedAt: null } }),
      this.prisma.customer.count({
        where: { archivedAt: null, status: CrmRecordStatus.ACTIVE },
      }),
      this.prisma.customer.count({ where: { archivedAt: { not: null } } }),
      this.prisma.customer.count({
        where: { archivedAt: null, status: CrmRecordStatus.NEEDS_REVIEW },
      }),
      this.prisma.eodReport.count({
        where: { reportDate: { gte: startOfToday } },
      }),
      this.prisma.eodReport.count({
        where: {
          submittedAt: { gte: weekAgo },
          status: { in: [CrmRecordStatus.SUBMITTED, CrmRecordStatus.COMPLETE] },
        },
      }),
      this.prisma.eodReport.count({
        where: {
          status: {
            in: [CrmRecordStatus.PENDING, CrmRecordStatus.IN_PROGRESS],
          },
        },
      }),
      this.prisma.salesActivity.count({
        where: { archivedAt: null, activityAt: { gte: weekAgo } },
      }),
      this.prisma.salesActivity.count({
        where: {
          archivedAt: null,
          activityAt: { gte: weekAgo },
          type: SalesActivityType.CALL,
        },
      }),
      this.prisma.salesActivity.count({
        where: {
          archivedAt: null,
          activityAt: { gte: weekAgo },
          type: SalesActivityType.VISIT,
        },
      }),
      this.prisma.salesActivity.count({
        where: {
          archivedAt: null,
          activityAt: { gte: weekAgo },
          type: SalesActivityType.MEETING,
        },
      }),
      this.prisma.salesActivity.count({
        where: {
          archivedAt: null,
          followUpAt: { not: null, gte: startOfToday },
        },
      }),
      this.prisma.quote.count({
        where: { archivedAt: null, status: CrmRecordStatus.DRAFT },
      }),
      this.prisma.quote.count({
        where: { archivedAt: null, status: CrmRecordStatus.SENT },
      }),
      this.prisma.quote.count({
        where: {
          archivedAt: null,
          OR: [
            { status: CrmRecordStatus.OPEN },
            { approvalStatus: QuoteApprovalStatus.APPROVED },
          ],
        },
      }),
      this.prisma.quote.count({
        where: { archivedAt: null, status: CrmRecordStatus.EXPIRED },
      }),
      this.prisma.quote.count({
        where: { archivedAt: null, status: CrmRecordStatus.WON },
      }),
      this.prisma.salesActivity.findMany({
        where: { archivedAt: null },
        orderBy: { activityAt: 'desc' },
        take: 8,
        include: {
          customer: { select: { name: true } },
          contact: { select: { fullName: true } },
          rep: { select: { firstName: true, lastName: true } },
        },
      }),
      this.prisma.quote.aggregate({
        where: {
          archivedAt: null,
          status: {
            in: [
              CrmRecordStatus.DRAFT,
              CrmRecordStatus.SENT,
              CrmRecordStatus.OPEN,
              CrmRecordStatus.PENDING,
            ],
          },
        },
        _sum: { amount: true },
      }),
      this.prisma.customer.findMany({
        where: {
          archivedAt: null,
          msaOnFile: true,
          msaExpiry: { not: null },
        },
        select: {
          id: true,
          name: true,
          code: true,
          msaExpiry: true,
        },
        orderBy: { msaExpiry: 'asc' },
        take: 40,
      }),
      this.prisma.salesActivity.findMany({
        where: { archivedAt: null, activityAt: { gte: weekAgo } },
        select: {
          type: true,
          repId: true,
          repName: true,
          rep: { select: { id: true, firstName: true, lastName: true } },
        },
      }),
      this.prisma.workOrder.count({ where: openWorkOrderWhere() }),
    ]);

    const pipelineSum = openPipeline._sum.amount;
    const pipelineValue =
      pipelineSum == null ? 0 : Number(pipelineSum.toString());
    const syncedAt = (syncState?.syncedAt ?? new Date()).toISOString();

    const renewalHorizon = new Date(startOfToday);
    renewalHorizon.setDate(renewalHorizon.getDate() + 90);
    const msaRenewals = msaCustomers
      .filter((c) => c.msaExpiry && c.msaExpiry <= renewalHorizon)
      .slice(0, 8)
      .map((c) => {
        const expiry = c.msaExpiry!;
        const expired = expiry < startOfToday;
        const days = Math.ceil(
          (expiry.getTime() - startOfToday.getTime()) / (24 * 60 * 60 * 1000),
        );
        return {
          id: c.id,
          customer: c.name,
          code: c.code,
          expiresAt: expiry.toISOString(),
          status: expired
            ? 'EXPIRED'
            : days <= 30
              ? 'DUE SOON'
              : 'UPCOMING',
          detail: expired
            ? `Expired ${Math.abs(days)}d ago`
            : `Due in ${days}d`,
        };
      });

    const repAgg = new Map<
      string,
      {
        id: string;
        name: string;
        activities: number;
        calls: number;
        visits: number;
      }
    >();
    for (const a of weekActivitiesByRep) {
      // A rep with no login is known by name only.
      const id = a.rep ? a.rep.id : a.repName?.trim().toUpperCase();
      if (!id) continue;
      const existing = repAgg.get(id) ?? {
        id,
        name: a.rep ? shortRepName(a.rep.firstName, a.rep.lastName) : id,
        activities: 0,
        calls: 0,
        visits: 0,
      };
      existing.activities += 1;
      if (a.type === SalesActivityType.CALL) existing.calls += 1;
      if (a.type === SalesActivityType.VISIT) existing.visits += 1;
      repAgg.set(id, existing);
    }
    const repPerformance = Array.from(repAgg.values())
      .sort((a, b) => b.activities - a.activities)
      .slice(0, 3);

    return {
      data: {
        customers: {
          total: customersTotal,
          active: customersActive,
          openJobs: customersOpenJobs,
          archived: customersArchived,
          needsReview: customersNeedsReview,
        },
        eod: {
          today: eodToday,
          submitted: eodSubmittedWeek,
          pending: eodPending,
          activities: activitiesWeek,
          pipeline: pipelineValue,
        },
        sales: {
          thisWeek: activitiesWeek,
          calls: callsWeek,
          visits: visitsWeek,
          meetings: meetingsWeek,
          followUps: followUpsPending,
        },
        quotes: {
          draft: quotesDraft,
          sent: quotesSent,
          approved: quotesApproved,
          expired: quotesExpired,
          converted: quotesWon,
          openPipeline: pipelineValue,
        },
        recentSales: recentActivities.map((a) => ({
          id: a.id,
          code: a.activityCode,
          type: a.type,
          subject: a.subject,
          customer: a.customer?.name ?? null,
          contact: a.contact?.fullName ?? null,
          rep: [a.rep?.firstName, a.rep?.lastName].filter(Boolean).join(' ') || a.repName || null,
          activityAt: a.activityAt,
          outcome: a.outcome,
          status: a.status,
        })),
        msaRenewals,
        repPerformance,
        syncedAt,
      },
    };
  }

  /** The CRM dashboard page. Everything is summed from the customer book, so its numbers and the lists agree. */
  async summary(query: SummaryQuery) {
    const book = await loadBook(this.prisma);
    const period = summaryPeriod(query, book);
    const before = previousPeriod(period, book.calendar) ?? { from: '', to: '' };
    const day = yardDaySql(Prisma.sql`"createdAt"`);
    const [customers, balances, followUps, quotes, activities] = await Promise.all([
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
      this.prisma.$queryRaw<(Omit<ActivityTotals, 'rep'> & { rep: string | null })[]>(Prisma.sql`
        SELECT COALESCE("repId", upper(trim("repName"))) AS rep, count(*) FILTER (WHERE inside)::int AS activities,
          count(*) FILTER (WHERE inside AND type = 'CALL')::int AS calls,
          count(*) FILTER (WHERE inside AND type = 'VISIT')::int AS visits
        FROM (SELECT *, ${yardDaySql(Prisma.sql`"activityAt"`)} BETWEEN ${period.from} AND ${period.to} AS inside
          FROM "SalesActivity" WHERE "archivedAt" IS NULL) a GROUP BY 1`),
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

  async sync() {
    const now = new Date();
    const nsSync = await this.netsuiteMapping.syncNow();
    await this.prisma.crmSyncState.upsert({
      where: { id: 'crm' },
      create: { id: 'crm', syncedAt: now },
      update: { syncedAt: now },
    });
    const overview = await this.overview();
    return {
      data: {
        ...overview.data,
        ok: true,
        netsuite: nsSync.data,
      },
    };
  }

  async notifications() {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const [pendingEod, followUps, expiringQuotes, eodPushFollowups, scheduledQuotes] =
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
          archivedAt: null,
          followUpAt: { not: null, lte: new Date(Date.now() + 24 * 60 * 60 * 1000) },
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
      this.prisma.salesActivity.count({
        where: {
          archivedAt: null,
          subject: { startsWith: 'EOD' },
          status: CrmRecordStatus.PENDING,
          followUpAt: { not: null, lte: new Date() },
        },
      }),
      this.prisma.quote.count({
        where: {
          archivedAt: null,
          sentAt: null,
          scheduledSendAt: { not: null, lte: new Date() },
        },
      }),
    ]);

    const items = [
      pendingEod > 0
        ? {
            id: 'eod-pending',
            title: `${pendingEod} EOD report(s) need attention`,
            href: '/crm/eod-reports',
          }
        : null,
      eodPushFollowups > 0
        ? {
            id: 'eod-push',
            title: `${eodPushFollowups} EOD in-app reminder(s)`,
            href: '/crm/sales',
          }
        : null,
      followUps > 0
        ? {
            id: 'sales-followups',
            title: `${followUps} follow-up(s) due soon`,
            href: '/crm/sales',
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
