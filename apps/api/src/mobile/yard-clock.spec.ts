import { dateOnly, hhmm } from './mobile-context.service';

describe('mobile clock times in yard time', () => {
  it('stores a 7:30 PM CT clock-in as 19:30 on that CT day, not the next UTC day', () => {
    const at = new Date('2026-12-28T01:30:00Z'); // Dec 27, 7:30 PM CST
    expect(hhmm(at)).toBe('19:30');
    expect(dateOnly(at).toISOString()).toBe('2026-12-27T00:00:00.000Z');
  });
  it('handles daylight time and midnight', () => {
    expect(hhmm(new Date('2026-07-01T05:05:00Z'))).toBe('00:05');
    expect(dateOnly(new Date('2026-07-01T05:05:00Z')).toISOString()).toBe('2026-07-01T00:00:00.000Z');
  });
  it('keeps a date-only value on its day', () => {
    expect(dateOnly(new Date('2026-12-27')).toISOString()).toBe('2026-12-27T00:00:00.000Z');
  });
});
