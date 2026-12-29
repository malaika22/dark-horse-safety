import { CrmRecordStatus, Prisma } from '@prisma/client';
import { yardYmd } from '../../common/utils/yard-time.util';
import type { PrismaService } from '../../prisma/prisma.service';
import { REAL_WORK_ORDER } from '../common/open-jobs.util';
import type { BillDocument } from '../work-orders/work-order-detail';
import { mayHaveComeFrom, sameItems } from './quote-jobs.util';

/**
 * What is on file after a quote, by the dates of the customer's jobs only. The client's records hold no answer to any
 * quote, so none of these says it was won or lost.
 * JOB: a work order was made from it. SAME_ITEMS and POSSIBLE: the quote page shows jobs that may have come from it, with
 * and without an item of the quote on the bill. LATER: the customer's next job came after that. NONE: no job since.
 */
export const AFTER_QUOTE = ['JOB', 'SAME_ITEMS', 'POSSIBLE', 'LATER', 'NONE'] as const;
export type AfterQuote = (typeof AFTER_QUOTE)[number];

export type QuoteFacts = {
  id: string;
  status: string;
  amount: number;
  day: string;
  customer: { id: string; name: string } | null;
  rep: { id: string; name: string } | null;
  /** Null for a draft: nobody has seen it yet. */
  after: AfterQuote | null;
  /** How many jobs may have come from it. */
  possibleJobs: number;
  /** The customer's first job from the day of the quote on. */
  nextJobDay: string | null;
};

type CustomerJob = { id: string; day: string; ofQuote: boolean };
type Charged = Map<string, Pick<BillDocument, 'lines'>[]>;

const mayBeOf = (quoteDay: string, job: CustomerJob) => !job.ofQuote && mayHaveComeFrom(quoteDay, job.day);

/** The same rule as the quote page: jobs of the customer up to 60 days later that belong to no other quote. */
export function afterQuote(
  quote: { status: string; day: string; workOrders: number; lines: { item: string; rate: unknown }[] },
  jobs: CustomerJob[],
  charged: Charged,
): Pick<QuoteFacts, 'after' | 'possibleJobs' | 'nextJobDay'> {
  const later = jobs.filter((job) => job.day >= quote.day);
  const nextJobDay = later.reduce<string | null>((first, { day }) => (first && first < day ? first : day), null);
  if (quote.workOrders) return { after: 'JOB', possibleJobs: 0, nextJobDay };
  if (quote.status === CrmRecordStatus.DRAFT) return { after: null, possibleJobs: 0, nextJobDay };
  const possible = later.filter((job) => mayBeOf(quote.day, job));
  // Mileage and technician time are on most bills, so they do not count as the same item.
  const sameItem = possible.some((job) => sameItems(quote.lines, charged.get(job.id) ?? []).some((item) => !item.everyday));
  return { after: sameItem ? 'SAME_ITEMS' : possible.length ? 'POSSIBLE' : later.length ? 'LATER' : 'NONE', possibleJobs: possible.length, nextJobDay };
}

export async function quoteFacts(
  prisma: Pick<PrismaService, 'quote' | 'workOrder'>,
  where: Prisma.QuoteWhereInput,
  chargedOn: (jobIds: string[]) => Promise<Charged>,
): Promise<QuoteFacts[]> {
  const quotes = await prisma.quote.findMany({
    where,
    select: {
      id: true, status: true, amount: true, createdAt: true, ownerId: true, ownerName: true,
      customer: { select: { id: true, name: true } },
      owner: { select: { firstName: true, lastName: true, email: true } },
      workOrders: { where: { AND: [{ archivedAt: null }, REAL_WORK_ORDER] }, select: { id: true } },
      lineItems: { select: { item: true, rate: true } },
    },
  });
  const customers = [...new Set(quotes.flatMap((quote) => quote.customer?.id ?? []))];
  const rows = customers.length
    ? await prisma.workOrder.findMany({
        where: { AND: [{ customerId: { in: customers }, archivedAt: null, serviceDate: { not: null } }, REAL_WORK_ORDER] },
        select: { id: true, customerId: true, serviceDate: true, quoteId: true },
      })
    : [];
  const jobs = new Map<string, CustomerJob[]>();
  for (const { id, customerId, serviceDate, quoteId } of rows) {
    if (!customerId) continue;
    const own = jobs.get(customerId) ?? [];
    own.push({ id, day: yardYmd(serviceDate!), ofQuote: Boolean(quoteId) });
    jobs.set(customerId, own);
  }
  // The day it was written: sending a quote again moves sentAt.
  const dated = quotes.map((quote) => ({ ...quote, day: yardYmd(quote.createdAt), jobs: jobs.get(quote.customer?.id ?? '') ?? [] }));
  const charged = await chargedOn([...new Set(dated.flatMap((quote) => quote.jobs.filter((job) => mayBeOf(quote.day, job)).map((job) => job.id)))]);
  return dated.map((quote) => {
    const { owner, ownerId, ownerName } = quote;
    const name = owner ? [owner.firstName, owner.lastName].filter(Boolean).join(' ') || owner.email : ownerName?.trim();
    return {
      id: quote.id,
      status: quote.status,
      amount: Number(quote.amount) || 0,
      day: quote.day,
      customer: quote.customer,
      // A rep with no login is found by name, in any case.
      rep: name ? { id: ownerId ?? name, name } : null,
      ...afterQuote({ status: quote.status, day: quote.day, workOrders: quote.workOrders.length, lines: quote.lineItems }, quote.jobs, charged),
    };
  });
}

export type QuoteListFilters = Partial<Record<'status' | 'after' | 'followUp' | 'customerId' | 'ownerId', string>>;
export type QuoteChoice = { value: string; label: string; n: number };

export const NO_REP = 'unassigned';
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** How many quotes each choice would leave with the other filters that are on: the number next to it is the rows it gives. */
export function countQuotes(quotes: QuoteFacts[], filters: QuoteListFilters, followUps: Set<string>) {
  const values: Record<keyof QuoteListFilters, (quote: QuoteFacts) => { value: string; label: string } | null> = {
    status: ({ status }) => ({ value: status, label: status }),
    after: ({ after }) => after && { value: after, label: after },
    followUp: ({ id }) => (followUps.has(id) ? { value: 'yes', label: 'yes' } : null),
    customerId: ({ customer }) => customer && { value: customer.id, label: customer.name },
    ownerId: ({ rep }) => (rep ? { value: rep.id, label: rep.name } : { value: NO_REP, label: NO_REP }),
  };
  const keys = Object.keys(values) as Array<keyof QuoteListFilters>;
  /** The figures on top of the list: pressing one changes only these. */
  const figures: Array<keyof QuoteListFilters> = ['status', 'after', 'followUp'];
  const choices = Object.fromEntries(keys.map((key) => [key, new Map<string, QuoteChoice>()])) as Record<keyof QuoteListFilters, Map<string, QuoteChoice>>;
  let all = 0;
  let allAmount = 0;
  let shownAmount = 0;
  for (const quote of quotes) {
    const failed = keys.filter((key) => filters[key] && !same(values[key](quote)?.value ?? '', filters[key]));
    if (failed.every((key) => figures.includes(key))) {
      all += 1;
      allAmount += quote.amount;
    }
    if (!failed.length) shownAmount += quote.amount;
    for (const key of keys) {
      const own = values[key](quote);
      // A choice counts a quote that only its own filter leaves out.
      if (!own || !failed.every((other) => other === key)) continue;
      const id = own.value.toLowerCase();
      const choice = choices[key].get(id) ?? { ...own, n: 0 };
      choice.n += 1;
      choices[key].set(id, choice);
    }
  }
  const cents = (n: number) => Math.round(n * 100) / 100;
  return {
    all,
    allAmount: cents(allAmount),
    /** The value of the quotes shown. */
    shownAmount: cents(shownAmount),
    choices: Object.fromEntries(keys.map((key) => [key, [...choices[key].values()].sort((a, b) => a.label.localeCompare(b.label))])) as Record<keyof QuoteListFilters, QuoteChoice[]>,
  };
}
