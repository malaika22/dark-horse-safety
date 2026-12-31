import { yardTodayYmd } from '../../common/utils/yard-time.util';
import {
  dayWords,
  jobOn,
  nextPlannedDay,
  plannedDay,
  repeatWords,
} from './recurring-schedule';

describe('recurring schedule', () => {
  it('steps weeks and fortnights by days, across month and year ends', () => {
    expect(plannedDay('2026-12-28', 'WEEKLY', 1)).toBe('2027-01-04');
    expect(plannedDay('2026-12-28', 'FORTNIGHTLY', 2)).toBe('2027-01-25');
  });

  it('keeps the day of month, or the last day of a shorter month, without drifting', () => {
    const months = (start: string) =>
      [1, 2, 3].map((index) => plannedDay(start, 'MONTHLY', index));
    expect(months('2027-01-31')).toEqual([
      '2027-02-28',
      '2027-03-31',
      '2027-04-30',
    ]);
    expect(months('2027-01-30')).toEqual([
      '2027-02-28',
      '2027-03-30',
      '2027-04-30',
    ]);
    expect(months('2028-01-29')).toEqual([
      '2028-02-29',
      '2028-03-29',
      '2028-04-29',
    ]);
    expect(plannedDay('2026-11-30', 'QUARTERLY', 1)).toBe('2027-02-28');
    expect(plannedDay('2028-02-29', 'ANNUALLY', 1)).toBe('2029-02-28');
    expect(plannedDay('2028-02-29', 'ANNUALLY', 4)).toBe('2032-02-29');
  });

  it('plans the same weekday and the same yard hours on both sides of a clock change', () => {
    // Texas changes its clocks on 14 Mar and 7 Nov 2027.
    expect(plannedDay('2027-03-13', 'WEEKLY', 1)).toBe('2027-03-20');
    expect(plannedDay('2027-11-06', 'WEEKLY', 1)).toBe('2027-11-13');
    const hours = { jobDays: 1, startTime: '06:00', endTime: '14:00' };
    for (const day of ['2027-03-13', '2027-03-14', '2027-03-20'])
      expect(jobOn(day, hours)).toEqual({
        serviceDate: day,
        serviceEndDate: undefined,
        scheduledStart: `${day}T06:00`,
        scheduledEnd: `${day}T14:00`,
      });
    // Late in the evening in Texas it is already the next day in UTC: today is still a planned day.
    for (const at of ['2027-03-14T04:30:00Z', '2027-03-15T04:30:00Z']) {
      const today = yardTodayYmd(new Date(at));
      expect(nextPlannedDay(today, 'WEEKLY', [], 1, today)).toBe(today);
    }
    expect(yardTodayYmd(new Date('2027-03-15T04:30:00Z'))).toBe('2027-03-14');
  });

  it('keeps the length of a job of several days', () => {
    expect(
      jobOn('2027-02-27', { jobDays: 3, startTime: '20:00', endTime: '04:00' }),
    ).toEqual({
      serviceDate: '2027-02-27',
      serviceEndDate: '2027-03-01',
      scheduledStart: '2027-02-27T20:00',
      scheduledEnd: '2027-03-01T04:00',
    });
    expect(
      jobOn('2027-02-27', { jobDays: 2, startTime: null, endTime: null }),
    ).toMatchObject({
      serviceEndDate: '2027-02-28',
      scheduledStart: undefined,
      scheduledEnd: undefined,
    });
  });

  it('next is the first planned day from today on without a work order', () => {
    const next = (made: string[], today: string, endsAfter = 12) =>
      nextPlannedDay('2027-01-04', 'WEEKLY', made, endsAfter, today);
    expect(next([], '2027-01-01')).toBe('2027-01-04');
    expect(next([], '2027-01-04')).toBe('2027-01-04');
    // Passed without a work order: skipped, never made in the past.
    expect(next([], '2027-01-05')).toBe('2027-01-11');
    expect(next(['2027-01-04', '2027-01-11'], '2027-01-05')).toBe('2027-01-18');
    // A gap in the future is filled first.
    expect(next(['2027-01-04', '2027-01-18'], '2027-01-05')).toBe('2027-01-11');
  });

  it('ends after that many work orders; a skipped day does not use one up', () => {
    const made = ['2027-01-04', '2027-01-25'];
    const next = (endsAfter: number) =>
      nextPlannedDay('2027-01-04', 'WEEKLY', made, endsAfter, '2027-01-26');
    expect(next(2)).toBeNull();
    expect(next(1)).toBeNull();
    expect(next(3)).toBe('2027-02-01');
  });

  it('says how it repeats', () => {
    expect(repeatWords('2026-12-28', 'WEEKLY')).toBe('Every Monday');
    expect(repeatWords('2026-12-28', 'FORTNIGHTLY')).toBe(
      'Every second Monday',
    );
    expect(repeatWords('2026-12-01', 'MONTHLY')).toBe('Every month on the 1st');
    expect(repeatWords('2026-12-12', 'QUARTERLY')).toBe(
      'Every 3 months on the 12th',
    );
    expect(repeatWords('2026-12-31', 'MONTHLY')).toBe(
      'Every month on the 31st, or the last day of a shorter month',
    );
    expect(repeatWords('2026-12-28', 'ANNUALLY')).toBe('Every year on Dec 28');
    expect(dayWords('2027-01-04')).toBe('Jan 4, 2027');
  });
});
