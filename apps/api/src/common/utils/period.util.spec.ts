import { periodCalendar, periodInfo, previousPeriod, quickPeriods, resolvePeriod } from './period.util';

/** Two jobs on every weekday-like day from `from`, for `count` days. */
const work = (from: string, count: number) =>
  Array.from({ length: count }, (_, i) => ({
    day: new Date(Date.parse(`${from}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10),
    n: 2,
  }));

describe('period choices', () => {
  // Work up to Sep 25, 2026, and one job with a later date.
  const stopped = periodCalendar([...work('2024-01-01', 999), { day: '2026-10-03', n: 1 }], '2026-12-29');

  it('count back from the latest day with regular work when the data stops before today', () => {
    expect(stopped).toMatchObject({ latestDay: '2026-09-25', anchor: '2026-09-25', firstDay: '2024-01-01' });
    expect(quickPeriods(stopped)).toEqual([
      { id: '14d', label: 'Latest 14 days with data', from: '2026-09-12', to: '2026-09-25' },
      { id: '30d', label: 'Latest 30 days with data', from: '2026-08-27', to: '2026-09-25' },
      { id: '90d', label: 'Latest 90 days with data', from: '2026-06-28', to: '2026-09-25' },
      { id: '12m', label: 'Latest 12 months with data', from: '2025-10-01', to: '2026-09-25' },
    ]);
    expect(periodInfo(resolvePeriod({}, stopped), stopped)).toMatchObject({ id: '12m', dataEnds: '2026-09-25' });
  });

  it('count back from today while work comes in, also over a quiet weekend', () => {
    for (const today of ['2026-09-25', '2026-09-28']) {
      const live = periodCalendar(work('2024-01-01', 999), today);
      expect(live.anchor).toBe(today);
      expect(quickPeriods(live)[1]).toMatchObject({ label: 'Last 30 days', to: today });
      expect(periodInfo(resolvePeriod({}, live), live).dataEnds).toBeNull();
    }
  });

  it('do not take planned work for the latest day', () => {
    const planned = periodCalendar([...work('2026-06-01', 10), ...work('2027-02-01', 10)], '2026-06-10');
    expect(planned).toMatchObject({ latestDay: '2026-06-10', anchor: '2026-06-10' });
  });

  it('still work with a handful of jobs, or none', () => {
    expect(periodCalendar([{ day: '2026-03-02', n: 1 }], '2026-12-29').anchor).toBe('2026-03-02');
    const none = periodCalendar([], '2026-12-29');
    expect(none).toMatchObject({ latestDay: null, anchor: '2026-12-29', months: [] });
    expect(periodInfo(resolvePeriod({}, none), none)).toMatchObject({ from: '2026-01-01', to: '2026-12-29', previous: null });
  });

  it('take a single record for news when asked to', () => {
    const days = [...work('2026-03-01', 60), { day: '2026-12-28', n: 1 }];
    expect(periodCalendar(days, '2026-12-29').anchor).toBe('2026-04-29');
    expect(periodCalendar(days, '2026-12-29', 1).anchor).toBe('2026-12-29');
  });

  it('say how much each month holds, so an empty one can be marked', () => {
    expect(stopped.months.at(-1)).toEqual({ id: '2026-10', n: 1 });
    expect(stopped.months.some((m) => m.id === '2026-11')).toBe(false);
  });

  it('read the web address: whole periods, custom dates, and the default for anything else', () => {
    const range = (q: object) => {
      const { id, from, to } = resolvePeriod(q, stopped);
      return [id, from, to];
    };
    expect(range({ period: '2024' })).toEqual(['2024', '2024-01-01', '2024-12-31']);
    expect(range({ period: '2025-Q1' })).toEqual(['2025-Q1', '2025-01-01', '2025-03-31']);
    expect(range({ period: '2024-02' })).toEqual(['2024-02', '2024-02-01', '2024-02-29']);
    expect(range({ from: '2026-05-20', to: '2026-05-01' })).toEqual(['custom', '2026-05-01', '2026-05-20']);
    expect(range({ from: '2026-05-01' })).toEqual(['custom', '2026-05-01', '2026-09-25']);
    for (const q of [{ period: 'x' }, { period: '2026-13' }, { from: '2026-02-31' }]) expect(range(q)[0]).toBe('12m');
  });

  it('compare with the equal period before', () => {
    const before = (q: object) => previousPeriod(resolvePeriod(q, stopped), stopped);
    expect(before({ period: '30d' })).toEqual({ from: '2026-07-28', to: '2026-08-26' });
    expect(before({ period: '12m' })).toEqual({ from: '2024-10-01', to: '2025-09-25' });
    expect(before({ period: '2026-07' })).toEqual({ from: '2026-06-01', to: '2026-06-30' });
    // Not finished: the same part of the period before.
    expect(before({ period: '2026' })).toEqual({ from: '2025-01-01', to: '2025-09-25' });
    expect(before({ period: '2026-09' })).toEqual({ from: '2026-08-01', to: '2026-08-25' });
    // Nothing to compare with: before the first records, or after the last ones.
    expect(before({ period: '2024' })).toBeNull();
    expect(before({ period: '2027' })).toBeNull();
  });
});
