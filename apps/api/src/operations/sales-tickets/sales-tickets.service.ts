import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, SalesTicketStatus, type SalesTicket } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  linkedRecordPhotos,
  linkedWorkOrderPhotos,
} from '../../common/r2-media';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import {
  containsCi,
  paginate,
  parsePage,
} from '../../common/utils/pagination.util';
import { yardDayRangeWhere, yardYmd } from '../../common/utils/yard-time.util';
import { poTotal, type PoLine } from '../common/po-total';
import { clientRecordReason } from '../../common/client-record';
import { billedRowIds, invoicedTotals } from '../../crm/common/job-billing';
import { jobCharges } from '../../crm/work-orders/work-order-detail';
import {
  EXCEPTION_STATUSES,
  findAllTickets,
  inTimeWindow,
  linkedTicketHours,
  reconcileTicket,
  ticketDelta,
  ticketPoNumber,
  timeDataWindow,
  workedHoursOf,
} from '../common/ticket-hours';
import { JobFlowService } from '../../crm/work-orders/job-flow.service';
import { assignmentOf, tell, type NoticeText } from '../../mobile/notices';
import { ticketLines, withAudit } from '../common/ticket-packet';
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
  if (f && l) return `${f[0].toUpperCase()}. ${l.toUpperCase()}`;
  return (l || f || '-').toUpperCase();
}

type Person = { id: string; firstName: string; lastName: string };

const fullName = (p: { firstName: string; lastName: string }) =>
  [p.firstName, p.lastName]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(' ');

/** "J. DOE" for the list, one per name. */
const shortNames = (people: Person[]) => [
  ...new Set(people.map((p) => shortName(p.firstName, p.lastName))),
];

const text = (v: unknown) =>
  typeof v === 'string' && v.trim() && v.trim() !== '—' ? v.trim() : null;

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

/**
 * Ticket value at a new hourly rate: only the hourly lines change (by the rate difference × the locked hours);
 * mileage, rentals and other lines keep their submitted amounts. The same rate gives the same value.
 */
export function valueAtRate(
  submittedValue: number,
  submittedRate: number,
  hours: number,
  rate: number,
) {
  return (
    Math.round((submittedValue + (rate - submittedRate) * hours) * 100) / 100
  );
}

/** Statuses a reviewer can still act on (accept, re-rate, return). */
const OPEN_STATUSES: SalesTicketStatus[] = [
  SalesTicketStatus.SUBMITTED,
  SalesTicketStatus.UNDER_REVIEW,
  SalesTicketStatus.ADJUSTED,
];

const TICKET_CHANGED = 'This ticket was just changed by someone else. Open it again.';

/** Why a ticket can't be changed, or null. Client history (PRE_PLATFORM) and approved tickets are read-only. */
export function readOnlyReason(row: {
  status: SalesTicketStatus;
  netsuiteStatus: string | null;
}) {
  const client = clientRecordReason('TICKET', row);
  if (client) return client;
  if (row.status === SalesTicketStatus.APPROVED)
    return 'This ticket is already approved, so it is read-only.';
  if (row.status === SalesTicketStatus.CANCELLED)
    return 'This ticket is cancelled, so it is read-only.';
  if (row.status === SalesTicketStatus.RETURNED)
    return 'This ticket is with the technician for correction.';
  return null;
}

/** Why the technician can't change a ticket from the mobile app, or null: once billed, only a return reopens it. */
export function fieldLockReason(row: {
  status: SalesTicketStatus;
  netsuiteStatus: string | null;
  detailPacket: Prisma.JsonValue | null;
}) {
  const packet = row.detailPacket as {
    invoiceSend?: { status?: string };
  } | null;
  if (row.status !== SalesTicketStatus.RETURNED) {
    if (
      packet?.invoiceSend?.status === 'SENT' ||
      row.netsuiteStatus === 'SENT_INVOICE' ||
      row.netsuiteStatus === 'CORRECTED_NETSUITE'
    )
      return 'This ticket is already invoiced, so it is read-only.';
  } else if (row.netsuiteStatus !== 'PRE_PLATFORM') return null;
  return readOnlyReason(row);
}

/** Where a ticket sits on the detail stepper when no step was stored: from its status. */
const STEP_OF_STATUS: Record<SalesTicketStatus, string> = {
  SUBMITTED: 'SUBMITTED',
  UNDER_REVIEW: 'NEEDS_REVIEW',
  ADJUSTED: 'NEEDS_REVIEW',
  RETURNED: 'CORRECTION_NEEDED',
  APPROVED: 'APPROVED',
  CANCELLED: 'CLOSED',
};

const NETSUITE_NOT_CONNECTED =
  "NetSuite isn't connected yet, so a ticket can't be marked updated there.";

/** "$1,234.50" */
const usd = (n: number) =>
  `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

type TicketPoRow = PoLine & {
  code: string;
  poNumber: string | null;
  submissionNumber: string | null;
  vendorName: string | null;
  purchaseType: string | null;
  billedBackToCustomer: string | null;
};

/**
 * One card row per vendor PO (a PO is several item rows, same key as the Purchase Orders screen), with its total from
 * poTotal so a form total repeated on every item row counts once.
 */
export function ticketVendorPos(rows: TicketPoRow[]) {
  const byPo = new Map<string, TicketPoRow[]>();
  for (const r of rows) {
    const key = r.poNumber?.trim() || r.submissionNumber?.trim() || r.code;
    byPo.set(key, [...(byPo.get(key) ?? []), r]);
  }
  return [...byPo.values()].map((lines) => {
    const first = (pick: (r: TicketPoRow) => string | null) =>
      lines
        .map(pick)
        .find((v) => v?.trim())
        ?.trim() ?? null;
    const priced = lines.some(
      (l) => l.lineTotal != null || (l.quantity != null && l.unitPrice != null),
    );
    const billedBack = first((r) => r.billedBackToCustomer);
    const poNumber = first((r) => r.poNumber);
    return {
      code: poNumber ? `PO ${poNumber}` : lines[0].code,
      status: [
        first((r) => r.vendorName),
        first((r) => r.purchaseType),
        priced ? usd(poTotal(lines)) : null,
        billedBack ? `Billed back: ${billedBack}` : null,
      ]
        .filter(Boolean)
        .join(' · '),
      tone: 'neutral',
    };
  });
}

@Injectable()
export class SalesTicketsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flow: JobFlowService,
  ) {}

  private include = {
    customer: { select: { id: true, name: true } },
    workOrder: {
      select: {
        id: true,
        code: true,
        serviceDate: true,
        location: { select: { name: true } },
      },
    },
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
      workOrder: {
        id: string;
        code: string;
        serviceDate?: Date | null;
        location?: { name: string } | null;
      } | null;
      employee: {
        id: string;
        firstName: string;
        lastName: string;
        roleTitle: string;
      } | null;
    },
    worked: number | null = null,
    dispatched: string[] = [],
    timeWindow: { from: string; to: string } | null = null,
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
    // Tickets with no hourly line have no billed hours: unknown, not 0.
    const billedKnown = row.billedHours != null ? hours(row.billedHours) : null;
    // Worked = linked technician time; never a copy of the billed hours.
    const workedHours = workedHoursOf(
      row.workedHours != null ? hours(row.workedHours) : null,
      worked,
    );
    const jobDay =
      row.jobDateLabel ??
      (row.workOrder?.serviceDate ? yardYmd(row.workOrder.serviceDate) : null);
    const deltaHours = ticketDelta(
      row.deltaHours != null ? hours(row.deltaHours) : null,
      workedHours,
      billedKnown,
    );
    const reconciliation = reconcileTicket(
      row.reconciliation,
      workedHours,
      billedKnown,
      inTimeWindow(timeWindow, jobDay),
    );
    const packet =
      row.detailPacket && typeof row.detailPacket === 'object'
        ? (row.detailPacket as Record<string, any>)
        : null;
    const listTech = packet?.listTech as
      { name?: string; extra?: number; status?: string } | undefined;
    const empName = row.employee
      ? shortName(row.employee.firstName, row.employee.lastName)
      : null;
    // The ticket's technician, else the first one dispatched to its work order; the others show as "+N".
    const techName = listTech?.name ?? empName ?? dispatched[0] ?? null;
    const extraTechs = dispatched.filter((name) => name !== techName).length;
    const lockedReason = readOnlyReason(row);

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
      employeeName: techName,
      techName,
      techStatus: listTech?.status ?? row.techStatus,
      techExtraCount: listTech?.extra ?? (row.techExtraCount || extraTechs),
      serviceItem: row.serviceItem,
      status: row.status,
      // Imported tickets often have no job date of their own; the linked work order's service date is the job date.
      jobDateLabel: jobDay,
      hours: workedHours,
      billedHours: billedKnown,
      deltaHours,
      billedDeltaLabel:
        billedKnown == null
          ? '—'
          : deltaHours == null
            ? billedKnown.toFixed(1)
            : `${billedKnown.toFixed(1)} (${deltaHours >= 0 ? '+' : ''}${deltaHours.toFixed(1)})`,
      reconciliation,
      reconciliationLabel: reconciliation.replace(/_/g, ' '),
      amount,
      amountLabel: `$${amount.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`,
      issueLabel:
        row.issueLabel ??
        (deltaHours
          ? `${deltaHours > 0 ? '+' : ''}${deltaHours.toFixed(1)}H`
          : '-'),
      approvalStatus: row.approvalStatus,
      // Same value the Status filter uses (list() filters on status).
      approvalLabel: row.status.replace(/_/g, ' ').toUpperCase(),
      netsuiteStatus: row.netsuiteStatus,
      netsuiteLabel: (row.netsuiteStatus ?? 'NOT_SENT')
        .replace('PRE_PLATFORM', 'PRE-PLATFORM')
        .replace(/_/g, ' ')
        .replace('SENT INVOICE', 'SENT - INVOICE')
        .toUpperCase(),
      stMissing: row.stMissing ?? false,
      billingFlag: row.billingFlag,
      workflowStep: row.workflowStep ?? STEP_OF_STATUS[row.status] ?? null,
      readOnly: lockedReason != null,
      readOnlyReason: lockedReason,
      submittedRate,
      submittedRateLabel: `$${moneyStr(submittedRate)} /HR`,
      submittedHours: hrs,
      hoursLocked: row.hoursLocked,
      // "CUSTOMER PRICING RULE" is only the column default (every imported ticket has it), not where the rate came from.
      rateSource:
        row.rateSource === 'CUSTOMER PRICING RULE' ? null : row.rateSource,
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
      returnHeaderLabel: [row.code, row.workOrder?.code, row.customer.name]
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
      workOrder: {
        id: string;
        code: string;
        serviceDate?: Date | null;
        location?: { name: string } | null;
      } | null;
      employee: {
        id: string;
        firstName: string;
        lastName: string;
        roleTitle: string;
      } | null;
    },
    dispatched: string[] = [],
    timeWindow: { from: string; to: string } | null = null,
  ) {
    const base = this.mapTicket(row, worked, dispatched, timeWindow);
    const packet =
      row.detailPacket && typeof row.detailPacket === 'object'
        ? (row.detailPacket as Record<string, unknown>)
        : {};
    return {
      ...base,
      detail: packet,
    };
  }

  /** The technicians dispatched to each work order (one per person, in dispatch order). */
  private async dispatchedTechs(workOrderIds: Array<string | null>) {
    const ids = [...new Set(workOrderIds.filter((id): id is string => !!id))];
    const out = new Map<string, Person[]>();
    if (!ids.length) return out;
    const rows = await this.prisma.dispatchAssignment.findMany({
      where: {
        workOrderId: { in: ids },
        employeeId: { not: null },
        status: { notIn: ['CANCELLED', 'DECLINED', 'REASSIGNED'] },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        workOrderId: true,
        employee: { select: { id: true, firstName: true, lastName: true } },
      },
    });
    for (const r of rows) {
      const person = r.employee;
      if (!person) continue;
      const list = out.get(r.workOrderId) ?? [];
      if (!list.some((p) => p.id === person.id)) list.push(person);
      out.set(r.workOrderId, list);
    }
    return out;
  }

  /**
   * One ticket with everything its page shows. Tickets imported from GoCanvas have no stored packet: their lines, contacts
   * and pictures come from the client's record. What was saved in the app wins.
   */
  private async detailOf(row: Parameters<SalesTicketsService['mapDetail']>[1]) {
    const [hoursMap, techs, timeWindow] = await Promise.all([
      linkedTicketHours(this.prisma, [row.id]),
      this.dispatchedTechs([row.workOrderId]),
      timeDataWindow(this.prisma),
    ]);
    const dispatched = (row.workOrderId && techs.get(row.workOrderId)) || [];
    const base = this.mapDetail(
      hoursMap.get(row.id) ?? null,
      row,
      shortNames(dispatched),
      timeWindow,
    );
    const facts = await this.ticketFacts(row);
    // Lines sent from the field win over the imported ones.
    const client = ticketLines(base.detail) ? null : facts.clientBilling;
    const { documents, billed, waiting } = jobCharges({
      client,
      invoiced: client
        ? await invoicedTotals(this.prisma, facts.ticketNumbers)
        : new Map<string, number>(),
      tickets: [row],
      quoteAmount: null,
      loadedAmount: client ? base.amount : null,
    });
    const people = [row.employee, ...dispatched].filter(
      (p, i, all): p is NonNullable<typeof p> =>
        !!p && all.findIndex((other) => other?.id === p.id) === i,
    );
    const crew: Array<{ id: string | null; name: string }> = people.length
      ? people.map((p) => ({ id: p.id, name: fullName(p) }))
      : facts.technician
        ? [{ id: null, name: facts.technician }]
        : [];
    return {
      ...base,
      detail: {
        ...facts.detail,
        ...base.detail,
        documents,
        /** What the ticket comes to: billed, else waiting for approval. */
        total: billed ?? waiting ?? base.amount,
        crew,
      },
    };
  }

  /** The records around a ticket (customer, site, time, POs, pictures) and what the client's own record says about it. */
  private async ticketFacts(row: {
    id: string;
    customerId: string;
    workOrderId: string | null;
    submissionNumber: string | null;
    locationLabel: string | null;
    workOrder: { code: string } | null;
  }) {
    const code = row.workOrder?.code ?? null;
    // Records with no WO get the code SUB-<submission number with spaces as dashes>.
    const submission = code?.startsWith('SUB-')
      ? code.slice(4).replace(/^(\d{4})-/, '$1 ')
      : null;
    const [record] = code
      ? await this.prisma.$queryRaw<Array<{ payload: Record<string, unknown> }>>`
      SELECT payload FROM "HandoffRecord"
      WHERE dataset = 'work_order'
        AND ${submission ? Prisma.sql`"recordKey" = ${submission}` : Prisma.sql`payload->>'wo_number' = ${code}`}
      LIMIT 1`
      : [];
    const p = record?.payload ?? {};
    // The client's job_date is a plain date ("2026-09-19T00:00:00"): keep its day as written, whatever the server's zone.
    const jobDate = /^\d{4}-\d{2}-\d{2}/.test(text(p.job_date) ?? '')
      ? String(p.job_date).slice(0, 10)
      : null;
    const ticketNumbers = (
      Array.isArray(p.sales_ticket_numbers) ? p.sales_ticket_numbers : []
    ).map(String);
    const [customer, workOrder, photos, entries, poNumber, pos] =
      await Promise.all([
        this.prisma.customer.findUnique({
          where: { id: row.customerId },
          select: {
            name: true,
            phone: true,
            email: true,
            billingAddress: true,
            paymentTerms: true,
            industry: true,
            accountOwnerName: true,
            createdAt: true,
            assignedRep: {
              select: { firstName: true, lastName: true, email: true },
            },
          },
        }),
        row.workOrderId
          ? this.prisma.workOrder.findUnique({
              where: { id: row.workOrderId },
              select: {
                recordKind: true,
                location: {
                  select: {
                    id: true,
                    name: true,
                    city: true,
                    county: true,
                    state: true,
                    latitude: true,
                    longitude: true,
                    siteContact: true,
                    siteContactRef: {
                      select: {
                        id: true,
                        fullName: true,
                        mobile: true,
                        officePhone: true,
                      },
                    },
                  },
                },
              },
            })
          : null,
        !code
          ? []
          : submission
            ? linkedRecordPhotos(
                this.prisma,
                'dhs_seed_records_without_wo',
                submission,
              )
            : linkedWorkOrderPhotos(this.prisma, code).then((all) =>
                all.filter((photo) =>
                  /SALES TICKET|CASH SALE/i.test(photo.formName ?? ''),
                ),
              ),
        this.prisma.timeEntry.findMany({
          // Only the time linked to this ticket, so the rows add up to its worked hours.
          // a client row that repeats another entry (duplicateOfId) is not listed twice
          where: {
            salesTicketId: row.id,
            archivedAt: null,
            duplicateOfId: null,
          },
          orderBy: [{ workDate: 'asc' }, { clockIn: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            workDate: true,
            clockIn: true,
            clockOut: true,
            hours: true,
            status: true,
            employee: { select: { id: true, firstName: true, lastName: true } },
          },
        }),
        ticketPoNumber(this.prisma, row.submissionNumber),
        // Vendor POs on the ticket's work order, or naming one of its sales ticket numbers.
        row.workOrderId || ticketNumbers.length
          ? this.prisma.purchaseOrder.findMany({
              where: {
                OR: [
                  ...(row.workOrderId
                    ? [{ workOrderId: row.workOrderId }]
                    : []),
                  ...(ticketNumbers.length
                    ? [{ salesTicketNumber: { in: ticketNumbers } }]
                    : []),
                ],
              },
              orderBy: [{ poDate: 'asc' }, { id: 'asc' }],
              take: 50,
              select: {
                id: true,
                code: true,
                poNumber: true,
                submissionNumber: true,
                vendorName: true,
                purchaseType: true,
                quantity: true,
                unitPrice: true,
                lineTotal: true,
                billedBackToCustomer: true,
              },
            })
          : [],
      ]);
    const site = workOrder?.location ?? null;
    const lat = Number(p.wo_latitude);
    const lng = Number(p.wo_longitude);
    // null in the data reads as 0: only filled coordinates count
    const formGps =
      p.wo_latitude != null &&
      p.wo_latitude !== '' &&
      p.wo_longitude != null &&
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      Math.abs(lat) <= 90 &&
      Math.abs(lng) <= 180;
    // The contact named on the job, else the site's own.
    const jobContact = text(p.contact_name);
    const siteContact = site?.siteContactRef;
    return {
      clientBilling: record
        ? {
            ticketNumbers: p.sales_ticket_numbers,
            ticketTotals: p.sales_ticket_totals,
            lines: p.sales_line_items,
            otherDocuments: p.other_revenue_documents,
            otherLines: p.other_revenue_line_items,
          }
        : null,
      ticketNumbers,
      /** Named on the client's record; only used when nobody matched an employee. */
      technician: text(p.tech_name),
      detail: {
        /** The client's own numbers: the ticket numbers, else the form's. */
        clientNumbers: ticketNumbers.length
          ? ticketNumbers
          : [text(p.submission_number)].filter((n): n is string => !!n),
        jobDate,
        // The client's ticket-only rows have no job behind them.
        hasJobPage: Boolean(
          row.workOrderId &&
          (!workOrder?.recordKind || workOrder.recordKind === 'work_order'),
        ),
        approvedBy: text(p.approved_by),
        poNumber: poNumber ?? null,
        company: {
          name: customer?.name ?? null,
          phone: text(customer?.phone) ?? text(p.customer_phone),
          email: text(customer?.email) ?? text(p.customer_email),
          billingAddress: text(customer?.billingAddress),
          paymentTerms: text(customer?.paymentTerms),
          industry: text(customer?.industry),
          // Same owner rule as CRM accounts: the assigned user, else the imported owner name.
          accountOwner: customer?.assignedRep
            ? displayUser(customer.assignedRep)
            : text(customer?.accountOwnerName),
          // Same as the account page: the customer's first job on record.
          customerSince: customer ? yardYmd(customer.createdAt) : null,
        },
        site: {
          id: site?.id ?? null,
          name: site?.name ?? text(p.location_name) ?? text(row.locationLabel),
          area:
            [
              text(site?.city),
              text(site?.county) &&
                `${text(site?.county)!.replace(/ county$/i, '')} County`,
              text(site?.state),
            ]
              .filter(Boolean)
              .join(', ') || null,
          rigNumber: text(p.rig_number),
          contact:
            jobContact ??
            text(siteContact?.fullName) ??
            text(site?.siteContact),
          // The form's phone belongs to the form's contact, never to the site's.
          contactPhone:
            jobContact || !(siteContact || text(site?.siteContact))
              ? text(p.contact_phone)
              : (text(siteContact?.mobile) ?? text(siteContact?.officePhone)),
          // Where the form was filled in, else the site's own position.
          gps: formGps
            ? { lat, lng, from: 'form' }
            : site?.latitude != null && site.longitude != null
              ? { lat: site.latitude, lng: site.longitude, from: 'site' }
              : null,
        },
        techTime: entries.map((e) => ({
          id: e.id,
          date: yardYmd(e.workDate),
          employeeId: e.employee.id,
          name: fullName(e.employee),
          clockIn: text(e.clockIn),
          clockOut: text(e.clockOut),
          hours: Number(e.hours),
          status: e.status,
        })),
        vendorPos: { items: ticketVendorPos(pos) },
        photos,
      },
    };
  }

  async list(query: SalesTicketListQueryDto) {
    const { page, pageSize, skip, take } = parsePage(
      query.page,
      query.pageSize ?? 25,
    );
    const filters: Prisma.SalesTicketWhereInput[] = [{ archivedAt: null }];
    if (query.status?.trim()) {
      const status = query.status.trim().toUpperCase();
      if (!(status in SalesTicketStatus))
        throw new BadRequestException(`Unknown status "${query.status}"`);
      filters.push({ status: status as SalesTicketStatus });
    }
    if (query.customerId?.trim())
      filters.push({ customerId: query.customerId.trim() });
    if (query.billed) {
      const days = { from: query.from?.slice(0, 10) || '1900-01-01', to: query.to?.slice(0, 10) || '2999-12-31' };
      filters.push({ id: { in: await billedRowIds(this.prisma, days, query.billed) } });
    } else if (query.from || query.to) {
      filters.push({ workOrder: yardDayRangeWhere('serviceDate', query.from?.slice(0, 10) || '1900-01-01', query.to?.slice(0, 10) || '2999-12-31') });
    }
    const q = containsCi(query.q);
    if (q) {
      const person = { OR: [{ firstName: q }, { lastName: q }] };
      // Search narrows the filters (AND), never replaces them.
      filters.push({
        OR: [
          { code: q },
          // the client's sales ticket numbers (the detail title)
          { submissionNumber: q },
          { serviceItem: q },
          { locationLabel: q },
          { customer: { name: q } },
          { workOrder: { code: q } },
          { workOrder: { location: { name: q } } },
          { employee: person },
          {
            workOrder: { dispatchAssignments: { some: { employee: person } } },
          },
        ],
      });
    }
    const where: Prisma.SalesTicketWhereInput = { AND: filters };

    const sort = (query.sort ?? 'date').toLowerCase();
    // Each sort ends on a unique key so paging never repeats or skips rows.
    const orderBy: Prisma.SalesTicketOrderByWithRelationInput[] =
      sort === 'amount'
        ? [{ amount: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }]
        : sort === 'code'
          ? [{ code: 'desc' }]
          : // The job date (every ticket has a work order with a service date), not the import time.
            [{ workOrder: { serviceDate: 'desc' } }, { code: 'desc' }];

    const [total, rows] = await Promise.all([
      this.prisma.salesTicket.count({ where }),
      this.prisma.salesTicket.findMany({
        where,
        skip,
        take,
        orderBy,
        include: this.include,
      }),
    ]);
    const [worked, techs, timeWindow] = await Promise.all([
      linkedTicketHours(
        this.prisma,
        rows.map((r) => r.id),
      ),
      this.dispatchedTechs(rows.map((r) => r.workOrderId)),
      timeDataWindow(this.prisma),
    ]);
    return {
      data: paginate(
        rows.map((r) =>
          this.mapTicket(
            r,
            worked.get(r.id) ?? null,
            shortNames((r.workOrderId && techs.get(r.workOrderId)) || []),
            timeWindow,
          ),
        ),
        total,
        page,
        pageSize,
      ),
      // The KPIs cover every ticket, whatever the filters: the page asks once (kpi=0 on search, filter and page changes).
      kpi: query.kpi === '0' ? null : await this.queueKpi(),
    };
  }

  private async queueKpi() {
    const [allActive, worked, timeWindow] = await Promise.all([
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
          jobDateLabel: true,
          workOrder: { select: { serviceDate: true } },
        },
      }),
      linkedTicketHours(this.prisma),
      timeDataWindow(this.prisma),
    ]);
    type Row = (typeof allActive)[number];
    // Same rules as the rows (mapTicket) and billing reconciliation.
    const workedOf = (t: Row) =>
      workedHoursOf(
        t.workedHours != null ? hours(t.workedHours) : null,
        worked.get(t.id),
      );
    const jobDayOf = (t: Row) =>
      t.jobDateLabel ??
      (t.workOrder?.serviceDate ? yardYmd(t.workOrder.serviceDate) : null);
    const recon = new Map(
      allActive.map((t) => [
        t.id,
        reconcileTicket(
          t.reconciliation,
          workedOf(t),
          t.billedHours != null ? hours(t.billedHours) : null,
          inTimeWindow(timeWindow, jobDayOf(t)),
        ),
      ]),
    );
    const reconOf = (t: Row) => recon.get(t.id)!;
    // Only tickets with both linked time and billed hours can match.
    const reconcilable = allActive.filter(
      (t) => workedOf(t) != null && t.billedHours != null,
    ).length;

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
    const matched = allActive.filter((t) =>
      ['MATCHED', 'BILLED'].includes(reconOf(t)),
    ).length;
    // Waiting on a reviewer, or an hours exception (the counts in needsReviewMeta).
    const needsReview = allActive.filter(
      (t) =>
        t.approvalStatus === 'PENDING_REVIEW' ||
        t.status === SalesTicketStatus.UNDER_REVIEW ||
        t.status === SalesTicketStatus.SUBMITTED ||
        EXCEPTION_STATUSES.includes(reconOf(t)),
    ).length;
    const under = allActive.filter((t) => reconOf(t) === 'UNDER_BILLED').length;
    const over = allActive.filter((t) => reconOf(t) === 'OVER_BILLED').length;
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
      waitingReview: waiting,
      returned,
      adjusted,
      total: allActive.length,
      approvedValue: Math.round(approvedValue),
      approvedValueLabel: `$${Math.round(approvedValue).toLocaleString('en-US')}`,
      // KPIs cover every active ticket, not a billing period.
      periodLabel: 'ALL TICKETS',
      billedHours: Math.round(billedHoursSum * 10) / 10,
      billableHours: Math.round(workedHoursSum * 10) / 10,
      // Hours worked but not billed, on the under-billed tickets only (billing reconciliation's figure).
      underbilledHours:
        Math.round(
          allActive
            .filter((t) => reconOf(t) === 'UNDER_BILLED')
            .reduce(
              (s, t) =>
                s + Math.max(0, (workedOf(t) ?? 0) - hours(t.billedHours)),
              0,
            ) * 10,
        ) / 10,
      matched: matched,
      reconcilable,
      matchedPct: reconcilable ? Math.round((matched / reconcilable) * 100) : 0,
      needsReview: needsReview,
      needsReviewMeta: `${under} UNDER · ${over} OVER · ${missing} MISSING`,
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

  /** The ticket, if a reviewer can still change it; 409 with the reason otherwise. */
  private async openTicket(id: string) {
    const row = await this.prisma.salesTicket.findFirst({
      where: { OR: [{ id }, { code: id }], archivedAt: null },
    });
    if (!row) throw new NotFoundException('Sales ticket not found');
    const locked = readOnlyReason(row);
    if (locked || !OPEN_STATUSES.includes(row.status))
      throw new ConflictException(
        locked ?? 'This ticket cannot be changed now.',
      );
    return row;
  }

  private async actorName(user: AuthUser) {
    const actor = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { firstName: true, lastName: true, email: true },
    });
    return actor ? displayUser(actor) : user.email;
  }

  /** The technician of the ticket is told what the office decided, in the transaction of the decision. */
  private async tellTechnician(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    ticket: { id: string; employeeId: string | null; workOrderId: string | null },
    text: Pick<NoticeText, 'type' | 'title' | 'body' | 'actionLabel'>,
    at: Date,
  ) {
    if (!ticket.employeeId) return;
    const reference = {
      type: 'SALES_TICKET',
      id: ticket.id,
      workOrderId: ticket.workOrderId,
      assignmentId: await assignmentOf(tx, ticket.employeeId, ticket.workOrderId),
    };
    await tell(tx, user.id, [
      { to: ticket.employeeId, thread: `st:${ticket.id}`, at, ...text, reference },
    ]);
  }

  async accept(id: string, user: AuthUser) {
    const row = await this.openTicket(id);
    const packet = withAudit(
      row,
      'Accepted for Billing',
      await this.actorName(user),
    );

    // The approval and, if it was the last thing missing, the job completing: saved together.
    const updated = await this.flow.run(async (tx) => {
      if (row.workOrderId) await this.flow.lock(tx, row.workOrderId);
      // Only if nobody decided it meanwhile.
      const { count } = await tx.salesTicket.updateMany({
        where: { id: row.id, status: row.status },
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
      });
      if (!count) throw new ConflictException(TICKET_CHANGED);
      await this.tellTechnician(tx, user, row, { type: 'SALES_TICKET_APPROVED', title: 'Sales ticket approved', body: `${row.code} was approved.` }, new Date());
      if (row.workOrderId) await this.flow.completeIfDone(tx, row.workOrderId, 'TICKET_APPROVED', user);
      return tx.salesTicket.findUniqueOrThrow({ where: { id: row.id }, include: this.include });
    });

    return { data: await this.detailOf(updated) };
  }

  async save(id: string, dto: SaveSalesTicketDto, user: AuthUser) {
    // There is no NetSuite connection: nothing can be confirmed as updated there.
    if (dto.markNetsuiteUpdated)
      throw new ConflictException(NETSUITE_NOT_CONNECTED);
    const row = await this.openTicket(id);
    const packet = withAudit(
      row,
      'Sales Ticket Saved',
      await this.actorName(user),
    );
    packet.netsuiteCorrection = {
      ...(packet.netsuiteCorrection ?? {}),
      ...(dto.netsuiteReason != null
        ? { reason: dto.netsuiteReason.trim() }
        : {}),
      ...(dto.netsuiteReference != null
        ? { reference: dto.netsuiteReference.trim() }
        : {}),
    };

    const updated = await this.prisma.salesTicket.update({
      where: { id: row.id },
      data: { detailPacket: packet as Prisma.InputJsonValue },
      include: this.include,
    });

    return { data: await this.detailOf(updated) };
  }

  async adjustRate(id: string, dto: AdjustSalesTicketRateDto, user: AuthUser) {
    const row = await this.openTicket(id);

    const hrs = hours(row.submittedHours);
    const adjustedRate = Math.round(Number(dto.adjustedRate) * 100) / 100;
    if (!(adjustedRate > 0)) {
      throw new BadRequestException('adjustedRate must be greater than 0');
    }
    // Rentals, mileage and inspections are priced per item: a ticket with no hourly line has no hourly rate.
    if (!(hrs > 0)) {
      throw new BadRequestException(
        'This ticket has no hourly line, so its hourly rate cannot be adjusted.',
      );
    }
    const submittedValue = money(row.submittedValue);
    const adjustedValue = valueAtRate(
      submittedValue,
      money(row.submittedRate),
      hrs,
      adjustedRate,
    );
    const rateDifference =
      Math.round((adjustedValue - submittedValue) * 100) / 100;

    const rateAdjustedAt = new Date();
    const rateAdjustedByName = await this.actorName(user);
    const updated = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.salesTicket.updateMany({
        where: { id: row.id, status: row.status, updatedAt: row.updatedAt },
        data: {
          adjustedRate,
          adjustedValue,
          rateDifference,
          rateAdjustReason: dto.reason.trim(),
          rateAdjustedAt,
          rateAdjustedById: user.id,
          rateAdjustedByName,
          status: SalesTicketStatus.ADJUSTED,
          approvalStatus: 'PENDING_REVIEW',
        },
      });
      if (!count) throw new ConflictException(TICKET_CHANGED);
      // The same rate again is no news. The amounts stay on the ticket, out of the notice.
      if (row.adjustedRate == null || money(row.adjustedRate) !== adjustedRate) {
        await this.tellTechnician(tx, user, row, { type: 'SALES_TICKET_RATE_ADJUSTED', title: 'Rate changed', body: `The office changed the hourly rate on ${row.code}.` }, rateAdjustedAt);
      }
      return tx.salesTicket.findUniqueOrThrow({ where: { id: row.id }, include: this.include });
    });

    return { data: await this.detailOf(updated) };
  }

  async returnForCorrection(
    id: string,
    dto: ReturnSalesTicketDto,
    user: AuthUser,
  ) {
    const row = await this.openTicket(id);
    // The technician sees returned tickets in the mobile app's notifications; with nobody on the ticket, nobody would.
    if (!row.employeeId)
      throw new ConflictException(
        'This ticket has no technician to return it to.',
      );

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

    const returnedAt = new Date();
    const returnedByName = await this.actorName(user);
    const returnNote = dto.note?.trim() || null;
    const updated = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.salesTicket.updateMany({
        where: { id: row.id, status: row.status, updatedAt: row.updatedAt },
        data: {
          corrections,
          returnNote,
          dueBackBy,
          // In-app notice only: there is no email service for these.
          notifyPush: true,
          notifyEmail: false,
          returnedAt,
          returnedById: user.id,
          returnedByName,
          status: SalesTicketStatus.RETURNED,
          approvalStatus: 'CORRECTION_REQUESTED',
          workflowStep: 'CORRECTION_NEEDED',
        },
      });
      if (!count) throw new ConflictException(TICKET_CHANGED);
      const why = returnNote ?? corrections.map((c) => `${c.field}: ${c.issue}`).join('; ');
      await this.tellTechnician(tx, user, row, { type: 'SALES_TICKET_NEEDS_CORRECTION', title: 'Sales ticket needs correction', body: why ? `${row.code}: ${why}` : `${row.code} came back.`, actionLabel: 'Correct' }, returnedAt);
      return tx.salesTicket.findUniqueOrThrow({ where: { id: row.id }, include: this.include });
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
