import { accountabilityScore, reportStatus, workWeek } from './accountability.service';

// Yard time is America/Chicago: 6 PM on Dec 18, 2026 (CST) is 00:00 UTC on Dec 19.
const at = (iso: string) => new Date(iso);

describe('reportStatus', () => {
  it('is on time before 6 PM yard time on the due day, late after', () => {
    expect(reportStatus(at('2026-12-18T23:59:00Z'), '2026-12-18', at('2026-12-20T00:00:00Z'))).toBe('SUBMITTED');
    expect(reportStatus(at('2026-12-19T00:01:00Z'), '2026-12-18', at('2026-12-20T00:00:00Z'))).toBe('LATE');
    expect(reportStatus(at('2026-12-17T15:00:00Z'), '2026-12-18', at('2026-12-20T00:00:00Z'))).toBe('SUBMITTED');
  });

  it('is missing only once the deadline has passed', () => {
    expect(reportStatus(null, '2026-12-18', at('2026-12-18T23:00:00Z'))).toBe('UPCOMING');
    expect(reportStatus(null, '2026-12-18', at('2026-12-19T00:30:00Z'))).toBe('MISSING');
  });
});

describe('accountabilityScore', () => {
  it('counts late as half and skips reports not due yet', () => {
    expect(accountabilityScore(['SUBMITTED', 'LATE', 'MISSING', 'UPCOMING'])).toBe(50);
    expect(accountabilityScore(['UPCOMING'])).toBeNull();
  });
});

describe('workWeek', () => {
  it('returns Monday to Friday for any day of the week', () => {
    expect(workWeek('2026-12-20')).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']);
    expect(workWeek('2026-12-14')[0]).toBe('2026-12-14');
  });
});
