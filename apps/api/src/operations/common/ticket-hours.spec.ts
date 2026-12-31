import { jobSpan, pickTicketPo } from './ticket-hours';
import { requestDays } from '../../hr/time-off/time-off.service';
import { fmtShortDate } from '../../fleet/common/fleet.util';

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
