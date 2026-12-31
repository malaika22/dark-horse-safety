import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { CrmRecordStatus, Prisma } from '@prisma/client';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { isClientRecord } from '../../common/client-record';
import { RecordEventsService } from '../../common/services/record-events.service';
import { containsCi } from '../../common/utils/pagination.util';
import { yardDayRangeWhere, yardYmd } from '../../common/utils/yard-time.util';
import { PrismaService } from '../../prisma/prisma.service';
import { billedByJob } from '../common/job-billing';
import { REAL_WORK_ORDER } from '../common/open-jobs.util';
import { reopenQuote } from '../work-orders/job-cancel';
import { JobFlowService } from '../work-orders/job-flow.service';
import type { LinkChoicesQueryDto } from './dto/quote.dto';
import { byLikelihood, matchJob, mayHaveComeFrom, type SameItem } from './quote-jobs.util';
import { quoteSubject } from './quote-subject.util';
import { QuotesService } from './quotes.service';

/** At most this many are listed; the answer says how many there are. */
const SHOWN = 25;

/** A work order or a quote that can be picked. */
type Choice = {
  id: string;
  name: string;
  day: string | null;
  /** The site and job type of a job, the subject of a quote. */
  detail: string | null;
  /** Billed on the job, or the total of the quote. */
  amount: number | null;
  /** Why it is suggested: days after the quote and the items they share. Null: it only fits the search. */
  match: { days: number; same: SameItem[] } | null;
  /** The quote the job is on already: it can't be linked before that link is taken off. */
  onQuote: string | null;
};

const suggestedFirst = (a: Choice, b: Choice) =>
  a.match && b.match ? byLikelihood(a.match, b.match) : Number(Boolean(b.match)) - Number(Boolean(a.match)) || (b.day ?? '').localeCompare(a.day ?? '');

/** The link between a quote and a work order when a manager makes it by hand. Quotes that are turned into a job get theirs there. */
@Injectable()
export class QuoteLinkService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flow: JobFlowService,
    private readonly events: RecordEventsService,
    private readonly quotes: QuotesService,
  ) {}

  /** Without a search only the jobs that match: the customer and the date alone are never a reason to offer one. */
  async jobsForQuote(id: string, query: LinkChoicesQueryDto) {
    const quote = await this.prisma.quote.findUnique({ where: { id }, select: { customerId: true, createdAt: true, lineItems: { select: { item: true, rate: true } } } });
    if (!quote) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Quote not found' });
    const { customerId } = quote;
    const q = query.q?.trim();
    const search = Boolean(q || query.date);
    const jobs = await this.prisma.workOrder.findMany({
      where: {
        AND: [
          { customerId, archivedAt: null },
          REAL_WORK_ORDER,
          search ? { OR: [{ quoteId: null }, { quoteId: { not: id } }] } : { quoteId: null },
          query.date ? yardDayRangeWhere('serviceDate', query.date, query.date) : {},
          q ? { OR: [{ code: containsCi(q) }, { submissionNumber: containsCi(q) }, { location: { name: containsCi(q) } }, { jobType: containsCi(q) }, { category: containsCi(q) }] } : {},
        ],
      },
      orderBy: [{ serviceDate: 'desc' }, { id: 'asc' }],
      select: { id: true, code: true, serviceDate: true, jobType: true, category: true, location: { select: { name: true } }, quote: { select: { quoteNumber: true } } },
    });
    const from = { customerId, day: yardYmd(quote.createdAt), lines: quote.lineItems };
    const dated = jobs.map((job) => ({ ...job, day: job.serviceDate ? yardYmd(job.serviceDate) : null }));
    const charged = await this.quotes.chargedOn(dated.filter((job) => mayHaveComeFrom(from.day, job.day)).map((job) => job.id));
    const choices = dated.map(({ day, ...job }): Choice => {
      return {
        id: job.id,
        name: job.code,
        day,
        detail: [job.location?.name, job.jobType ?? job.category].filter(Boolean).join(' · ') || null,
        amount: null,
        match: matchJob(from, { customerId, day, documents: charged.get(job.id) ?? [] }),
        onQuote: job.quote?.quoteNumber ?? null,
      };
    });
    const answer = this.answer(choices, search);
    const billed = await billedByJob(this.prisma, answer.items.map((item) => item.id));
    return { data: { ...answer, items: answer.items.map((item) => ({ ...item, amount: billed.get(item.id) ?? null })) } };
  }

  async quotesForJob(workOrderId: string, query: LinkChoicesQueryDto) {
    const job = await this.prisma.workOrder.findUnique({ where: { id: workOrderId }, select: { customerId: true, serviceDate: true } });
    if (!job) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Work order not found' });
    const { customerId } = job;
    const q = query.q?.trim();
    const quotes = await this.prisma.quote.findMany({
      where: {
        AND: [
          { customerId, archivedAt: null, status: { not: CrmRecordStatus.DRAFT } },
          query.date ? yardDayRangeWhere('createdAt', query.date, query.date) : {},
          q ? { OR: [{ quoteNumber: containsCi(q) }, { lineItems: { some: { item: containsCi(q) } } }] } : {},
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      select: { id: true, quoteNumber: true, createdAt: true, amount: true, lineItems: { orderBy: { sortOrder: 'asc' }, select: { item: true, rate: true } } },
    });
    const documents = (await this.quotes.chargedOn([workOrderId])).get(workOrderId) ?? [];
    const day = job.serviceDate ? yardYmd(job.serviceDate) : null;
    const choices = quotes.map((quote): Choice => {
      const from = yardYmd(quote.createdAt);
      return {
        id: quote.id,
        name: quote.quoteNumber,
        day: from,
        detail: quoteSubject(undefined, quote.lineItems.map((line) => line.item)),
        amount: Number(quote.amount),
        match: matchJob({ customerId, day: from, lines: quote.lineItems }, { customerId, day, documents }),
        onQuote: null,
      };
    });
    return { data: this.answer(choices, Boolean(q || query.date)) };
  }

  private answer(choices: Choice[], search: boolean) {
    const found = search ? choices : choices.filter((choice) => choice.match);
    return { total: found.length, items: found.sort(suggestedFirst).slice(0, SHOWN) };
  }

  /** Only the link is stored: a job or a quote of the client's own files keeps every other field as it came. */
  async link(id: string, workOrderId: string, user: AuthUser) {
    return this.flow.run(async (tx) => {
      const { job, quote } = await this.both(tx, id, workOrderId);
      if (job.customerId !== quote.customerId) throw new BadRequestException({ code: 'QUOTE_OF_OTHER_CUSTOMER', message: `${job.code} is for another customer than quote ${quote.quoteNumber}.` });
      if (job.archivedAt) throw new ConflictException({ code: 'JOB_CANCELLED', message: `${job.code} is cancelled, so it can't be linked.` });
      if (quote.archivedAt) throw new ConflictException({ code: 'QUOTE_ARCHIVED', message: `Quote ${quote.quoteNumber} is deleted, so nothing can be linked to it.` });
      if (quote.status === CrmRecordStatus.DRAFT) throw new ConflictException({ code: 'QUOTE_IS_DRAFT', message: `Quote ${quote.quoteNumber} is still a draft. Send it first.` });
      if (job.quote) {
        const same = job.quoteId === id;
        throw new ConflictException({ code: 'JOB_HAS_QUOTE', message: `${job.code} is already on quote ${job.quote.quoteNumber}.${same ? '' : ' Unlink it there first: a work order has one quote.'}` });
      }
      await this.save(tx, job, { quoteId: id, quoteLinkSource: 'OFFICE' });
      await this.events.record(tx, { type: 'WORK_ORDER', id: job.id, action: 'QUOTE_LINKED', new: { quote: quote.quoteNumber, quoteId: id }, user });
      await this.events.record(tx, { type: 'QUOTE', id, action: 'JOB_LINKED', new: { job: job.code, workOrderId: job.id }, user });
      return { data: { quoteNumber: quote.quoteNumber, code: job.code } };
    });
  }

  async unlink(id: string, workOrderId: string, why: string | undefined, user: AuthUser) {
    const reason = why?.trim();
    if (!reason) throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'Write down a reason.' });
    return this.flow.run(async (tx) => {
      const { job, quote } = await this.both(tx, id, workOrderId);
      if (job.quoteId !== id) throw new ConflictException({ code: 'NOT_LINKED', message: `${job.code} is not on quote ${quote.quoteNumber} any more.` });
      // A job made from the quote: with no other one the quote can be used again.
      const open = await reopenQuote(tx, job);
      await this.save(tx, job, { quoteId: null, quoteLinkSource: null });
      // Both ids are kept, so an automatic step can see which pair was refused.
      await this.events.record(tx, { type: 'WORK_ORDER', id: job.id, action: 'QUOTE_UNLINKED', old: { quote: quote.quoteNumber, quoteId: id }, reason, user });
      await this.events.record(tx, { type: 'QUOTE', id, action: 'JOB_UNLINKED', old: { job: job.code, workOrderId: job.id }, reason, user });
      return { data: { quoteNumber: quote.quoteNumber, code: job.code, quoteOpen: Boolean(open) } };
    });
  }

  /** The job's row first, then the quote's, as cancelling a job does. */
  private async both(tx: Prisma.TransactionClient, id: string, workOrderId: string) {
    await this.flow.lock(tx, workOrderId);
    await tx.$queryRaw`SELECT id FROM "Quote" WHERE id = ${id} FOR UPDATE`;
    const [job, quote] = await Promise.all([
      tx.workOrder.findFirst({
        where: { AND: [{ id: workOrderId }, REAL_WORK_ORDER] },
        select: { id: true, code: true, customerId: true, archivedAt: true, recordKind: true, updatedAt: true, quoteId: true, quoteLinkSource: true, quote: { select: { quoteNumber: true } } },
      }),
      tx.quote.findUnique({ where: { id }, select: { quoteNumber: true, customerId: true, status: true, archivedAt: true } }),
    ]);
    if (!job) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Work order not found' });
    if (!quote) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Quote not found' });
    return { job, quote };
  }

  private save(tx: Prisma.TransactionClient, job: { id: string; recordKind: string | null; updatedAt: Date }, link: Pick<Prisma.WorkOrderUncheckedUpdateInput, 'quoteId' | 'quoteLinkSource'>) {
    return tx.workOrder.update({
      where: { id: job.id },
      // Prisma would stamp the row as changed: a client's job is not.
      data: { ...link, ...(isClientRecord('JOB', job) ? { updatedAt: job.updatedAt } : {}) },
      select: { id: true },
    });
  }
}
