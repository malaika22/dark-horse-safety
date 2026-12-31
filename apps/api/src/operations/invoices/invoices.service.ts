import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { assertNotClientRecord } from '../../common/client-record';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { RecordEventsService } from '../../common/services/record-events.service';
import { paginate, parsePage } from '../../common/utils/pagination.util';
import { yardTodayYmd } from '../../common/utils/yard-time.util';
import { actorName } from '../../hr/payroll-review/cycle-checks';
import { PrismaService } from '../../prisma/prisma.service';
import { standing } from '../common/ticket-billing';
import type { CreateInvoiceDto, InvoiceFieldsDto, InvoiceListQueryDto, SendInvoiceDto } from './dto/invoice.dto';
import { INVOICE_STATES, invoiceState, STATE_IS } from './invoice-state';
import { invoiceTickets, ticketsTotal, ticketView } from './invoice-tickets';

const day = (at: Date | null) => at && at.toISOString().slice(0, 10);
const dayValue = (ymd: string) => new Date(`${ymd.slice(0, 10)}T00:00:00.000Z`);

const TICKETS = { select: { salesTicket: { select: { id: true, code: true } } }, orderBy: { salesTicket: { code: 'asc' } } } satisfies Prisma.Invoice$ticketsArgs;

/** The dates and the total as a screen reads them. */
const written = (invoice: Prisma.InvoiceGetPayload<object>) => ({
  ...invoice,
  state: invoiceState(invoice),
  total: Number(invoice.total),
  invoiceDate: day(invoice.invoiceDate)!,
  dueDate: day(invoice.dueDate),
  sentOn: day(invoice.sentOn),
});

/** What the office wrote, for the row and for its history. */
function fields(dto: InvoiceFieldsDto) {
  const { number, invoiceDate, dueDate, terms, poNumber, recipient } = dto;
  if (dueDate && dueDate.slice(0, 10) < invoiceDate.slice(0, 10)) throw new BadRequestException({ code: 'DUE_BEFORE_INVOICE', message: 'The due date is before the invoice date.' });
  return { number, invoiceDate: dayValue(invoiceDate), dueDate: dueDate ? dayValue(dueDate) : dueDate, terms, poNumber, recipient };
}
const readable = ({ number, invoiceDate, dueDate, terms, poNumber, recipient }: Prisma.InvoiceGetPayload<object>) => ({ number, invoiceDate: day(invoiceDate), dueDate: day(dueDate), terms, poNumber, recipient });

/** One customer's approved app tickets on an invoice the office sends itself. Not accounting: nothing here is paid or overdue. */
@Injectable()
export class InvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: RecordEventsService,
  ) {}

  async list({ q, state, customerId, workOrderId, ticketId, ...query }: InvoiceListQueryDto) {
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const has = q?.trim() && { contains: q.trim(), mode: 'insensitive' as const };
    const base: Prisma.InvoiceWhereInput = {
      customerId,
      ...(workOrderId || ticketId ? { tickets: { some: { salesTicketId: ticketId, salesTicket: { workOrderId } } } } : {}),
      ...(has
        ? {
            OR: [
              { number: has },
              { poNumber: has },
              { recipient: has },
              { customer: { name: has } },
              { tickets: { some: { salesTicket: { OR: [{ code: has }, { workOrder: { code: has } }] } } } },
            ],
          }
        : {}),
    };
    const [rows, ...states] = await Promise.all([
      this.prisma.invoice.findMany({
        where: { AND: [base, state ? STATE_IS[state] : {}] },
        orderBy: [{ invoiceDate: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
        skip,
        take,
        include: { customer: { select: { id: true, name: true } }, tickets: TICKETS },
      }),
      ...INVOICE_STATES.map(async (one) => {
        const { _count, _sum } = await this.prisma.invoice.aggregate({ where: { AND: [base, STATE_IS[one]] }, _count: true, _sum: { total: true } });
        return { state: one, n: _count, amount: Number(_sum.total ?? 0) };
      }),
    ]);
    const items = rows.map(({ customer, tickets, ...invoice }) => ({ ...written(invoice), customer, tickets: tickets.map((one) => one.salesTicket) }));
    const total = states.filter((one) => !state || one.state === state).reduce((sum, one) => sum + one.n, 0);
    return { data: { ...paginate(items, total, page, pageSize), states } };
  }

  /** The tickets, once they may go on one invoice together. A missing PO does not refuse here: it takes a reason. */
  private async checked(db: Prisma.TransactionClient, ids: string[]) {
    const tickets = await invoiceTickets(db, ids);
    if (tickets.length !== ids.length) throw new NotFoundException('One of the tickets was not found.');
    for (const ticket of tickets) assertNotClientRecord('TICKET', ticket);
    if (new Set(tickets.map((ticket) => ticket.customer.id)).size > 1)
      throw new ConflictException({ code: 'OTHER_CUSTOMER', message: 'One invoice is for one customer: these tickets belong to different customers.' });
    const refused = tickets.find(({ fact }) => fact.state !== 'ready' && fact.state !== 'po');
    if (refused) throw new ConflictException({ code: 'NOT_READY', message: `Ticket ${refused.code}: ${standing(refused.fact).next}` });
    const held = new Map(tickets.flatMap(({ fact, job }) => (fact.state === 'po' && job ? [[job.id, job]] : [])));
    return { tickets, customerId: tickets[0].customer.id, jobsWithoutPo: [...held.values()] };
  }

  async draft(ticketIds: string[]) {
    const ids = [...new Set(ticketIds.map((id) => id.trim()).filter(Boolean))];
    const { tickets, customerId, jobsWithoutPo } = await this.checked(this.prisma, ids);
    const [customer, total] = await Promise.all([
      this.prisma.customer.findUniqueOrThrow({ where: { id: customerId }, select: { id: true, name: true, email: true, paymentTerms: true } }),
      ticketsTotal(this.prisma, ids),
    ]);
    return {
      data: {
        customer: { id: customer.id, name: customer.name },
        tickets: tickets.map(ticketView),
        total: Number(total),
        jobsWithoutPo,
        invoiceDate: yardTodayYmd(),
        terms: customer.paymentTerms,
        poNumber: [...new Set(tickets.flatMap(({ poNumber }) => poNumber ?? []))].join(', ') || null,
        recipient: customer.email,
      },
    };
  }

  async detail(id: string) {
    const row = await this.prisma.invoice.findUnique({
      where: { id },
      include: { customer: { select: { id: true, name: true, legalEntityName: true, billingAddress: true, netsuiteId: true } }, tickets: TICKETS },
    });
    if (!row) throw new NotFoundException('Invoice not found');
    const { customer, tickets, ...invoice } = row;
    const [lines, company] = await Promise.all([
      invoiceTickets(this.prisma, tickets.map((one) => one.salesTicket.id)),
      this.prisma.companyProfile.findFirst({ select: { streetAddress: true, cityStateZip: true, phone: true } }),
    ]);
    return { data: { ...written(invoice), customer, tickets: lines.map(ticketView), company } };
  }

  async create(dto: CreateInvoiceDto, user: AuthUser) {
    const ids = [...new Set(dto.ticketIds)];
    const reason = dto.poReason?.trim();
    const data = fields(dto);
    const by = await actorName(this.prisma, user);
    const invoice = await this.prisma.$transaction(async (tx) => {
      // Two people at once: the second waits here, and then reads that the ticket is on an invoice.
      await tx.$queryRaw`SELECT id FROM "SalesTicket" WHERE id = ANY(${ids}) ORDER BY id FOR UPDATE`;
      const { tickets, customerId, jobsWithoutPo } = await this.checked(tx, ids);
      if (jobsWithoutPo.length && !reason)
        throw new ConflictException({
          code: 'PO_MISSING',
          message: `Customer PO missing on ${jobsWithoutPo.map((job) => job.code).join(', ')}. Add the PO on the job, or write down why the invoice goes out without it.`,
        });
      await this.numberIsFree(tx, data.number);
      const made = await tx.invoice.create({
        data: { ...data, customerId, total: await ticketsTotal(tx, ids), createdByName: by, tickets: { create: ids.map((id) => ({ salesTicketId: id, liveTicketId: id })) } },
      });
      await this.events.record(tx, { type: 'INVOICE', id: made.id, action: 'INVOICE_MADE', new: { tickets: tickets.map((ticket) => ticket.code).join(', '), total: Number(made.total) }, user });
      for (const job of jobsWithoutPo)
        await this.events.record(tx, { type: 'WORK_ORDER', id: job.id, action: 'OVERRIDE', old: { conflict: 'Invoiced without the customer PO the job needs.' }, new: { customerId, blocks: ['CUSTOMER_PO:MISSING'] }, reason, user });
      return made;
    });
    return this.detail(invoice.id);
  }

  async update(id: string, dto: InvoiceFieldsDto, user: AuthUser) {
    const data = fields(dto);
    await this.prisma.$transaction(async (tx) => {
      const before = await this.locked(tx, id);
      if (invoiceState(before) !== 'prepared') throw new ConflictException({ code: 'NOT_PREPARED', message: `This invoice ${before.undoneAt ? 'was undone' : 'is marked as sent'}, so it can't be changed.` });
      await this.numberIsFree(tx, data.number, id);
      const after = await tx.invoice.update({ where: { id }, data });
      const [old, next] = [readable(before), readable(after)];
      if (JSON.stringify(old) !== JSON.stringify(next)) await this.events.record(tx, { type: 'INVOICE', id, action: 'INVOICE_CHANGED', old, new: next, user });
    });
    return this.detail(id);
  }

  async send(id: string, dto: SendInvoiceDto, user: AuthUser) {
    const [recipient, sentOn] = [dto.recipient.trim(), dto.sentOn.slice(0, 10)];
    if (sentOn > yardTodayYmd()) throw new BadRequestException({ code: 'SENT_IN_FUTURE', message: 'The day it was sent is still to come.' });
    const by = await actorName(this.prisma, user);
    await this.prisma.$transaction(async (tx) => {
      const before = await this.locked(tx, id);
      if (invoiceState(before) !== 'prepared') throw new ConflictException({ code: 'NOT_PREPARED', message: `This invoice ${before.undoneAt ? 'was undone' : 'is already marked as sent'}.` });
      await tx.invoice.update({ where: { id }, data: { recipient, sentOn: dayValue(sentOn), sentByName: by } });
      await this.events.record(tx, { type: 'INVOICE', id, action: 'INVOICE_SENT', new: { sentOn, recipient }, user });
    });
    return this.detail(id);
  }

  async undo(id: string, reason: string, user: AuthUser) {
    const by = await actorName(this.prisma, user);
    await this.prisma.$transaction(async (tx) => {
      const before = await this.locked(tx, id);
      if (before.undoneAt) throw new ConflictException({ code: 'ALREADY_UNDONE', message: 'This invoice was already undone.' });
      await tx.invoice.update({ where: { id }, data: { undoneAt: new Date(), undoneByName: by, undoneReason: reason.trim(), tickets: { updateMany: { where: {}, data: { liveTicketId: null } } } } });
      await this.events.record(tx, { type: 'INVOICE', id, action: 'INVOICE_UNDONE', reason, user });
    });
    return this.detail(id);
  }

  /** A number stands on one invoice only; an undone invoice gives its number free. The lock makes a second person wait. */
  private async numberIsFree(tx: Prisma.TransactionClient, number: string | null | undefined, id?: string) {
    if (!number) return;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`invoice:${number.toLowerCase()}`}))`;
    const taken = await tx.invoice.findFirst({ where: { number: { equals: number, mode: 'insensitive' }, undoneAt: null, id: { not: id } }, select: { customer: { select: { name: true } } } });
    if (taken) throw new ConflictException({ code: 'NUMBER_TAKEN', message: `Invoice number ${number} is already on an invoice for ${taken.customer.name}.` });
  }

  /** The invoice, held until the transaction ends: two people never change it at once. */
  private async locked(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${id} FOR UPDATE`;
    const invoice = await tx.invoice.findUnique({ where: { id } });
    if (!invoice) throw new NotFoundException('Invoice not found');
    return invoice;
  }
}
