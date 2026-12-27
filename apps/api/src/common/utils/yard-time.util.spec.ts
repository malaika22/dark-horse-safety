import { yardDayEnd, yardDayRangeWhere, yardDayStart, yardTodayYmd, yardYmd } from './yard-time.util';

describe('yard time', () => {
  it('starts the yard day at 05:00 UTC in CDT and 06:00 UTC in CST', () => {
    expect(yardDayStart('2026-09-10').toISOString()).toBe('2026-09-10T05:00:00.000Z');
    expect(yardDayStart('2026-12-10').toISOString()).toBe('2026-12-10T06:00:00.000Z');
    expect(yardDayEnd('2026-09-10').toISOString()).toBe('2026-09-11T04:59:59.999Z');
    // DST change days
    expect(yardDayStart('2026-03-08').toISOString()).toBe('2026-03-08T06:00:00.000Z');
    expect(yardDayStart('2026-11-01').toISOString()).toBe('2026-11-01T05:00:00.000Z');
  });

  it('gives yard days for timestamps and keeps the UTC day for date-only values', () => {
    expect(yardYmd(new Date('2026-09-11T00:58:00Z'))).toBe('2026-09-10'); // 7:58 PM CT
    expect(yardYmd(new Date('2026-09-10T00:00:00.000Z'))).toBe('2026-09-10'); // date-only
    expect(yardTodayYmd(new Date('2026-12-27T03:00:00Z'))).toBe('2026-12-26');
  });

  it('builds a range that counts evening times and date-only days on the right day', () => {
    const w = yardDayRangeWhere('activityAt', '2026-09-10', '2026-09-10') as any;
    const [range, dateOnly] = w.OR;
    expect(range.activityAt.gte.toISOString()).toBe('2026-09-10T05:00:00.000Z');
    expect(range.activityAt.lte.toISOString()).toBe('2026-09-11T04:59:59.999Z');
    expect(range.activityAt.not.toISOString()).toBe('2026-09-11T00:00:00.000Z');
    expect(dateOnly.activityAt.toISOString()).toBe('2026-09-10T00:00:00.000Z');
  });
});
