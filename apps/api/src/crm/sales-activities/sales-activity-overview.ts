import { Prisma } from '@prisma/client';
import { yardTodayYmd, yardYmd } from '../../common/utils/yard-time.util';
import type { PrismaService } from '../../prisma/prisma.service';
import { companyKey, customersNamed } from '../common/company-name';
import { billedByJob, billedByYear } from '../common/job-billing';
import { REAL_WORK_ORDER } from '../common/open-jobs.util';
import { customerReceivable } from '../customers/receivables';
import { splitQuoteContact } from '../quotes/quote-contact.util';
import { quoteSubject } from '../quotes/quote-subject.util';

const text = (value: unknown) =>
  typeof value === 'string' && value.trim() ? value.trim() : null;

/** What the client's own call log says that the activity's fields do not. */
export function readCallLog(payload: unknown) {
  const p = (payload ?? {}) as Record<string, unknown>;
  const fields = (p.fields ?? {}) as Record<string, unknown>;
  const gps = text(p.location_raw)?.match(/^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/);
  return {
    name: text(p.form_name),
    number: text(p.submission_number),
    channel: text(p.call_type_raw),
    /** Only the newer log asks for the opportunity on a scale of 1 to 5. */
    potentialOf5: Boolean(text(fields['POTENTIAL OPPORTUNITY'])),
    /** One note for the whole sheet, not for this company. */
    sheetNote: text(fields.NOTES),
    /** Where the rep was when the form was filled in. */
    gps: gps ? { lat: Number(gps[1]), lng: Number(gps[2]) } : null,
  };
}

export type ActivityLine = {
  id: string;
  type: string;
  subject: string | null;
  outcome: string | null;
  notes: string | null;
  activityAt: Date;
  customerId: string | null;
  company: string | null;
  contact: string | null;
  rep: string | null;
  repName: string | null;
  channel: string | null;
  nextAction: string | null;
  /** The score is on the newer log's scale of 1 to 5. */
  of5: boolean;
};

/**
 * The other activities with the same company, newest first. A linked customer is compared as the link; the typed name
 * is only compared where the other activity has no link, so two customers that go by one short name stay apart.
 */
export function sameCompany(self: ActivityLine, accountId: string | null, lines: ActivityLine[]) {
  const key = companyKey(self.company ?? '');
  return lines.filter((line) => {
    if (line.id === self.id) return false;
    if (line.customerId) return line.customerId === accountId;
    return Boolean(key) && companyKey(line.company ?? '') === key;
  });
}

/** What else the rep logged that day, other than for this company. */
export function sameDay(self: ActivityLine, company: ActivityLine[], lines: ActivityLine[]) {
  if (!self.rep) return [];
  const day = yardYmd(self.activityAt);
  const known = new Set([self.id, ...company.map((line) => line.id)]);
  return lines.filter((line) => line.rep === self.rep && !known.has(line.id) && yardYmd(line.activityAt) === day);
}

/**
 * What reps did, newest first, without the app's own notes; `also` is the activity whose page is open, whatever it is.
 * shortcut: reads all activities (1.7k today) because typed names are compared in code; store the key if this grows.
 */
export async function activityLines(prisma: PrismaService, also: string | null = null) {
  const rows = await prisma.$queryRaw<ActivityLine[]>`
    SELECT a.id, a.type::text AS type, a.subject, a.outcome, a.notes, a."activityAt", a."customerId",
      COALESCE(c.name, NULLIF(trim(h.payload->>'customer_raw'), ''), NULLIF(trim(h.payload->'fields'->>'COMPANY NAME'), '')) AS company,
      COALESCE(p."fullName", h.payload->>'contact_name_raw') AS contact,
      COALESCE(a."repId", upper(trim(a."repName"))) AS rep,
      COALESCE(NULLIF(trim(concat_ws(' ', u."firstName", u."lastName")), ''), a."repName") AS "repName",
      h.payload->>'call_type_raw' AS channel, a."nextAction",
      COALESCE(trim(h.payload->'fields'->>'POTENTIAL OPPORTUNITY'), '') <> '' AS of5
    FROM "SalesActivity" a
    LEFT JOIN "Customer" c ON c.id = a."customerId"
    LEFT JOIN "Contact" p ON p.id = a."contactId"
    LEFT JOIN "User" u ON u.id = a."repId"
    LEFT JOIN "HandoffRecord" h ON h.dataset = 'supp_sales_activity' AND h.payload->>'activityCode' = a."activityCode"
    WHERE (a."archivedAt" IS NULL AND NOT a."automatic") OR a.id = ${also}
    ORDER BY a."activityAt" DESC, a.id`;
  return rows.map((row) => ({ ...row, contact: splitQuoteContact(row.contact).name }));
}

/** Jobs shown on the page; the rest are in the job list. */
const JOBS = 10;

const JOB = { id: true, code: true, status: true, serviceDate: true, jobType: true, location: { select: { id: true, name: true } } } satisfies Prisma.WorkOrderSelect;
const QUOTE = {
  id: true, quoteNumber: true, amount: true, status: true, createdAt: true,
  lineItems: { orderBy: { sortOrder: 'asc' }, select: { item: true } },
} satisfies Prisma.QuoteSelect;

/** What the linked quote became comes first, whatever its day; then the rest in their own order, each once. */
export const linkedFirst = <T extends { id: string }>(linked: T[], rest: T[]) => [...linked, ...rest.filter(({ id }) => !linked.some((own) => own.id === id))];

/** The quote written on the activity, and the jobs made from it: a real link, so its day does not matter. */
async function linkedQuoteOf(prisma: PrismaService, quoteId: string | null) {
  const quote = quoteId
    ? await prisma.quote.findUnique({
        where: { id: quoteId },
        select: { ...QUOTE, workOrders: { where: { AND: [{ archivedAt: null }, REAL_WORK_ORDER] }, orderBy: [{ serviceDate: 'asc' }, { id: 'asc' }], select: JOB } },
      })
    : null;
  if (!quote) return { quotes: [], jobs: [] };
  const { workOrders, ...rest } = quote;
  return { quotes: [rest], jobs: workOrders };
}

/** The customer's figures, and its quotes and jobs from the day of the activity on. Dates only: nothing says one led to the other. */
/** `linked`: ids of the linked quote and its jobs. Those came of this activity whatever their dates say, so they are not "before". */
async function accountOf(prisma: PrismaService, customer: { id: string; name: string; netsuiteId: string | null }, day: string, linked: Set<string>) {
  const customerId = customer.id;
  const [jobs, quotes, billed, receivable] = await Promise.all([
    prisma.workOrder.findMany({
      where: { AND: [{ customerId, archivedAt: null, serviceDate: { not: null } }, REAL_WORK_ORDER] },
      orderBy: [{ serviceDate: 'asc' }, { id: 'asc' }],
      select: JOB,
    }),
    prisma.quote.findMany({
      where: { customerId, archivedAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: QUOTE,
    }),
    billedByYear(prisma, customerId),
    customerReceivable(prisma, customer),
  ]);
  const today = yardTodayYmd();
  const dated = jobs.map((job) => ({ job, day: yardYmd(job.serviceDate!) }));
  const from = dated.filter((j) => j.day >= day);
  const jobRef = (found?: (typeof dated)[number]) =>
    found ? { id: found.job.id, code: found.job.code, serviceDate: found.job.serviceDate } : null;
  const account = {
    id: customerId,
    name: customer.name,
    jobs: jobs.length,
    lastJob: jobRef(dated.findLast((j) => j.day <= today)),
    lastJobBefore: jobRef(dated.findLast((j) => j.day < day && !linked.has(j.job.id))),
    billed: billed.length ? billed.reduce((sum, year) => sum + year.billed, 0) : null,
    receivable,
    quotesBefore: quotes.filter((q) => yardYmd(q.createdAt) < day && !linked.has(q.id)).length,
    jobsAfter: { total: from.length, until: from.at(-1)?.day ?? null },
  };
  return { account, quotes: quotes.filter((q) => yardYmd(q.createdAt) >= day), jobs: from.map((j) => j.job) };
}

type Stored = { id: string; activityCode: string; activityAt: Date; customerId: string | null; linkedQuoteId: string | null };

/** What the page of one activity shows besides the activity itself. Everything is worked out when read, nothing is saved. */
export async function activityOverview(prisma: PrismaService, activity: Stored) {
  const [log, lines, customers, linked] = await Promise.all([
    prisma.$queryRaw<{ payload: Prisma.JsonValue }[]>`
      SELECT payload FROM "HandoffRecord"
      WHERE dataset = 'supp_sales_activity' AND payload->>'activityCode' = ${activity.activityCode} LIMIT 1`,
    activityLines(prisma, activity.id),
    prisma.customer.findMany({
      where: activity.customerId ? { id: activity.customerId } : { archivedAt: null },
      select: { id: true, name: true, legalEntityName: true, netsuiteId: true },
    }),
    linkedQuoteOf(prisma, activity.linkedQuoteId),
  ]);
  const self = lines.find((line) => line.id === activity.id);
  const named = activity.customerId ? customers : customersNamed(self?.company, customers);
  const customer = named.length === 1 ? named[0] : null;
  const company = self ? sameCompany(self, customer?.id ?? null, lines) : [];
  const own = customer ? await accountOf(prisma, customer, yardYmd(activity.activityAt), new Set([...linked.quotes, ...linked.jobs].map(({ id }) => id))) : null;
  const jobs = linkedFirst(linked.jobs, own?.jobs ?? []);
  const shown = jobs.slice(0, Math.max(JOBS, linked.jobs.length));
  const amounts = await billedByJob(prisma, shown.map((job) => job.id));
  return {
    /** The client's call log; null for an activity made in the app. */
    callLog: log.length ? readCallLog(log[0].payload) : null,
    /** `probable`: no link on file, but exactly one customer has the name the rep typed. */
    account: own && { ...own.account, probable: !activity.customerId },
    /** Quotes and jobs: the linked quote and what it became, then the customer's own from the day of the activity on. */
    after: {
      linkedJobs: linked.jobs.map(({ id }) => id),
      quotes: linkedFirst(linked.quotes, own?.quotes ?? []).map(({ lineItems, ...quote }) => ({ ...quote, subject: quoteSubject(null, lineItems.map((l) => l.item)) })),
      jobs: { total: jobs.length, first: shown.map((job) => ({ ...job, billed: amounts.get(job.id) ?? null })) },
    },
    customersWithName: named.length,
    companyActivities: company,
    sameDay: self ? sameDay(self, company, lines) : [],
  };
}
