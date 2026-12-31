import type { Choice } from '../../crm/work-orders/job-list';
import { addDaysYmd } from './job-date';

/** What the filters of the Dispatch page look at on one card. */
export type BoardFacts = {
  /** stateOf() */
  state: string;
  employeeId: string | null;
  employeeName: string;
  customerId: string;
  customerName: string;
  jobTypes: string[];
  highPriority: boolean;
  /** What would stop this card today, in one sentence each. */
  problems: Array<{ text: string; href: string | null }>;
};
export type BoardFilters = Partial<Record<'state' | 'tech' | 'customerId' | 'jobType' | 'only', string>>;

const NOBODY = 'NONE';
const GIVEN_AWAY = 'REASSIGNED';
const OVER = ['COMPLETED', 'CANCELLED', GIVEN_AWAY];

/** The one state of a card: every card counts once. A job that still has to be worked and has nobody is NO_TECHNICIAN. */
export const stateOf = (card: { shownStatus: string; employeeId: string | null }) => (card.employeeId || OVER.includes(card.shownStatus) ? card.shownStatus : 'NO_TECHNICIAN');

const TESTS: Record<keyof BoardFilters, (card: BoardFacts, value: string) => boolean> = {
  state: (card, value) => card.state === value,
  tech: (card, value) => (value === NOBODY ? !card.employeeId : card.employeeId === value),
  customerId: (card, value) => card.customerId === value,
  jobType: (card, value) => card.jobTypes.includes(value),
  only: (card, value) => (value === 'HIGH' ? card.highPriority : value === 'PROBLEM' ? card.problems.length > 0 : true),
};
const DIMENSIONS = Object.keys(TESTS) as Array<keyof BoardFilters>;

/**
 * The cards the filters leave, and how many each other choice would leave with the rest of the filters on. The board, the
 * list and every number come from here, so they can't disagree. A card that was given to somebody else shows only when
 * that state is asked for: the job is on the other person's row.
 */
export function boardOf<T extends BoardFacts>(cards: T[], filters: BoardFilters) {
  const found: Record<string, Map<string, Choice>> = { state: new Map(), tech: new Map(), customerId: new Map(), jobType: new Map(), only: new Map() };
  const add = (key: keyof BoardFilters, value: string, label = value) => found[key].set(value, { value, label, n: (found[key].get(value)?.n ?? 0) + 1 });
  const shown: T[] = [];
  let all = 0;
  for (const card of cards) {
    const { state } = card;
    const failed = DIMENSIONS.filter((key) => (filters[key] ? !TESTS[key](card, filters[key]) : key === 'state' && state === GIVEN_AWAY));
    const counts = (key: keyof BoardFilters) => failed.every((other) => other === key);
    if (!failed.length) shown.push(card);
    if (state !== GIVEN_AWAY && counts('state')) all += 1;
    if (counts('state')) add('state', state);
    if (counts('tech')) add('tech', card.employeeId ?? NOBODY, card.employeeId ? card.employeeName : NOBODY);
    if (counts('customerId')) add('customerId', card.customerId, card.customerName);
    if (counts('jobType')) for (const type of new Set(card.jobTypes)) add('jobType', type);
    if (counts('only')) {
      if (card.highPriority) add('only', 'HIGH');
      if (card.problems.length) add('only', 'PROBLEM');
    }
  }
  const choices = Object.fromEntries(DIMENSIONS.map((key) => [key, [...found[key].values()].sort((a, b) => a.label.localeCompare(b.label))])) as Record<keyof BoardFilters, Choice[]>;
  return { shown, all, choices };
}

/** The Monday of the week of a "YYYY-MM-DD" day. */
export const mondayOf = (day: string) => addDaysYmd(day, -((new Date(`${day}T00:00:00.000Z`).getUTCDay() + 6) % 7));

/**
 * The week the page opens on when none is asked for: this week when it has a job, else the next one with a job, else the
 * last one that had one. `next`: the first day with a job from this Monday on; `last`: the last one before it.
 */
export function openingWeek(today: string, next: string | null, last: string | null): { monday: string; why: 'THIS' | 'NEXT' | 'LAST' | 'NONE' } {
  const now = mondayOf(today);
  if (next && next < addDaysYmd(now, 7)) return { monday: now, why: 'THIS' };
  if (next) return { monday: mondayOf(next), why: 'NEXT' };
  if (last) return { monday: mondayOf(last), why: 'LAST' };
  return { monday: now, why: 'NONE' };
}
