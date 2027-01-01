import { Injectable, NotFoundException } from '@nestjs/common';
import {
  HrGpsFlagDecision,
  TimeEditRequestStatus,
  type PayCycle,
} from '@prisma/client';
import { isAdmin } from '../../auth/guards/admin.guard';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { yardTodayYmd } from '../../common/utils/yard-time.util';
import { customerFigures, loadBook, type Range } from '../../crm/common/customer-book';
import { billedByDay, billedByKind } from '../../crm/common/job-billing';
import { allReceivables, owedFigures } from '../../crm/customers/receivables';
import { SHORT, totalOf } from '../../crm/dashboard/crm-summary';
import { quotesToFollowUp } from '../../crm/quotes/quote-follow-up';
import { jobsMissingPo } from '../../crm/work-orders/job-po';
import { WorkOrdersService } from '../../crm/work-orders/work-orders.service';
import { AssetsService, checkoutBlocks } from '../../fleet/assets/assets.service';
import { grossPayroll } from '../../hr/dashboard/gross-payroll';
import { cycleStatus, cycleStatusLabel, dashboardCycle, paidDates } from '../../hr/pay-cycle/cycle-calendar';
import { PrismaService } from '../../prisma/prisma.service';
import { lastRecordable } from '../../safety/records/safety-live.sync';
import { SafetyOpsService } from '../../safety/records/safety-ops.service';
import { safetyIncidents } from '../../safety/records/safety-records.service';
import { billingToDo } from '../finance/billing-list';
import type { ReviewKind, ReviewState } from '../review/review.dto';
import { ReviewService } from '../review/review.service';
import { cycleGaps, cycleJobs, cycleTime, hoursByDay, jobsNamed, dailyFigures, tally, timeTotals } from './cycle-work';

/** Pay cycles in the chart of the main dashboard: half a year. */
const CHART_CYCLES = 13;
const TOP = 10;

const ymd = (date: Date) => date.toISOString().slice(0, 10);
const daysOf = (cycle: Pick<PayCycle, 'startDate' | 'endDate'>): Range => ({ from: ymd(cycle.startDate), to: ymd(cycle.endDate) });

/** The Main and the Operations dashboard. Numbers of the cycle come from cycle-work and the CRM's customer book. */
@Injectable()
export class OpsDashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workOrders: WorkOrdersService,
    private readonly assets: AssetsService,
    private readonly safety: SafetyOpsService,
    private readonly review: ReviewService,
  ) {}

  /** Every pay cycle, newest first, for the cycle pickers. */
  async cycles() {
    const rows = await this.prisma.payCycle.findMany({
      orderBy: { startDate: 'desc' },
      select: { id: true, code: true, startDate: true, endDate: true, status: true, closedAt: true },
    });
    const today = yardTodayYmd();
    const paid = await paidDates(this.prisma);
    return {
      data: rows.map((c) => ({
        id: c.id,
        code: c.code,
        startDate: c.startDate.toISOString(),
        endDate: c.endDate.toISOString(),
        status: cycleStatusLabel(cycleStatus(c, today, paid.get(c.code)), paid.get(c.code)),
      })),
    };
  }

  private async cycleOf(cycleId?: string) {
    const { cycle, period } = await dashboardCycle(this.prisma, new Date(), cycleId);
    if (!cycle || !period) throw new NotFoundException('No pay cycle is set up yet');
    return { cycle, period, days: daysOf(cycle) };
  }

  /** Main dashboard: how the business did in a pay cycle, and what needs a decision. Gross payroll is in it for admins only. */
  async main(user: Pick<AuthUser, 'id'>, cycleId?: string) {
    const { cycle, period, days } = await this.cycleOf(cycleId);
    const cycles = await this.prisma.payCycle.findMany({ where: { startDate: { lte: cycle.startDate } }, orderBy: { startDate: 'desc' }, take: CHART_CYCLES });
    const previous = cycles.at(1);
    const [admin, book, jobs, time, timeBefore, balances, customers] = await Promise.all([
      isAdmin(this.prisma, user.id),
      loadBook(this.prisma),
      cycleJobs(this.prisma, days),
      cycleTime(this.prisma, days),
      previous ? cycleTime(this.prisma, daysOf(previous)) : [],
      allReceivables(this.prisma),
      this.prisma.customer.findMany({ select: { id: true, name: true } }),
    ]);
    const [followUps, worked] = await Promise.all([
      quotesToFollowUp(this.prisma, book),
      hoursByDay(this.prisma, { from: daysOf(cycles.at(-1) ?? cycle).from, to: days.to }),
    ]);
    // One after the other: each reads its cycle's sealed pay.
    const pay: Array<Awaited<ReturnType<typeof grossPayroll>>> = [];
    if (admin) for (const c of cycles) pay.push(await grossPayroll(this.prisma, c));
    const [gross, grossBefore] = pay;

    const names = new Map(customers.map((c) => [c.id, c.name]));
    const name = (id: string) => names.get(id) ?? 'Customer';
    const bars = cycles.map((c) => ({ id: c.id, ...daysOf(c), ...totalOf(customerFigures(book, daysOf(c)).values()) }));
    const [now, before] = bars;
    const hoursIn = ({ from, to }: Range) => Math.round(worked.reduce((sum, row) => (row.day >= from && row.day <= to ? sum + row.hours : sum), 0) * 100) / 100;
    const hours = timeTotals(time);
    const { owed, overdue, late } = owedFigures([...balances].filter(([id]) => names.has(id)));
    const working = [...customerFigures(book, days)].filter(([, f]) => f.jobs).sort(([, a], [, b]) => (b.billed ?? -1) - (a.billed ?? -1) || b.jobs - a.jobs);
    return {
      data: {
        period,
        days,
        previous: previous ? daysOf(previous) : null,
        tiles: {
          billed: { value: now.billed, before: before?.billed ?? null },
          jobs: { value: now.jobs, before: before?.jobs || null },
          hours: { value: hours.hours, people: hours.people.length, before: timeTotals(timeBefore).hours || null },
          owed,
          overdue,
        },
        ...(gross ? { gross: { value: gross.total, before: grossBefore?.total ?? null, source: gross.source, people: gross.techs, withoutPay: gross.withoutPay, chart: pay.map((p) => p.total).reverse() } } : {}),
        chart: bars.map((bar) => ({ ...bar, hours: hoursIn(bar) })).reverse(),
        attention: {
          ...cycleGaps(jobs),
          overdue: {
            total: overdue.customers,
            amount: overdue.amount,
            rows: late.slice(0, SHORT).map(([id, b]) => ({ id, name: name(id), overdue: b.overdue, days: b.daysOverdue })),
          },
          quotes: {
            total: followUps.length,
            amount: followUps.reduce((sum, q) => sum + q.amount, 0),
            rows: followUps.slice(0, SHORT).map((q) => ({ id: q.id, number: q.quoteNumber, amount: q.amount, day: q.day, customer: name(q.customerId) })),
          },
        },
        customers: {
          total: working.length,
          rows: working.slice(0, TOP).map(([id, f]) => ({ id, name: name(id), ...f, hours: hours.byCustomer.get(id) ?? null })),
        },
      },
    };
  }

  /** The main dashboard's "Now": what keeps equipment in the yard, and safety. Its own call, so the page doesn't wait for it. */
  async now(user: Pick<AuthUser, 'id'>) {
    const [admin, assets] = await Promise.all([isAdmin(this.prisma, user.id), this.assets.catalog()]);
    // One row per asset and issue; the Assets list filters the same assets by issue, as from the Fleet dashboard.
    const blocked = assets.flatMap((asset) => asset.exceptions.flatMap((exception) => checkoutBlocks([exception]).map((words) => ({ ...asset, exception, words }))));
    const issues = tally(blocked.map((item) => item.exception)).map(({ id, n }) => {
      const rows = blocked.filter((item) => item.exception === id);
      return { id, words: rows[0].words, assets: n, names: rows.slice(0, 3).map((item) => ({ code: item.assetCode, name: item.name })) };
    });
    const actions = this.safety.actions({ view: 'open' }, admin);
    return {
      data: {
        fleet: { assets: new Set(blocked.map((item) => item.assetCode)).size, issues },
        safety: {
          recordable: lastRecordable(safetyIncidents()),
          actions: {
            total: actions.total,
            overdue: actions.summary.overdue,
            // Injury text is for admins: for everybody else the row says where the action comes from.
            rows: actions.items.slice(0, SHORT).map((a) => ({ id: a.id, text: a.restricted && !admin ? null : a.description, from: a.sourceRef, day: a.assignedOn, overdueDays: a.overdueDays })),
          },
        },
      },
    };
  }

  /** Operations dashboard: what waits for the office, and the work of a pay cycle. */
  async operations(cycleId?: string) {
    const { period, days } = await this.cycleOf(cycleId);
    const [waiting, dispatch, jobs, time, billed, billedDays, hourDays] = await Promise.all([
      this.waiting(),
      this.dispatch(),
      cycleJobs(this.prisma, days),
      cycleTime(this.prisma, days),
      billedByKind(this.prisma, days),
      billedByDay(this.prisma, days),
      hoursByDay(this.prisma, days),
    ]);
    const { hours, people } = timeTotals(time);
    const most = people.slice(0, TOP);
    const [noPo, names] = await Promise.all([
      jobsMissingPo(this.prisma, { id: { in: jobs.map((job) => job.id) } }),
      this.prisma.employee.findMany({ where: { id: { in: most.map((p) => p.id) } }, select: { id: true, firstName: true, lastName: true } }),
    ]);
    const nameOf = new Map(names.map((p) => [p.id, `${p.firstName} ${p.lastName}`.trim()]));
    return {
      data: {
        period,
        days,
        waiting,
        dispatch,
        jobs: { total: jobs.length, byStatus: tally(jobs.map((job) => job.state)) },
        billed,
        hours: { total: hours, people: people.length },
        attention: { ...cycleGaps(jobs), noPo: jobsNamed(jobs.filter((job) => noPo.has(job.id))) },
        perDay: tally(jobs.map((job) => job.day)),
        daily: dailyFigures(days, jobs, billedDays, hourDays),
        people: most.map((p) => ({ ...p, name: nameOf.get(p.id) ?? 'Employee' })),
        types: tally(jobs.flatMap((job) => [...new Set(job.types)])).slice(0, TOP),
      },
    };
  }

  /** The office's queues, each counted by the rule of the list it opens. Empty ones are left out. */
  private async waiting() {
    const all = this.review.counts();
    const review = async (kind: ReviewKind, state: ReviewState = 'waiting') => (await all).find((row) => row.kind === kind && row.state === state)?.n ?? 0;
    // The Billing page's own counts.
    const billing = billingToDo(this.prisma);
    const queues = {
      FORMS: review('form'),
      FORM_CORRECTIONS: review('correction'),
      CLOSEOUTS: review('closeout'),
      CLOSEOUTS_HELD: review('closeout', 'held'),
      TICKETS: review('ticket'),
      READY_TO_INVOICE: billing.then((n) => n.ready),
      HELD_FOR_PO: billing.then((n) => n.po),
      NO_TICKET: billing.then((n) => n.noTicket),
      EXTRA_FORMS: review('request'),
      TIME_EDITS: this.prisma.timeEditRequest.count({ where: { status: { in: [TimeEditRequestStatus.PENDING, TimeEditRequestStatus.NEEDS_CLARIFICATION] } } }),
      GPS_FLAGS: this.prisma.hrGpsFlag.count({ where: { decision: { in: [HrGpsFlagDecision.PENDING, HrGpsFlagDecision.MORE_INFO] } } }),
    };
    return filled(queues);
  }

  /** Jobs still to be worked, counted by the work order list. Those with nothing in them are left out. */
  private dispatch() {
    const count = (query: { status: string; exceptions?: string }) => this.workOrders.count(query);
    return filled({
      NEEDS_TECHNICIAN: count({ status: 'OPEN', exceptions: 'UNASSIGNED' }),
      DECLINED: count({ status: 'OPEN', exceptions: 'DECLINED' }),
      NO_ANSWER: count({ status: 'OPEN', exceptions: 'NO ANSWER' }),
      IN_PROGRESS: count({ status: 'IN_PROGRESS' }),
      ON_HOLD: count({ status: 'ON_HOLD' }),
    });
  }
}

async function filled<K extends string>(counts: Record<K, Promise<number>>) {
  const rows = await Promise.all((Object.keys(counts) as K[]).map(async (id) => ({ id, count: await counts[id] })));
  return rows.filter((row) => row.count);
}
