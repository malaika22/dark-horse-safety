import { Prisma } from '@prisma/client';
import { yardDaySql } from '../../crm/common/job-billing';
import { jobsNotBilled } from '../../crm/work-orders/job-list';
import { yardYmd } from '../../common/utils/yard-time.util';
import { dashboardCycle } from '../../hr/pay-cycle/cycle-calendar';
import type { PrismaService } from '../../prisma/prisma.service';
import { STATE_IS } from '../invoices/invoice-state';
import { invoiceTickets, ticketView } from '../invoices/invoice-tickets';
import {
  chargedWords,
  FACT_COLUMNS,
  jobsHeldForPo,
  standing,
  thingsToCheck,
  ticketFacts,
  type HoursResult,
  type TicketFacts,
} from '../common/ticket-billing';

/**
 * The views of the Billing page. Work to do comes from this app's tickets and looks at every date, so old work can't hide;
 * the others keep to the chosen days. `noticket` lists jobs, not tickets, so it is not in VIEWS.
 */
const VIEWS = {
  ready: { todo: true, is: Prisma.sql`state = 'ready'` },
  po: { todo: true, is: Prisma.sql`state = 'po'` },
  approval: { todo: true, is: Prisma.sql`state = 'approval'` },
  lines: { todo: false, is: Prisma.sql`gap <> 0 AND state <> 'cancelled'` },
  hours: { todo: false, is: Prisma.sql`hours IN ('over', 'under') AND state <> 'cancelled'` },
  discount: { todo: false, is: Prisma.sql`discount > 0 AND state <> 'cancelled'` },
  noinvoice: { todo: false, is: Prisma.sql`"noInvoice"` },
  invoiced: { todo: false, is: Prisma.sql`state IN ('prepared', 'sent', 'history')` },
  all: { todo: false, is: Prisma.sql`true` },
} satisfies Record<string, { todo: boolean; is: Prisma.Sql }>;
type TicketView = keyof typeof VIEWS;
export type BillingView = TicketView | 'noticket';
export const BILLING_VIEWS = [...(Object.keys(VIEWS) as TicketView[]), 'noticket'] as const;

/** The statuses the page had before it had views, for links that still name one: each opens exactly the same tickets. */
const OLD_STATUS: Record<string, { view: BillingView; hours?: HoursResult }> = {
  UNDER_BILLED: { view: 'hours', hours: 'under' },
  OVER_BILLED: { view: 'hours', hours: 'over' },
  MATCHED: { view: 'all', hours: 'match' },
  MISSING_TIME: { view: 'all', hours: 'notime' },
  NOT_BILL: { view: 'all', hours: 'noline' },
  NOT_RECONCILED: { view: 'all', hours: 'none' },
};

export type BillingListParams = {
  q?: string;
  view?: BillingView;
  hours?: HoursResult;
  customerId?: string;
  /** An old link's status. */
  status?: string;
  /** A pay cycle, "current" for the one the page opens on, "all" for every date. */
  cycleId?: string;
  sort?: string;
  direction?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
  /** "1": with the lines of each app ticket. */
  lines?: string;
};

/** Which view, hours result and days a list shows. Without a cycle: the usual one, or every date when something is looked up. */
export async function billingScope(prisma: PrismaService, params: BillingListParams) {
  const old = params.view ? undefined : OLD_STATUS[params.status?.toUpperCase() ?? ''];
  const view = params.view ?? old?.view ?? 'all';
  const { period = null } =
    params.cycleId === 'all' || (!params.cycleId && (params.q?.trim() || params.customerId))
      ? {}
      : await dashboardCycle(prisma, new Date(), !params.cycleId || params.cycleId === 'current' ? undefined : params.cycleId);
  return {
    view,
    hours: params.hours ?? old?.hours ?? null,
    period,
    days: period && { from: period.startDate.slice(0, 10), to: period.endDate.slice(0, 10) },
  };
}
type Scope = Awaited<ReturnType<typeof billingScope>>;

const holds = (q: string) => `%${q.trim().replace(/[\\%_]/g, '\\$&')}%`;

function searchSql(q: string) {
  const like = holds(q);
  return Prisma.sql`(t.code ILIKE ${like} OR t."submissionNumber" ILIKE ${like} OR t."locationLabel" ILIKE ${like} OR w.code ILIKE ${like}
    OR EXISTS (SELECT 1 FROM "Customer" c WHERE c.id = t."customerId" AND c.name ILIKE ${like})
    OR EXISTS (SELECT 1 FROM "Location" l WHERE l.id = w."locationId" AND l.name ILIKE ${like})
    OR EXISTS (SELECT 1 FROM "Employee" p WHERE p.id = t."employeeId" AND concat_ws(' ', p."firstName", p."lastName") ILIKE ${like}))`;
}

/**
 * f: every ticket the page counts (found by the search; dated in the days, or work to do), v: those of the view.
 * Tables of one query, so a count and the list it opens can't differ.
 */
async function billingTables(prisma: PrismaService, { q, customerId }: BillingListParams, { view, hours, days }: Scope) {
  const dated = (day: Prisma.Sql) => (days ? Prisma.sql`${day} BETWEEN ${days.from} AND ${days.to}` : Prisma.sql`true`);
  const where = Prisma.sql`${q?.trim() ? searchSql(q) : Prisma.sql`true`}
    AND (t."netsuiteStatus" IS DISTINCT FROM 'PRE_PLATFORM' OR ${dated(yardDaySql(Prisma.sql`COALESCE(w."serviceDate", t."createdAt")`))})`;
  const theirs = customerId ? Prisma.sql`"customerId" = ${customerId}` : Prisma.sql`true`;
  const inView = (id: TicketView) => Prisma.sql`${VIEWS[id].is} AND ${VIEWS[id].todo ? Prisma.sql`true` : dated(Prisma.sql`day`)}`;
  const shown = view === 'noticket' ? Prisma.sql`false` : inView(view);
  return {
    theirs,
    inView,
    ofHours: hours ? Prisma.sql`hours = ${hours}` : Prisma.sql`true`,
    tables: Prisma.sql`f AS MATERIALIZED (${ticketFacts(await jobsHeldForPo(prisma), where)}), v AS (SELECT * FROM f WHERE ${shown})`,
  };
}

function orderSql({ sort, direction }: BillingListParams) {
  const by: Record<string, Prisma.Sql> = {
    customer: Prisma.sql`(SELECT upper(c.name) FROM "Customer" c WHERE c.id = "customerId")`,
    difference: Prisma.sql`abs(difference)`,
    amount: Prisma.sql`total`,
    code: Prisma.sql`code`,
  };
  // Ends on a unique key, so pages never repeat or skip a row.
  return Prisma.sql`${by[sort ?? ''] ?? Prisma.sql`day`} ${direction === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`} NULLS LAST, id`;
}

export type BillingFigure = {
  id: BillingView;
  n: number;
  amount: number;
  /** How many are this app's own tickets; the rest is client history. */
  own: number;
};
type Counted = {
  views: BillingFigure[];
  returned: number;
  hoursCounts: Array<{ value: HoursResult; n: number }>;
  customers: Array<{ value: string; label: string; n: number }>;
  total: number;
  amount: number;
  items: TicketFacts[];
};

const FIGURE = Prisma.sql`count(*)::int AS n, COALESCE(sum(total), 0)::float8 AS amount, count(*) FILTER (WHERE NOT client)::int AS own`;
const rowsOf = (query: Prisma.Sql) => Prisma.sql`(SELECT COALESCE(json_agg(r), '[]') FROM (${query}) r)`;

/** The Billing page: every view with its count and money, and one page of the view that is open. */
export async function billingOverview(prisma: PrismaService, params: BillingListParams = {}) {
  const scope = await billingScope(prisma, params);
  const { page = 1, pageSize = 25 } = params;
  const { tables, inView, theirs, ofHours } = await billingTables(prisma, params, scope);
  const figures = (Object.keys(VIEWS) as TicketView[]).map((id) => Prisma.sql`SELECT ${id} AS id, ${FIGURE} FROM f WHERE ${inView(id)} AND ${theirs}`);
  const [[counted], jobs, clientJobs, toSend] = await Promise.all([
    prisma.$queryRaw<Counted[]>(Prisma.sql`
      WITH ${tables}, l AS (SELECT * FROM v WHERE ${theirs} AND ${ofHours})
      SELECT ${rowsOf(Prisma.join(figures, ' UNION ALL '))} AS views,
        (SELECT count(*)::int FROM f WHERE state = 'approval' AND status = 'RETURNED' AND ${theirs}) AS returned,
        ${rowsOf(Prisma.sql`SELECT hours AS value, count(*)::int AS n FROM v WHERE ${theirs} GROUP BY 1`)} AS "hoursCounts",
        ${rowsOf(Prisma.sql`SELECT c.id AS value, c.name AS label, count(*)::int AS n FROM v JOIN "Customer" c ON c.id = v."customerId" WHERE ${ofHours} GROUP BY 1, 2 ORDER BY 2`)} AS customers,
        (SELECT count(*)::int FROM l) AS total, (SELECT COALESCE(sum(total), 0)::float8 FROM l) AS amount,
        ${rowsOf(Prisma.sql`SELECT ${FACT_COLUMNS} FROM l ORDER BY ${orderSql(params)} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`)} AS items`),
    jobsWithoutTicket(prisma, false, params),
    scope.view === 'noticket' ? jobsWithoutTicket(prisma, true, params) : null,
    prisma.invoice.aggregate({ where: { ...STATE_IS.prepared, customerId: params.customerId }, _count: true, _sum: { total: true } }),
  ]);
  const noTicket: BillingFigure = { id: 'noticket', n: jobs.length, amount: 0, own: jobs.length };
  const { items, ...rest } = counted;
  return {
    data: {
      ...scope,
      ...rest,
      views: [...counted.views, noTicket],
      /** Made here and not marked as sent yet. */
      invoicesToSend: { n: toSend._count, amount: Number(toSend._sum.total ?? 0) },
      /** The client's finished jobs without a bill, told in the view of jobs: the work order list has them ("Not billed"). */
      clientJobsNotBilled: clientJobs?.length ?? null,
      ...(scope.view === 'noticket'
        ? { total: jobs.length, amount: 0, items: await jobRows(prisma, jobs.slice((page - 1) * pageSize, page * pageSize).map((job) => job.id)) }
        : { items: await ticketRows(prisma, items, params.lines === '1') }),
      page,
      pageSize,
    },
  };
}

/** Finished jobs nobody made a ticket for. This app's own are work to do; the client's are only counted. */
function jobsWithoutTicket(prisma: PrismaService, client: boolean, { q, customerId }: BillingListParams = {}) {
  const has = q?.trim() && { contains: q.trim(), mode: 'insensitive' as const };
  // shortcut: every one is read, not a page: only a manager's override finishes an app job without a ticket. Page in SQL past a few thousand.
  return jobsNotBilled(prisma, {
    recordKind: client ? { not: null } : null,
    ...(customerId ? { customerId } : {}),
    ...(has ? { OR: [{ code: has }, { customer: { name: has } }, { location: { name: has } }] } : {}),
  });
}

export type BillingRow = Pick<TicketFacts, 'id' | 'day' | 'client' | 'state' | 'hours' | 'billed' | 'worked' | 'difference'> & {
  code: string;
  /** The client's own ticket number(s). */
  numbers: string | null;
  /** Null when the ticket stands on its own: the client's records name no job. */
  job: { id: string; code: string } | null;
  customer: { id: string; name: string };
  site: string | null;
  technician: string | null;
  amount: number;
  charged: string;
  label: string;
  checks: string[];
  /** Only when asked for, and only on a ticket of this app. */
  bill?: ReturnType<typeof ticketView>;
};

const JOB = { select: { id: true, code: true, recordKind: true, location: { select: { name: true } } } } as const;
const CUSTOMER = { select: { id: true, name: true } } as const;

async function ticketRows(prisma: PrismaService, facts: TicketFacts[], withLines = false): Promise<BillingRow[]> {
  const own = withLines ? facts.filter((fact) => !fact.client).map((fact) => fact.id) : [];
  const bills = new Map((own.length ? await invoiceTickets(prisma, own) : []).map((bill) => [bill.id, ticketView(bill)]));
  const tickets = await prisma.salesTicket.findMany({
    where: { id: { in: facts.map((fact) => fact.id) } },
    select: { id: true, code: true, submissionNumber: true, locationLabel: true, customer: CUSTOMER, workOrder: JOB, employee: { select: { firstName: true, lastName: true } } },
  });
  const byId = new Map(tickets.map((ticket) => [ticket.id, ticket]));
  return facts.flatMap((fact) => {
    const ticket = byId.get(fact.id);
    if (!ticket) return [];
    const { workOrder: job, employee } = ticket;
    const { id, day, client, state, hours, billed, worked, difference, total } = fact;
    return {
      id, day, client, state, hours, billed, worked, difference,
      amount: total,
      code: ticket.code,
      numbers: ticket.submissionNumber,
      job: job && (!job.recordKind || job.recordKind === 'work_order') ? { id: job.id, code: job.code } : null,
      customer: ticket.customer,
      site: ticket.locationLabel ?? job?.location?.name ?? null,
      technician: employee && `${employee.firstName} ${employee.lastName}`.trim(),
      charged: chargedWords(fact.charged),
      label: standing(fact).label,
      checks: thingsToCheck(fact),
      bill: bills.get(id),
    };
  });
}

/** The jobs of the `noticket` view, as rows of the same table. */
async function jobRows(prisma: PrismaService, ids: string[]) {
  const jobs = await prisma.workOrder.findMany({
    where: { id: { in: ids } },
    orderBy: [{ serviceDate: 'desc' }, { code: 'desc' }],
    select: { ...JOB.select, serviceDate: true, customer: CUSTOMER },
  });
  return jobs.map((job) => ({
    id: job.id, code: job.code, day: job.serviceDate && yardYmd(job.serviceDate), client: false, job: { id: job.id, code: job.code }, customer: job.customer, site: job.location?.name ?? null,
    label: 'Finished, no sales ticket', checks: [] as string[],
  }));
}

/** Where a ticket is in the list it was opened from (position 0: not in it), with the ones before and after. */
export async function billingNeighbors(prisma: PrismaService, id: string, params: BillingListParams) {
  const scope = await billingScope(prisma, params);
  const { tables, theirs, ofHours } = await billingTables(prisma, params, scope);
  const rows = await prisma.$queryRaw<Array<{ id: string; position: number; total: number; previousId: string | null; nextId: string | null }>>(Prisma.sql`
    WITH ${tables} SELECT * FROM (
      SELECT id, row_number() OVER o::int AS position, count(*) OVER ()::int AS total, lag(id) OVER o AS "previousId", lead(id) OVER o AS "nextId"
      FROM v WHERE ${theirs} AND ${ofHours} WINDOW o AS (ORDER BY ${orderSql(params)})
    ) l WHERE id = ${id} OR position = 1`);
  const here = rows.find((row) => row.id === id);
  return {
    view: scope.view,
    hours: scope.hours,
    position: here?.position ?? 0,
    total: rows[0]?.total ?? 0,
    previousId: here?.previousId ?? null,
    // Not in the list: Next leads to its first ticket.
    nextId: here ? here.nextId : (rows[0]?.id ?? null),
  };
}

/** The work to do of the Billing page, for the Operations dashboard. */
export async function billingToDo(prisma: PrismaService) {
  const n = (view: TicketView) => Prisma.sql`count(*) FILTER (WHERE ${VIEWS[view].is})::int`;
  const [[tickets], jobs] = await Promise.all([
    prisma.$queryRaw<Array<{ ready: number; po: number }>>(Prisma.sql`
      SELECT ${n('ready')} AS ready, ${n('po')} AS po
      FROM (${ticketFacts(await jobsHeldForPo(prisma), Prisma.sql`t."netsuiteStatus" IS DISTINCT FROM 'PRE_PLATFORM'`)}) f`),
    jobsWithoutTicket(prisma, false),
  ]);
  return { ...tickets, noTicket: jobs.length };
}
