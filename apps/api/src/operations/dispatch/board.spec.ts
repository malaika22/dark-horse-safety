import { boardOf, mondayOf, openingWeek, stateOf, type BoardFacts } from './board';

const card = (over: Partial<BoardFacts> = {}): BoardFacts => ({
  state: 'ACCEPTED', employeeId: 'ann', employeeName: 'A. ONE', customerId: 'c1', customerName: 'First', jobTypes: ['HOT WORK'], highPriority: false, problems: [], ...over,
});

describe('the state of a card', () => {
  it('is "no technician" only while the job still waits for somebody', () => {
    expect(stateOf({ shownStatus: 'TO_DISPATCH', employeeId: null })).toBe('NO_TECHNICIAN');
    expect(stateOf({ shownStatus: 'TO_DISPATCH', employeeId: 'ann' })).toBe('TO_DISPATCH');
    expect(['COMPLETED', 'CANCELLED', 'REASSIGNED'].map((shownStatus) => stateOf({ shownStatus, employeeId: null }))).toEqual(['COMPLETED', 'CANCELLED', 'REASSIGNED']);
  });
});

describe('the cards and the numbers of a week', () => {
  const cards = [
    card(),
    card({ state: 'DECLINED', employeeId: 'bob', employeeName: 'B. TWO', highPriority: true }),
    card({ state: 'NO_TECHNICIAN', employeeId: null, employeeName: 'Unassigned', customerId: 'c2', customerName: 'Second', jobTypes: ['HOT WORK', 'MAINTENANCE'] }),
    card({ state: 'REASSIGNED', employeeId: 'bob', employeeName: 'B. TWO' }),
    card({ state: 'POSTED', jobTypes: [], problems: [{ text: 'Away.', href: null }] }),
  ];
  const n = (choices: Array<{ value: string; n: number }>) => Object.fromEntries(choices.map((choice) => [choice.value, choice.n]));

  it('counts every card once, and one that was given away only when it is asked for', () => {
    const { shown, all, choices } = boardOf(cards, {});
    expect([shown.length, all]).toEqual([4, 4]);
    expect(n(choices.state)).toEqual({ ACCEPTED: 1, DECLINED: 1, NO_TECHNICIAN: 1, REASSIGNED: 1, POSTED: 1 });
    expect(n(choices.tech)).toEqual({ ann: 2, bob: 1, NONE: 1 });
    expect(n(choices.jobType)).toEqual({ 'HOT WORK': 3, MAINTENANCE: 1 });
    expect(n(choices.only)).toEqual({ HIGH: 1, PROBLEM: 1 });
    expect(boardOf(cards, { state: 'REASSIGNED' }).shown).toEqual([cards[3]]);
  });

  it('every number is the number of cards its choice shows, with any other filter on', () => {
    const values = { state: ['ACCEPTED', 'DECLINED', 'NO_TECHNICIAN', 'REASSIGNED', 'POSTED'], tech: ['ann', 'bob', 'NONE'], customerId: ['c1', 'c2'], jobType: ['HOT WORK', 'MAINTENANCE'], only: ['HIGH', 'PROBLEM'] };
    const pairs = Object.entries(values).flatMap(([key, list]) => list.map((value) => ({ [key]: value })));
    for (const on of [{}, ...pairs]) {
      const { choices, all } = boardOf(cards, on);
      for (const [key, list] of Object.entries(values)) {
        // Any other state includes cards that this one hides, so the state is taken off for the total.
        for (const value of list) expect([on, key, value, n(choices[key as keyof typeof choices])[value] ?? 0]).toEqual([on, key, value, boardOf(cards, { ...on, [key]: value }).shown.length]);
      }
      expect(all).toBe(boardOf(cards, { ...on, state: undefined }).shown.length);
    }
  });
});

describe('the week the page opens on', () => {
  it('starts on a Monday, also from a Sunday and over New Year', () => {
    expect(['2026-09-21', '2026-09-27', '2027-01-03'].map(mondayOf)).toEqual(['2026-09-21', '2026-09-21', '2026-12-28']);
  });
  it('is this week, else the next one with a job, else the last one that had one', () => {
    expect(openingWeek('2026-12-30', '2027-01-03', '2026-09-25')).toEqual({ monday: '2026-12-28', why: 'THIS' });
    expect(openingWeek('2026-12-30', '2027-01-04', '2026-09-25')).toEqual({ monday: '2027-01-04', why: 'NEXT' });
    expect(openingWeek('2026-12-30', null, '2026-09-25')).toEqual({ monday: '2026-09-21', why: 'LAST' });
    expect(openingWeek('2026-12-30', null, null)).toEqual({ monday: '2026-12-28', why: 'NONE' });
  });
});
