import {
  inTimeWindow,
  jobSpan,
  pickTicketPo,
  reconcileTicket,
  ticketDelta,
  timeDataWindow,
  workedHoursOf,
} from './ticket-hours';
import { requestDays } from '../../hr/time-off/time-off.service';
import { fmtShortDate } from '../../fleet/common/fleet.util';

describe('reconcileTicket', () => {
  it('keeps a stored status', () => {
    expect(reconcileTicket('billed', 8.8, 9)).toBe('BILLED');
  });
  it('compares linked worked hours with billed hours', () => {
    expect(reconcileTicket(null, 9, 9)).toBe('MATCHED');
    expect(reconcileTicket(null, 8.8, 9)).toBe('OVER_BILLED');
    expect(reconcileTicket(null, 10, 9)).toBe('UNDER_BILLED');
  });
  it('is not reconciled when billed hours have no time outside the time data', () => {
    expect(reconcileTicket(null, null, 9)).toBe('NOT_RECONCILED');
    expect(reconcileTicket(null, null, null, true)).toBe('NOT_RECONCILED');
  });
  it('flags missing time and time that was not billed', () => {
    expect(reconcileTicket(null, null, 9, true)).toBe('MISSING_TIME');
    expect(reconcileTicket(null, 8.8, null)).toBe('NOT_BILL');
  });
  it('ST-46005131: client R3 worked 108.11 H vs 338 H billed is over billed +229.9 H', () => {
    const worked = workedHoursOf(108.11, undefined);
    expect(worked).toBe(108.1);
    expect(reconcileTicket(null, worked, 338)).toBe('OVER_BILLED');
    expect(ticketDelta(229.89, worked, 338)).toBe(229.9);
  });
});

describe('workedHoursOf', () => {
  it('adds app time to the client R3 hours, null when neither exists', () => {
    expect(workedHoursOf(null, undefined)).toBeNull();
    expect(workedHoursOf(null, 4)).toBe(4);
    expect(workedHoursOf(2.25, 4)).toBe(6.3);
  });
});

describe('inTimeWindow', () => {
  it('is true only for a job day inside the time data', () => {
    const w = { from: '2025-11-30', to: '2026-09-19' };
    expect(inTimeWindow(w, '2026-03-24')).toBe(true);
    expect(inTimeWindow(w, '2024-03-24')).toBe(false);
    expect(inTimeWindow(null, '2026-03-24')).toBe(false);
    expect(inTimeWindow(w, null)).toBe(false);
  });
});

describe('timeDataWindow', () => {
  it("spans only the client's imported entries", async () => {
    const aggregate = jest.fn().mockResolvedValue({
      _min: { workDate: new Date('2025-11-30T00:00:00Z') },
      _max: { workDate: new Date('2026-09-19T00:00:00Z') },
    });
    const w = await timeDataWindow({ timeEntry: { aggregate } } as never);
    expect(aggregate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { archivedAt: null, source: 'IMPORTED' },
      }),
    );
    expect(w).toEqual({ from: '2025-11-30', to: '2026-09-19' });
  });
  it('is null with no imported entries', async () => {
    const aggregate = jest.fn().mockResolvedValue({
      _min: { workDate: null },
      _max: { workDate: null },
    });
    expect(
      await timeDataWindow({ timeEntry: { aggregate } } as never),
    ).toBeNull();
  });
});

describe('ticketDelta', () => {
  it('is billed minus worked, or null when unknown', () => {
    expect(ticketDelta(null, 8.8, 9)).toBe(0.2);
    expect(ticketDelta(null, null, 9)).toBeNull();
    expect(ticketDelta(-1, 8.8, 9)).toBe(-1);
  });
});

describe('requestDays', () => {
  const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
  it('uses the form day count only when it fits the dates', () => {
    expect(requestDays(d('2026-03-02'), d('2026-03-02'), 12)).toBe(1);
    expect(requestDays(d('2026-03-02'), d('2026-03-08'), 5)).toBe(5);
    expect(requestDays(d('2026-03-02'), d('2026-03-04'), null)).toBe(3);
  });
});

describe('fmtShortDate', () => {
  it('shows the year and keeps date-only values on their day', () => {
    expect(fmtShortDate(new Date('2022-06-30T00:00:00.000Z'))).toBe('JUN 30, 2022');
  });
});

describe('pickTicketPo', () => {
  it('takes the first real PO and skips filler', () => {
    expect(pickTicketPo([{ po: '.', required: 'YES' }, { po: ' 6000057641 ', required: 'YES' }])).toBe('6000057641');
  });
  it('says not required only when every form said no', () => {
    expect(pickTicketPo([{ po: null, required: 'NO' }, { po: null, required: 'no' }])).toBe('NOT REQUIRED');
    expect(pickTicketPo([{ po: null, required: 'NO' }, { po: 'N/A', required: 'YES' }])).toBeNull();
    expect(pickTicketPo([])).toBeNull();
  });
});

describe('jobSpan', () => {
  it('spans the first clock-in to the last clock-out', () => {
    const d = (s: string) => new Date(`${s}T00:00:00Z`);
    expect(
      jobSpan([
        { workDate: d('2026-09-02'), clockIn: '06:00', clockOut: '12:00' },
        { workDate: d('2026-09-01'), clockIn: '06:15', clockOut: '15:02' },
        { workDate: d('2026-09-02'), clockIn: '13:00', clockOut: null },
      ]),
    ).toEqual({ start: '2026-09-01 06:15', end: '2026-09-02 12:00' });
    expect(jobSpan([])).toEqual({ start: null, end: null });
  });
  it('ends an overnight shift on the next day', () => {
    const d = (s: string) => new Date(`${s}T00:00:00Z`);
    expect(jobSpan([{ workDate: d('2026-07-30'), clockIn: '15:30', clockOut: '00:03' }])).toEqual({
      start: '2026-07-30 15:30',
      end: '2026-07-31 00:03',
    });
  });
});
