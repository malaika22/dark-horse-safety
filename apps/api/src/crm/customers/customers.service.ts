import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CrmRecordStatus, Prisma } from '@prisma/client';
import { REP_ACTIVITY } from '../common/rep-activity';
import { accountOwnerWhere } from '../common/rep.util';
import { refuseUnlessManager } from '../../auth/guards/admin.guard';
import { assertCanArchive, isClientRecord } from '../../common/client-record';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { CodeGeneratorService } from '../../common/services/code-generator.service';
import {
  ExportService,
  isoDate,
  userLabel,
} from '../../common/services/export.service';
import { RecordEventsService } from '../../common/services/record-events.service';
import { UploadsService } from '../../common/services/uploads.service';
import {
  containsCi,
  orderByFrom,
  paginate,
  parsePage,
} from '../../common/utils/pagination.util';
import { parseCrmRecordStatus } from '../../common/utils/crm-status.util';
import { PrismaService } from '../../prisma/prisma.service';
import { yardDayRangeWhere, yardTodayYmd } from '../../common/utils/yard-time.util';
import { latestChecks, ownedByWhere } from '../../fleet/customer-owned/customer-owned-status';
import { billedByYear, invoicedTotals } from '../common/job-billing';
import { openWorkOrderWhere, REAL_WORK_ORDER } from '../common/open-jobs.util';
import { CHARGED_TICKET, jobCharges, type ClientBilling } from '../work-orders/work-order-detail';
import { countForms } from '../../forms/forms.service';
import { customerFormRules, rulesFor } from '../form-rules/form-rules.service';
import { figuresFilter, figureTotals, isFigureSort, sortByFigure, type ListFigures } from './figures-filter';
import { customerReceivable } from './receivables';
import { HAS_NETSUITE_ID, PLACEHOLDER_CODE } from '../netsuite-customer-mapping/netsuite-customer-mapping.service';
import {
  CreateCustomerDocumentDto,
  CreateCustomerDto,
  CustomerListQueryDto,
  CustomerTicketsQueryDto,
  UpdateCustomerDocumentDto,
  UpdateCustomerDto,
} from './dto/customer.dto';

type BulkUpdatePayload = {
  status?: string;
  assignedRepId?: string;
};

const SORT_MAP: Record<string, string> = {
  name: 'name',
  code: 'code',
  createdAt: 'createdAt',
  lastActivity: 'lastActivityAt',
  status: 'status',
};

/** A customer's sales tickets, as billedByYear counts them: test jobs left out, ticket-only rows kept. */
function billedTickets(customerId: string, year?: number): Prisma.SalesTicketWhereInput {
  const inYear = year ? { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) } : null;
  return {
    customerId,
    archivedAt: null,
    AND: [
      { OR: [{ workOrderId: null }, { workOrder: { isTest: false } }] },
      ...(inYear
        ? [{
            OR: [
              { workOrder: { serviceDate: inYear } },
              { createdAt: inYear, OR: [{ workOrderId: null }, { workOrder: { serviceDate: null } }] },
            ],
          }]
        : []),
    ],
  };
}

const LINKS = {
  assignedRep: { select: { id: true, firstName: true, lastName: true, email: true } },
  parentCompany: { select: { id: true, name: true, code: true } },
} satisfies Prisma.CustomerInclude;
type CustomerRow = Prisma.CustomerGetPayload<{ include: typeof LINKS }>;

/** What the customer's history says about it: names, no ids. */
const facts = (customer: CustomerRow) => ({
  name: customer.name,
  legalName: customer.legalEntityName,
  status: customer.status,
  owner: userLabel(customer.assignedRep) || customer.accountOwnerName,
  industry: customer.industry,
  website: customer.website,
  phone: customer.phone,
  email: customer.email,
  customerType: customer.customerType,
  source: customer.source,
  notes: customer.accountNotes,
  logo: Boolean(customer.logoUrl),
  parentCompany: customer.parentCompany?.name,
  billingAddress: customer.billingAddress,
  mailingAddress: customer.mailingAddress,
  terms: customer.paymentTerms,
  creditLimit: customer.creditLimit == null ? null : Number(customer.creditLimit),
  taxExempt: customer.taxExempt,
  /** Named so that the history keeps only that it changed. */
  taxAccountNumber: customer.taxId,
  pricingTier: customer.pricingTier,
  netsuiteId: customer.netsuiteId,
  isnId: customer.isnId,
  veriforceId: customer.veriforceId,
  serviceAgreement: customer.msaOnFile,
  serviceAgreementUntil: isoDate(customer.msaExpiry) || null,
  insuranceUntil: isoDate(customer.coiExpiry) || null,
  w9: customer.w9OnFile,
  clockInRadius: customer.clockInRadius,
  minimumBillable: customer.minBillableBlock,
  flagNoShow: customer.autoFlagNoShow,
  poRequired: customer.requiresPo,
  requiredForms: customer.defaultRequiredForms,
});

@Injectable()
export class CustomersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly codes: CodeGeneratorService,
    private readonly exportService: ExportService,
    private readonly uploads: UploadsService,
    private readonly events: RecordEventsService,
  ) {}

  /** Makes a change to one customer and writes it down, both or neither. */
  private async change(id: string, action: string, user: AuthUser, write: (tx: Prisma.TransactionClient, before: CustomerRow) => Promise<CustomerRow>) {
    const data = await this.prisma.$transaction(async (tx) => {
      const before = await tx.customer.findUnique({ where: { id }, include: LINKS });
      if (!before) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Customer not found' });
      const after = await write(tx, before);
      if (after.status === CrmRecordStatus.ARCHIVED && before.status !== after.status) assertCanArchive('CUSTOMER', [before]);
      const [old, now] = [facts(before), facts(after)];
      if (JSON.stringify(old) !== JSON.stringify(now)) await this.events.record(tx, { type: 'CUSTOMER', id, action, old, new: now, user });
      return after;
    });
    return { data };
  }

  private async where(
    query: CustomerListQueryDto,
    figures?: Map<string, ListFigures> | null,
  ): Promise<Prisma.CustomerWhereInput> {
    const and: Prisma.CustomerWhereInput[] = [];
    const wanted = figures === undefined ? await figuresFilter(this.prisma, query) : figures;
    if (wanted) and.push({ id: { in: [...wanted.keys()] } });
    // Work done in a period stays in its totals after the customer is archived.
    if (!query.includeArchived && !(wanted && query.work)) and.push({ archivedAt: null });
    const status = parseCrmRecordStatus(query.status);
    if (status) and.push({ status });
    if (query.assignedRepId === 'unassigned') and.push({ assignedRepId: null, accountOwnerName: null });
    else if (query.assignedRepId) and.push(accountOwnerWhere(query.assignedRepId));
    if (query.industry) and.push({ industry: containsCi(query.industry) });
    if (query.customerType) and.push({ customerType: containsCi(query.customerType) });
    if (query.msaStatus) {
      const now = new Date();
      // Same 90-day horizon as the dashboard's MSA renewals card.
      const horizon = new Date(now);
      horizon.setDate(horizon.getDate() + 90);
      const m = query.msaStatus;
      and.push({
        msaExpiry:
          m === 'none' ? null
          : m === 'expired' ? { lt: now }
          : m === 'expiring' ? { gte: now, lte: horizon }
          : { gt: horizon },
      });
    }
    if (query.hasOpenJobs === 'yes') and.push({ workOrders: { some: openWorkOrderWhere() } });
    const live = { archivedAt: null };
    if (query.hasPricing)
      and.push({ pricingRules: query.hasPricing === 'yes' ? { some: live } : { none: live } });
    if (query.hasRequirements)
      and.push({ requirements: query.hasRequirements === 'yes' ? { some: live } : { none: live } });
    if (query.hasFormRules)
      and.push({ formRules: query.hasFormRules === 'yes' ? { some: live } : { none: live } });
    if (query.hasRouteRules)
      and.push({ routeRules: query.hasRouteRules === 'yes' ? { some: live } : { none: live } });
    if (query.netsuite === 'yes') and.push(HAS_NETSUITE_ID);
    // "Unassigned customer" holds jobs with no customer: it is no company, so it is not missing an ID.
    if (query.netsuite === 'no') and.push({ NOT: HAS_NETSUITE_ID, code: { not: PLACEHOLDER_CODE } });
    if (query.q?.trim()) {
      const q = query.q.trim();
      // Phones are stored as typed but shown formatted: a phone-looking search matches on digits, as on Contacts.
      const digits = /^[\d\s().+-]+$/.test(q) ? q.replace(/\D/g, '') : '';
      const phoneIds =
        digits.length >= 3
          ? await this.prisma.$queryRaw<{ id: string }[]>`
              SELECT id FROM "Customer" WHERE regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') LIKE ${`%${digits}%`}`
          : [];
      and.push({
        OR: [
          { name: containsCi(q) },
          { code: containsCi(q) },
          { netsuiteId: containsCi(q) },
          { email: containsCi(q) },
          { phone: containsCi(q) },
          { legalEntityName: containsCi(q) },
          ...(phoneIds.length ? [{ id: { in: phoneIds.map((c) => c.id) } }] : []),
        ],
      });
    }
    return and.length ? { AND: and } : {};
  }

  /**
   * One page of ids ordered by the Customer ID the list shows (NetSuite id, else our code): numbers by value first,
   * then the NM- codes. Prisma cannot order by that expression.
   */
  private async idsByShownCode(where: Prisma.CustomerWhereInput, desc: boolean, skip: number, take: number) {
    // shortcut: loads the matching ids (under 1,000 customers); move to one raw query if customers grow large.
    const ids = (await this.prisma.customer.findMany({ where, select: { id: true } })).map((c) => c.id);
    if (!ids.length) return [];
    const dir = Prisma.raw(desc ? 'DESC' : 'ASC');
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM (SELECT id, COALESCE(NULLIF(trim("netsuiteId"), ''), code) AS shown FROM "Customer"
        WHERE id IN (${Prisma.join(ids)})) c
      ORDER BY (shown ~ '^[0-9]+$') ${desc ? Prisma.raw('ASC') : Prisma.raw('DESC')},
        CASE WHEN shown ~ '^[0-9]+$' THEN shown::numeric END ${dir}, shown ${dir}, id
      OFFSET ${skip} LIMIT ${take}`;
    return rows.map((r) => r.id);
  }

  async list(query: CustomerListQueryDto) {
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const figures = await figuresFilter(this.prisma, query);
    const where = await this.where(query, figures);
    const allIds = figures ? (await this.prisma.customer.findMany({ where, select: { id: true } })).map((c) => c.id) : [];
    const pageIds =
      query.sort === 'code'
        ? await this.idsByShownCode(where, query.direction === 'desc', skip, take)
        : figures && isFigureSort(query.sort)
          ? sortByFigure(allIds, figures, query.sort, query.direction !== 'asc').slice(skip, skip + take)
          : null;
    const [total, found] = await this.prisma.$transaction([
      this.prisma.customer.count({ where }),
      this.prisma.customer.findMany({
        where: pageIds ? { id: { in: pageIds } } : where,
        ...(pageIds ? {} : { skip, take }),
        orderBy: orderByFrom(query.sort, query.direction, SORT_MAP, { createdAt: 'desc' }),
        include: {
          assignedRep: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
          contacts: {
            where: { archivedAt: null },
            orderBy: [{ isPrimary: 'desc' }, { fullName: 'asc' }],
            take: 1,
            select: { id: true, fullName: true, isPrimary: true },
          },
          locations: {
            where: { archivedAt: null },
            orderBy: [{ updatedAt: 'desc' }],
            take: 1,
            select: { id: true, name: true, code: true },
          },
          requirements: {
            where: { archivedAt: null },
            orderBy: { updatedAt: 'desc' },
            take: 4,
            select: {
              id: true,
              name: true,
              status: true,
              enforcementLevel: true,
            },
          },
          routeRules: {
            where: { archivedAt: null },
            orderBy: { updatedAt: 'desc' },
            take: 3,
            select: {
              id: true,
              gpsRequired: true,
              geofenceRadius: true,
              status: true,
              routeLabel: true,
            },
          },
          _count: {
            select: { contacts: { where: { archivedAt: null } }, locations: { where: { archivedAt: null } } },
          },
        },
      }),
    ]);
    const items = pageIds ? pageIds.map((id) => found.find((c) => c.id === id)!).filter(Boolean) : found;
    const openJobsByCustomer = await this.prisma.workOrder.groupBy({
      by: ['customerId'],
      where: openWorkOrderWhere({
        customerId: { in: items.map((c) => c.id) },
      }),
      _count: { _all: true },
    });
    const openJobsMap = new Map(
      openJobsByCustomer.map((row) => [row.customerId, row._count._all]),
    );
    const withOpenJobs = items.map((c) => ({
      ...c,
      openJobs: openJobsMap.get(c.id) ?? 0,
      figures: figures?.get(c.id) ?? null,
    }));
    return {
      data: {
        ...paginate(withOpenJobs, total, page, pageSize),
        // Only with a work or balance filter on: what all matching customers add up to.
        totals: figures ? figureTotals(allIds, figures) : null,
      },
    };
  }

  async kpi() {
    const [active, openJobs, archived, needsReview, requirementsToReview, pricingRulesMissing] = await Promise.all([
      this.prisma.customer.count({
        where: { archivedAt: null, status: CrmRecordStatus.ACTIVE },
      }),
      this.prisma.workOrder.count({ where: openWorkOrderWhere() }),
      this.prisma.customer.count({ where: { archivedAt: { not: null } } }),
      this.prisma.customer.count({
        where: { archivedAt: null, status: CrmRecordStatus.NEEDS_REVIEW },
      }),
      this.prisma.customerRequirement.count({
        where: { archivedAt: null, status: CrmRecordStatus.NEEDS_REVIEW },
      }),
      // Active customers with no live pricing rule (Figma "Pricing rules missing").
      this.prisma.customer.count({
        where: {
          archivedAt: null,
          status: CrmRecordStatus.ACTIVE,
          pricingRules: { none: { archivedAt: null } },
        },
      }),
    ]);
    // Key order drives the four Figma cards: active · open jobs · requirements to review · pricing rules missing.
    return {
      data: {
        active,
        openJobs,
        requirementsToReview,
        pricingRulesMissing,
        needsReview,
        archived,
      },
    };
  }

  /** The record itself, its contacts and documents: the edit form and the pickers on other forms. */
  async getById(id: string) {
    const customer = await this.prisma.customer.findUnique({
      where: { id },
      include: {
        assignedRep: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        parentCompany: {
          select: { id: true, name: true, code: true },
        },
        // Primary first, so it is never cut off by the cap.
        contacts: { where: { archivedAt: null }, take: 50, orderBy: [{ isPrimary: 'desc' }, { fullName: 'asc' }] },
        documents: { take: 50, orderBy: { createdAt: 'desc' } },
      },
    });
    if (!customer) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Customer not found' });
    return { data: customer };
  }

  /** The customer page's header and Overview, and how much each of its other tabs holds. */
  async overview(id: string) {
    const customer = await this.prisma.customer.findUnique({
      where: { id },
      include: {
        assignedRep: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        parentCompany: {
          select: { id: true, name: true, code: true },
        },
        documents: { take: 50, orderBy: { createdAt: 'desc' } },
      },
    });
    if (!customer) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Customer not found' });
    const live = { customerId: id, archivedAt: null };
    // The same rows as the Jobs tab's list.
    const jobs: Prisma.WorkOrderWhereInput = { AND: [live, REAL_WORK_ORDER] };
    const contacts: Prisma.ContactWhereInput = {
      archivedAt: null,
      OR: [{ primaryCustomerId: id }, { customers: { some: { customerId: id } } }],
    };
    const [
      jobCount, forms, openJobs, jobsOnHold, jobSpan, lastJob, quotes, tickets, contactCount, locations, equipment, activities,
      tasks, overdueTasks, pricingRules, formRules, routeRules, requirements, expenses, callContacts, sites, billed, receivable, neighbors,
      history,
    ] = await Promise.all([
      this.prisma.workOrder.count({ where: jobs }),
      countForms(this.prisma, { customerId: id }),
      this.prisma.workOrder.count({ where: openWorkOrderWhere({ customerId: id }) }),
      this.prisma.workOrder.findMany({
        where: { AND: [jobs, { status: CrmRecordStatus.ON_HOLD }] },
        orderBy: { serviceDate: 'desc' },
        take: 10,
        select: { id: true, code: true },
      }),
      this.prisma.workOrder.aggregate({ where: jobs, _min: { serviceDate: true } }),
      this.prisma.workOrder.findFirst({
        where: { AND: [jobs, yardDayRangeWhere('serviceDate', '1900-01-01', yardTodayYmd())] },
        orderBy: [{ serviceDate: 'desc' }, { id: 'asc' }],
        select: { id: true, code: true, serviceDate: true },
      }),
      this.prisma.quote.count({ where: live }),
      this.prisma.salesTicket.count({ where: billedTickets(id) }),
      this.prisma.contact.count({ where: contacts }),
      this.prisma.location.count({ where: live }),
      latestChecks(this.prisma).then((latest) => this.prisma.customerOwnedEquipment.count({ where: { AND: [latest, ownedByWhere(id, customer.name)] } })),
      this.prisma.salesActivity.count({ where: { ...live, ...REP_ACTIVITY } }),
      this.prisma.crmTask.count({ where: live }),
      this.prisma.crmTask.count({ where: { ...live, status: CrmRecordStatus.OPEN, dueAt: { lt: new Date() } } }),
      this.prisma.pricingRule.count({ where: live }),
      this.prisma.formRule.count({ where: rulesFor(id) }),
      this.prisma.routeRule.count({ where: live }),
      this.prisma.customerRequirement.count({ where: live }),
      this.prisma.expense.count({ where: live }),
      this.prisma.contact.findMany({
        where: { AND: [contacts, { OR: [{ isPrimary: true }, { mobile: { not: null } }, { officePhone: { not: null } }] }] },
        orderBy: [{ isPrimary: 'desc' }, { fullName: 'asc' }, { id: 'asc' }],
        take: 4,
        select: {
          id: true, fullName: true, roleTitle: true, email: true, mobile: true, officePhone: true, isPrimary: true, doNotContact: true,
        },
      }),
      this.recentSites(id),
      billedByYear(this.prisma, id),
      customerReceivable(this.prisma, customer),
      this.neighbors(customer.id, customer.name),
      this.prisma.recordEvent.count({ where: { recordType: 'CUSTOMER', recordId: id } }),
    ]);
    return {
      data: {
        ...customer,
        imported: isClientRecord('CUSTOMER', customer),
        counts: {
          jobs: jobCount, forms, openJobs, quotes, tickets, contacts: contactCount, locations, equipment, activities, tasks,
          pricingRules, formRules, routeRules, requirements, expenses, history,
        },
        firstJobAt: jobSpan._min.serviceDate,
        lastJob,
        jobsOnHold,
        overdueTasks,
        callContacts,
        sites,
        billed,
        receivable,
        neighbors,
      },
    };
  }

  /** Five sites, the last ones worked at first; sites with no job follow by name. */
  private async recentSites(customerId: string) {
    const take = 5;
    const select = { id: true, name: true, county: true, state: true };
    const worked = await this.prisma.workOrder.groupBy({
      by: ['locationId'],
      where: { AND: [REAL_WORK_ORDER, { customerId, archivedAt: null, location: { customerId, archivedAt: null } }] },
      _max: { serviceDate: true },
      orderBy: [{ _max: { serviceDate: 'desc' } }, { locationId: 'asc' }],
      take,
    });
    const lastJob = new Map(worked.map((w) => [w.locationId, w._max.serviceDate]));
    const ids = [...lastJob.keys()].filter((id): id is string => Boolean(id));
    const [found, others] = await Promise.all([
      this.prisma.location.findMany({ where: { id: { in: ids } }, select }),
      ids.length < take
        ? this.prisma.location.findMany({
            where: { customerId, archivedAt: null, id: { notIn: ids } },
            orderBy: [{ name: 'asc' }, { id: 'asc' }],
            take: take - ids.length,
            select,
          })
        : [],
    ]);
    const byId = new Map(found.map((l) => [l.id, l]));
    return [...ids.flatMap((id) => byId.get(id) ?? []), ...others].map((l) => ({
      ...l,
      lastJobAt: lastJob.get(l.id) ?? null,
    }));
  }

  /**
   * Every sales ticket of a customer, a page of jobs at a time, newest job first, each split into its documents with
   * their lines (the client's jobs can hold several tickets; the app keeps one row per job).
   */
  async tickets(id: string, query: CustomerTicketsQueryDto) {
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const where = billedTickets(id, query.year);
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.salesTicket.count({ where }),
      this.prisma.salesTicket.findMany({
        where,
        orderBy: [{ workOrder: { serviceDate: 'desc' } }, { createdAt: 'desc' }, { id: 'asc' }],
        skip,
        take,
        select: {
          ...CHARGED_TICKET,
          workOrder: {
            select: { id: true, code: true, submissionNumber: true, recordKind: true, serviceDate: true, location: { select: { id: true, name: true } } },
          },
        },
      }),
    ]);
    const submissions = rows.flatMap((r) => (r.submissionNumber && r.workOrder?.submissionNumber) || []);
    const clientRows = submissions.length
      ? await this.prisma.$queryRaw<Array<ClientBilling & { sn: string }>>`
          SELECT "recordKey" AS sn, payload->'sales_ticket_numbers' AS "ticketNumbers", payload->'sales_ticket_totals' AS "ticketTotals",
                 payload->'sales_line_items' AS lines, payload->'other_revenue_documents' AS "otherDocuments",
                 payload->'other_revenue_line_items' AS "otherLines"
          FROM "HandoffRecord" WHERE dataset = 'work_order' AND "recordKey" = ANY(${submissions})`
      : [];
    const invoiced = await invoicedTotals(
      this.prisma,
      clientRows.flatMap((r) => (Array.isArray(r.ticketNumbers) ? (r.ticketNumbers as unknown[]) : []).filter((n): n is string => typeof n === 'string')),
    );
    const bySubmission = new Map(clientRows.map((r) => [r.sn, r]));
    const items = rows.map(({ workOrder, ...ticket }) => {
      const client = ticket.submissionNumber ? (bySubmission.get(workOrder?.submissionNumber ?? '') ?? null) : null;
      return {
        id: ticket.id,
        jobDate: workOrder?.serviceDate ?? ticket.createdAt,
        // The client's ticket-only rows have no work order behind them.
        job: workOrder && (!workOrder.recordKind || workOrder.recordKind === 'work_order') ? { id: workOrder.id, code: workOrder.code } : null,
        site: workOrder?.location ?? null,
        documents: jobCharges({ client, invoiced, tickets: [ticket], quoteAmount: null, loadedAmount: null }).documents,
      };
    });
    return { data: paginate(items, total, page, pageSize) };
  }

  /** Every price, form rule and clock-in rule kept for a customer. Its requirements are a list of their own: /crm/requirements?customerId=. */
  async rules(id: string) {
    const where = { customerId: id, archivedAt: null };
    const [pricingRules, formRules, routeRules] = await Promise.all([
      this.prisma.pricingRule.findMany({ where, orderBy: [{ serviceItem: 'asc' }, { id: 'asc' }] }),
      customerFormRules(this.prisma, id),
      this.prisma.routeRule.findMany({ where, orderBy: { code: 'asc' }, include: { location: { select: { id: true, name: true } } } }),
    ]);
    return { data: { pricingRules, formRules, routeRules } };
  }

  /** Previous / next live customer in the list's name order (id breaks ties), for the detail page's pager. */
  async neighbors(id: string, name: string) {
    const live = { archivedAt: null };
    const before: Prisma.CustomerWhereInput = { ...live, OR: [{ name: { lt: name } }, { name, id: { lt: id } }] };
    const [prev, next, position, total] = await Promise.all([
      this.prisma.customer.findFirst({
        where: before,
        orderBy: [{ name: 'desc' }, { id: 'desc' }],
        select: { id: true },
      }),
      this.prisma.customer.findFirst({
        where: { ...live, OR: [{ name: { gt: name } }, { name, id: { gt: id } }] },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        select: { id: true },
      }),
      this.prisma.customer.count({ where: before }),
      this.prisma.customer.count({ where: live }),
    ]);
    return { prevId: prev?.id ?? null, nextId: next?.id ?? null, position: position + 1, total };
  }

  private async assertUniqueName(name: string, excludeId?: string) {
    const existing = await this.prisma.customer.findFirst({
      where: {
        name: { equals: name.trim(), mode: 'insensitive' },
        archivedAt: null,
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: { id: true, code: true },
    });
    if (existing) {
      throw new ConflictException({
        code: 'DUPLICATE_NAME',
        message: 'A customer with this name already exists.',
        details: {
          name: [
            `A customer with this name already exists. Open existing record →`,
          ],
          existingId: [existing.id],
        },
      });
    }
  }

  private assertNamed(name?: string | null) {
    if (name?.trim()) return;
    throw new BadRequestException({
      code: 'VALIDATION_ERROR',
      message: 'Validation failed',
      details: { name: ['Enter a customer name.'] },
    });
  }

  async create(dto: CreateCustomerDto, user: AuthUser) {
    // Mapping to NetSuite is for managers, here as on the customer's own page.
    refuseUnlessManager(user, Boolean(dto.netsuiteId));
    this.assertNamed(dto.name);
    await this.assertUniqueName(dto.name);

    const code = await this.codes.next('customer');
    const customer = await this.prisma.$transaction(async (tx) => {
      const made = await tx.customer.create({
        data: {
          code,
          name: dto.name.trim(),
          legalEntityName: dto.legalEntityName,
          status:
            parseCrmRecordStatus(dto.status) ?? CrmRecordStatus.ACTIVE,
          assignedRepId: dto.assignedRepId,
          accountOwnerName: dto.assignedRepId ? null : dto.accountOwnerName?.trim(),
          industry: dto.industry,
          website: dto.website,
          phone: dto.phone,
          email: dto.email?.trim() || null,
          customerType: dto.customerType,
          source: dto.source,
          accountNotes: dto.accountNotes,
          logoUrl: dto.logoUrl,
          parentCompanyId: dto.parentCompanyId,
          billingAddress: dto.billingAddress,
          mailingAddress: dto.mailingAddress,
          paymentTerms: dto.paymentTerms,
          creditLimit: dto.creditLimit,
          taxExempt: dto.taxExempt ?? false,
          taxId: dto.taxId,
          pricingTier: dto.pricingTier,
          netsuiteId: dto.netsuiteId,
          isnId: dto.isnId,
          veriforceId: dto.veriforceId,
          msaOnFile: dto.msaOnFile ?? false,
          msaExpiry: dto.msaExpiry ? new Date(dto.msaExpiry) : undefined,
          coiExpiry: dto.coiExpiry ? new Date(dto.coiExpiry) : undefined,
          w9OnFile: dto.w9OnFile,
          clockInRadius: dto.clockInRadius,
          minBillableBlock: dto.minBillableBlock,
          autoFlagNoShow: dto.autoFlagNoShow,
          requiresPo: dto.requiresPo ?? false,
          defaultRequiredForms: dto.defaultRequiredForms,
        },
      });
      await this.events.record(tx, { type: 'CUSTOMER', id: made.id, action: 'CUSTOMER_ADDED', user });
      return made;
    });
    return { data: customer };
  }

  async update(id: string, dto: UpdateCustomerDto, user: AuthUser) {
    const found = await this.ensureExists(id);
    // The edit form resends the number it loaded, so only a different one is refused.
    refuseUnlessManager(
      user,
      dto.netsuiteId !== undefined &&
        (dto.netsuiteId || null) !== (found.netsuiteId || null),
    );
    if (dto.name !== undefined) this.assertNamed(dto.name);
    if (dto.parentCompanyId === id)
      throw new BadRequestException({ code: 'VALIDATION_ERROR', message: 'A customer cannot be its own parent company.' });
    // The client's list holds pairs of customers with one name: only a new name has to be free.
    if (dto.name && dto.name.trim().toLowerCase() !== found.name.trim().toLowerCase())
      await this.assertUniqueName(dto.name, id);

    return this.change(id, 'CUSTOMER_CHANGED', user, (tx) => tx.customer.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.legalEntityName !== undefined
          ? { legalEntityName: dto.legalEntityName }
          : {}),
        ...(dto.status
          ? {
              status:
                parseCrmRecordStatus(dto.status) ?? CrmRecordStatus.ACTIVE,
            }
          : {}),
        ...(dto.assignedRepId !== undefined
          ? { assignedRepId: dto.assignedRepId }
          : {}),
        // A name-only rep replaces any user rep (the owner shows the user first); null leaves the customer with no owner.
        ...(dto.accountOwnerName !== undefined && !dto.assignedRepId
          ? { accountOwnerName: dto.accountOwnerName?.trim() || null, assignedRepId: null }
          : {}),
        ...(dto.industry !== undefined ? { industry: dto.industry } : {}),
        ...(dto.website !== undefined ? { website: dto.website } : {}),
        ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
        ...(dto.email !== undefined ? { email: dto.email?.trim() || null } : {}),
        ...(dto.customerType !== undefined
          ? { customerType: dto.customerType }
          : {}),
        ...(dto.source !== undefined ? { source: dto.source } : {}),
        ...(dto.accountNotes !== undefined
          ? { accountNotes: dto.accountNotes }
          : {}),
        ...(dto.logoUrl !== undefined ? { logoUrl: dto.logoUrl } : {}),
        ...(dto.parentCompanyId !== undefined
          ? { parentCompanyId: dto.parentCompanyId }
          : {}),
        ...(dto.billingAddress !== undefined
          ? { billingAddress: dto.billingAddress }
          : {}),
        ...(dto.mailingAddress !== undefined
          ? { mailingAddress: dto.mailingAddress }
          : {}),
        ...(dto.paymentTerms !== undefined
          ? { paymentTerms: dto.paymentTerms }
          : {}),
        ...(dto.creditLimit !== undefined
          ? { creditLimit: dto.creditLimit }
          : {}),
        ...(typeof dto.taxExempt === 'boolean' ? { taxExempt: dto.taxExempt } : {}),
        ...(dto.taxId !== undefined ? { taxId: dto.taxId } : {}),
        ...(dto.pricingTier !== undefined
          ? { pricingTier: dto.pricingTier }
          : {}),
        ...(dto.netsuiteId !== undefined ? { netsuiteId: dto.netsuiteId } : {}),
        ...(dto.isnId !== undefined ? { isnId: dto.isnId } : {}),
        ...(dto.veriforceId !== undefined
          ? { veriforceId: dto.veriforceId }
          : {}),
        ...(typeof dto.msaOnFile === 'boolean' ? { msaOnFile: dto.msaOnFile } : {}),
        ...(dto.msaExpiry !== undefined
          ? { msaExpiry: dto.msaExpiry ? new Date(dto.msaExpiry) : null }
          : {}),
        ...(dto.coiExpiry !== undefined
          ? { coiExpiry: dto.coiExpiry ? new Date(dto.coiExpiry) : null }
          : {}),
        ...(dto.w9OnFile !== undefined ? { w9OnFile: dto.w9OnFile } : {}),
        ...(dto.clockInRadius !== undefined
          ? { clockInRadius: dto.clockInRadius }
          : {}),
        ...(dto.minBillableBlock !== undefined
          ? { minBillableBlock: dto.minBillableBlock }
          : {}),
        ...(dto.autoFlagNoShow !== undefined
          ? { autoFlagNoShow: dto.autoFlagNoShow }
          : {}),
        ...(typeof dto.requiresPo === 'boolean' ? { requiresPo: dto.requiresPo } : {}),
        ...(dto.defaultRequiredForms !== undefined
          ? { defaultRequiredForms: dto.defaultRequiredForms }
          : {}),
      },
      include: LINKS,
    }));
  }

  archive(id: string, user: AuthUser) {
    return this.change(id, 'CUSTOMER_ARCHIVED', user, (tx) =>
      tx.customer.update({ where: { id }, data: { archivedAt: new Date(), status: CrmRecordStatus.ARCHIVED }, include: LINKS }),
    );
  }

  async bulkArchive(ids: string[], user: AuthUser) {
    const found = await this.prisma.customer.findMany({ where: { id: { in: ids } }, select: { id: true, code: true } });
    assertCanArchive('CUSTOMER', found);
    for (const { id } of found) await this.archive(id, user);
    return { data: { updated: found.length } };
  }

  async bulkUpdate(ids: string[], payload: BulkUpdatePayload, user: AuthUser) {
    const data = {
      ...(payload.status !== undefined ? { status: parseCrmRecordStatus(payload.status) } : {}),
      ...(payload.assignedRepId !== undefined ? { assignedRepId: payload.assignedRepId } : {}),
    };
    const found = await this.prisma.customer.findMany({ where: { id: { in: ids } }, select: { id: true } });
    for (const { id } of found) await this.change(id, 'CUSTOMER_CHANGED', user, (tx) => tx.customer.update({ where: { id }, data, include: LINKS }));
    return { data: { updated: found.length } };
  }

  async createDocument(customerId: string, dto: CreateCustomerDocumentDto, user: AuthUser) {
    await this.ensureExists(customerId);
    let url = dto.url?.trim() || undefined;

    if (dto.contentBase64?.trim()) {
      const saved = await this.uploads.saveBase64({
        folder: `customers/${customerId}`,
        fileName: dto.name,
        contentBase64: dto.contentBase64,
      });
      url = saved.url;
    }

    const doc = await this.prisma.$transaction(async (tx) => {
      const made = await tx.crmDocument.create({
        data: {
          customerId,
          name: dto.name.trim(),
          kind: dto.kind?.trim() || null,
          url: url ?? null,
          expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
        },
      });
      await this.events.record(tx, { type: 'CUSTOMER', id: customerId, action: 'CUSTOMER_CHANGED', old: { document: null }, new: { document: made.name }, user });
      return made;
    });
    return { data: doc };
  }

  async updateDocument(
    customerId: string,
    documentId: string,
    dto: UpdateCustomerDocumentDto,
  ) {
    await this.ensureExists(customerId);
    const existing = await this.prisma.crmDocument.findFirst({
      where: { id: documentId, customerId },
    });
    if (!existing) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Document not found',
      });
    }
    const doc = await this.prisma.crmDocument.update({
      where: { id: documentId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.url !== undefined ? { url: dto.url } : {}),
        ...(dto.kind !== undefined ? { kind: dto.kind } : {}),
        ...(dto.expiresAt !== undefined
          ? { expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null }
          : {}),
      },
    });
    return { data: doc };
  }

  async deleteDocument(customerId: string, documentId: string, user: AuthUser) {
    await this.ensureExists(customerId);
    const existing = await this.prisma.crmDocument.findFirst({
      where: { id: documentId, customerId },
    });
    if (!existing) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Document not found',
      });
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.crmDocument.delete({ where: { id: documentId } });
      await this.events.record(tx, { type: 'CUSTOMER', id: customerId, action: 'CUSTOMER_CHANGED', old: { document: existing.name }, new: { document: null }, user });
    });
    return { data: { deleted: true, id: documentId } };
  }

  async duplicate(id: string, user: AuthUser) {
    const existing = await this.prisma.customer.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Customer not found',
      });
    }
    const code = await this.codes.next('customer');
    const copy = await this.prisma.$transaction(async (tx) => {
      const made = await tx.customer.create({
        data: {
          code,
          name: `${existing.name} (Copy)`,
          legalEntityName: existing.legalEntityName,
          status: existing.status === CrmRecordStatus.ARCHIVED
            ? CrmRecordStatus.ACTIVE
            : existing.status,
          industry: existing.industry,
          website: existing.website,
          phone: existing.phone,
          email: existing.email,
          customerType: existing.customerType,
          source: existing.source,
          accountNotes: existing.accountNotes,
          logoUrl: existing.logoUrl,
          parentCompanyId: existing.parentCompanyId,
          billingAddress: existing.billingAddress,
          mailingAddress: existing.mailingAddress,
          paymentTerms: existing.paymentTerms,
          creditLimit: existing.creditLimit,
          taxExempt: existing.taxExempt,
          taxId: existing.taxId,
          pricingTier: existing.pricingTier,
          netsuiteId: null,
          isnId: existing.isnId,
          veriforceId: existing.veriforceId,
          msaOnFile: existing.msaOnFile,
          msaExpiry: existing.msaExpiry,
          coiExpiry: existing.coiExpiry,
          w9OnFile: existing.w9OnFile,
          clockInRadius: existing.clockInRadius,
          minBillableBlock: existing.minBillableBlock,
          autoFlagNoShow: existing.autoFlagNoShow,
          requiresPo: existing.requiresPo,
          defaultRequiredForms: existing.defaultRequiredForms,
          assignedRepId: existing.assignedRepId,
          accountOwnerName: existing.accountOwnerName,
        },
      });
      await this.events.record(tx, { type: 'CUSTOMER', id: made.id, action: 'CUSTOMER_ADDED', new: { copyOf: existing.name }, user });
      return made;
    });
    return { data: copy };
  }

  async exportCsv(
    query: CustomerListQueryDto & {
      ids?: string;
      format?: 'csv' | 'pdf' | 'xlsx';
    },
  ) {
    const ids = this.exportService.parseIds(query.ids);
    const where: Prisma.CustomerWhereInput = ids?.length
      ? { id: { in: ids } }
      : await this.where(query);
    const rows = await this.prisma.customer.findMany({
      where,
      orderBy: { name: 'asc' },
      take: 5000,
      include: {
        assignedRep: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        _count: {
          select: { contacts: { where: { archivedAt: null } }, locations: { where: { archivedAt: null } } },
        },
      },
    });
    // The stored openJobs and lastActivityAt columns are not kept up to date: both are counted here, as on the list.
    const ofRows = { customerId: { in: rows.map((c) => c.id) } };
    const [openJobs, activity] = await Promise.all([
      this.prisma.workOrder.groupBy({ by: ['customerId'], where: openWorkOrderWhere(ofRows), _count: { _all: true } }),
      this.prisma.salesActivity.groupBy({ by: ['customerId'], where: { ...REP_ACTIVITY, ...ofRows }, _max: { activityAt: true } }),
    ]);
    const openJobsOf = new Map(openJobs.map((row) => [row.customerId, row._count._all]));
    const lastActivityOf = new Map(activity.map((row) => [row.customerId, row._max.activityAt]));
    type Row = (typeof rows)[number];
    const columns = [
      { key: 'code', header: 'Code', value: (r: Row) => r.code },
      { key: 'name', header: 'Name', value: (r: Row) => r.name },
      {
        key: 'legalEntity',
        header: 'Legal Entity',
        value: (r: Row) => r.legalEntityName,
      },
      { key: 'status', header: 'Status', value: (r: Row) => r.status },
      { key: 'netsuiteId', header: 'NetSuite ID', value: (r: Row) => r.netsuiteId },
      {
        key: 'netsuiteStatus',
        header: 'NetSuite Status',
        value: (r: Row) =>
          r.netsuiteSyncError ? `Failed: ${r.netsuiteSyncError}` : r.netsuiteId ? 'Has NetSuite ID' : r.code === PLACEHOLDER_CODE ? '' : 'No NetSuite ID',
      },
      { key: 'customerType', header: 'Customer Type', value: (r: Row) => r.customerType },
      { key: 'industry', header: 'Industry', value: (r: Row) => r.industry },
      { key: 'phone', header: 'Phone', value: (r: Row) => r.phone },
      { key: 'email', header: 'Email', value: (r: Row) => r.email },
      { key: 'website', header: 'Website', value: (r: Row) => r.website },
      {
        key: 'paymentTerms',
        header: 'Payment Terms',
        value: (r: Row) => r.paymentTerms,
      },
      {
        key: 'pricingTier',
        header: 'Pricing Tier',
        value: (r: Row) => r.pricingTier,
      },
      { key: 'openJobs', header: 'Open Jobs', value: (r: Row) => openJobsOf.get(r.id) ?? 0 },
      {
        key: 'msaOnFile',
        header: 'MSA On File',
        value: (r: Row) => (r.msaOnFile ? 'Yes' : 'No'),
      },
      {
        key: 'msaExpiry',
        header: 'MSA Expiry',
        value: (r: Row) => isoDate(r.msaExpiry),
      },
      {
        key: 'assignedRep',
        header: 'Assigned Rep',
        value: (r: Row) => userLabel(r.assignedRep) || r.accountOwnerName || '',
      },
      {
        key: 'contactsCount',
        header: 'Contacts Count',
        value: (r: Row) => r._count.contacts,
      },
      {
        key: 'locationsCount',
        header: 'Locations Count',
        value: (r: Row) => r._count.locations,
      },
      {
        key: 'lastActivity',
        header: 'Last Activity',
        value: (r: Row) => isoDate(lastActivityOf.get(r.id)),
      },
      {
        key: 'createdAt',
        header: 'Created At',
        value: (r: Row) => isoDate(r.createdAt),
      },
    ];
    return this.exportService.buildExport(
      'Customers',
      'customers',
      rows,
      columns,
      query.format ?? 'csv',
    );
  }

  private async ensureExists(id: string) {
    const found = await this.prisma.customer.findUnique({ where: { id } });
    if (!found) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Customer not found',
      });
    }
    return found;
  }
}
