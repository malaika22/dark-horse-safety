import { CrmRecordStatus, Prisma, type PrismaClient } from '@prisma/client';
import { isClientRecord } from '../../common/client-record';
import { yardYmd } from '../../common/utils/yard-time.util';
import { REAL_WORK_ORDER } from '../common/open-jobs.util';
import {
  CHARGED_TICKET,
  jobCharges,
  type ClientBilling,
} from '../work-orders/work-order-detail';
import {
  itemKey,
  matchJob,
  mayHaveComeFrom,
  sameItems,
} from './quote-jobs.util';

type Db = Pick<PrismaClient, 'workOrder' | '$queryRaw'>;

/** Every document charged on each job, with its lines: the client's tickets and the app's. */
export async function chargedOn(prisma: Db, jobIds: string[]) {
  if (!jobIds.length)
    return new Map<string, ReturnType<typeof jobCharges>['documents']>();
  const jobs = await prisma.workOrder.findMany({
    where: { id: { in: jobIds } },
    select: {
      id: true,
      submissionNumber: true,
      salesTickets: { where: { archivedAt: null }, select: CHARGED_TICKET },
    },
  });
  const submissions = jobs.flatMap((job) => job.submissionNumber ?? []);
  const rows = submissions.length
    ? await prisma.$queryRaw<Array<ClientBilling & { sn: string }>>`
        SELECT "recordKey" AS sn, payload->'sales_ticket_numbers' AS "ticketNumbers", payload->'sales_ticket_totals' AS "ticketTotals",
               payload->'sales_line_items' AS lines, payload->'other_revenue_documents' AS "otherDocuments",
               payload->'other_revenue_line_items' AS "otherLines"
        FROM "HandoffRecord" WHERE dataset = 'work_order' AND "recordKey" = ANY(${submissions})`
    : [];
  const client = new Map(rows.map((row) => [row.sn, row]));
  return new Map(
    jobs.map((job) => [
      job.id,
      jobCharges({
        client: client.get(job.submissionNumber ?? '') ?? null,
        invoiced: new Map(),
        tickets: job.salesTickets,
        quoteAmount: null,
        loadedAmount: null,
      }).documents,
    ]),
  );
}

/** Only the link is stored. Prisma would stamp the row as changed: a client's job is not. */
export function saveJobLink(
  tx: Prisma.TransactionClient,
  job: { id: string; recordKind: string | null; updatedAt: Date },
  link: Pick<
    Prisma.WorkOrderUncheckedUpdateInput,
    'quoteId' | 'quoteLinkSource'
  >,
) {
  return tx.workOrder.update({
    where: { id: job.id },
    data: {
      ...link,
      ...(isClientRecord('JOB', job) ? { updatedAt: job.updatedAt } : {}),
    },
    select: { id: true },
  });
}

/** A job later than this after the quote is offered on the page, but never linked without a person. */
export const DATA_MATCH_DAYS = 90;

/** An item both carry at one price. `jobsAtPrice`: on how many of the client's work orders, of any customer, it was charged at that price. */
export type SharedItem = { item: string; price: number; jobsAtPrice: number };
export type DataMatch = {
  quoteId: string;
  quoteNumber: string;
  jobId: string;
  code: string;
  days: number;
  shared: SharedItem[];
};

/**
 * The pairs that are safe to link without a person: the quote matches one job only and that job matches one quote only.
 * A quote with two possible jobs, or a job two quotes could claim, is left to the office.
 */
export function bothWays<T extends { quoteId: string; jobId: string }>(
  matches: T[],
): T[] {
  const count = (key: 'quoteId' | 'jobId') => {
    const n = new Map<string, number>();
    for (const match of matches)
      n.set(match[key], (n.get(match[key]) ?? 0) + 1);
    return n;
  };
  const [quotes, jobs] = [count('quoteId'), count('jobId')];
  return matches.filter(
    (match) => quotes.get(match.quoteId) === 1 && jobs.get(match.jobId) === 1,
  );
}

/**
 * What the data can link by itself, by the rule of the quote page (matchJob) made stricter, never looser. Everybody is
 * on one price list, so the same item at the same price alone can be chance. A pair is linked only when
 *  - it is the only match both ways, counted over the whole year the page looks at and over every sent quote;
 *  - the job is at most DATA_MATCH_DAYS days after the quote;
 *  - the customer has no other work order, at any time, with an item of the quote at its price (mileage and technician
 *    time aside): what a customer buys anyway does not show that this job came from this quote;
 *  - the office did not take the pair apart before. Such a pair still counts against the others of its quote and job.
 * Drafts and deleted quotes, and jobs that are cancelled or on a quote, take no part; a quote with a work order gets no
 * second one. Reads only.
 */
export async function dataMatches(prisma: PrismaClient) {
  const quotes = await prisma.quote.findMany({
    where: { archivedAt: null },
    orderBy: { quoteNumber: 'asc' },
    select: {
      id: true,
      quoteNumber: true,
      status: true,
      customerId: true,
      createdAt: true,
      lineItems: {
        orderBy: { sortOrder: 'asc' },
        select: { item: true, rate: true },
      },
      workOrders: {
        where: { AND: [{ archivedAt: null }, REAL_WORK_ORDER] },
        select: { id: true },
      },
    },
  });
  const sent = quotes
    .filter((quote) => quote.status !== CrmRecordStatus.DRAFT)
    .map((quote) => ({ ...quote, day: yardYmd(quote.createdAt) }));
  const open = sent.filter((quote) => !quote.workOrders.length);
  const rows = await prisma.workOrder.findMany({
    where: {
      AND: [
        {
          customerId: {
            in: [...new Set(sent.map((quote) => quote.customerId))],
          },
          archivedAt: null,
          serviceDate: { not: null },
        },
        REAL_WORK_ORDER,
      ],
    },
    select: {
      id: true,
      code: true,
      customerId: true,
      serviceDate: true,
      quoteId: true,
    },
  });
  const jobs = rows.map((job) => ({ ...job, day: yardYmd(job.serviceDate!) }));
  const near = (quote: (typeof sent)[number]) =>
    jobs.filter(
      (job) =>
        !job.quoteId &&
        job.customerId === quote.customerId &&
        mayHaveComeFrom(quote.day, job.day),
    );
  const charged = await chargedOn(prisma, [
    ...new Set(sent.flatMap((quote) => near(quote).map((job) => job.id))),
  ]);

  const matches = sent.flatMap((quote) =>
    near(quote).flatMap((job) => {
      const documents = charged.get(job.id) ?? [];
      const match = matchJob(
        {
          customerId: quote.customerId,
          day: quote.day,
          lines: quote.lineItems,
        },
        { customerId: job.customerId, day: job.day, documents },
      );
      if (!match) return [];
      const prices = new Set(
        documents
          .flatMap((d) => d.lines)
          .filter((line) => !line.office)
          .map((line) => `${itemKey(line.item)}|${line.unitPrice}`),
      );
      const telling = new Set(
        match.same
          .filter((item) => item.samePrice && !item.everyday)
          .map((item) => itemKey(item.item)),
      );
      const shared = new Map(
        quote.lineItems
          .filter(
            (line) =>
              telling.has(itemKey(line.item)) &&
              prices.has(`${itemKey(line.item)}|${Number(line.rate)}`),
          )
          .map((line) => [
            `${itemKey(line.item)}|${Number(line.rate)}`,
            { item: line.item, price: Number(line.rate), jobsAtPrice: 0 },
          ]),
      );
      return [
        {
          quote,
          quoteId: quote.id,
          quoteNumber: quote.quoteNumber,
          jobId: job.id,
          code: job.code,
          days: match.days,
          shared: [...shared.values()],
        },
      ];
    }),
  );

  const refused = await prisma.recordEvent.findMany({
    where: { recordType: 'WORK_ORDER', action: 'QUOTE_UNLINKED' },
    select: { recordId: true, old: true },
  });
  const apart = new Set(
    refused.map(
      (event) =>
        `${String((event.old as { quoteId?: unknown } | null)?.quoteId)}|${event.recordId}`,
    ),
  );
  // Each pair falls out at the first test it fails.
  const only = bothWays(matches).filter(
    (match) => !match.quote.workOrders.length,
  );
  const [wasRefused, mayLink] = split(only, (match) =>
    apart.has(`${match.quoteId}|${match.jobId}`),
  );
  const [tooLate, soon] = split(
    mayLink,
    (match) => match.days > DATA_MATCH_DAYS,
  );
  // Every job of these customers, also those on a quote: bought before is bought before.
  const others = soon.flatMap((match) =>
    jobs.filter(
      (job) =>
        job.customerId === match.quote.customerId && job.id !== match.jobId,
    ),
  );
  const bought = await chargedOn(prisma, [
    ...new Set(others.map((job) => job.id)),
  ]);
  const [usual, safe] = split(soon, (match) =>
    jobs.some(
      (job) =>
        job.customerId === match.quote.customerId &&
        job.id !== match.jobId &&
        sameItems(match.quote.lineItems, bought.get(job.id) ?? []).some(
          (item) => item.samePrice && !item.everyday,
        ),
    ),
  );
  const pairs: DataMatch[] = safe.map(
    ({ quoteId, quoteNumber, jobId, code, days, shared }) => ({
      quoteId,
      quoteNumber,
      jobId,
      code,
      days,
      shared,
    }),
  );
  await countJobsAtPrice(prisma, pairs);

  const perQuote = new Map<string, number>();
  for (const match of matches)
    perQuote.set(match.quoteId, (perQuote.get(match.quoteId) ?? 0) + 1);
  const oneJob = open.filter((quote) => perQuote.get(quote.id) === 1).length;
  const severalJobs = open.filter(
    (quote) => (perQuote.get(quote.id) ?? 0) > 1,
  ).length;
  return {
    counts: {
      quotes: quotes.length,
      drafts: quotes.length - sent.length,
      withWorkOrder: sent.length - open.length,
      noMatch: open.length - oneJob - severalJobs,
      severalJobs,
      oneJob,
      jobSharedWithOtherQuote: oneJob - only.length,
      refusedBefore: wasRefused.length,
      tooLate: tooLate.length,
      usualForCustomer: usual.length,
      safe: pairs.length,
    },
    pairs,
  };
}

const split = <T>(all: T[], test: (one: T) => boolean): [T[], T[]] => [
  all.filter(test),
  all.filter((one) => !test(one)),
];

/** How common each shared item is at its price: on a price list everybody is on, a common one can match by chance. */
async function countJobsAtPrice(prisma: PrismaClient, pairs: DataMatch[]) {
  const wanted = new Map(
    pairs.flatMap((pair) =>
      pair.shared.map(
        (item) =>
          [`${itemKey(item.item)}|${item.price}`, new Set<string>()] as const,
      ),
    ),
  );
  if (!wanted.size) return;
  const prices = [
    ...new Set(pairs.flatMap((pair) => pair.shared.map((item) => item.price))),
  ];
  // Only lines at one of these prices are read: the client's lines are 100,000 and more.
  const lines = await prisma.$queryRaw<
    Array<{ job: string; item: string; price: number }>
  >`
    SELECT h."recordKey" AS job, l->>'item' AS item, (l->>'unit_price')::float8 AS price
    FROM "HandoffRecord" h, jsonb_array_elements(COALESCE(h.payload->'sales_line_items', '[]'::jsonb) || COALESCE(h.payload->'other_revenue_line_items', '[]'::jsonb)) l
    WHERE h.dataset = 'work_order' AND jsonb_typeof(l->'unit_price') = 'number' AND (l->>'unit_price')::float8 = ANY(${prices})`;
  for (const line of lines)
    wanted.get(`${itemKey(line.item ?? '')}|${line.price}`)?.add(line.job);
  for (const pair of pairs)
    for (const item of pair.shared)
      item.jobsAtPrice =
        wanted.get(`${itemKey(item.item)}|${item.price}`)?.size ?? 0;
}

/** Shown in both histories: no person made this link. */
export const DATA_MATCH_BY = 'Matched from data';

/**
 * Links the pairs, all or none. Per job only quoteId and quoteLinkSource are written; the quote's row is not touched.
 * A job that got a quote, or was cancelled, since the pairs were read is left as it is. Returns the pairs linked.
 */
export function linkDataMatches(prisma: PrismaClient, pairs: DataMatch[]) {
  return prisma.$transaction(
    async (tx) => {
      const linked: DataMatch[] = [];
      for (const pair of pairs) {
        await tx.$queryRaw`SELECT id FROM "WorkOrder" WHERE id = ${pair.jobId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM "Quote" WHERE id = ${pair.quoteId} FOR UPDATE`;
        const [job, quote] = await Promise.all([
          tx.workOrder.findUnique({
            where: { id: pair.jobId },
            select: {
              id: true,
              recordKind: true,
              updatedAt: true,
              quoteId: true,
              archivedAt: true,
            },
          }),
          tx.quote.findUnique({
            where: { id: pair.quoteId },
            select: { archivedAt: true, status: true },
          }),
        ]);
        if (
          !job ||
          job.quoteId ||
          job.archivedAt ||
          !quote ||
          quote.archivedAt ||
          quote.status === CrmRecordStatus.DRAFT
        )
          continue;
        await saveJobLink(tx, job, {
          quoteId: pair.quoteId,
          quoteLinkSource: 'DATA',
        });
        const by = {
          userId: null,
          userName: DATA_MATCH_BY,
          reason:
            `The only match both ways: ${pair.shared.map((item) => `${item.item} at $${item.price.toFixed(2)}`).join(', ')}, ${pair.days === 1 ? '1 day' : `${pair.days} days`} after the quote`.slice(
              0,
              500,
            ),
        };
        await tx.recordEvent.createMany({
          data: [
            {
              recordType: 'WORK_ORDER',
              recordId: job.id,
              action: 'QUOTE_LINKED',
              new: { quote: pair.quoteNumber, quoteId: pair.quoteId },
              ...by,
            },
            {
              recordType: 'QUOTE',
              recordId: pair.quoteId,
              action: 'JOB_LINKED',
              new: { job: pair.code, workOrderId: job.id },
              ...by,
            },
          ],
        });
        linked.push(pair);
      }
      return linked;
    },
    { timeout: 120_000 },
  );
}
