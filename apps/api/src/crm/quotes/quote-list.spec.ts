import { afterQuote, countQuotes, type QuoteFacts } from './quote-list';

const lines = [
  { item: '300-0001 AIR TRUCK (PER DAY)', rate: 500 },
  { item: 'MILEAGE', rate: 2 },
];
const quote = { status: 'SENT', day: '2026-01-10', workOrders: 0, lines };
const job = (id: string, day: string, ofQuote = false) => ({ id, day, ofQuote });
const bill = (item: string) => [{ lines: [{ item, unitPrice: 500 }] }] as never;

describe('what came after a quote', () => {
  it('has nothing without a job of the customer from that day on', () => {
    expect(afterQuote(quote, [job('a', '2026-01-09')], new Map())).toEqual({ after: 'NONE', possibleJobs: 0, nextJobDay: null });
  });

  it('counts jobs with a telling item of the quote, never one of another quote', () => {
    const jobs = [job('b', '2026-02-01'), job('a', '2026-01-10'), job('c', '2026-01-20', true)];
    const charged = new Map([['a', bill('Air Truck')], ['b', bill('Air Truck')], ['c', bill('Air Truck')]]);
    expect(afterQuote(quote, jobs, charged)).toEqual({ after: 'SAME_ITEMS', possibleJobs: 2, nextJobDay: '2026-01-10' });
    expect(afterQuote(quote, [job('c', '2026-01-20', true)], charged).after).toBe('LATER');
  });

  it('claims nothing for a job that only the customer and the date tie to it', () => {
    const jobs = [job('a', '2026-01-12')];
    expect(afterQuote(quote, jobs, new Map())).toEqual({ after: 'LATER', possibleJobs: 0, nextJobDay: '2026-01-12' });
    expect(afterQuote(quote, jobs, new Map([['a', bill('Mileage')]])).after).toBe('LATER');
  });

  it('goes by the linked work order first, and says nothing about a draft', () => {
    const jobs = [job('a', '2026-01-12')];
    expect(afterQuote({ ...quote, workOrders: 1 }, jobs, new Map()).after).toBe('JOB');
    expect(afterQuote({ ...quote, status: 'DRAFT' }, jobs, new Map()).after).toBeNull();
  });
});

describe('quote list figures', () => {
  const fact = (id: string, over: Partial<QuoteFacts> = {}): QuoteFacts => ({
    id, status: 'SENT', amount: 100.1, day: '2026-01-10', customer: { id: 'c1', name: 'Acme' }, rep: { id: 'Pat Example', name: 'Pat Example' },
    after: 'NONE', possibleJobs: 0, nextJobDay: null, ...over,
  });
  const quotes = [
    fact('1'),
    fact('2', { after: 'SAME_ITEMS', rep: { id: 'PAT EXAMPLE', name: 'PAT EXAMPLE' } }),
    fact('3', { customer: { id: 'c2', name: 'Bolt' }, rep: null }),
    fact('4', { status: 'DRAFT', after: null }),
  ];
  const n = (choices: { value: string; n: number }[]) => Object.fromEntries(choices.map((choice) => [choice.value, choice.n]));

  it('counts every quote, a rep once in any case, and nobody as a choice', () => {
    const { all, allAmount, choices } = countQuotes(quotes, {}, new Set(['1']));
    expect([all, allAmount]).toEqual([4, 400.4]);
    expect(n(choices.status)).toEqual({ SENT: 3, DRAFT: 1 });
    expect(n(choices.after)).toEqual({ NONE: 2, SAME_ITEMS: 1 });
    expect(n(choices.followUp)).toEqual({ yes: 1 });
    expect(n(choices.ownerId)).toEqual({ 'Pat Example': 3, unassigned: 1 });
  });

  it('gives each choice the rows it would show with the other filters on', () => {
    const { all, shownAmount, choices } = countQuotes(quotes, { after: 'NONE', customerId: 'c1' }, new Set());
    // The figures on top do not change "all": they are choices of one another.
    expect(all).toBe(3);
    expect(shownAmount).toBe(100.1);
    expect(n(choices.after)).toEqual({ NONE: 1, SAME_ITEMS: 1 });
    expect(n(choices.customerId)).toEqual({ c1: 1, c2: 1 });
  });
});
