import { cycleGaps, dailyFigures, tally, timeTotals, type CycleJob } from './cycle-work';

const job = (code: string, more: Partial<CycleJob> = {}): CycleJob => ({
  id: `id-${code}`, code, day: '2020-03-02', customerId: 'c1', customer: 'Example Oil', types: ['TRAINING'], state: 'COMPLETE', billing: 'BILLED', forms: 'FILED', ...more,
});

describe('cycleGaps', () => {
  it('counts every job with nothing billed or no form, and names the first five', () => {
    const jobs = [...Array.from({ length: 7 }, (_, i) => job(`F${i}`, { forms: 'NONE' })), job('B1', { billing: 'NOT_BILLED' }), job('OK')];
    const { noForms, notBilled } = cycleGaps(jobs);
    expect(noForms.total).toBe(7);
    expect(noForms.rows.map((row) => row.code)).toEqual(['F0', 'F1', 'F2', 'F3', 'F4']);
    expect(notBilled).toEqual({ total: 1, rows: [{ id: 'id-B1', code: 'B1', day: '2020-03-02', customer: 'Example Oil' }] });
  });

  it('leaves out jobs that are not finished, whose forms are not due yet', () => {
    expect(cycleGaps([job('X', { forms: null })]).noForms).toEqual({ total: 0, rows: [] });
  });
});

it('tally puts the most frequent first', () => {
  expect(tally(['B', 'A', 'C', 'C'])).toEqual([{ id: 'C', n: 2 }, { id: 'A', n: 1 }, { id: 'B', n: 1 }]);
  expect(tally([])).toEqual([]);
});

it('dailyFigures has every day of the cycle and adds up', () => {
  const daily = dailyFigures(
    { from: '2020-02-28', to: '2020-03-02' },
    [{ day: '2020-02-28' }, { day: '2020-03-02' }, { day: '2020-03-02' }, { day: '2020-03-09' }],
    [{ day: '2020-03-02', billed: 0.1 }, { day: '2020-03-02', billed: 0.2 }],
    [{ day: '2020-02-29', hours: 8.5 }],
  );
  expect(daily).toEqual([
    { day: '2020-02-28', jobs: 1, billed: 0, hours: 0 },
    { day: '2020-02-29', jobs: 0, billed: 0, hours: 8.5 },
    { day: '2020-03-01', jobs: 0, billed: 0, hours: 0 },
    { day: '2020-03-02', jobs: 2, billed: 0.3, hours: 0 },
  ]);
});

describe('timeTotals', () => {
  const row = (employeeId: string, workOrderCode: string | null, hours: number, customerId: string | null = null) => ({ employeeId, workOrderCode, customerId, hours });

  it('adds all hours, counts each job once per person, and gives a customer only the hours on its jobs', () => {
    const { hours, people, byCustomer } = timeTotals([row('p1', 'J1', 8.1, 'c1'), row('p1', 'J2', 0.2, 'c1'), row('p2', 'J1', 10, 'c1'), row('p2', null, 5), row('p1', 'TYPO', 1)]);
    expect(hours).toBe(24.3);
    expect(people).toEqual([{ id: 'p2', hours: 15, jobs: 1 }, { id: 'p1', hours: 9.3, jobs: 3 }]);
    expect([...byCustomer]).toEqual([['c1', 18.3]]);
  });

  it('has nobody and no hours for an empty cycle', () => {
    expect(timeTotals([])).toMatchObject({ hours: 0, people: [] });
  });
});
