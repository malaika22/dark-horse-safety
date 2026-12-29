import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { yardDayRangeWhere } from '../../common/utils/yard-time.util';
import { REAL_WORK_ORDER } from '../../crm/common/open-jobs.util';
import type { BbsRecord } from './safety-records.data';

type Named = { id: string; name: string };
type Site = Named & { customer: Named };
type Job = {
  id: string;
  code: string;
  jobType: string | null;
  customer: Named;
  location: Named | null;
};

/** Cards of the same kind as shown next to one card: enough to pick one, and open it. */
export type BbsCardLine = {
  id: string;
  dateOn: string;
  atRisk: boolean;
  observer: string;
  customer: string;
  site: string;
};

/** What the rest of the system knows about a card. A card names no job and no ids, so everything here goes by name and day. */
export type BbsLinks = {
  observerId: string | null;
  customer: Named | null;
  /** Live customers with the name on the card: 0 none, 2 or more and `customer` stays empty unless the site tells which. */
  customersWithName: number;
  /** `own`: the site belongs to the card's customer. Otherwise it only has the same name. */
  site: (Site & { own: boolean }) | null;
  job: {
    /** Same customer, site and day. One is the probable job, several are possible ones. */
    exact: Job[];
    /** Only looked at when there is no exact one: the same day, and the same customer or the same site. */
    near: Array<Job & { same: 'customer' | 'site' }>;
  };
  sameObserver: BbsCardLine[];
  samePlace: BbsCardLine[];
};

/** "Test Oil & Gas, LLC " and "TEST OIL AND GAS LLC" are one name; "Test Oil" is another. */
export function nameKey(name?: string | null) {
  return (name ?? '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** "LEE, ANA" and "Ana Lee". */
function personKey(name?: string | null) {
  const [last, first] = (name ?? '').split(',');
  return nameKey(first ? `${first} ${last}` : last);
}

/** A card made in the app has its site in `well`; a client card's `well` can be the customer's name instead. */
const siteOf = (card: Pick<BbsRecord, 'site' | 'well' | 'readOnlyReason'>) =>
  card.site ?? (card.readOnlyReason || card.well === '—' ? '' : card.well);

type Card = { customer?: string; site?: string };

/** The card's customer, site and job by exact name and day. `jobs` are the jobs of the card's day. */
export function matchCard(
  card: Card,
  customers: Named[],
  sites: Site[],
  jobs: Job[],
): Pick<BbsLinks, 'customer' | 'customersWithName' | 'site' | 'job'> {
  const customerName = nameKey(card.customer);
  const siteName = nameKey(card.site);
  const named = customerName
    ? customers.filter((row) => nameKey(row.name) === customerName)
    : [];
  const places = siteName
    ? sites.filter((row) => nameKey(row.name) === siteName)
    : [];
  const isNamed = (id: string) => named.some((row) => row.id === id);
  const own = places.filter((row) => isNamed(row.customer.id));
  const customer =
    named.length === 1 ? named[0] : own.length === 1 ? own[0].customer : null;
  const site =
    own.length === 1
      ? { ...own[0], own: true }
      : !own.length && places.length === 1
        ? { ...places[0], own: false }
        : null;

  const dayJobs = jobs.map((job) => ({
    job,
    customer: isNamed(job.customer.id),
    site: Boolean(siteName) && nameKey(job.location?.name) === siteName,
  }));
  const exact = dayJobs
    .filter((row) => row.customer && row.site)
    .map((row) => row.job);
  const near = exact.length
    ? []
    : dayJobs
        .filter((row) => row.customer || row.site)
        .map((row) => ({
          ...row.job,
          same: row.site ? ('site' as const) : ('customer' as const),
        }));
  return {
    customer,
    customersWithName: named.length,
    site,
    job: { exact, near },
  };
}

const line = (row: BbsRecord): BbsCardLine => ({
  id: row.id,
  dateOn: row.dateOn ?? '',
  atRisk: row.atRisk,
  observer: row.observerName ?? row.observer,
  customer: row.customer ?? '',
  site: siteOf(row),
});

/** The other cards by the same person, and of the same customer or site, newest first. */
export function otherCards(
  card: BbsRecord,
  cards: BbsRecord[],
): Pick<BbsLinks, 'sameObserver' | 'samePlace'> {
  const observer = personKey(card.observerName ?? card.observer);
  const customer = nameKey(card.customer);
  const site = nameKey(siteOf(card));
  const others = cards
    .filter((row) => row.id !== card.id)
    .sort(
      (a, b) =>
        (b.dateOn ?? '').localeCompare(a.dateOn ?? '') ||
        b.id.localeCompare(a.id),
    );
  return {
    sameObserver: observer
      ? others
          .filter(
            (row) => personKey(row.observerName ?? row.observer) === observer,
          )
          .map(line)
      : [],
    samePlace: others
      .filter(
        (row) =>
          (customer && nameKey(row.customer) === customer) ||
          (site && nameKey(siteOf(row)) === site),
      )
      .map(line),
  };
}

/** Every name with the same key holds this word, so the database can leave out the rest. */
const longestWord = (name?: string | null) =>
  nameKey(name)
    .split(' ')
    .filter((word) => word !== 'and')
    .sort((a, b) => b.length - a.length)[0] ?? '';

@Injectable()
export class BbsDetailsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Read when one card is opened; nothing is saved. */
  async links(card: BbsRecord, cards: BbsRecord[]): Promise<BbsLinks> {
    const holds = (word: string) => ({
      contains: word,
      mode: 'insensitive' as const,
    });
    const customerWord = longestWord(card.customer);
    const site = siteOf(card);
    const siteWord = longestWord(site);
    const observer = personKey(card.observerName ?? card.observer);
    const named = { select: { id: true, name: true } };
    const nobody: Array<{ id: string; displayName: string | null }> = [];
    const [customers, sites, jobs, people] = await Promise.all([
      customerWord
        ? this.prisma.customer.findMany({
            where: { archivedAt: null, name: holds(customerWord) },
            ...named,
          })
        : [],
      siteWord
        ? this.prisma.location.findMany({
            where: { archivedAt: null, name: holds(siteWord) },
            select: { id: true, name: true, customer: named },
          })
        : [],
      card.dateOn
        ? this.prisma.workOrder.findMany({
            where: {
              AND: [
                { archivedAt: null },
                REAL_WORK_ORDER,
                yardDayRangeWhere('serviceDate', card.dateOn, card.dateOn),
              ],
            },
            orderBy: { code: 'asc' },
            select: {
              id: true,
              code: true,
              jobType: true,
              customer: named,
              location: named,
            },
          })
        : [],
      observer
        ? this.prisma.employee.findMany({
            where: {
              displayName: holds(
                longestWord(card.observerName ?? card.observer),
              ),
            },
            select: { id: true, displayName: true },
          })
        : nobody,
    ]);
    const same = people.filter(
      (person) => personKey(person.displayName) === observer,
    );
    return {
      observerId: same.length === 1 ? same[0].id : null,
      ...matchCard({ customer: card.customer, site }, customers, sites, jobs),
      ...otherCards(card, cards),
    };
  }
}
