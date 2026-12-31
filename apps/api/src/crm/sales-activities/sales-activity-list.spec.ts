import type { ActivityLine } from './sales-activity-overview';
import { activityFacts, countActivities, NO_REP, pickActivities, SHOWS, summarizeActivities, wayOf, type ActivityFilters } from './sales-activity-list';

const line = (id: string, day: string, over: Partial<ActivityLine> = {}): ActivityLine => ({
  id, type: 'VISIT', subject: null, outcome: '3', notes: null, activityAt: new Date(`${day}T17:00:00Z`), customerId: null, company: 'Acme Tools',
  contact: null, rep: 'PAT EXAMPLE', repName: 'Pat Example', channel: null, nextAction: null, of5: true, ...over,
});
const customer = (id: string, name: string) => ({ id, name, legalEntityName: null });
const ids = (rows: { id: string }[]) => rows.map(({ id }) => id);

const customers = [customer('c1', 'Acme Tools LLC'), customer('c2', 'Bolt Inc'), customer('c3', 'Bolt'), customer('c4', 'Cedar')];
const lines = [
  // Acme: linked once, typed once. A job followed the first, nothing the last.
  line('acme-1', '2026-03-01', { customerId: 'c1', outcome: '5', nextAction: 'EMAIL INFO' }),
  line('acme-2', '2026-04-10', { outcome: '4', nextAction: 'SETUP MEETING' }),
  // Two customers are called Bolt: one of them had a quote later.
  line('bolt', '2026-04-01', { company: 'Bolt', outcome: '5', nextAction: 'email info', rep: 'SAM SAMPLE', repName: 'Sam Sample', type: 'OTHER', channel: 'LINKEDIN' }),
  // A prospect: no customer, texted, then not a fit.
  line('new-1', '2026-04-02', { company: 'Newco', outcome: '4', nextAction: 'EMAIL INFO', type: 'OTHER', channel: ' text ' }),
  line('new-2', '2026-04-05', { company: 'NEWCO, LLC', outcome: '1', nextAction: 'NOT A FIT', type: 'CALL' }),
  // The older log: its score has no scale.
  line('old', '2026-04-03', { company: 'Cedar', outcome: '4', of5: false, type: 'EMAIL' }),
  line('dune', '2026-03-05', { company: 'Dune', outcome: '4' }),
  line('nobody', '2026-04-04', { company: null, outcome: null, rep: null, repName: null, type: 'OTHER' }),
];
const facts = activityFacts(lines, customers, new Map([['c1', '2026-03-20'], ['c3', '2026-04-01']]));
const fact = (id: string) => facts.find((row) => row.id === id)!;

describe('what is known about a sales activity', () => {
  it('names the way of contact, also where the type only says other', () => {
    expect(facts.map(({ way }) => way)).toEqual(['VISIT', 'VISIT', 'LINKEDIN', 'TEXT', 'CALL', 'EMAIL', 'VISIT', 'OTHER']);
    expect(wayOf({ type: 'VISIT', channel: 'TEXT' })).toBe('VISIT');
  });

  it('puts a typed name with the one customer that has it, and with nobody when two do', () => {
    expect(fact('acme-2').company).toEqual({ key: 'c1', name: 'Acme Tools LLC', customerId: 'c1' });
    expect(fact('bolt').company).toMatchObject({ customerId: null, name: 'Bolt' });
    expect(fact('new-1').company!.key).toBe(fact('new-2').company!.key);
    expect(fact('nobody').company).toBeNull();
  });

  it('knows a quote or job from that day on, of any customer with the name, and a contact on a later day', () => {
    expect(facts.filter(({ sold }) => sold).map(({ id }) => id)).toEqual(['acme-1', 'bolt']);
    expect(facts.filter(({ followed }) => followed).map(({ id }) => id)).toEqual(['acme-1', 'bolt', 'new-1']);
  });

  it('reads the score only where the form says it is out of 5', () => {
    expect(facts.map(({ potential }) => potential)).toEqual([5, 4, 5, 4, 1, null, 4, null]);
  });
});

describe('the figures of the sales list', () => {
  it('open what they say', () => {
    expect(ids(pickActivities(facts, { show: 'companies' })).sort()).toEqual(['acme-2', 'bolt', 'dune', 'new-2', 'old']);
    expect(ids(pickActivities(facts, { show: 'potential' }))).toEqual(['acme-1', 'acme-2', 'bolt', 'new-1', 'dune']);
    // One row per company, the last promising contact: Bolt had a quote since, and Newco was no fit in the end.
    expect(ids(pickActivities(facts, { show: 'callBack' }))).toEqual(['acme-2', 'dune']);
    expect(ids(pickActivities(facts, { show: 'open' }))).toEqual(['acme-2']);
  });

  it('take several reps at once', () => {
    const { all, choices } = countActivities(facts, { repId: `pat example,${NO_REP}` });
    expect(all).toBe(7);
    // Each rep still says how many rows it gives by itself.
    expect(choices.repId.map(({ n }) => n).sort()).toEqual([1, 1, 6]);
  });

  it('are the number of rows they give, with every other filter', () => {
    const settings: ActivityFilters[] = [{}, { repId: 'pat example' }, { repId: 'PAT EXAMPLE,sam sample' }, { nextAction: 'EMAIL INFO' }, { way: 'VISIT' }, { show: 'potential' }, { show: 'companies', repId: NO_REP }];
    for (const filters of settings) {
      const { all, ways, shows, choices } = countActivities(facts, filters);
      const { repId, nextAction } = filters;
      expect(pickActivities(facts, { repId, nextAction })).toHaveLength(all);
      expect(ways.reduce((sum, { n }) => sum + n, 0)).toBe(all);
      for (const { way, n } of ways) expect(pickActivities(facts, { repId, nextAction, way })).toHaveLength(n);
      for (const show of SHOWS) expect(pickActivities(facts, { repId, nextAction, show })).toHaveLength(shows[show]);
      for (const choice of choices.repId) expect(pickActivities(facts, { ...filters, repId: choice.value })).toHaveLength(choice.n);
      for (const choice of choices.nextAction) expect(pickActivities(facts, { ...filters, nextAction: choice.value })).toHaveLength(choice.n);
    }
  });
});

describe('the summary', () => {
  const summary = summarizeActivities(facts);

  it('counts every way of contact, so the columns add up to the total', () => {
    expect(summary.total).toBe(8);
    expect(summary.byRep.map(({ id, total }) => [id, total])).toEqual([['PAT EXAMPLE', 6], ['SAM SAMPLE', 1], [NO_REP, 1]]);
    for (const rep of summary.byRep) {
      expect(rep.ways.reduce((sum, { n }) => sum + n, 0)).toBe(rep.total);
      expect(pickActivities(facts, { repId: rep.id, show: 'companies' })).toHaveLength(rep.companies);
    }
  });

  it('lists the promised steps, not that a company is no fit, and which have nothing after them', () => {
    expect(summary.nextSteps).toEqual([{ next: 'EMAIL INFO', total: 3, open: 0 }, { next: 'SETUP MEETING', total: 1, open: 1 }]);
  });

  it('names the companies to call back, newest first', () => {
    expect(summary.callBack.total).toBe(2);
    expect(ids(summary.callBack.rows)).toEqual(['acme-2', 'dune']);
  });
});
