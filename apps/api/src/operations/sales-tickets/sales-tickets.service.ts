import {
  BadRequestException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import {
  Prisma,
  SalesTicketStatus,
  type SalesTicket,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { linkedRecordPhotos, linkedWorkOrderPhotos } from '../../common/r2-media';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { paginate, parsePage } from '../../common/utils/pagination.util';
import { EXCEPTION_STATUSES, findAllTickets, linkedTicketHours, reconcileTicket, ticketDelta, ticketPoNumber } from '../common/ticket-hours';
import {
  AdjustSalesTicketRateDto,
  ReturnSalesTicketDto,
  SalesTicketListQueryDto,
  SaveSalesTicketDto,
} from './dto/sales-ticket.dto';

function money(n: Prisma.Decimal | number | null | undefined) {
  const v = n == null ? 0 : Number(n);
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
}

function moneyStr(n: Prisma.Decimal | number | null | undefined) {
  return money(n).toFixed(2);
}

function hours(n: Prisma.Decimal | number | null | undefined) {
  const v = n == null ? 0 : Number(n);
  return Number.isFinite(v) ? Math.round(v * 10) / 10 : 0;
}

function shortName(first?: string | null, last?: string | null) {
  const f = (first ?? '').trim();
  const l = (last ?? '').trim();
  if (f && l) return `${f[0]!.toUpperCase()}. ${l.toUpperCase()}`;
  return (l || f || '-').toUpperCase();
}

function displayUser(user: {
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
}) {
  const name = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
  if (name) return name;
  return user.email?.split('@')[0] ?? 'Admin';
}

type Correction = { field: string; issue: string; expected: string };

/** Codes of the sample tickets earlier builds saved on every boot; archived once at startup. */
const DEMO_TICKET_CODES = ['ST-54321', 'ST-88119', 'ST-44102', 'ST-33901', 'ST-22018', 'ST-11880', 'ST-09771', 'ST-06554'];

@Injectable()
export class SalesTicketsService implements OnModuleInit {
  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    try {
      await this.prisma.salesTicket.updateMany({
        where: { code: { in: DEMO_TICKET_CODES }, archivedAt: null },
        data: { archivedAt: new Date() },
      });
    } catch {
      // migration may not be applied yet
    }
  }

  private include = {
    customer: { select: { id: true, name: true } },
    workOrder: { select: { id: true, code: true, serviceDate: true, location: { select: { name: true } } } },
    employee: {
      select: {
        id: true,
        firstName: true,
        lastName: true,
        roleTitle: true,
      },
    },
  } as const;

  private mapTicket(
    row: SalesTicket & {
      customer: { id: string; name: string };
      workOrder: { id: string; code: string; serviceDate?: Date | null; location?: { name: string } | null } | null;
      employee: {
        id: string;
        firstName: string;
        lastName: string;
        roleTitle: string;
      } | null;
    },
    worked: number | null = null,
  ) {
    const hrs = hours(row.submittedHours);
    const submittedRate = money(row.submittedRate);
    const adjustedRate =
      row.adjustedRate != null ? money(row.adjustedRate) : null;
    const submittedValue = money(row.submittedValue);
    const adjustedValue =
      row.adjustedValue != null ? money(row.adjustedValue) : null;
    const rateDifference =
      row.rateDifference != null ? money(row.rateDifference) : null;
    const corrections = Array.isArray(row.corrections)
      ? (row.corrections as Correction[])
      : [];
    const amount = row.amount != null ? money(row.amount) : submittedValue;
    const billedHours =
      row.billedHours != null ? hours(row.billedHours) : hrs;
    // Worked = linked technician time; never a copy of the billed hours.
    const workedHours =
      worked ?? (row.workedHours != null ? hours(row.workedHours) : null);
    const billedKnown = row.billedHours != null ? billedHours : null;
    const deltaHours = ticketDelta(
      row.deltaHours != null ? hours(row.deltaHours) : null,
      workedHours,
      billedKnown,
    );
    const reconciliation = reconcileTicket(row.reconciliation, workedHours, billedKnown);
    const packet =
      row.detailPacket && typeof row.detailPacket === 'object'
        ? (row.detailPacket as Record<string, any>)
        : null;
    const listTech = packet?.listTech as
      | { name?: string; extra?: number; status?: string }
      | undefined;
    const empName = row.employee
      ? shortName(row.employee.firstName, row.employee.lastName)
      : null;

    return {
      id: row.id,
      code: row.code,
      workOrderId: row.workOrderId,
      workOrderCode:
        (packet?.listWoCode as string | undefined) ??
        row.workOrder?.code ??
        null,
      customerId: row.customerId,
      customerName: row.customer.name,
      // Most imported tickets carry no location of their own; the work order's location is the job site.
      locationLabel: row.locationLabel ?? row.workOrder?.location?.name ?? null,
      employeeId: row.employeeId,
      employeeName: listTech?.name ?? empName,
      techName: listTech?.name ?? empName,
      techStatus: listTech?.status ?? row.techStatus,
      techExtraCount: listTech?.extra ?? row.techExtraCount ?? 0,
      serviceItem: row.serviceItem,
      status: row.status,
      // Imported tickets often have no job date of their own; the linked work order's service date is the job date.
      jobDateLabel:
        row.jobDateLabel ??
        row.workOrder?.serviceDate?.toISOString().slice(0, 10) ??
        null,
      hours: workedHours,
      billedHours,
      deltaHours,
      billedDeltaLabel:
        deltaHours == null
          ? billedHours.toFixed(1)
          : `${billedHours.toFixed(1)} (${deltaHours >= 0 ? '+' : ''}${deltaHours.toFixed(1)})`,
      reconciliation,
      reconciliationLabel: reconciliation.replace(/_/g, ' '),
      amount,
      amountLabel: `$${amount.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`,
      issueLabel:
        row.issueLabel ??
        (deltaHours ? `${deltaHours > 0 ? '+' : ''}${deltaHours.toFixed(1)}H` : '-'),
      approvalStatus: row.approvalStatus,
      // Same value the Status filter uses (list() filters on status).
      approvalLabel: row.status
        .replace(/_/g, ' ')
        .toUpperCase(),
      netsuiteStatus: row.netsuiteStatus,
      netsuiteLabel: (row.netsuiteStatus ?? 'NOT_SENT')
        .replace(/_/g, ' ')
        .replace('SENT INVOICE', 'SENT - INVOICE')
        .toUpperCase(),
      stMissing: row.stMissing ?? false,
      billingFlag: row.billingFlag,
      workflowStep: row.workflowStep,
      submittedRate,
      submittedRateLabel: `$${moneyStr(submittedRate)} /HR`,
      submittedHours: hrs,
      hoursLocked: row.hoursLocked,
      rateSource: row.rateSource,
      submittedValue,
      submittedValueLabel: `$${Number(submittedValue).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      adjustedRate,
      adjustedValue,
      rateDifference,
      rateDifferenceLabel:
        rateDifference == null
          ? null
          : `${rateDifference >= 0 ? '+' : '-'}$${Math.abs(rateDifference).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      rateAdjustReason: row.rateAdjustReason,
      rateAdjustedAt: row.rateAdjustedAt?.toISOString() ?? null,
      rateAdjustedByName: row.rateAdjustedByName,
      corrections,
      returnNote: row.returnNote,
      dueBackBy: row.dueBackBy?.toISOString() ?? null,
      notifyPush: row.notifyPush,
      notifyEmail: row.notifyEmail,
      returnedAt: row.returnedAt?.toISOString() ?? null,
      returnedByName: row.returnedByName,
      headerLabel: [row.code, row.customer.name, row.serviceItem]
        .filter(Boolean)
        .join(' . '),
      returnHeaderLabel: [
        row.code,
        row.workOrder?.code,
        row.customer.name,
      ]
        .filter(Boolean)
        .join(' . '),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private mapDetail(
    worked: number | null,
    row: SalesTicket & {
      customer: { id: string; name: string };
      workOrder: { id: string; code: string; serviceDate?: Date | null; location?: { name: string } | null } | null;
      employee: {
        id: string;
        firstName: string;
        lastName: string;
        roleTitle: string;
      } | null;
    },
  ) {
    const base = this.mapTicket(row, worked);
    const packet =
      row.detailPacket && typeof row.detailPacket === 'object'
        ? (row.detailPacket as Record<string, unknown>)
        : {};
    return {
      ...base,
      detail: packet,
    };
  }

  /** Tickets imported from GoCanvas have no stored packet: build one from their handoff record. Saved edits win. */
  private async detailOf(row: Parameters<SalesTicketsService['mapDetail']>[1]) {
    const worked = (await linkedTicketHours(this.prisma, [row.id])).get(row.id) ?? null;
    const base = this.mapDetail(worked, row);
    const code = row.workOrder?.code;
    const imported = code ? await this.handoffPacket(row.customerId, code, row.id, row.submissionNumber) : null;
    return imported ? { ...base, detail: { ...imported, ...base.detail } } : base;
  }

  private async handoffPacket(customerId: string, code: string, ticketId: string, ticketForms: string | null) {
    // Records with no WO get the code SUB-<submission number with spaces as dashes>.
    const submission = code.startsWith('SUB-') ? code.slice(4).replace(/^(\d{4})-/, '$1 ') : null;
    const [record] = await this.prisma.$queryRaw<Array<{ payload: Record<string, unknown> }>>`
      SELECT payload FROM "HandoffRecord"
      WHERE dataset = 'work_order'
        AND ${submission ? Prisma.sql`"recordKey" = ${submission}` : Prisma.sql`payload->>'wo_number' = ${code}`}
      LIMIT 1`;
    if (!record) return null;
    const p = record.payload;
    const list = (v: unknown) => (Array.isArray(v) ? v : []) as Array<Record<string, unknown>>;
    const num = (v: unknown) => Number(v) || 0;
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    // Records with no WO number (cash sales, SUB- codes) are still linked to this work order.
    const woNumber = str(p.wo_number) ?? code;
    const jobDate = str(p.job_date) ? new Date(String(p.job_date)) : null;
    const dateLabel =
      jobDate && !Number.isNaN(jobDate.getTime())
        ? jobDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).toUpperCase()
        : null;
    const [customer, photos, entries, poNumber] = await Promise.all([
      this.prisma.customer.findUnique({
        where: { id: customerId },
        select: {
          name: true, status: true, phone: true, email: true, billingAddress: true, paymentTerms: true, industry: true,
          accountOwnerName: true, createdAt: true, assignedRep: { select: { firstName: true, lastName: true, email: true } },
        },
      }),
      submission
        ? linkedRecordPhotos(this.prisma, 'dhs_seed_records_without_wo', submission)
        : linkedWorkOrderPhotos(this.prisma, code).then((all) =>
            all.filter((photo) => /SALES TICKET|CASH SALE/i.test(photo.formName ?? '')),
          ),
      this.prisma.timeEntry.findMany({
        // Only the time linked to this ticket, so the rows add up to its worked hours.
        // a client row that repeats another entry (duplicateOfId) is not listed twice
        where: { salesTicketId: ticketId, archivedAt: null, duplicateOfId: null },
        orderBy: { workDate: 'asc' },
        select: { clockIn: true, clockOut: true, hours: true, status: true, employee: { select: { firstName: true, lastName: true } } },
      }),
      ticketPoNumber(this.prisma, ticketForms),
    ]);
    const lineItems = [...list(p.sales_line_items), ...list(p.other_revenue_line_items)].map((line) => ({
      item: str(line.item) ?? '—',
      qty: num(line.quantity),
      rate: num(line.unit_price),
      amount: num(line.line_total),
      woLink: woNumber,
    }));
    const subtotal = Math.round(lineItems.reduce((sum, line) => sum + line.amount, 0) * 100) / 100;
    const ticketNumbers = list(p.sales_ticket_numbers).map(String).join(', ');
    return {
      company: {
        name: customer?.name,
        // Same owner rule as CRM accounts: the assigned user, else the imported owner name.
        accountOwner:
          (customer?.assignedRep ? displayUser(customer.assignedRep) : customer?.accountOwnerName) ?? undefined,
        status: customer?.status,
        phone: customer?.phone ?? undefined,
        email: customer?.email ?? undefined,
        billingAddress: customer?.billingAddress ?? undefined,
        industry: customer?.industry ?? undefined,
        primaryContact: str(p.contact_name) ?? undefined,
        // Same as the account page: the customer's first job on record.
        customerSince: customer?.createdAt.toISOString().slice(0, 10),
      },
      summary: {
        ticketId: ticketNumbers || str(p.submission_number) || undefined,
        customer: customer?.name,
        location: str(p.location_name) ?? undefined,
        date: dateLabel ?? undefined,
        paymentTerms: customer?.paymentTerms ?? undefined,
        subtotal,
      },
      lineItems,
      totals: { subtotal, taxPct: 0, tax: 0, total: num(p.total_revenue_amount) || subtotal },
      techTime: entries.map((e) => ({
        name: shortName(e.employee.firstName, e.employee.lastName),
        clockIn: e.clockIn ?? '—',
        clockOut: e.clockOut ?? '—',
        hours: Number(e.hours),
        status: e.status,
      })),
      locationCard: {
        address: str(p.location_name) ?? undefined,
        serviceDate: dateLabel ?? undefined,
        woNumber,
        poNumber: poNumber ?? undefined,
        source: 'GOCANVAS IMPORT',
      },
      photos,
      auditNotes: [{ title: 'Imported from GoCanvas', when: dateLabel ?? '—', detail: ticketNumbers || str(p.submission_number) || code }],
    };
  }

  private async nextCode() {
    const year = new Date().getUTCFullYear();
    const prefix = `ST-${year}-`;
    const latest = await this.prisma.salesTicket.findFirst({
      where: { code: { startsWith: prefix } },
      orderBy: { code: 'desc' },
      select: { code: true },
    });
    let seq = 1;
    if (latest?.code) {
      const n = Number(latest.code.slice(prefix.length));
      if (Number.isFinite(n)) seq = n + 1;
    }
    return `${prefix}${String(seq).padStart(4, '0')}`;
  }

  async list(query: SalesTicketListQueryDto) {
    const { page, pageSize, skip, take } = parsePage(
      query.page,
      query.pageSize ?? 25,
    );
    const where: Prisma.SalesTicketWhereInput = { archivedAt: null };
    if (query.status?.trim()) {
      where.status = query.status.trim().toUpperCase() as SalesTicketStatus;
    }
    if (query.customerId?.trim()) where.customerId = query.customerId.trim();
    if (query.q?.trim()) {
      const q = query.q.trim();
      where.OR = [
        { code: { contains: q, mode: 'insensitive' } },
        { serviceItem: { contains: q, mode: 'insensitive' } },
        { locationLabel: { contains: q, mode: 'insensitive' } },
        { customer: { name: { contains: q, mode: 'insensitive' } } },
        { workOrder: { code: { contains: q, mode: 'insensitive' } } },
      ];
    }

    const sort = (query.sort ?? 'date').toLowerCase();
    const orderBy: Prisma.SalesTicketOrderByWithRelationInput | Prisma.SalesTicketOrderByWithRelationInput[] =
      sort === 'amount'
        ? { amount: 'desc' }
        : sort === 'code'
          ? { code: 'desc' }
          : // The job date (every ticket has a work order with a service date), not the import time.
            [{ workOrder: { serviceDate: 'desc' } }, { code: 'desc' }];

    const [total, rows, allActive, worked] = await Promise.all([
      this.prisma.salesTicket.count({ where }),
      this.prisma.salesTicket.findMany({
        where,
        skip,
        take,
        orderBy,
        include: this.include,
      }),
      findAllTickets(this.prisma, {
        where: { archivedAt: null },
        select: {
          id: true,
          status: true,
          amount: true,
          billedHours: true,
          workedHours: true,
          reconciliation: true,
          approvalStatus: true,
          submittedValue: true,
        },
      }),
      linkedTicketHours(this.prisma),
    ]);
    const workedOf = (t: { id: string; workedHours: Prisma.Decimal | null }) =>
      worked.get(t.id) ?? (t.workedHours != null ? hours(t.workedHours) : null);
    const reconOf = (t: (typeof allActive)[number]) =>
      reconcileTicket(t.reconciliation, workedOf(t), t.billedHours != null ? hours(t.billedHours) : null);

    const approvedValue = allActive
      .filter(
        (t) =>
          t.status === SalesTicketStatus.APPROVED ||
          t.approvalStatus === 'APPROVED',
      )
      .reduce((s, t) => s + money(t.amount ?? t.submittedValue), 0);

    const billedHoursSum = allActive.reduce(
      (s, t) => s + hours(t.billedHours),
      0,
    );
    const workedHoursSum = allActive.reduce(
      (s, t) => s + (workedOf(t) ?? 0),
      0,
    );
    // Same rule as billing reconciliation: billed hours equal the linked worked hours.
    const matched = allActive.filter((t) => ['MATCHED', 'BILLED'].includes(reconOf(t))).length;
    // Waiting on a reviewer, or an hours exception (the counts in needsReviewMeta).
    const needsReview = allActive.filter(
      (t) =>
        t.approvalStatus === 'PENDING_REVIEW' ||
        t.status === SalesTicketStatus.UNDER_REVIEW ||
        t.status === SalesTicketStatus.SUBMITTED ||
        EXCEPTION_STATUSES.includes(reconOf(t)),
    ).length;
    const under = allActive.filter(
      (t) => reconOf(t) === 'UNDER_BILLED',
    ).length;
    const over = allActive.filter(
      (t) => reconOf(t) === 'OVER_BILLED',
    ).length;
    const missing = allActive.filter(
      (t) => reconOf(t) === 'MISSING_TIME' || reconOf(t) === 'NOT_BILL',
    ).length;

    const waiting = allActive.filter(
      (t) =>
        t.status === SalesTicketStatus.SUBMITTED ||
        t.status === SalesTicketStatus.UNDER_REVIEW,
    ).length;
    const returned = allActive.filter(
      (t) => t.status === SalesTicketStatus.RETURNED,
    ).length;
    const adjusted = allActive.filter(
      (t) => t.status === SalesTicketStatus.ADJUSTED,
    ).length;

    return {
      data: paginate(
        rows.map((r) => this.mapTicket(r, worked.get(r.id) ?? null)),
        total,
        page,
        pageSize,
      ),
      kpi: {
        waitingReview: waiting,
        returned,
        adjusted,
        total: allActive.length,
        approvedValue: Math.round(approvedValue),
        approvedValueLabel: `$${(Math.round(approvedValue)).toLocaleString('en-US')}`,
        // KPIs cover every active ticket, not a billing period.
        periodLabel: 'ALL TICKETS',
        billedHours: Math.round(billedHoursSum * 10) / 10,
        billableHours: Math.round(workedHoursSum * 10) / 10,
        // Hours worked but not billed, on the under-billed tickets only (billing reconciliation's figure).
        underbilledHours: Math.round(
          allActive
            .filter((t) => reconOf(t) === 'UNDER_BILLED')
            .reduce((s, t) => s + Math.max(0, (workedOf(t) ?? 0) - hours(t.billedHours)), 0) * 10,
        ) / 10,
        matched: matched,
        matchedPct: allActive.length
            ? Math.round((matched / allActive.length) * 100)
            : 0,
        needsReview: needsReview,
        needsReviewMeta: `${under} UNDERBILLED . ${over} OVERBILLED . ${missing} MISSING DATA`,
      },
    };
  }

  async getOne(id: string) {
    const row = await this.prisma.salesTicket.findFirst({
      where: {
        archivedAt: null,
        OR: [{ id }, { code: id }, { code: id.replace(/\s+/g, '-') }],
      },
      include: this.include,
    });
    if (!row) throw new NotFoundException('Sales ticket not found');
    return { data: await this.detailOf(row) };
  }

  async createFromWorkOrder(workOrderId?: string) {
    const wo = workOrderId
      ? await this.prisma.workOrder.findFirst({
          where: { id: workOrderId, archivedAt: null },
          include: {
            customer: { select: { id: true, name: true } },
            location: { select: { name: true } },
            dispatchAssignments: {
              where: { employeeId: { not: null } },
              take: 1,
              select: { employeeId: true },
            },
          },
        })
      : await this.prisma.workOrder.findFirst({
          where: {
            archivedAt: null,
            salesTickets: { none: {} },
          },
          orderBy: { createdAt: 'desc' },
          include: {
            customer: { select: { id: true, name: true } },
            location: { select: { name: true } },
            dispatchAssignments: {
              where: { employeeId: { not: null } },
              take: 1,
              select: { employeeId: true },
            },
          },
        });

    if (!wo) {
      throw new BadRequestException('No work order available to create from');
    }

    const code = await this.nextCode();
    const created = await this.prisma.salesTicket.create({
      data: {
        code,
        workOrderId: wo.id,
        customerId: wo.customerId,
        employeeId: wo.dispatchAssignments[0]?.employeeId ?? null,
        serviceItem: 'SITE SAFETY TECHNICIAN',
        status: SalesTicketStatus.SUBMITTED,
        submittedRate: 160,
        submittedHours: 10,
        hoursLocked: true,
        rateSource: 'CUSTOMER PRICING RULE',
        submittedValue: 1600,
        locationLabel: `${wo.customer.name} / ${wo.location?.name ?? 'SITE'}`,
        jobDateLabel: new Date()
          .toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
          .toUpperCase(),
        workedHours: 10,
        billedHours: 10,
        deltaHours: 0,
        amount: 1600,
        reconciliation: 'BILLED',
        approvalStatus: 'DRAFT',
        netsuiteStatus: 'NOT_SENT',
        workflowStep: 'DRAFT',
        issueLabel: '-',
      },
      include: this.include,
    });

    return { data: this.mapTicket(created) };
  }

  async accept(id: string, user: AuthUser) {
    const row = await this.prisma.salesTicket.findFirst({
      where: { OR: [{ id }, { code: id }], archivedAt: null },
    });
    if (!row) throw new NotFoundException('Sales ticket not found');

    const actor = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { firstName: true, lastName: true, email: true },
    });

    const packet =
      row.detailPacket && typeof row.detailPacket === 'object'
        ? { ...(row.detailPacket as Record<string, unknown>) }
        : {};
    const audit = Array.isArray((packet as any).auditNotes)
      ? [...((packet as any).auditNotes as unknown[])]
      : [];
    audit.unshift({
      title: 'Accepted for Billing',
      when: 'just now',
      detail: actor ? displayUser(actor) : user.email,
    });
    (packet as any).auditNotes = audit;

    const updated = await this.prisma.salesTicket.update({
      where: { id: row.id },
      data: {
        status: SalesTicketStatus.APPROVED,
        approvalStatus: 'APPROVED',
        workflowStep: 'APPROVED',
        reconciliation:
          row.reconciliation === 'UNDER_BILLED' ||
          row.reconciliation === 'OVER_BILLED'
            ? row.reconciliation
            : 'BILLED',
        detailPacket: packet as Prisma.InputJsonValue,
      },
      include: this.include,
    });

    return { data: await this.detailOf(updated) };
  }

  async save(id: string, dto: SaveSalesTicketDto, user: AuthUser) {
    const row = await this.prisma.salesTicket.findFirst({
      where: { OR: [{ id }, { code: id }], archivedAt: null },
    });
    if (!row) throw new NotFoundException('Sales ticket not found');

    const packet =
      row.detailPacket && typeof row.detailPacket === 'object'
        ? { ...(row.detailPacket as Record<string, unknown>) }
        : {};
    const ns = {
      ...((packet as any).netsuiteCorrection ?? {}),
      ...(dto.netsuiteReason != null
        ? { reason: dto.netsuiteReason }
        : {}),
      ...(dto.netsuiteReference != null
        ? { reference: dto.netsuiteReference }
        : {}),
      ...(dto.markNetsuiteUpdated
        ? { status: 'UPDATED' }
        : {}),
    };
    (packet as any).netsuiteCorrection = ns;

    const actor = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { firstName: true, lastName: true, email: true },
    });
    const audit = Array.isArray((packet as any).auditNotes)
      ? [...((packet as any).auditNotes as unknown[])]
      : [];
    audit.unshift({
      title: dto.markNetsuiteUpdated
        ? 'Marked Updated in NetSuite'
        : 'Sales Ticket Saved',
      when: 'just now',
      detail: actor ? displayUser(actor) : user.email,
    });
    (packet as any).auditNotes = audit;

    const updated = await this.prisma.salesTicket.update({
      where: { id: row.id },
      data: {
        detailPacket: packet as Prisma.InputJsonValue,
        ...(dto.markNetsuiteUpdated
          ? {
              netsuiteStatus: 'CORRECTED_NETSUITE',
              workflowStep: 'READY_FOR_NETSUITE',
            }
          : {}),
      },
      include: this.include,
    });

    return { data: await this.detailOf(updated) };
  }

  async adjustRate(id: string, dto: AdjustSalesTicketRateDto, user: AuthUser) {
    const row = await this.prisma.salesTicket.findFirst({
      where: { OR: [{ id }, { code: id }], archivedAt: null },
    });
    if (!row) throw new NotFoundException('Sales ticket not found');

    const hrs = hours(row.submittedHours);
    const adjustedRate = Math.round(Number(dto.adjustedRate) * 100) / 100;
    if (!(adjustedRate > 0)) {
      throw new BadRequestException('adjustedRate must be greater than 0');
    }
    // Rentals, mileage and inspections are priced per item: a rate x 0 hours would wipe the ticket value.
    if (!(hrs > 0)) {
      throw new BadRequestException('This ticket has no hourly line, so its hourly rate cannot be adjusted.');
    }
    const submittedValue = money(row.submittedValue);
    const adjustedValue = Math.round(adjustedRate * hrs * 100) / 100;
    const rateDifference =
      Math.round((adjustedValue - submittedValue) * 100) / 100;

    const actor = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { firstName: true, lastName: true, email: true },
    });

    const updated = await this.prisma.salesTicket.update({
      where: { id: row.id },
      data: {
        adjustedRate,
        adjustedValue,
        rateDifference,
        rateAdjustReason: dto.reason.trim(),
        rateAdjustedAt: new Date(),
        rateAdjustedById: user.id,
        rateAdjustedByName: actor ? displayUser(actor) : user.email,
        status: SalesTicketStatus.ADJUSTED,
        approvalStatus: 'PENDING_REVIEW',
      },
      include: this.include,
    });

    return { data: await this.detailOf(updated) };
  }

  async returnForCorrection(
    id: string,
    dto: ReturnSalesTicketDto,
    user: AuthUser,
  ) {
    const row = await this.prisma.salesTicket.findFirst({
      where: { OR: [{ id }, { code: id }], archivedAt: null },
    });
    if (!row) throw new NotFoundException('Sales ticket not found');

    const corrections = dto.corrections.map((c) => ({
      field: c.field.trim().toUpperCase(),
      issue: c.issue.trim(),
      expected: c.expected.trim(),
    }));

    let dueBackBy: Date;
    if (dto.dueBackBy) {
      dueBackBy = new Date(dto.dueBackBy);
      if (Number.isNaN(dueBackBy.getTime())) {
        throw new BadRequestException('dueBackBy is invalid');
      }
    } else {
      dueBackBy = new Date(Date.now() + 24 * 60 * 60 * 1000);
    }

    const actor = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { firstName: true, lastName: true, email: true },
    });

    const updated = await this.prisma.salesTicket.update({
      where: { id: row.id },
      data: {
        corrections,
        returnNote: dto.note?.trim() || null,
        dueBackBy,
        notifyPush: dto.notifyPush ?? true,
        notifyEmail: dto.notifyEmail ?? true,
        returnedAt: new Date(),
        returnedById: user.id,
        returnedByName: actor ? displayUser(actor) : user.email,
        status: SalesTicketStatus.RETURNED,
        approvalStatus: 'CORRECTION_REQUESTED',
        workflowStep: 'CORRECTION_NEEDED',
      },
      include: this.include,
    });

    return { data: await this.detailOf(updated) };
  }

  correctionFields() {
    return {
      data: [
        { value: 'MILEAGE', label: 'Mileage' },
        { value: 'PO REFERENCE', label: 'PO Reference' },
        { value: 'HOURS', label: 'Hours' },
        { value: 'RATE', label: 'Rate' },
        { value: 'LOCATION', label: 'Location' },
        { value: 'SERVICE ITEM', label: 'Service Item' },
        { value: 'NOTES', label: 'Notes' },
        { value: 'OTHER', label: 'Other' },
      ],
    };
  }
}
