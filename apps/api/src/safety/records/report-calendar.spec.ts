import { nextRunDay, reportDays } from './report-calendar';

describe('when scheduled reports go out', () => {
  const cycles = [{ start: '2026-12-20', end: '2027-01-02' }, { start: '2027-01-03', end: '2027-01-16' }];
  it.each([
    ['DAILY', '2026-12-31', '2027-01-01', '2026-12-31', '2026-12-31'],
    ['WEEKLY', '2027-01-04', '2027-01-11', '2027-01-04', '2027-01-10'],
    ['MONTHLY', '2026-12-15', '2027-01-01', '2026-12-01', '2026-12-31'],
    ['QUARTERLY', '2027-01-01', '2027-04-01', '2027-01-01', '2027-03-31'],
    ['ANNUAL', '2026-06-01', '2027-01-01', '2026-01-01', '2026-12-31'],
    ['PER PAY CYCLE', '2026-12-31', '2027-01-03', '2026-12-20', '2027-01-02'],
  ])('%s after %s: on %s, for %s to %s', (cadence, after, day, from, to) => {
    expect(nextRunDay(cadence, after, cycles)).toBe(day);
    expect(reportDays(cadence, day, cycles)).toEqual({ from, to });
  });
  it('keeps to the same every other Monday', () => {
    const first = nextRunDay('BI-WEEKLY', '2027-01-01')!;
    expect(new Date(`${first}T12:00:00Z`).getUTCDay()).toBe(1);
    expect(nextRunDay('BI-WEEKLY', first)).toBe(new Date(Date.parse(first) + 14 * 864e5).toISOString().slice(0, 10));
  });
  it('has no date for a report on demand', () => expect(nextRunDay('ON DEMAND', '2027-01-01')).toBeNull());
});
