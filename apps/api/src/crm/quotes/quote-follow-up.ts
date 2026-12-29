import { CrmRecordStatus, type Prisma } from '@prisma/client';
import { addDays, addMonths } from '../../common/utils/period.util';
import { yardDayRangeWhere, yardYmd } from '../../common/utils/yard-time.util';
import { jobSpans, type Book } from '../common/customer-book';
import { REAL_WORK_ORDER } from '../common/open-jobs.util';

/** Quotes older than this are not worth a call. */
export const FOLLOW_UP_MONTHS = 6;

type Db = Pick<Prisma.TransactionClient, 'quote'>;

/**
 * Quotes to follow up, biggest first: sent, not won or lost, no work order made from them, written in the last months
 * with data, and the customer has had no job since.
 */
export async function quotesToFollowUp(db: Db, book: Pick<Book, 'jobs' | 'calendar'>) {
  const { today, latestDay } = book.calendar;
  const from = addDays(addMonths(latestDay ?? today, -FOLLOW_UP_MONTHS), 1);
  const quotes = await db.quote.findMany({
    where: {
      AND: [
        {
          archivedAt: null,
          status: { in: [CrmRecordStatus.SENT, CrmRecordStatus.OPEN, CrmRecordStatus.PENDING] },
          workOrders: { none: { AND: [{ archivedAt: null }, REAL_WORK_ORDER] } },
        },
        yardDayRangeWhere('createdAt', from, '2999-12-31'),
      ],
    },
    orderBy: [{ amount: 'desc' }, { id: 'asc' }],
    select: { id: true, quoteNumber: true, amount: true, createdAt: true, customerId: true, ownerId: true, ownerName: true },
  });
  const spans = jobSpans(book);
  return quotes
    .map((q) => ({ ...q, amount: Number(q.amount), day: yardYmd(q.createdAt) }))
    .filter((q) => (spans.get(q.customerId)?.newest ?? '') < q.day);
}
