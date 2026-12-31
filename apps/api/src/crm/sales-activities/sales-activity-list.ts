import type { PrismaService } from '../../prisma/prisma.service';
import { yardYmd } from '../../common/utils/yard-time.util';
import { customersByName } from '../common/company-name';
import { REAL_WORK_ORDER } from '../common/open-jobs.util';
import { activityLines, type ActivityLine } from './sales-activity-overview';

/** How the rep was in touch. The client's log says TEXT and LINKEDIN where the type only says OTHER. */
export const WAYS = ['VISIT', 'MEETING', 'CALL', 'EMAIL', 'LINKEDIN', 'TEXT', 'OTHER'] as const;
export type Way = (typeof WAYS)[number];

export function wayOf({ type, channel }: Pick<ActivityLine, 'type' | 'channel'>): Way {
  const said = type === 'OTHER' ? channel?.trim().toUpperCase() : type;
  return WAYS.find((way) => way === said) ?? 'OTHER';
}

/**
 * What a figure of the page opens. `companies`: the last contact with each company, so one row each. `potential`: scored
 * 4 or 5 of 5. `callBack`: the last such contact with each company that has no quote and no job since, and was not called
 * no fit in the end. `open`: the rep wrote a next step, and nothing with that company is on file after that day.
 */
export const SHOWS = ['companies', 'potential', 'callBack', 'open'] as const;
export type Show = (typeof SHOWS)[number];

export type ActivityFact = {
  id: string;
  day: string;
  /** Milliseconds: the order within a day. */
  at: number;
  way: Way;
  rep: { id: string; name: string } | null;
  /** The customer, or the company as typed when it is no customer yet. Null when the rep named none. */
  company: { key: string; name: string; customerId: string | null } | null;
  contact: string | null;
  /** 1 to 5; null when not given, and on the older log, whose scale is not written on the form. */
  potential: number | null;
  /** What the rep said comes next. "Not a fit" is an end, not a step. */
  next: string | null;
  /** The company has a quote or a job from that day on. */
  sold: boolean;
  /** Sold, or in touch again on a later day. */
  followed: boolean;
  /** The last thing written about the company is that it is not a fit. */
  noFit: boolean;
};

type Customer = { id: string; name: string; legalEntityName: string | null };
/** Each customer's latest quote or job, as a yard day. */
export type LastSold = Map<string, string>;

const PROMISING = 4;
const NOT_A_STEP = /^not a fit$/i;

export function activityFacts(lines: ActivityLine[], customers: Customer[], lastSold: LastSold): ActivityFact[] {
  const named = customersByName(customers);
  const known = new Map<string, { key: string; ids: string[]; customerId: string | null; name: string }>();
  const companyOf = (line: ActivityLine) => {
    if (!line.company) return null;
    if (line.customerId) return { key: line.customerId, ids: [line.customerId], customerId: line.customerId, name: line.company };
    const found = known.get(line.company);
    if (found) return found;
    const { key, customers: same } = named(line.company);
    // One customer of that very name is taken for it. With several nobody can say which, so a sale to any of them counts.
    const only = same.length === 1 ? same[0] : null;
    const company = key ? { key: only?.id ?? `typed:${key}`, ids: same.map(({ id }) => id), customerId: only?.id ?? null, name: only?.name ?? line.company } : null;
    if (company) known.set(line.company, company);
    return company;
  };
  const rows = lines.map((line) => ({ line, day: yardYmd(line.activityAt), company: companyOf(line) }));
  const last = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    const found = row.company && last.get(row.company.key);
    if (row.company && (!found || row.line.activityAt > found.line.activityAt)) last.set(row.company.key, row);
  }
  return rows.map(({ line, day, company }) => {
    const score = line.of5 && /^[1-5]$/.test(line.outcome?.trim() ?? '') ? Number(line.outcome) : null;
    const sold = Boolean(company?.ids.some((id) => (lastSold.get(id) ?? '') >= day));
    return {
      id: line.id,
      day,
      at: line.activityAt.getTime(),
      way: wayOf(line),
      rep: line.rep ? { id: line.rep, name: line.repName ?? line.rep } : null,
      company: company && { key: company.key, name: company.name, customerId: company.customerId },
      contact: line.contact,
      potential: score,
      next: line.nextAction?.trim() || null,
      sold,
      followed: sold || Boolean(company && last.get(company.key)!.day > day),
      noFit: Boolean(company && NOT_A_STEP.test(last.get(company.key)!.line.nextAction?.trim() ?? '')),
    };
  });
}

const newestFirst = (a: ActivityFact, b: ActivityFact) => b.at - a.at || a.id.localeCompare(b.id);
const lastWithEach = (facts: ActivityFact[]) => {
  const last = new Map<string, ActivityFact>();
  for (const fact of [...facts].sort(newestFirst)) if (fact.company && !last.has(fact.company.key)) last.set(fact.company.key, fact);
  return [...last.values()];
};
const promising = ({ potential }: ActivityFact) => potential !== null && potential >= PROMISING;
const isStep = ({ next }: ActivityFact) => next !== null && !NOT_A_STEP.test(next);

const VIEWS: Record<Show, (facts: ActivityFact[]) => ActivityFact[]> = {
  companies: lastWithEach,
  potential: (facts) => facts.filter(promising),
  callBack: (facts) => lastWithEach(facts.filter(promising)).filter(({ sold, noFit }) => !sold && !noFit),
  open: (facts) => facts.filter((fact) => isStep(fact) && !fact.followed),
};

/** `repId` is a user, or a name for a rep with no login; NO_REP finds the rows that name nobody. Several are split by commas. */
export type ActivityFilters = Partial<Record<'repId' | 'nextAction' | 'way' | 'show', string>>;
export type ActivityChoice = { value: string; label: string; n: number };
export const NO_REP = 'unassigned';
export const repsOf = (repId?: string) => (repId ?? '').split(',').map((rep) => rep.trim()).filter(Boolean);

const VALUES = {
  repId: ({ rep }: ActivityFact) => rep ?? { id: NO_REP, name: NO_REP },
  nextAction: ({ next }: ActivityFact) => (next ? { id: next, name: next } : null),
  way: ({ way }: ActivityFact) => ({ id: way, name: way }),
};
type Key = keyof typeof VALUES;
const KEYS = Object.keys(VALUES) as Key[];
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The rows of the list. Every figure is counted with this, so a number and the list it opens cannot differ. */
export function pickActivities(facts: ActivityFact[], filters: ActivityFilters, except?: Key): ActivityFact[] {
  const on = KEYS.filter((key) => key !== except && filters[key]).map((key) => ({ key, wanted: key === 'repId' ? repsOf(filters.repId) : [filters[key]!] }));
  const left = facts.filter((fact) => on.every(({ key, wanted }) => {
    const value = VALUES[key](fact);
    return Boolean(value) && wanted.some((one) => same(value!.id, one));
  }));
  return SHOWS.includes(filters.show as Show) ? VIEWS[filters.show as Show](left) : left;
}

function groupBy(facts: ActivityFact[], key: Key) {
  const groups = new Map<string, { value: string; label: string; facts: ActivityFact[] }>();
  for (const fact of facts) {
    const own = VALUES[key](fact);
    if (!own) continue;
    const group = groups.get(own.id.toLowerCase()) ?? { value: own.id, label: own.name, facts: [] };
    group.facts.push(fact);
    groups.set(own.id.toLowerCase(), group);
  }
  return [...groups.values()];
}

const waysOf = (facts: ActivityFact[]) => WAYS.map((way) => ({ way, n: facts.filter((fact) => fact.way === way).length })).filter(({ n }) => n);

/** The figures on top of the list (each replaces the others) and what every choice of a filter would leave. */
export function countActivities(facts: ActivityFact[], filters: ActivityFilters) {
  const { repId, nextAction } = filters;
  const base = pickActivities(facts, { repId, nextAction });
  const choices = (key: Key): ActivityChoice[] =>
    groupBy(pickActivities(facts, { ...filters, show: undefined }, key), key)
      .map(({ value, label, facts: own }) => ({ value, label, n: pickActivities(own, { show: filters.show }).length }))
      .filter(({ n }) => n)
      .sort((a, b) => a.label.localeCompare(b.label));
  return {
    all: base.length,
    ways: waysOf(base),
    shows: Object.fromEntries(SHOWS.map((show) => [show, VIEWS[show](base).length])) as Record<Show, number>,
    choices: { repId: choices('repId'), nextAction: choices('nextAction') },
  };
}

/** Companies to call back named on the page; the rest are a click away. */
const CALL_BACKS = 10;

/** The Summary tab: the same rows as the list, by rep, by next step, and the companies to call back. */
export function summarizeActivities(facts: ActivityFact[]) {
  const callBack = VIEWS.callBack(facts).sort(newestFirst);
  return {
    total: facts.length,
    ways: waysOf(facts),
    byRep: groupBy(facts, 'repId')
      .map(({ value, label, facts: own }) => ({
        id: value,
        name: label,
        total: own.length,
        ways: waysOf(own),
        companies: VIEWS.companies(own).length,
        potential: VIEWS.potential(own).length,
      }))
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)),
    nextSteps: groupBy(facts.filter(isStep), 'nextAction')
      .map(({ value, facts: own }) => ({ next: value, total: own.length, open: VIEWS.open(own).length }))
      .sort((a, b) => b.total - a.total || a.next.localeCompare(b.next)),
    callBack: { total: callBack.length, rows: callBack.slice(0, CALL_BACKS) },
  };
}

/** Every sales activity with what is known about it. shortcut: worked out in code over all of them (1.7k today), as on the page of one. */
export async function loadActivityFacts(prisma: PrismaService): Promise<ActivityFact[]> {
  const [lines, customers, quotes, jobs] = await Promise.all([
    activityLines(prisma),
    prisma.customer.findMany({ where: { archivedAt: null }, select: { id: true, name: true, legalEntityName: true } }),
    prisma.quote.groupBy({ by: ['customerId'], where: { archivedAt: null }, _max: { createdAt: true } }),
    prisma.workOrder.groupBy({ by: ['customerId'], where: { AND: [{ archivedAt: null, serviceDate: { not: null } }, REAL_WORK_ORDER] }, _max: { serviceDate: true } }),
  ]);
  const lastSold: LastSold = new Map();
  for (const [customerId, at] of [...quotes.map((q) => [q.customerId, q._max.createdAt] as const), ...jobs.map((j) => [j.customerId, j._max.serviceDate] as const)]) {
    if (!customerId || !at) continue;
    const day = yardYmd(at);
    if (day > (lastSold.get(customerId) ?? '')) lastSold.set(customerId, day);
  }
  return activityFacts(lines, customers, lastSold);
}
