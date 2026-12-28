import { buildDueLabel, daysUntil } from './fleet.util';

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

  it('labels due today and overdue by yard day', () => {
    const now = new Date();
    const todayUtc = new Date(`${now.toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })}T00:00:00.000Z`);
    expect(buildDueLabel(todayUtc)).toMatch(/^DUE TODAY - /);
    expect(buildDueLabel(new Date(todayUtc.getTime() - 3 * 86_400_000))).toBe('OVERDUE - 3D');
  });
});
