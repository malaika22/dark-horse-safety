import { Injectable } from '@nestjs/common';
import {
  AccountStatus,
  CrmRecordStatus,
  ExpenseStatus,
  QuoteApprovalStatus,
  Prisma,
  SalesActivityType,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  yardDayEnd,
  yardDayRangeWhere,
  yardDayStart,
  yardTodayYmd,
  yardYmd,
} from '../../common/utils/yard-time.util';
import { openWorkOrderWhere } from '../common/open-jobs.util';
import {
  accountOwnerWhere,
  activityRepWhere,
  defaultRepRange,
  eodRepWhere,
  expenseRepWhere,
  latestRepDataAt,
  quoteOwnerWhere,
} from '../common/rep.util';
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

function countWeekdays(from: Date, to: Date) {
  let n = 0;
  const cur = startOfDay(from);
  const end = startOfDay(to);
  while (cur <= end) {
    const day = cur.getDay();
    if (day !== 0 && day !== 6) n += 1;
    cur.setDate(cur.getDate() + 1);
  }
  return Math.max(1, n);
}

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly netsuiteMapping: NetSuiteCustomerMappingService,
  ) {}

  private async loadSalesTargets(weeks: number) {
    type TargetRow = {
      targetActivities: number;
      targetCalls: number;
      targetVisits: number;
      targetQuotes: number;
      targetPipeline: unknown;
      targetEodPct: number;
    };
    const rows = await this.prisma.$queryRaw<TargetRow[]>`
      SELECT
        "targetActivities",
        "targetCalls",
        "targetVisits",
        "targetQuotes",
        "targetPipeline",
        "targetEodPct"
      FROM "CrmSyncState"
      WHERE "id" = 'crm'
      LIMIT 1
    `;
    const row = rows[0];
    const scale = Math.max(weeks, 0.2);
    const pipelineBase = Number(row?.targetPipeline ?? 150_000);
    return {
      activities: Math.max(
        1,
        Math.round((row?.targetActivities ?? 10) * scale),
      ),
      calls: Math.max(1, Math.round((row?.targetCalls ?? 15) * scale)),
      visits: Math.max(1, Math.round((row?.targetVisits ?? 8) * scale)),
      quotes: Math.max(1, Math.round((row?.targetQuotes ?? 6) * scale)),
      pipeline: Math.max(1, Math.round(pipelineBase * scale)),
      eodPct: row?.targetEodPct ?? 100,
      // false: no targets saved, the numbers above are only defaults.
      set: Boolean(row),
    };
  }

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

  async managerSalesSummary(params?: { from?: string; to?: string }) {
    // No range asked for: the last two weeks, or the two weeks up to the latest data when that is older.
    // Days are yard (Texas) days, "YYYY-MM-DD"; noon UTC stands for a day in the Date math below.
    const todayYmd = yardTodayYmd();
    const noon = (ymd: string) => new Date(`${ymd}T12:00:00Z`);
    const ymdOf = (d: Date) => d.toISOString().slice(0, 10);
    const range =
      params?.from || params?.to
        ? null
        : defaultRepRange(noon(todayYmd), await latestRepDataAt(this.prisma));
    const fromYmd = range
      ? yardYmd(range.from)
      : params?.from?.slice(0, 10) || ymdOf(new Date(noon(todayYmd).getTime() - 13 * 86400000));
    const toYmd = range ? yardYmd(range.to) : params?.to?.slice(0, 10) || todayYmd;
    const inRange = (field: string) => yardDayRangeWhere(field, fromYmd, toYmd);
    // The same range in SQL (see yardDayRangeWhere): date-only values (UTC midnight) count by their UTC day.
    const midnight = (ymd: string) => new Date(`${ymd}T00:00:00Z`);
    const afterTo = midnight(ymdOf(new Date(noon(toYmd).getTime() + 86400000)));
    const inRangeSql = (col: string) => {
      const c = Prisma.raw(col);
      return Prisma.sql`((${c} BETWEEN ${yardDayStart(fromYmd)} AND ${yardDayEnd(toYmd)} AND ${c} <> ${afterTo}) OR ${c} = ${midnight(fromYmd)})`;
    };
    const weekdayCount = countWeekdays(noon(fromYmd), noon(toYmd));

    const openQuoteStatuses: CrmRecordStatus[] = [
      CrmRecordStatus.DRAFT,
      CrmRecordStatus.SENT,
      CrmRecordStatus.OPEN,
      CrmRecordStatus.PENDING,
    ];

    const users = await this.prisma.user.findMany({
      where: {
        status: AccountStatus.ACTIVE,
        OR: [
          {
            salesActivities: {
              some: { archivedAt: null, ...inRange('activityAt') },
            },
          },
          {
            eodReports: { some: inRange('reportDate') },
          },
          {
            quotesOwned: {
              some: { archivedAt: null, ...inRange('createdAt') },
            },
          },
          // Open pipeline counts on the leaderboard, so its owners are listed even with no work in the range.
          {
            quotesOwned: {
              some: { archivedAt: null, status: { in: openQuoteStatuses } },
            },
          },
          {
            customersOwned: {
              some: { archivedAt: null },
            },
          },
        ],
      },
      select: { id: true, firstName: true, lastName: true },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
    // Reps with no login (handoff v8.7), by the same rule: work in the range, open quotes, or customers they own.
    const names = await this.prisma.$queryRaw<{ name: string }[]>`
      SELECT DISTINCT upper(trim(name)) AS name FROM (
        SELECT "repName" AS name FROM "SalesActivity"
          WHERE "repId" IS NULL AND "archivedAt" IS NULL AND ${inRangeSql('"activityAt"')}
        UNION ALL SELECT "repName" FROM "EodReport" WHERE "repId" IS NULL AND ${inRangeSql('"reportDate"')}
        UNION ALL SELECT "ownerName" FROM "Quote"
          WHERE "ownerId" IS NULL AND "archivedAt" IS NULL AND ${inRangeSql('"createdAt"')}
        UNION ALL SELECT "ownerName" FROM "Quote"
          WHERE "ownerId" IS NULL AND "archivedAt" IS NULL AND status::text IN (${Prisma.join(openQuoteStatuses)})
        UNION ALL SELECT "accountOwnerName" FROM "Customer" WHERE "assignedRepId" IS NULL AND "archivedAt" IS NULL) n
      WHERE trim(name) <> '' ORDER BY 1`;
    const reps = [
      ...users.map((u) => ({ id: u.id, name: shortRepName(u.firstName, u.lastName) })),
      ...names.map(({ name }) => ({ id: name, name })),
    ];

    const repRows = await Promise.all(
      reps.map(async (rep) => {
        const [
          activities,
          calls,
          visits,
          quotes,
          pipelineAgg,
          eodSubmitted,
        ] = await Promise.all([
          this.prisma.salesActivity.count({
            where: {
              AND: [activityRepWhere(rep.id), inRange('activityAt')],
              archivedAt: null,
            },
          }),
          this.prisma.salesActivity.count({
            where: {
              AND: [activityRepWhere(rep.id), inRange('activityAt')],
              archivedAt: null,
              type: SalesActivityType.CALL,
            },
          }),
          this.prisma.salesActivity.count({
            where: {
              AND: [activityRepWhere(rep.id), inRange('activityAt')],
              archivedAt: null,
              type: SalesActivityType.VISIT,
            },
          }),
          this.prisma.quote.count({
            where: {
              AND: [quoteOwnerWhere(rep.id), inRange('createdAt')],
              archivedAt: null,
            },
          }),
          this.prisma.quote.aggregate({
            where: {
              ...quoteOwnerWhere(rep.id),
              archivedAt: null,
              status: { in: openQuoteStatuses },
            },
            _sum: { amount: true },
          }),
          // EOD % is days filed over weekdays: several reports on one day count once.
          this.prisma.eodReport.findMany({
            where: {
              AND: [eodRepWhere(rep.id), inRange('reportDate')],
              status: {
                in: [
                  CrmRecordStatus.SUBMITTED,
                  CrmRecordStatus.COMPLETE,
                ],
              },
            },
            distinct: ['reportDate'],
            select: { reportDate: true },
          }),
        ]);
        const eodDays = new Set(eodSubmitted.map((r) => yardYmd(r.reportDate))).size;

        const pipeline =
          pipelineAgg._sum.amount == null
            ? 0
            : Number(pipelineAgg._sum.amount.toString());
        const eodPct = Math.round(
          (Math.min(eodDays, weekdayCount) / Math.max(weekdayCount, 1)) * 100,
        );

        return {
          id: rep.id,
          name: rep.name,
          activities,
          calls,
          visits,
          quotes,
          pipeline,
          eodPct,
        };
      }),
    );

    const totals = repRows.reduce(
      (acc, row) => {
        acc.activities += row.activities;
        acc.calls += row.calls;
        acc.visits += row.visits;
        acc.quotes += row.quotes;
        acc.pipeline += row.pipeline;
        acc.eodPctSum += row.eodPct;
        return acc;
      },
      {
        activities: 0,
        calls: 0,
        visits: 0,
        quotes: 0,
        pipeline: 0,
        eodPctSum: 0,
      },
    );

    const repCount = repRows.length;
    const teamEodAvg =
      repCount === 0 ? 0 : Math.round(totals.eodPctSum / repCount);

    // Weekly targets from CrmSyncState (seeded / settings), scaled to range.
    const weeks = Math.max(weekdayCount, 1) / 5;
    const targets = await this.loadSalesTargets(weeks);

    const repsWithTargets = repRows.map((row) => ({
      ...row,
      targets: { ...targets },
    }));

    return {
      data: {
        from: fromYmd,
        to: toYmd,
        latestData: range?.latest ?? false,
        repCount,
        kpis: {
          activities: totals.activities,
          calls: totals.calls,
          visits: totals.visits,
          quotes: totals.quotes,
          pipeline: totals.pipeline,
          eodPct: teamEodAvg,
        },
        targets,
        teamAvg: {
          activities: repCount ? totals.activities / repCount : 0,
          calls: repCount ? totals.calls / repCount : 0,
          visits: repCount ? totals.visits / repCount : 0,
          quotes: repCount ? totals.quotes / repCount : 0,
          pipeline: repCount ? totals.pipeline / repCount : 0,
          eodPct: teamEodAvg,
        },
        reps: repsWithTargets,
      },
    };
  }

  /** Does this user (or name-only rep) own any quote, activity, EOD, expense or account? */
  private async hasRepData(rep: string) {
    const found = await Promise.all([
      this.prisma.quote.findFirst({ where: quoteOwnerWhere(rep), select: { id: true } }),
      this.prisma.salesActivity.findFirst({ where: activityRepWhere(rep), select: { id: true } }),
      this.prisma.eodReport.findFirst({ where: eodRepWhere(rep), select: { id: true } }),
      this.prisma.expense.findFirst({ where: expenseRepWhere(rep), select: { id: true } }),
      this.prisma.customer.findFirst({ where: accountOwnerWhere(rep), select: { id: true } }),
    ]);
    return found.some(Boolean);
  }

  async repDashboard(
    userId: string,
    params?: { from?: string; to?: string; rep?: string },
  ) {
    // The signed-in user, or another rep: a user id, or the name of a rep with no login.
    const askedRep = params?.rep?.trim();
    const rep = askedRep || userId;
    const [summary, ownsData] = await Promise.all([
      this.managerSalesSummary(params),
      this.hasRepData(rep),
    ]);
    // Signed in but not a rep (e.g. an admin): the "My" cards show the team instead of zeros.
    const team = !askedRep && !ownsData;
    const inRange = (field: string) => yardDayRangeWhere(field, summary.data.from, summary.data.to);
    const quoteWhere = team ? {} : quoteOwnerWhere(rep);
    const eodWhere = team ? {} : eodRepWhere(rep);
    const activityWhere = team ? {} : activityRepWhere(rep);
    const accountWhere = team
      ? { OR: [{ assignedRepId: { not: null } }, { accountOwnerName: { not: null } }] }
      : accountOwnerWhere(rep);
    const expenseWhere = team ? {} : expenseRepWhere(rep);

    // "Today" is the yard (Texas) day.
    const todayYmd = yardTodayYmd();
    const isToday = (field: string) => yardDayRangeWhere(field, todayYmd, todayYmd);

    const openQuoteStatuses: CrmRecordStatus[] = [
      CrmRecordStatus.DRAFT,
      CrmRecordStatus.SENT,
      CrmRecordStatus.OPEN,
      CrmRecordStatus.PENDING,
    ];

    const me = await this.prisma.user.findUnique({
      where: { id: rep },
      select: { id: true, firstName: true, lastName: true },
    });

    const [
      quotesSent,
      quotesWon,
      quotesLost,
      quotesTotal,
      pipelineAgg,
      eodToday,
      tasksDueToday,
      tasksOverdue,
      calendarToday,
      accounts,
      expenseClosedAgg,
      expensePending,
      expenseMissingNotes,
      eodInRange,
      accountsTotal,
    ] = await Promise.all([
      this.prisma.quote.count({
        where: {
          AND: [quoteWhere, inRange('createdAt')],
          archivedAt: null,
          status: {
            in: [
              CrmRecordStatus.SENT,
              CrmRecordStatus.OPEN,
              CrmRecordStatus.WON,
            ],
          },
        },
      }),
      this.prisma.quote.count({
        where: {
          AND: [quoteWhere, inRange('createdAt')],
          archivedAt: null,
          OR: [
            { status: CrmRecordStatus.WON },
            { approvalStatus: QuoteApprovalStatus.APPROVED },
          ],
        },
      }),
      this.prisma.quote.count({
        where: {
          AND: [quoteWhere, inRange('createdAt')],
          archivedAt: null,
          OR: [
            { status: CrmRecordStatus.LOST },
            { approvalStatus: QuoteApprovalStatus.REJECTED },
          ],
        },
      }),
      this.prisma.quote.count({
        where: {
          AND: [quoteWhere, inRange('createdAt')],
          archivedAt: null,
        },
      }),
      this.prisma.quote.aggregate({
        where: {
          AND: [quoteWhere],
          archivedAt: null,
          status: { in: openQuoteStatuses },
        },
        _sum: { amount: true },
      }),
      this.prisma.eodReport.findFirst({
        where: {
          AND: [eodWhere, isToday('reportDate')],
        },
        orderBy: { submittedAt: 'desc' },
        select: {
          status: true,
          submittedAt: true,
        },
      }),
      this.prisma.salesActivity.findMany({
        where: {
          AND: [activityWhere, isToday('followUpAt')],
          archivedAt: null,
        },
        include: {
          customer: { select: { name: true } },
        },
        orderBy: { followUpAt: 'asc' },
        take: 20,
      }),
      this.prisma.salesActivity.findMany({
        where: {
          AND: [activityWhere],
          archivedAt: null,
          followUpAt: { lt: yardDayStart(todayYmd), not: null },
          status: { not: CrmRecordStatus.COMPLETE },
        },
        include: {
          customer: { select: { name: true } },
        },
        orderBy: { followUpAt: 'asc' },
        take: 20,
      }),
      this.prisma.salesActivity.findMany({
        where: {
          AND: [activityWhere, isToday('activityAt')],
          archivedAt: null,
        },
        include: {
          customer: { select: { name: true } },
        },
        orderBy: { activityAt: 'asc' },
        take: 30,
      }),
      this.prisma.customer.findMany({
        where: {
          AND: [accountWhere],
          archivedAt: null,
        },
        select: {
          id: true,
          name: true,
          status: true,
          updatedAt: true,
          quotes: {
            where: {
              archivedAt: null,
              status: { in: openQuoteStatuses },
            },
            select: { amount: true },
          },
          activities: {
            where: { archivedAt: null },
            orderBy: { activityAt: 'desc' },
            take: 1,
            select: { activityAt: true },
          },
        },
        orderBy: { name: 'asc' },
        take: 25,
      }),
      this.prisma.expense.aggregate({
        where: {
          AND: [expenseWhere, inRange('expenseDate')],
          archivedAt: null,
          status: {
            in: [
              ExpenseStatus.APPROVED,
              ExpenseStatus.PENDING,
              ExpenseStatus.NEEDS_REVIEW,
              ExpenseStatus.MISSING_RECEIPT,
            ],
          },
        },
        _sum: { amount: true },
      }),
      this.prisma.expense.count({
        where: {
          AND: [expenseWhere, inRange('expenseDate')],
          archivedAt: null,
          status: ExpenseStatus.PENDING,
        },
      }),
      this.prisma.expense.count({
        where: {
          AND: [expenseWhere, inRange('expenseDate')],
          archivedAt: null,
          status: ExpenseStatus.MISSING_RECEIPT,
        },
      }),
      this.prisma.eodReport.count({
        where: { AND: [eodWhere, inRange('reportDate')] },
      }),
      this.prisma.customer.count({ where: { AND: [accountWhere], archivedAt: null } }),
    ]);

    const pipeline =
      pipelineAgg._sum.amount == null
        ? 0
        : Number(pipelineAgg._sum.amount.toString());
    const quotesClosed = quotesWon + quotesLost;
    // No win rate until a quote is marked won or lost (imported quotes carry no outcome, so all read SENT).
    const winRate = quotesClosed === 0 ? null : Math.round((quotesWon / quotesClosed) * 100);

    // A rep's saved weekly pipeline target; none for the team or when no target was ever set.
    const teamTargets = await this.loadSalesTargets(1);
    const pipelineTarget = !team && teamTargets.set ? teamTargets.pipeline : null;
    const pipelinePct =
      pipelineTarget == null
        ? null
        : Math.min(100, Math.round((pipeline / pipelineTarget) * 100));

    const eodDone =
      eodToday?.status === CrmRecordStatus.SUBMITTED ||
      eodToday?.status === CrmRecordStatus.COMPLETE;
    // No EOD is due on a yard Saturday or Sunday: not "MISSING".
    const weekend = [0, 6].includes(new Date(`${todayYmd}T12:00:00Z`).getUTCDay());

    const leaderboard = [...summary.data.reps].sort(
      (a, b) => b.activities - a.activities || b.pipeline - a.pipeline,
    );

    const myRankIdx = team ? -1 : leaderboard.findIndex((r) => r.id === rep);
    const myRank = myRankIdx >= 0 ? myRankIdx + 1 : null;

    const mapTask = (
      a: (typeof tasksDueToday)[number],
      kind: 'today' | 'overdue',
    ) => ({
      id: a.id,
      kind,
      title: (a.subject ?? a.type ?? 'Follow-up').toUpperCase(),
      customer: a.customer?.name ?? null,
      dueAt: a.followUpAt?.toISOString() ?? null,
    });

    return {
      data: {
        from: summary.data.from,
        to: summary.data.to,
        latestData: summary.data.latestData,
        // 'team': the signed-in user has no rep data, so the KPI cards are team totals.
        scope: team ? ('team' as const) : ('rep' as const),
        // ?rep= names no user and no rep in the data: the page says so instead of showing zeros.
        unknownRep: Boolean(askedRep) && !me && !ownsData,
        me: {
          id: rep,
          name: me ? shortRepName(me.firstName, me.lastName) : rep.toUpperCase(),
        },
        rank: myRank,
        kpis: {
          pipeline,
          pipelineTarget,
          pipelinePct,
          quotesSent,
          quotesWon,
          quotesClosed,
          winRate,
          eodStatus: eodDone ? 'DONE' : eodToday ? 'PENDING' : weekend ? 'WEEKEND' : 'MISSING',
          eodSubmittedAt: eodToday?.submittedAt?.toISOString() ?? null,
          eodInRange,
          tasksToday: tasksDueToday.length,
          overdue: tasksOverdue.length,
        },
        accountsTotal,
        leaderboard,
        tasks: {
          today: tasksDueToday.map((a) => mapTask(a, 'today')),
          overdue: tasksOverdue.map((a) => mapTask(a, 'overdue')),
        },
        calendar: calendarToday.map((a) => ({
          id: a.id,
          activityAt: a.activityAt.toISOString(),
          type: a.type,
          subject: a.subject,
          customer: a.customer?.name ?? null,
          hasFollowUp: Boolean(a.followUpAt),
        })),
        expenses: {
          submittedThisCycle:
            expenseClosedAgg._sum.amount == null
              ? 0
              : Number(expenseClosedAgg._sum.amount.toString()),
          pendingApproval: expensePending,
          missingReceipts: expenseMissingNotes,
        },
        accounts: accounts.map((c) => {
          const accountPipeline = c.quotes.reduce(
            (sum, q) =>
              sum + (q.amount == null ? 0 : Number(q.amount.toString())),
            0,
          );
          return {
            id: c.id,
            name: c.name,
            status: c.status,
            pipeline: accountPipeline,
            lastActivityAt:
              c.activities[0]?.activityAt?.toISOString() ?? null,
          };
        }),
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
