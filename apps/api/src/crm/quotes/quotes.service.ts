import { Injectable, BadRequestException, ConflictException, HttpException, NotFoundException } from '@nestjs/common';
import { CrmRecordStatus, Prisma } from '@prisma/client';
import { refuseUnlessManager } from '../../auth/guards/admin.guard';
import { emailNotSent, MailService } from '../../auth/mail.service';
import { CodeGeneratorService } from '../../common/services/code-generator.service';
import {
  ExportService,
  isoDate,
  userLabel,
} from '../../common/services/export.service';
import { UploadsService } from '../../common/services/uploads.service';
import {
  containsCi,
  orderByFrom,
  paginate,
  parsePage,
} from '../../common/utils/pagination.util';
import { parseCrmRecordStatus } from '../../common/utils/crm-status.util';
import { periodCalendar, periodInfo, resolvePeriod } from '../../common/utils/period.util';
import { yardDayRangeWhere, yardYmd } from '../../common/utils/yard-time.util';
import { PrismaService } from '../../prisma/prisma.service';
import { contactQuoteIds } from '../common/contact-matches';
import { REAL_WORK_ORDER } from '../common/open-jobs.util';
import { REP_ACTIVITY } from '../common/rep-activity';
import { quoteOwnerWhere } from '../common/rep.util';
import { loadBook, type Book } from '../common/customer-book';
import { quotesToFollowUp } from './quote-follow-up';
import { countQuotes, quoteFacts } from './quote-list';
import { billedByJob } from '../common/job-billing';
import { lineUnit } from '../work-orders/work-order-detail';
import { chargedOn } from './quote-data-match';
import { discountTaken, otherCharges, quoteAmount, quoteDiscountPct } from './quote-discount.util';
import { draftNotes, formLineDetails, notesBeyondForm, readQuoteForm, type QuoteForm, type QuoteFormRow } from './quote-form.util';
import { byLikelihood, matchContacts, matchJob, mayHaveComeFrom } from './quote-jobs.util';
import { quoteSubject } from './quote-subject.util';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { shownStatuses } from '../work-orders/job-shown';
import { WorkOrdersService } from '../work-orders/work-orders.service';
import {
  AddQuoteAttachmentDto,
  CreateQuoteDto,
  QuoteLineItemInputDto,
  QuoteListQueryDto,
  SendQuoteDto,
  UpdateQuoteDto,
  UpdateQuoteLineItemDto,
} from './dto/quote.dto';

const SORT_MAP: Record<string, string> = {
  quoteNumber: 'quoteNumber',
  amount: 'amount',
  createdAt: 'createdAt',
  status: 'status',
  expiresAt: 'expiresAt',
};

const itemsSum = (lines: { amount: unknown }[]) => lines.reduce((sum, line) => sum + Number(line.amount), 0);

function moneyLabel(value: number | null | undefined) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  return Number(value).toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** The tax the quote form stored in its notes ("Tax: 8.25%"); quotes without one have no tax. */
export function quoteTaxRate(notes?: string | null) {
  const pct = Number(notes?.match(/Tax:\s*([\d.]+)%/i)?.[1]);
  return Number.isFinite(pct) ? pct / 100 : 0;
}

const JOB_SELECT = {
  id: true,
  code: true,
  status: true,
  serviceDate: true,
  jobType: true,
  location: { select: { id: true, name: true } },
  quoteLinkSource: true,
} satisfies Prisma.WorkOrderSelect;

const jobRef = (job?: { id: string; code: string; serviceDate: Date | null }) =>
  job ? { id: job.id, code: job.code, serviceDate: job.serviceDate } : null;

/** The contact as typed on the client's form, when it holds anything. */
const typedContact = (form?: QuoteForm | null) => {
  if (!form) return null;
  const { name, phone, email } = form.contact;
  return name || phone || email ? { name, phone, email } : null;
};

type StoredQuoteLine = { item: string; quantity: unknown; rate: unknown; amount: unknown };
const lineKey = (item: string, quantity: unknown, rate: unknown) =>
  `${item.replace(/\s+/g, ' ').trim().toUpperCase()}|${Number(quantity)}|${Number(rate)}`;
const cents = (n: number) => Math.round(n * 100) / 100;

/**
 * Lines from an edit save. A line whose item, quantity and rate match a stored line keeps that line's text and
 * amount (imported amounts can differ from qty × rate); other lines are qty × rate. The new total keeps the
 * client's other charges (stored total minus its lines) and takes the discount off. `changed` is false when the edit left every line as it was.
 */
export function mergeQuoteLines(
  storedAmount: unknown,
  stored: StoredQuoteLine[],
  incoming: { item: string; quantity?: number; rate: number }[],
  discount: { from: number; to: number } = { from: 0, to: 0 },
) {
  const unused = stored.map((line) => ({ line, key: lineKey(line.item, line.quantity, line.rate) }));
  const lines = incoming.map((line, sortOrder) => {
    const quantity = line.quantity ?? 1;
    const at = unused.findIndex((u) => u.key === lineKey(line.item, quantity, line.rate));
    const match = at >= 0 ? unused.splice(at, 1)[0]!.line : null;
    return {
      item: match ? match.item : line.item,
      quantity,
      rate: line.rate,
      amount: match ? Number(match.amount) : cents(quantity * line.rate),
      sortOrder,
    };
  });
  const changed =
    lines.length !== stored.length ||
    lines.some((l, i) => lineKey(l.item, l.quantity, l.rate) !== lineKey(stored[i]!.item, stored[i]!.quantity, stored[i]!.rate));
  const amount = quoteAmount(itemsSum(lines), discount.to, otherCharges(storedAmount, itemsSum(stored), discount.from));
  return { lines, changed, amount };
}

/** A send later than this is not caught up: a customer should not get a quote that was meant for last month. */
const SCHEDULE_LATE_MS = 24 * 60 * 60 * 1000;
/** Written before the email goes out, so a stop halfway never sends a quote twice. */
const SCHEDULE_UNSURE = 'Sending was interrupted, so this quote may or may not have gone out. Check with the customer before sending it again.';
const NO_SCHEDULE = {
  scheduledSendAt: null,
  scheduledSubject: null,
  scheduledMessage: null,
  scheduledAttachmentIds: [],
  scheduledAttachPdf: false,
  scheduledError: null,
};

/** Why a quote whose time has come must not go out by itself, or null. */
export function scheduleProblem(quote: { status: string; scheduledSendAt: Date | null }, now: Date) {
  if (['WON', 'LOST', 'CONVERTED', 'EXPIRED', 'ARCHIVED'].includes(quote.status))
    return `The quote was already ${quote.status.toLowerCase()} at its send time, so it was not sent.`;
  if (!quote.scheduledSendAt || now.getTime() - quote.scheduledSendAt.getTime() > SCHEDULE_LATE_MS)
    return 'The app was not running at the send time, so this quote was not sent. Send it now or pick a new time.';
  return null;
}

@Injectable()
export class QuotesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly codes: CodeGeneratorService,
    private readonly exportService: ExportService,
    private readonly mail: MailService,
    private readonly workOrders: WorkOrdersService,
    private readonly uploads: UploadsService,
  ) {}

  private async where(query: QuoteListQueryDto): Promise<Prisma.QuoteWhereInput> {
    const and: Prisma.QuoteWhereInput[] = [{ archivedAt: null }];
    if (query.followUp === 'yes') {
      const quotes = await quotesToFollowUp(this.prisma, await loadBook(this.prisma));
      and.push({ id: { in: quotes.map((q) => q.id) } });
    }
    if (query.customerId) and.push({ customerId: query.customerId });
    if (query.contactId) and.push({ id: { in: await contactQuoteIds(this.prisma, query.contactId) } });
    if (query.locationId) and.push({ workOrders: { some: { locationId: query.locationId, archivedAt: null } } });
    if (query.ownerId === 'unassigned') and.push({ ownerId: null, ownerName: null });
    else if (query.ownerId) and.push(quoteOwnerWhere(query.ownerId));
    const status = parseCrmRecordStatus(query.status);
    if (status) and.push({ status });
    if (query.hasPo === 'true' || query.hasPo === '1') {
      and.push({ hasPo: true });
    }
    if (query.hasPo === 'false' || query.hasPo === '0') {
      and.push({ hasPo: false });
    }
    const valueMin = query.valueMin ? Number(query.valueMin) : NaN;
    const valueMax = query.valueMax ? Number(query.valueMax) : NaN;
    if (Number.isFinite(valueMin) || Number.isFinite(valueMax)) {
      and.push({
        amount: {
          ...(Number.isFinite(valueMin) ? { gte: valueMin } : {}),
          ...(Number.isFinite(valueMax) ? { lte: valueMax } : {}),
        },
      });
    }
    // Yard (Texas) days; valid-until is date-only and keeps its UTC day.
    if (query.period) {
      const { from, to } = resolvePeriod({ period: query.period }, await this.calendar(await loadBook(this.prisma)));
      and.push(yardDayRangeWhere('createdAt', from, to));
    } else if (query.createdMin || query.createdMax) {
      and.push(yardDayRangeWhere('createdAt', query.createdMin?.slice(0, 10) || '1900-01-01', query.createdMax?.slice(0, 10) || '2999-12-31'));
    }
    if (query.expiresMin || query.expiresMax) {
      and.push(yardDayRangeWhere('expiresAt', query.expiresMin?.slice(0, 10) || '1900-01-01', query.expiresMax?.slice(0, 10) || '2999-12-31'));
    }
    if (query.q?.trim()) {
      const q = query.q.trim();
      and.push({
        OR: [
          { quoteNumber: containsCi(q) },
          { notes: containsCi(q) },
          { terms: containsCi(q) },
          { customer: { name: containsCi(q) } },
          { ownerName: containsCi(q) },
          { owner: { OR: [{ firstName: containsCi(q) }, { lastName: containsCi(q) }] } },
        ],
      });
    }
    if (query.after) {
      const quotes = await this.facts({ AND: [...and] });
      and.push({ id: { in: quotes.filter((quote) => quote.after === query.after).map((quote) => quote.id) } });
    }
    return { AND: and };
  }

  private facts(where: Prisma.QuoteWhereInput) {
    return quoteFacts(this.prisma, where, (jobIds) => this.chargedOn(jobIds));
  }

  /** The list's period choices: they count back from the last day with regular jobs, as on the CRM dashboard; the months are those with quotes. */
  private async calendar(book: Pick<Book, 'calendar'>) {
    const quotes = await this.prisma.quote.findMany({ where: { archivedAt: null }, select: { createdAt: true } });
    const days = quotes.map(({ createdAt }) => ({ day: yardYmd(createdAt), n: 1 }));
    const { firstDay, months } = periodCalendar(days, book.calendar.today);
    return { ...book.calendar, firstDay, months };
  }

  private buildSnapshot(quote: {
    amount: unknown;
    lineItems?: { item: string; amount: unknown; quantity: unknown; rate: unknown }[];
    terms?: string | null;
    notes?: string | null;
  }) {
    const lines = quote.lineItems ?? [];
    const subtotal = itemsSum(lines);
    const taxRate = quoteTaxRate(quote.notes);
    const notedPct = quoteDiscountPct(quote.notes);
    const discountPct = discountTaken(quote.amount, subtotal, notedPct) ? notedPct : 0;
    const discountAmt = cents(subtotal * (discountPct / 100));
    const taxable = Math.max(0, subtotal - discountAmt);
    const tax = taxable * taxRate;
    // amount is the saved total after the discount, before tax (imported quotes have no tax).
    const total = Number(quote.amount) + tax;
    return {
      subtotal,
      discount: discountPct,
      taxRate,
      tax,
      total,
      lineItems: lines.map((line) => ({
        item: line.item,
        quantity: Number(line.quantity),
        rate: Number(line.rate),
        amount: Number(line.amount),
      })),
      terms: quote.terms ?? null,
    };
  }

  private async captureVersion(
    quoteId: string,
    opts?: { status?: string; sentAt?: Date | null; bump?: boolean },
  ) {
    const quote = await this.prisma.quote.findUnique({
      where: { id: quoteId },
      include: {
        lineItems: { orderBy: { sortOrder: 'asc' } },
      },
    });
    if (!quote) return null;

    let revision = quote.revision ?? 1;
    if (opts?.bump) {
      revision = revision + 1;
      await this.prisma.quote.update({
        where: { id: quoteId },
        data: { revision },
      });
    }

    const snapshot = this.buildSnapshot(quote);
    const status = opts?.status ?? quote.status;
    const sentAt =
      opts?.sentAt !== undefined
        ? opts.sentAt
        : quote.sentAt ?? (status === CrmRecordStatus.SENT ? new Date() : null);

    return this.prisma.quoteVersion.upsert({
      where: {
        quoteId_revision: { quoteId, revision },
      },
      create: {
        quoteId,
        revision,
        status,
        amount: quote.amount,
        snapshot,
        sentAt,
        createdById: quote.ownerId,
      },
      update: {
        status,
        amount: quote.amount,
        snapshot,
        sentAt,
      },
    });
  }

  private lineAmount(quantity: number, rate: number) {
    return quantity * rate;
  }

  /** Moves the saved total by a line's change, less the discount, so an imported quote's other charges (total minus lines) stay. */
  private async shiftAmount(quoteId: string, delta: number) {
    const quote = await this.prisma.quote.findUnique({
      where: { id: quoteId },
      select: { amount: true, notes: true, lineItems: { select: { amount: true } } },
    });
    const pct = quoteDiscountPct(quote?.notes);
    if (quote && pct) {
      // The line is saved already: take its change off again to see what the old total held.
      const items = itemsSum(quote.lineItems);
      const amount = quoteAmount(items, pct, otherCharges(quote.amount, cents(items - delta), pct));
      return this.prisma.quote.update({ where: { id: quoteId }, data: { amount } });
    }
    return this.prisma.quote.update({
      where: { id: quoteId },
      data: { amount: { increment: delta } },
    });
  }

  async list(query: QuoteListQueryDto) {
    const { page, pageSize, skip, take } = parsePage(query.page, query.pageSize);
    const where = await this.where(query);
    const dir = query.direction === 'asc' ? ('asc' as const) : ('desc' as const);
    // Imported quotes carry the rep's name only (ownerName); id breaks ties so pages never repeat or skip rows.
    const orderBy: Prisma.QuoteOrderByWithRelationInput[] =
      query.sort === 'customer'
        ? [{ customer: { name: dir } }, { id: 'asc' }]
        : query.sort === 'owner'
          ? [{ ownerName: { sort: dir, nulls: 'last' } }, { owner: { firstName: dir } }, { owner: { lastName: dir } }, { id: 'asc' }]
          : (orderByFrom(query.sort, query.direction, SORT_MAP, { createdAt: 'desc' }) as Prisma.QuoteOrderByWithRelationInput[]);
    const [total, items] = await this.prisma.$transaction([
      this.prisma.quote.count({ where }),
      this.prisma.quote.findMany({
        where,
        skip,
        take,
        orderBy,
        include: {
          customer: { select: { id: true, name: true, code: true } },
          contact: {
            select: { id: true, fullName: true, code: true, email: true },
          },
          owner: {
            select: { id: true, firstName: true, lastName: true, email: true },
          },
          workOrders: {
            where: { AND: [{ archivedAt: null }, REAL_WORK_ORDER] },
            orderBy: [{ serviceDate: 'desc' }, { id: 'asc' }],
            select: { id: true, code: true },
          },
          lineItems: { orderBy: { sortOrder: 'asc' }, select: { item: true } },
          _count: { select: { lineItems: true } },
        },
      }),
    ]);
    const [forms, facts] = await Promise.all([
      this.forms(items.map((q) => q.quoteNumber)),
      this.facts({ id: { in: items.map((q) => q.id) } }),
    ]);
    const after = new Map(facts.map(({ id, after, possibleJobs, nextJobDay }) => [id, { after, possibleJobs, nextJobDay }]));
    return {
      data: paginate(
        items.map(({ lineItems, ...q }) => {
          const form = forms.get(q.quoteNumber);
          return {
            ...q,
            ...after.get(q.id),
            sourceContact: q.contact ? null : typedContact(form),
            subject: quoteSubject(form?.jobInformation, lineItems.map((l) => l.item)),
          };
        }),
        total,
        page,
        pageSize,
      ),
    };
  }

  /** The figures and the filter choices of the list. Every number is the number of quotes that choice gives. */
  async filters(query: QuoteListQueryDto) {
    const { status, after, followUp, customerId, ownerId, ...rest } = query;
    const [quotes, { calendar, followUps }] = await Promise.all([
      this.where(rest).then((where) => this.facts(where)),
      loadBook(this.prisma).then(async (book) => ({ calendar: await this.calendar(book), followUps: await quotesToFollowUp(this.prisma, book) })),
    ]);
    const picked = Boolean(query.period || query.createdMin || query.createdMax);
    const period = picked
      ? resolvePeriod({ period: query.period, from: query.createdMin?.slice(0, 10), to: query.createdMax?.slice(0, 10) }, calendar)
      : { id: 'all', label: 'All dates', from: calendar.firstDay ?? calendar.today, to: calendar.months.length ? calendar.anchor : calendar.today };
    return {
      data: {
        ...countQuotes(quotes, { status, after, followUp, customerId, ownerId }, new Set(followUps.map((quote) => quote.id))),
        followUpIds: followUps.map((quote) => quote.id),
        period: periodInfo(period, calendar),
      },
    };
  }

  async getById(id: string) {
    const quote = await this.prisma.quote.findUnique({
      where: { id },
      include: {
        lineItems: { orderBy: { sortOrder: 'asc' } },
        attachments: { orderBy: { createdAt: 'desc' } },
        customer: {
          select: {
            id: true,
            name: true,
            code: true,
            email: true,
            phone: true,
            billingAddress: true,
            paymentTerms: true,
          },
        },
        contact: {
          select: {
            id: true,
            fullName: true,
            code: true,
            email: true,
            roleTitle: true,
            officePhone: true,
            mobile: true,
          },
        },
        owner: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        convertedBy: { select: { firstName: true, lastName: true, email: true } },
        workOrders: {
          where: { AND: [{ archivedAt: null }, REAL_WORK_ORDER] },
          orderBy: [{ serviceDate: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
          select: JOB_SELECT,
        },
        versions: {
          orderBy: { revision: 'desc' },
          take: 5,
          select: {
            id: true,
            revision: true,
            status: true,
            createdAt: true,
            sentAt: true,
          },
        },
      },
    });
    if (!quote) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Quote not found',
      });
    }
    const currentRevision =
      quote.versions[0]?.revision ?? quote.revision ?? 1;
    // The company's address on the quote is its yard (client data: Andrews HQ is the only yard).
    const yard = await this.prisma.fleetLocation.findFirst({
      where: { type: 'YARD', archivedAt: null },
      orderBy: { createdAt: 'asc' },
      select: { name: true, address: true, city: true, state: true },
    });
    const form = (await this.forms([quote.quoteNumber])).get(quote.quoteNumber) ?? null;
    const details = formLineDetails(quote.lineItems, form);
    return {
      data: {
        ...quote,
        lineItems: quote.lineItems.map((line, i) => ({ ...line, unit: lineUnit(line.item), ...details[i] })),
        companyYard: yard,
        /** The client's own quote form; null for a quote made in the app. */
        clientForm: form,
        /** Written in the app: the import also put the form's answers into the notes. */
        ownNotes: notesBeyondForm(quote.notes, form),
        subject: quoteSubject(form?.jobInformation, quote.lineItems.map((l) => l.item)),
        sourceContact: quote.contact ? null : typedContact(form),
        currentRevision,
        convertedWorkOrder: quote.workOrders[0] ?? null,
      },
    };
  }

  /**
   * The quote page: the quote with its jobs, what each was billed, the customer's other quotes and, when no job is
   * linked, the jobs that match it (matchJob). A suggestion is only saved when a manager links it.
   */
  async overview(id: string) {
    const { data: quote } = await this.getById(id);
    const { customerId } = quote;
    // The day it was written: sending a quote again moves sentAt.
    const day = yardYmd(quote.createdAt);
    const typed = quote.sourceContact;
    const [customerJobs, others, contacts, activities, tasks, cancelledJobs] = await Promise.all([
      this.prisma.workOrder.findMany({
        where: { AND: [{ customerId, archivedAt: null }, REAL_WORK_ORDER] },
        orderBy: [{ serviceDate: 'asc' }, { id: 'asc' }],
        select: { ...JOB_SELECT, quoteId: true },
      }),
      this.prisma.quote.findMany({
        where: { customerId, archivedAt: null, id: { not: id } },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        select: {
          id: true, quoteNumber: true, amount: true, status: true, sentAt: true, createdAt: true,
          lineItems: { orderBy: { sortOrder: 'asc' }, select: { item: true, rate: true } },
          workOrders: { where: { AND: [{ archivedAt: null }, REAL_WORK_ORDER] }, select: { id: true, code: true } },
        },
      }),
      typed?.email || typed?.phone
        ? this.prisma.contact.findMany({
            where: { archivedAt: null, OR: [{ primaryCustomerId: customerId }, { customers: { some: { customerId } } }] },
            select: { id: true, fullName: true, roleTitle: true, email: true, mobile: true, officePhone: true },
          })
        : [],
      this.prisma.salesActivity.findMany({
        // That it became a job is on the quote itself (convertedAt, convertedBy, conversionOverrideReason).
        where: { linkedQuoteId: id, ...REP_ACTIVITY },
        orderBy: { activityAt: 'desc' },
        select: { id: true, type: true, subject: true, activityAt: true, followUpAt: true, repName: true, rep: { select: { firstName: true, lastName: true } } },
      }),
      this.prisma.crmTask.findMany({
        where: { quoteId: id, archivedAt: null },
        orderBy: { createdAt: 'desc' },
        select: { id: true, title: true, status: true, dueAt: true },
      }),
      this.prisma.workOrder.findMany({ where: { quoteId: id, archivedAt: { not: null } }, orderBy: { archivedAt: 'desc' }, select: { id: true, code: true } }),
    ]);
    const dated = customerJobs.map(({ quoteId, ...job }) => ({ ...job, quoteId, day: job.serviceDate ? yardYmd(job.serviceDate) : null }));
    const free = dated.filter((job) => !job.quoteId);
    const suggest = !quote.workOrders.length && quote.status !== CrmRecordStatus.DRAFT;
    const open = others.map((q) => ({ ...q, day: yardYmd(q.createdAt), unanswered: !q.workOrders.length && q.status !== CrmRecordStatus.DRAFT }));
    const days = [...(suggest ? [day] : []), ...open.flatMap((q) => (q.unanswered ? [q.day] : []))];
    const [charged, forms] = await Promise.all([
      this.chargedOn(free.filter((job) => days.some((from) => mayHaveComeFrom(from, job.day))).map((job) => job.id)),
      this.forms(others.map((q) => q.quoteNumber)),
    ]);
    const matching = (from: string, lines: { item: string; rate: unknown }[]) =>
      free.flatMap((job) => {
        const match = matchJob({ customerId, day: from, lines }, { customerId, day: job.day, documents: charged.get(job.id) ?? [] });
        return match ? [{ ...job, ...match }] : [];
      });
    const possible = suggest ? matching(day, quote.lineItems) : [];
    const billed = await billedByJob(this.prisma, (possible.length ? possible : quote.workOrders).map((job) => job.id));
    // The status as the job's own page words it.
    const shown = await shownStatuses(this.prisma, [...quote.workOrders, ...possible]);
    const withBilled = <T extends { id: string }>(job: T) => ({ ...job, ...shown.get(job.id), billed: billed.get(job.id) ?? null });
    return {
      data: {
        ...quote,
        workOrders: quote.workOrders.map(withBilled),
        possibleJobs: possible
          .map(({ day: _day, ...job }) => withBilled(job))
          .sort(byLikelihood),
        customerJobs: {
          total: dated.length,
          next: jobRef(dated.find((job) => job.day && job.day >= day)),
          last: jobRef(dated.findLast((job) => job.day && job.day < day)),
        },
        otherQuotes: open.map(({ lineItems, day: from, unanswered, ...q }) => ({
          ...q,
          subject: quoteSubject(forms.get(q.quoteNumber)?.jobInformation, lineItems.map((l) => l.item)),
          possibleJobs: unanswered ? matching(from, lineItems).length : 0,
        })),
        contactMatches: typed ? matchContacts(contacts, typed).map(({ contact, by }) => ({ ...contact, by })) : [],
        activities,
        tasks,
        /** Jobs of this quote that were cancelled, newest first. */
        cancelledJobs,
      },
    };
  }

  /** Every document charged on each job, with its lines: the client's tickets and the app's. */
  chargedOn(jobIds: string[]) {
    return chargedOn(this.prisma, jobIds);
  }

  /** The client's own quote form per quote number (supp_customer_quotes, one row per line); app quotes have none. */
  private async forms(quoteNumbers: string[]) {
    if (!quoteNumbers.length) return new Map<string, QuoteForm>();
    const rows = await this.prisma.$queryRaw<(QuoteFormRow & { quote: string })[]>`
      SELECT payload->>'submission_number' AS quote, payload->'fields' AS fields, payload->>'submission_date' AS day FROM "HandoffRecord"
      WHERE dataset = 'supp_customer_quotes' AND payload->>'submission_number' IN (${Prisma.join(quoteNumbers)})
      ORDER BY (payload->>'source_row')::int`;
    const byQuote = new Map<string, QuoteFormRow[]>();
    for (const row of rows) byQuote.set(row.quote, [...(byQuote.get(row.quote) ?? []), row]);
    return new Map([...byQuote].map(([quote, own]) => [quote, readQuoteForm(own)!]));
  }

  async create(dto: CreateQuoteDto, user?: AuthUser) {
    const quoteNumber = await this.codes.next('quote');
    const lineItems = (dto.lineItems ?? []).map((line, index) => {
      const quantity = line.quantity ?? 1;
      const amount = this.lineAmount(quantity, line.rate);
      return {
        item: line.item,
        quantity,
        rate: line.rate,
        amount,
        sortOrder: index,
      };
    });
    const amount = quoteAmount(itemsSum(lineItems), quoteDiscountPct(dto.notes));
    const quote = await this.prisma.quote.create({
      data: {
        quoteNumber,
        customerId: dto.customerId,
        contactId: dto.contactId,
        ownerId: dto.ownerId ?? user?.id,
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
        terms: dto.terms,
        notes: dto.notes,
        amount,
        status: CrmRecordStatus.DRAFT,
        ...(lineItems.length
          ? { lineItems: { create: lineItems } }
          : {}),
      },
      include: { lineItems: true },
    });
    await this.captureVersion(quote.id, { status: CrmRecordStatus.DRAFT });
    return { data: quote };
  }

  async update(id: string, dto: UpdateQuoteDto, user?: AuthUser) {
    const existing = await this.ensureEditable(id);
    // These statuses have their own managers-only routes; the edit form resends the one it loaded.
    refuseUnlessManager(
      user,
      dto.status !== existing.status &&
        ['WON', 'LOST', 'CONVERTED', 'ARCHIVED'].includes(dto.status ?? ''),
    );

    // Saving the edit form resends every line; unchanged lines must keep the client's stored amounts and total.
    const discount = { from: quoteDiscountPct(existing.notes), to: quoteDiscountPct(dto.notes === undefined ? existing.notes : dto.notes) };
    const newDiscount = discount.from !== discount.to;
    const stored =
      dto.lineItems === undefined && !newDiscount
        ? []
        : await this.prisma.quoteLineItem.findMany({ where: { quoteId: id }, orderBy: { sortOrder: 'asc' } });
    const merged = dto.lineItems === undefined ? null : mergeQuoteLines(existing.amount, stored, dto.lineItems, discount);
    const hasLines = merged?.changed ?? false;
    const lineItems = merged?.lines ?? [];
    if (hasLines || newDiscount) await this.refuseClientLines(existing.quoteNumber);
    // A form save takes the discount off; so does a change of the discount alone.
    const total = merged?.amount ?? quoteAmount(itemsSum(stored), discount.to, otherCharges(existing.amount, itemsSum(stored), discount.from));
    const takesDiscount = newDiscount || (merged !== null && discount.to > 0);
    const amount = hasLines || (takesDiscount && total !== Number(existing.amount)) ? total : undefined;

    const quote = await this.prisma.$transaction(async (tx) => {
      if (dto.customerId && dto.customerId !== existing.customerId) await this.refuseWithJobs(tx, id);
      if (hasLines) {
        await tx.quoteLineItem.deleteMany({ where: { quoteId: id } });
        if (lineItems.length) {
          await tx.quoteLineItem.createMany({
            data: lineItems.map((line) => ({ ...line, quoteId: id })),
          });
        }
      }

      return tx.quote.update({
        where: { id },
        data: {
          ...(dto.customerId !== undefined
            ? { customerId: dto.customerId }
            : {}),
          ...(dto.contactId !== undefined ? { contactId: dto.contactId } : {}),
          ...(dto.ownerId !== undefined ? { ownerId: dto.ownerId } : {}),
          ...(dto.expiresAt !== undefined
            ? { expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null }
            : {}),
          ...(dto.terms !== undefined ? { terms: dto.terms } : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
          ...(dto.hasPo !== undefined ? { hasPo: dto.hasPo } : {}),
          ...(dto.poNumber !== undefined ? { poNumber: dto.poNumber } : {}),
          ...(dto.status !== undefined
            ? { status: dto.status as CrmRecordStatus }
            : {}),
          ...(amount !== undefined ? { amount } : {}),
        },
        include: { lineItems: { orderBy: { sortOrder: 'asc' } } },
      });
    });

    if (amount !== undefined) {
      await this.captureVersion(id, { bump: true, status: quote.status });
    } else {
      await this.captureVersion(id, { status: quote.status });
    }

    return { data: quote };
  }

  /** A quote and its jobs are one customer's. The row is locked, so no job is linked at the same moment. */
  private async refuseWithJobs(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT id FROM "Quote" WHERE id = ${id} FOR UPDATE`;
    const job = await tx.workOrder.findFirst({ where: { quoteId: id, archivedAt: null }, select: { code: true } });
    if (job) throw new ConflictException({ code: 'QUOTE_HAS_JOB', message: `${job.code} is on this quote, so the quote keeps its customer. Unlink the work order first.` });
  }

  async listAttachments(quoteId: string) {
    await this.ensureExists(quoteId);
    const attachments = await this.prisma.quoteAttachment.findMany({
      where: { quoteId },
      orderBy: { createdAt: 'desc' },
    });
    return { data: attachments };
  }

  async addAttachment(quoteId: string, dto: AddQuoteAttachmentDto) {
    await this.ensureExists(quoteId);
    const saved = await this.uploads.saveBase64({
      folder: `quotes/${quoteId}`,
      fileName: dto.fileName,
      contentBase64: dto.contentBase64,
    });

    const attachment = await this.prisma.quoteAttachment.create({
      data: {
        quoteId,
        fileName: dto.fileName,
        mimeType: dto.mimeType,
        sizeBytes: saved.sizeBytes,
        storagePath: saved.storagePath,
      },
    });
    return { data: attachment };
  }

  async deleteAttachment(quoteId: string, attachmentId: string) {
    await this.ensureExists(quoteId);
    const attachment = await this.prisma.quoteAttachment.findFirst({
      where: { id: attachmentId, quoteId },
    });
    if (!attachment) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Quote attachment not found',
      });
    }
    await this.prisma.quoteAttachment.delete({ where: { id: attachmentId } });
    await this.uploads.deleteIfExists(attachment.storagePath);
    return { data: { deleted: true } };
  }

  async listVersions(id: string) {
    const quote = await this.prisma.quote.findUnique({
      where: { id },
      include: {
        customer: { select: { id: true, name: true } },
        owner: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        lineItems: { orderBy: { sortOrder: 'asc' } },
      },
    });
    if (!quote) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Quote not found',
      });
    }

    const versions = await this.versionRows(quote);

    const currentRev = versions[0]?.revision ?? quote.revision;
    const items = versions.map((v) => {
      const isCurrent = v.revision === currentRev;
      let badge: 'CURRENT' | 'SUPERSEDED' | 'DRAFT' = 'SUPERSEDED';
      if (isCurrent && v.status === CrmRecordStatus.DRAFT) badge = 'DRAFT';
      else if (isCurrent) badge = 'CURRENT';
      else if (v.status === CrmRecordStatus.DRAFT) badge = 'DRAFT';
      const author = v.createdBy ?? quote.owner;
      const authorLabel = author
        ? [author.firstName?.[0], author.lastName].filter(Boolean).join('. ') ||
          author.email
        : quote.ownerName ?? '—';
      return {
        id: v.id,
        revision: v.revision,
        label: `V${v.revision}`,
        status: v.status,
        badge,
        amount: Number(v.amount),
        sentAt: v.sentAt,
        // V1 is the quote itself; imported quotes have no version rows, so theirs is built on read.
        createdAt: v.revision === 1 ? quote.createdAt : v.createdAt,
        author: authorLabel,
        isCurrent,
      };
    });

    return {
      data: {
        quoteId: quote.id,
        quoteNumber: quote.quoteNumber,
        customer: quote.customer?.name ?? '—',
        currentRevision: currentRev,
        versions: items,
      },
    };
  }

  /** Stored versions, newest first. A quote with none (every imported quote) reads as its own V1, built here and not saved. */
  private async versionRows(
    quote: Parameters<QuotesService['buildSnapshot']>[0] & {
      id: string;
      revision: number;
      status: string;
      sentAt: Date | null;
      createdAt: Date;
    },
  ) {
    const rows = await this.prisma.quoteVersion.findMany({
      where: { quoteId: quote.id },
      include: {
        createdBy: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
      orderBy: { revision: 'desc' },
    });
    if (rows.length) return rows;
    const virtual: (typeof rows)[number] = {
      id: `${quote.id}-v${quote.revision}`,
      quoteId: quote.id,
      revision: quote.revision,
      status: quote.status,
      amount: new Prisma.Decimal(Number(quote.amount)),
      snapshot: this.buildSnapshot(quote),
      sentAt: quote.sentAt,
      createdById: null,
      createdBy: null,
      createdAt: quote.createdAt,
    };
    return [virtual];
  }

  async compareVersions(
    id: string,
    leftRevision?: number,
    rightRevision?: number,
  ) {
    const listed = await this.listVersions(id);
    const quote = await this.prisma.quote.findUnique({
      where: { id },
      include: { lineItems: { orderBy: { sortOrder: 'asc' } } },
    });
    // The only stored tax is the form's "Tax: x%" note; older snapshots carry a made-up 8.25%, so recompute from it.
    const taxRate = quoteTaxRate(quote?.notes);
    const versions = quote ? (await this.versionRows(quote)).reverse() : [];
    if (versions.length < 1) {
      throw new BadRequestException({
        code: 'NO_VERSIONS',
        message: 'No versions available to compare',
      });
    }
    const right =
      versions.find((v) => v.revision === rightRevision) ??
      versions[versions.length - 1]!;
    const left =
      versions.find((v) => v.revision === leftRevision) ??
      versions.filter((v) => v.revision < right.revision).slice(-1)[0] ??
      versions[0]!;

    type Snap = {
      subtotal?: number;
      discount?: number;
      tax?: number;
      taxRate?: number;
      total?: number;
      lineItems?: { item: string; amount: number }[];
    };
    const withTax = (v: typeof left): Snap => {
      const snap = (v.snapshot ?? {}) as Snap;
      const subtotal = snap.subtotal ?? Number(v.amount);
      const tax = (subtotal - cents(subtotal * ((snap.discount ?? 0) / 100))) * taxRate;
      return { ...snap, subtotal, taxRate, tax, total: Number(v.amount) + tax };
    };
    const leftSnap = withTax(left);
    const rightSnap = withTax(right);
    const leftLines = new Map(
      (leftSnap.lineItems ?? []).map((l) => [l.item.toUpperCase(), l.amount]),
    );
    const rightLines = new Map(
      (rightSnap.lineItems ?? []).map((l) => [l.item.toUpperCase(), l.amount]),
    );
    const lineKeys = Array.from(
      new Set([...leftLines.keys(), ...rightLines.keys()]),
    );

    const rows: {
      field: string;
      left: string | null;
      right: string | null;
      change: 'same' | 'changed' | 'added' | 'removed';
    }[] = [
      {
        field: 'Subtotal',
        left: moneyLabel(leftSnap.subtotal ?? Number(left.amount)),
        right: moneyLabel(rightSnap.subtotal ?? Number(right.amount)),
        change:
          Number(leftSnap.subtotal ?? left.amount) ===
          Number(rightSnap.subtotal ?? right.amount)
            ? 'same'
            : 'changed',
      },
      {
        field: 'Discount',
        left: `${leftSnap.discount ?? 0}%`,
        right: `${rightSnap.discount ?? 0}%`,
        change:
          (leftSnap.discount ?? 0) === (rightSnap.discount ?? 0)
            ? 'same'
            : 'changed',
      },
      {
        field: `Tax (${+(taxRate * 100).toFixed(3)}%)`,
        left: moneyLabel(leftSnap.tax ?? 0),
        right: moneyLabel(rightSnap.tax ?? 0),
        change:
          Number(leftSnap.tax ?? 0) === Number(rightSnap.tax ?? 0)
            ? 'same'
            : 'changed',
      },
    ];
    // The client's saved total minus its lines (5 imported quotes), shown so the totals add up.
    const other = (snap: Snap, v: typeof left) => otherCharges(v.amount, snap.subtotal ?? Number(v.amount), snap.discount ?? 0);
    const [leftOther, rightOther] = [other(leftSnap, left), other(rightSnap, right)];
    if (leftOther || rightOther) {
      rows.push({
        field: 'Other charges / adjustment',
        left: moneyLabel(leftOther),
        right: moneyLabel(rightOther),
        change: leftOther === rightOther ? 'same' : 'changed',
      });
    }

    for (const key of lineKeys) {
      const l = leftLines.get(key);
      const r = rightLines.get(key);
      if (l == null && r != null) {
        rows.push({
          field: key,
          left: null,
          right: `+ ${moneyLabel(r)}`,
          change: 'added',
        });
      } else if (l != null && r == null) {
        rows.push({
          field: key,
          left: moneyLabel(l),
          right: null,
          change: 'removed',
        });
      } else {
        rows.push({
          field: key,
          left: moneyLabel(l),
          right: moneyLabel(r),
          change: Number(l) === Number(r) ? 'same' : 'changed',
        });
      }
    }

    rows.push({
      field: 'Total',
      left: moneyLabel(leftSnap.total ?? Number(left.amount)),
      right: moneyLabel(rightSnap.total ?? Number(right.amount)),
      change:
        Number(leftSnap.total ?? left.amount) ===
        Number(rightSnap.total ?? right.amount)
          ? 'same'
          : 'changed',
    });

    return {
      data: {
        quoteId: id,
        quoteNumber: listed.data.quoteNumber,
        left: {
          revision: left.revision,
          label: `V${left.revision}`,
          date: left.sentAt ?? listed.data.versions.find((v) => v.revision === left.revision)?.createdAt ?? left.createdAt,
        },
        right: {
          revision: right.revision,
          label: `V${right.revision}`,
          date: right.sentAt ?? listed.data.versions.find((v) => v.revision === right.revision)?.createdAt ?? right.createdAt,
          isCurrent: right.revision === listed.data.currentRevision,
        },
        rows,
      },
    };
  }

  async convertEligibility(quoteId: string, user?: AuthUser) {
    return this.workOrders.convertEligibility(quoteId, user);
  }

  async send(id: string, dto?: SendQuoteDto) {
    const existing = await this.prisma.quote.findUnique({
      where: { id },
      include: {
        customer: {
          select: { id: true, name: true, code: true, email: true },
        },
        contact: {
          select: { id: true, fullName: true, email: true },
        },
      },
    });
    if (!existing) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Quote not found',
      });
    }

    const to =
      dto?.to?.trim() ||
      existing.contact?.email?.trim() ||
      existing.customer?.email?.trim();
    if (!to) {
      throw new BadRequestException({
        code: 'NO_RECIPIENT',
        message:
          'No email recipient — provide to, or set contact/customer email',
      });
    }

    const subject =
      dto?.subject?.trim() || `Quote ${existing.quoteNumber}`;

    const attachPdf =
      dto?.attachPdf === true ||
      dto?.attachPdf === 'true' ||
      dto?.attachPdf === '1';
    const files = dto?.attachmentIds?.length
      ? await this.prisma.quoteAttachment.findMany({
          where: { quoteId: id, id: { in: dto.attachmentIds } },
        })
      : [];
    if (files.length !== new Set(dto?.attachmentIds ?? []).size) {
      throw new BadRequestException({
        code: 'INVALID_ATTACHMENTS',
        message: 'A file that should go with this quote is no longer there. Attach it again and send the quote.',
      });
    }

    if (dto?.schedule === 'later') {
      if (!dto.scheduledAt) {
        throw new BadRequestException({
          code: 'SCHEDULE_REQUIRED',
          message: 'scheduledAt is required when schedule is later',
        });
      }
      const when = new Date(dto.scheduledAt);
      if (Number.isNaN(when.getTime()) || when.getTime() <= Date.now()) {
        throw new BadRequestException({
          code: 'SCHEDULE_INVALID',
          message: 'scheduledAt must be a future date/time',
        });
      }
      const quote = await this.prisma.quote.update({
        where: { id },
        data: {
          scheduledSendAt: when,
          scheduledTo: to,
          scheduledSubject: subject,
          scheduledMessage: dto.message?.trim() || null,
          scheduledAttachmentIds: files.map((file) => file.id),
          scheduledAttachPdf: attachPdf,
          scheduledError: null,
        },
      });
      return { data: quote };
    }

    const mailAttachments: {
      filename: string;
      content: Buffer;
      contentType?: string;
    }[] = [];
    for (const row of files) {
      const content = await this.uploads.read(row.storagePath);
      mailAttachments.push({
        filename: row.fileName,
        content,
        contentType: row.mimeType ?? undefined,
      });
    }

    const amount = Number(existing.amount);
    const amountLabel = Number.isFinite(amount)
      ? amount.toLocaleString('en-US', {
          style: 'currency',
          currency: 'USD',
        })
      : String(existing.amount);
    if (attachPdf) mailAttachments.push(await this.quotePdf(existing, amountLabel));

    const messageHtml = dto?.message?.trim()
      ? `<p style="margin:0 0 16px;color:#d1d5db">${dto.message.trim().replace(/\r?\n/g, '<br>')}</p>`
      : '';

    const result = await this.mail.sendCrmEmail({
      to,
      subject,
      title: `Quote ${existing.quoteNumber}`,
      bodyHtml: `${messageHtml}
        <p style="margin:0 0 8px;color:#d1d5db">Customer: <strong style="color:#fff">${existing.customer?.name ?? '—'}</strong></p>
        <p style="margin:0 0 8px;color:#d1d5db">Quote #: <strong style="color:#fff">${existing.quoteNumber}</strong></p>
        <p style="margin:0 0 16px;color:#d1d5db">Amount: <strong style="color:#fff">${amountLabel}</strong></p>
        <p style="margin:0;color:#9ca3af;font-size:13px">Please review this quote and reply with any questions.</p>`,
      kind: 'crm-quote-send',
      attachments: mailAttachments.length ? mailAttachments : undefined,
    });
    // Not sent: the quote keeps its status, and the screen says why.
    if (!result.sent) throw emailNotSent(result.reason);

    // A copy for the office is not the customer's: the quote's own "sent" date and address stay.
    if (dto?.copyOnly) return { data: existing };

    const quote = await this.prisma.quote.update({
      where: { id },
      data: {
        sentAt: new Date(),
        status: CrmRecordStatus.SENT,
        ...NO_SCHEDULE,
        // Kept after sending: the only record of who the quote went to ("Sent To").
        scheduledTo: to,
      },
    });
    await this.captureVersion(id, {
      status: CrmRecordStatus.SENT,
      sentAt: quote.sentAt,
    });
    return { data: quote };
  }

  /** Sends the quotes whose time has come, each at most once. What went wrong is kept on the quote. */
  async sendDueScheduled(now = new Date()) {
    const due = await this.prisma.quote.findMany({
      where: { archivedAt: null, scheduledError: null, scheduledSendAt: { lte: now } },
      orderBy: { scheduledSendAt: 'asc' },
      take: 50,
    });
    const results: { id: string; ok: boolean; error?: string }[] = [];
    for (const quote of due) {
      // Taken first, so a second server or a press of Send at the same moment can't send it too.
      const taken = await this.prisma.quote.updateMany({
        where: { id: quote.id, scheduledSendAt: quote.scheduledSendAt, scheduledError: null },
        data: { scheduledError: SCHEDULE_UNSURE },
      });
      if (!taken.count) continue;
      let error = scheduleProblem(quote, now);
      if (!error) {
        try {
          await this.send(quote.id, {
            to: quote.scheduledTo ?? undefined,
            subject: quote.scheduledSubject ?? undefined,
            message: quote.scheduledMessage ?? undefined,
            attachmentIds: quote.scheduledAttachmentIds,
            attachPdf: quote.scheduledAttachPdf,
            schedule: 'now',
          });
        } catch (err) {
          // Anything but a clear refusal may have come after the email left.
          error = err instanceof HttpException ? err.message : SCHEDULE_UNSURE;
        }
      }
      if (error) await this.prisma.quote.update({ where: { id: quote.id }, data: { scheduledError: error } });
      results.push({ id: quote.id, ok: !error, ...(error ? { error } : {}) });
    }
    return { data: { processed: results.length, results } };
  }

  /** The quote as the customer gets it: its items and the total. */
  private async quotePdf(quote: { id: string; quoteNumber: string; amount: Prisma.Decimal; customer?: { name: string } | null }, total: string) {
    const usd = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
    const items = await this.prisma.quoteLineItem.findMany({ where: { quoteId: quote.id }, orderBy: { sortOrder: 'asc' } });
    const rows = items.map((line) => [line.item, String(Number(line.quantity)), usd(Number(line.rate)), usd(Number(line.quantity) * Number(line.rate))]);
    const sum = items.reduce((all, line) => all + Number(line.quantity) * Number(line.rate), 0);
    const other = Math.round((Number(quote.amount) - sum) * 100) / 100;
    if (items.length && other) rows.push(['Discount and tax', '', '', usd(other)]);
    rows.push(['Total', '', '', total]);
    const pdf = await this.exportService.toPdfBase64(
      `Quote ${quote.quoteNumber}${quote.customer ? ` · ${quote.customer.name}` : ''}`,
      rows,
      ['Item', 'Quantity', 'Rate', 'Amount'].map((header, i) => ({ key: header, header, value: (row: string[]) => row[i] })),
    );
    return { filename: `${quote.quoteNumber}.pdf`, content: Buffer.from(pdf, 'base64'), contentType: 'application/pdf' };
  }

  async cancelSchedule(id: string) {
    await this.ensureExists(id);
    const quote = await this.prisma.quote.update({ where: { id }, data: NO_SCHEDULE });
    return { data: quote };
  }

  async duplicate(id: string) {
    const existing = await this.prisma.quote.findUnique({
      where: { id },
      include: { lineItems: { orderBy: { sortOrder: 'asc' } } },
    });
    if (!existing) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Quote not found',
      });
    }
    const quoteNumber = await this.codes.next('quote');
    const form = (await this.forms([existing.quoteNumber])).get(existing.quoteNumber);
    const copy = await this.prisma.quote.create({
      data: {
        quoteNumber,
        customerId: existing.customerId,
        contactId: existing.contactId,
        ownerId: existing.ownerId,
        ownerName: existing.ownerName,
        expiresAt: existing.expiresAt,
        terms: existing.terms,
        notes: form ? draftNotes(form, notesBeyondForm(existing.notes, form)) : existing.notes,
        amount: existing.amount,
        status: CrmRecordStatus.DRAFT,
        lineItems: {
          create: existing.lineItems.map((line, index) => ({
            item: line.item,
            quantity: line.quantity,
            rate: line.rate,
            amount: line.amount,
            sortOrder: index,
          })),
        },
      },
      include: { lineItems: true },
    });
    return { data: copy };
  }

  async markWon(id: string) {
    await this.ensureExists(id);
    const quote = await this.prisma.quote.update({
      where: { id },
      data: { status: CrmRecordStatus.WON },
    });
    return { data: quote };
  }

  async markLost(id: string) {
    await this.ensureExists(id);
    const quote = await this.prisma.quote.update({
      where: { id },
      data: { status: CrmRecordStatus.LOST },
    });
    return { data: quote };
  }

  /** Only drafts can be deleted: sent and imported client quotes are kept. */
  async archive(id: string) {
    const found = await this.ensureExists(id);
    if (found.status !== CrmRecordStatus.DRAFT) throw this.notDraft();
    const quote = await this.prisma.quote.update({
      where: { id, status: CrmRecordStatus.DRAFT },
      data: { archivedAt: new Date(), status: CrmRecordStatus.ARCHIVED },
    });
    return { data: quote };
  }

  async bulkArchive(ids: string[]) {
    const notDrafts = await this.prisma.quote.count({
      where: { id: { in: ids }, status: { not: CrmRecordStatus.DRAFT } },
    });
    if (notDrafts) throw this.notDraft();
    const result = await this.prisma.quote.updateMany({
      where: { id: { in: ids }, status: CrmRecordStatus.DRAFT },
      data: { archivedAt: new Date(), status: CrmRecordStatus.ARCHIVED },
    });
    return { data: { updated: result.count } };
  }

  private notDraft() {
    return new ConflictException({
      code: 'QUOTE_NOT_DRAFT',
      message: 'Only draft quotes can be deleted',
    });
  }

  async addLineItem(id: string, dto: QuoteLineItemInputDto) {
    await this.refuseClientLines((await this.ensureEditable(id)).quoteNumber);
    const count = await this.prisma.quoteLineItem.count({
      where: { quoteId: id },
    });
    const quantity = dto.quantity ?? 1;
    const amount = this.lineAmount(quantity, dto.rate);
    await this.prisma.quoteLineItem.create({
      data: {
        quoteId: id,
        item: dto.item,
        quantity,
        rate: dto.rate,
        amount,
        sortOrder: count,
      },
    });
    await this.shiftAmount(id, amount);
    return this.getById(id);
  }

  async updateLineItem(
    id: string,
    lineId: string,
    dto: UpdateQuoteLineItemDto,
  ) {
    await this.refuseClientLines((await this.ensureEditable(id)).quoteNumber);
    const line = await this.prisma.quoteLineItem.findFirst({
      where: { id: lineId, quoteId: id },
    });
    if (!line) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Quote line item not found',
      });
    }
    const quantity =
      dto.quantity !== undefined ? dto.quantity : Number(line.quantity);
    const rate = dto.rate !== undefined ? dto.rate : Number(line.rate);
    // An imported amount stays unless the quantity or rate changes.
    const amount =
      quantity === Number(line.quantity) && rate === Number(line.rate)
        ? Number(line.amount)
        : this.lineAmount(quantity, rate);
    await this.prisma.quoteLineItem.update({
      where: { id: lineId },
      data: {
        ...(dto.item !== undefined ? { item: dto.item } : {}),
        quantity,
        rate,
        amount,
      },
    });
    await this.shiftAmount(id, amount - Number(line.amount));
    return this.getById(id);
  }

  async deleteLineItem(id: string, lineId: string) {
    await this.refuseClientLines((await this.ensureEditable(id)).quoteNumber);
    const line = await this.prisma.quoteLineItem.findFirst({
      where: { id: lineId, quoteId: id },
    });
    if (!line) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Quote line item not found',
      });
    }
    await this.prisma.quoteLineItem.delete({ where: { id: lineId } });
    await this.shiftAmount(id, -Number(line.amount));
    return this.getById(id);
  }

  async exportCsv(
    query: QuoteListQueryDto & {
      ids?: string;
      format?: 'csv' | 'pdf' | 'xlsx';
    },
  ) {
    const ids = this.exportService.parseIds(query.ids);
    const where: Prisma.QuoteWhereInput = ids?.length
      ? { id: { in: ids } }
      : await this.where(query);
    const rows = await this.prisma.quote.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 5000,
      include: {
        customer: { select: { id: true, name: true, code: true } },
        contact: { select: { id: true, fullName: true, code: true } },
        owner: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    });
    type Row = (typeof rows)[number];
    const columns = [
      {
        key: 'quoteNumber',
        header: 'Quote #',
        value: (r: Row) => r.quoteNumber,
      },
      {
        key: 'customer',
        header: 'Customer',
        value: (r: Row) => r.customer?.name,
      },
      {
        key: 'contact',
        header: 'Contact',
        value: (r: Row) => r.contact?.fullName,
      },
      { key: 'amount', header: 'Amount', value: (r: Row) => Number(r.amount) },
      { key: 'status', header: 'Status', value: (r: Row) => r.status },
      {
        key: 'approval',
        header: 'Approval',
        value: (r: Row) => r.approvalStatus,
      },
      {
        key: 'owner',
        header: 'Owner',
        value: (r: Row) => userLabel(r.owner) || r.ownerName || '',
      },
      {
        key: 'created',
        header: 'Created',
        value: (r: Row) => isoDate(r.createdAt),
      },
      {
        key: 'expires',
        header: 'Expires',
        value: (r: Row) => isoDate(r.expiresAt),
      },
      {
        key: 'sent',
        header: 'Sent',
        value: (r: Row) => isoDate(r.sentAt),
      },
      { key: 'terms', header: 'Terms', value: (r: Row) => r.terms },
      {
        key: 'createdAt',
        header: 'Created At',
        value: (r: Row) => isoDate(r.createdAt),
      },
    ];
    return this.exportService.buildExport(
      'Quotes',
      'quotes',
      rows,
      columns,
      query.format ?? 'csv',
    );
  }

  private async ensureExists(id: string) {
    const found = await this.prisma.quote.findUnique({ where: { id } });
    if (!found) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Quote not found',
      });
    }
    return found;
  }

  /** What the client quoted is history: its items and prices stay as they wrote them. */
  private async refuseClientLines(quoteNumber: string) {
    if ((await this.forms([quoteNumber])).size) {
      throw new ConflictException({
        code: 'CLIENT_RECORD',
        message: "The items of a client's own quote can't be changed. Duplicate it to quote again.",
      });
    }
  }

  private async ensureEditable(id: string) {
    const found = await this.ensureExists(id);
    if (
      found.status === CrmRecordStatus.CONVERTED ||
      found.convertedAt
    ) {
      throw new ConflictException({
        code: 'QUOTE_READ_ONLY',
        message: 'Converted quotes are read-only',
      });
    }
    return found;
  }
}
