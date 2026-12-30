import { Prisma } from '@prisma/client';
import { neighborsIn, netsuiteState, sortRows, ticketHours } from './billing';

const d = (n: number | null) => (n == null ? null : new Prisma.Decimal(n));

describe('ticketHours', () => {
  const base = {
    id: 't1',
    reconciliation: null,
    jobDateLabel: '2026-01-07',
    workOrder: null,
  };
  const window = { from: '2025-11-30', to: '2026-09-19' };

  it('uses the client R3 / R4 hours (ST-46005131: over billed +229.9 H)', () => {
    const t = {
      ...base,
      workedHours: d(108.1),
      billedHours: d(338),
      deltaHours: d(229.9),
    };
    // linked time of the ticket that does not carry its number is not counted
    expect(ticketHours(t, new Map(), window)).toEqual({
      worked: 108.1,
      billed: 338,
      delta: 229.9,
      recon: 'OVER_BILLED',
    });
  });

  it('adds app-logged time and then recomputes the delta', () => {
    const t = {
      ...base,
      workedHours: d(8),
      billedHours: d(10),
      deltaHours: d(2),
    };
    expect(ticketHours(t, new Map([['t1', 2]]), window)).toEqual({
      worked: 10,
      billed: 10,
      delta: 0,
      recon: 'MATCHED',
    });
  });

  it('flags billed hours with no time inside the time data, not outside it', () => {
    const t = {
      ...base,
      workedHours: null,
      billedHours: d(6),
      deltaHours: null,
    };
    expect(ticketHours(t, new Map(), window).recon).toBe('MISSING_TIME');
    expect(
      ticketHours({ ...t, jobDateLabel: '2026-09-20' }, new Map(), window)
        .recon,
    ).toBe('NOT_RECONCILED');
  });
});

describe('netsuiteState', () => {
  const approved = { status: 'APPROVED', approvalStatus: null };

  it('never lists a pre-platform ticket as ready', () => {
    const s = netsuiteState(
      { ...approved, netsuiteStatus: 'PRE_PLATFORM' },
      'MATCHED',
    );
    expect(s).toMatchObject({
      ready: false,
      prePlatform: true,
      label: 'PRE-PLATFORM',
      action: 'PRE-PLATFORM',
    });
    expect(s.notReady).toMatch(/Pre-platform/);
  });

  it('is ready only when approved, unsent and reconciled', () => {
    expect(
      netsuiteState({ ...approved, netsuiteStatus: null }, 'MATCHED'),
    ).toMatchObject({ ready: true, action: 'READY', exportStatus: 'BILLED' });
    expect(
      netsuiteState({ ...approved, netsuiteStatus: null }, 'OVER_BILLED'),
    ).toMatchObject({ ready: false, needsReview: true });
    expect(
      netsuiteState({ ...approved, netsuiteStatus: null }, 'UNDER_BILLED'),
    ).toMatchObject({ ready: false, needsReview: false });
    expect(
      netsuiteState(
        { status: 'SUBMITTED', approvalStatus: null, netsuiteStatus: null },
        'MATCHED',
      ).ready,
    ).toBe(false);
    expect(
      netsuiteState({ ...approved, netsuiteStatus: 'SENT_INVOICE' }, 'MATCHED'),
    ).toMatchObject({ ready: false, sent: true });
  });
});

describe('neighborsIn', () => {
  const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  it('stays inside the list, with nothing before the first or after the last', () => {
    expect(neighborsIn(rows, 'a')).toEqual({ position: 1, total: 3, previousId: null, nextId: 'b' });
    expect(neighborsIn(rows, 'c')).toEqual({ position: 3, total: 3, previousId: 'b', nextId: null });
  });
  it('says 0 for a record that is not in the list, and leads to its first', () => {
    expect(neighborsIn(rows, 'x')).toEqual({ position: 0, total: 3, previousId: null, nextId: 'a' });
    expect(neighborsIn([], 'x')).toEqual({ position: 0, total: 0, previousId: null, nextId: null });
  });
});

describe('sortRows', () => {
  it('sorts by the key, unknown values last, ties by id', () => {
    const rows = [
      { id: 'c', day: '2026-01-02' },
      { id: 'b', day: null },
      { id: 'a', day: '2026-01-02' },
      { id: 'd', day: '2026-03-01' },
    ];
    expect(sortRows([...rows], (r) => r.day, 'desc').map((r) => r.id)).toEqual([
      'd',
      'a',
      'c',
      'b',
    ]);
    expect(sortRows([...rows], (r) => r.day, 'asc').map((r) => r.id)).toEqual([
      'a',
      'c',
      'd',
      'b',
    ]);
  });
});
