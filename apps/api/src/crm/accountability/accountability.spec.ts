import { accountabilityScore, attentionFor, dueAt, reportStatus, workWeek } from './accountability.service';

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

describe('attention', () => {
  const base = { repId: 'r', rep: 'K. LEE', kind: 'EOD' as const, label: 'DEC 18' };
  it('puts the due time at 6 PM yard time in winter and summer', () => {
    expect(new Date(dueAt('2026-12-18')).toISOString()).toBe('2026-12-19T00:00:00.000Z');
    expect(new Date(dueAt('2026-06-12')).toISOString()).toBe('2026-06-12T23:00:00.000Z');
  });
  it('says how late a missing report is', () => {
    expect(attentionFor(base, 'MISSING', '2026-12-18', null, at('2026-12-19T04:10:00Z'))?.detail).toBe('DUE 6:00 PM · 4 HRS LATE');
    expect(attentionFor(base, 'MISSING', '2026-12-14', null, at('2026-12-19T04:00:00Z'))?.detail).toBe('DUE 6:00 PM · 4 DAYS LATE');
  });
  it('shows when a late report came in, and skips on-time or upcoming ones', () => {
    expect(attentionFor(base, 'LATE', '2026-12-18', at('2026-12-19T05:42:00Z'), at('2026-12-20T00:00:00Z'))?.detail).toBe('SUBMITTED FRI 11:42PM');
    expect(attentionFor(base, 'SUBMITTED', '2026-12-18', at('2026-12-18T20:00:00Z'), at('2026-12-20T00:00:00Z'))).toBeNull();
    expect(attentionFor(base, 'UPCOMING', '2026-12-18', null, at('2026-12-18T20:00:00Z'))).toBeNull();
  });
});
