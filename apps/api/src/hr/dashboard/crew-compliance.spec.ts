import { WAITING_FOR_DECISION } from '../time-off/time-off-status';
import { certState, crewDocs, docsTrack } from './crew-compliance';
import { HrCockpitService } from './hr-cockpit.service';

// Made-up jobs and people.
const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
const job = (id: string) => ({ id, code: `WO-${id}`, serviceDate: day('2026-01-05'), customer: { name: 'Test Customer' } });
const on = (employeeId: string | null, id: string) => ({ employeeId, workOrder: job(id) });

describe('crew table', () => {
  it("gives each person their own jobs, with the tile's missing ones left open", () => {
    const docs = crewDocs([on('a', '1'), on('a', '2'), on('b', '2'), on(null, '3')], new Set(['2', '3']));
    expect(docs.get('a')).toEqual({ filed: 1, total: 2, open: [job('2')] });
    expect(docs.get('b')).toEqual({ filed: 0, total: 1, open: [job('2')] });
    expect(docs.size).toBe(2);
  });

  it('says nothing about a bonus when there is nothing to measure', () => {
    expect(docsTrack()).toBeNull();
    expect(docsTrack({ filed: 0, total: 0 })).toBeNull();
    expect(docsTrack({ filed: 3, total: 3 })).toBe('ON TRACK');
    expect(docsTrack({ filed: 2, total: 4 })).toBe('PARTIAL');
    expect(docsTrack({ filed: 1, total: 4 })).toBe('AT RISK');
  });

  it('never calls certificates current without an expiry date', () => {
    const [today, soon] = [day('2026-01-01'), day('2026-03-02')];
    expect(certState([], today, soon)).toBe('NO EXPIRY ON FILE');
    expect(certState([day('2025-12-31'), day('2027-01-01')], today, soon)).toBe('EXPIRED');
    expect(certState([day('2026-02-01'), day('2027-01-01')], today, soon)).toBe('EXPIRING');
    expect(certState([day('2027-01-01')], today, soon)).toBe('NONE EXPIRING SOON');
  });
});

/** Today's cycle with the given tables; every other model answers "nothing". */
function fakePrisma(tables: Record<string, Record<string, unknown>>) {
  const none: Record<string, unknown> = { count: 0, findMany: [], groupBy: [], findUnique: null, aggregate: { _sum: {}, _min: {}, _max: {} } };
  const cycle = { id: 'now', code: 'now', cycleNumber: 1, startDate: day('2000-01-02'), endDate: day('2099-01-03'), status: 'OPEN', closedAt: null, lockAt: null };
  return new Proxy({ $queryRaw: () => Promise.resolve([]) } as Record<string, unknown>, {
    get: (target, model: string) =>
      target[model] ??
      new Proxy({}, {
        get: (_, method: string) => (args: unknown) => {
          if (model === 'payCycle') return Promise.resolve(method === 'updateMany' ? { count: 0 } : cycle);
          const answer = tables[model]?.[method];
          return Promise.resolve(typeof answer === 'function' ? (answer as (a: unknown) => unknown)(args) : (answer ?? none[method]));
        },
      }),
  }) as never;
}
const cockpit = async (tables: Record<string, Record<string, unknown>>) =>
  (await new HrCockpitService(fakePrisma(tables)).cockpit({ id: 'u1' } as never)).data;

describe('HR dashboard', () => {
  const people = [
    { id: 'a', code: 'PAY-A', payRate: null, firstName: 'Ann', lastName: 'Test' },
    { id: 'b', code: 'PAY-B', payRate: null, firstName: 'Bob', lastName: 'Test' },
    { id: 'c', code: 'PAY-C', payRate: null, firstName: 'Cat', lastName: 'Test' },
  ];
  const hours = (employeeId: string, h: number, status = 'APPROVED') => ({ employeeId, category: 'REGULAR', status, billable: true, _sum: { hours: h }, _count: { _all: 1 } });

  it('counts only what waits for a yes or no: not new hires, and time off by the one shared rule', async () => {
    const asked: unknown[] = [];
    const d = await cockpit({
      employee: { count: 7 },
      timeOffRequest: { count: ({ where }: { where: unknown }) => (asked.push(where), where === WAITING_FOR_DECISION ? 2 : 5) },
      timeEditRequest: { count: 1 },
    });
    expect(asked).toContain(WAITING_FOR_DECISION);
    expect(d.kpis.decisions).toBe(3);
    expect(d.decisionsDetail).toMatchObject({ timeOff: { count: 2, needsCoverage: 5 }, newHires: { count: 7 } });
  });

  it('shows the whole crew, with docs by the same rule as the tile', async () => {
    const d = await cockpit({
      employee: { findMany: people },
      timeEntry: { groupBy: [hours('a', 10), hours('b', 20)] },
      workOrder: { count: 3, findMany: [{ id: '2', code: 'WO-2' }, { id: '3', code: 'WO-3' }] },
      // A form was filed on job 3, so only job 2 is missing one.
      safetyFormSubmission: { groupBy: [{ workOrderId: '3', _count: { _all: 1 } }] },
      dispatchAssignment: { findMany: [on('a', '1'), on('a', '2'), on('c', '3')] },
    });
    expect(d.kpis).toMatchObject({ docsSubmitted: 2, docsRequired: 3, docsPct: 67 });
    expect(d.crew.map((c) => [c.name, c.hours, c.jobsFiled, c.jobs, c.bonus])).toEqual([
      ['B. TEST', 20, 0, 0, null],
      ['A. TEST', 10, 1, 2, 'PARTIAL'],
      ['C. TEST', null, 1, 1, 'ON TRACK'],
    ]);
    expect(d.crew[1].jobsMissing.map((w) => w.code)).toEqual(['WO-2']);
    // Nobody's certificate has an expiry date: nothing is claimed.
    expect(d.crew.every((c) => c.certs === null)).toBe(true);
  });

  it('names the Time Entries filter that shows what holds up the cycle, and none when nothing does', async () => {
    const status = async (...s: string[]) => (await cockpit({ employee: { findMany: people }, timeEntry: { groupBy: s.map((x) => hours('a', 1, x)) } })).kpis;
    expect(await status('APPROVED')).toMatchObject({ blocking: 0, blockingStatus: null });
    expect(await status('REJECTED', 'PENDING')).toMatchObject({ blocking: 2, blockingStatus: 'PENDING' });
    expect(await status('REJECTED')).toMatchObject({ blocking: 1, blockingStatus: 'REJECTED' });
  });
});
