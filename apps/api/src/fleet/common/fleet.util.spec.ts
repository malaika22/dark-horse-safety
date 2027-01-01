import { buildDueLabel, daysUntil, parseDate } from './fleet.util';

describe('parseDate', () => {
  it('refuses a day that does not exist instead of moving it', () => {
    expect(() => parseDate('2027-02-30')).toThrow('Invalid date');
    expect(() => parseDate('soon')).toThrow('Invalid date');
    expect(parseDate('2028-02-29')?.toISOString()).toBe('2028-02-29T00:00:00.000Z');
    expect(parseDate('  ')).toBeNull();
  });
});

describe('daysUntil (yard days)', () => {
  // 2026-12-27 21:00 CST = 2026-12-28 03:00 UTC: still Dec 27 in Texas.
  const evening = new Date('2026-12-28T03:00:00Z');

  it('keeps a date-only due date valid through its Texas day', () => {
    expect(daysUntil(new Date('2026-12-28T00:00:00.000Z'), evening)).toBe(1);
    expect(daysUntil(new Date('2026-12-27T00:00:00.000Z'), evening)).toBe(0);
    expect(daysUntil(new Date('2026-12-26T00:00:00.000Z'), evening)).toBe(-1);
  });

  it('counts timestamps by the yard day they fall on', () => {
    // 2026-12-28 02:00 UTC is Dec 27, 8 PM CST: same yard day as `evening`.
    expect(daysUntil(new Date('2026-12-28T02:00:00Z'), evening)).toBe(0);
    expect(daysUntil(null, evening)).toBeNull();
  });

  it('says due dates in words, by yard day', () => {
    const due = (ymd: string, what?: 'ETA') =>
      buildDueLabel(new Date(`${ymd}T00:00:00.000Z`), what, evening);
    expect(due('2026-12-27')).toBe('Due today');
    expect(due('2027-01-03')).toBe('Due Jan 3, 2027, in 7 days');
    expect(due('2026-12-24')).toBe('Was due Dec 24, 2026, 3 days ago');
    expect(due('2022-07-29')).toMatch(/^Was due Jul 29, 2022, 4 years/);
    expect(due('2026-12-27', 'ETA')).toBe('ETA today');
    expect(due('2027-01-03', 'ETA')).toBe('ETA Jan 3, 2027, in 7 days');
    expect(buildDueLabel(null)).toBeNull();
  });
});
