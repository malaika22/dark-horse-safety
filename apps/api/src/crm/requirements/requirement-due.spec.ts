import { expiringWindowYmd, isDueInExpiringWindow } from './requirements.service';

describe('requirement Expiring window (yard days)', () => {
  // 7 pm CT on Dec 27 is already Dec 28 in UTC: the yard day is still Dec 27.
  const now = new Date('2026-12-28T01:00:00.000Z');

  it('uses the yard day for today and today + 30', () => {
    expect(expiringWindowYmd(now)).toEqual({ from: '2026-12-27', to: '2027-01-26' });
  });

  it('counts a date-only due date by its own day', () => {
    expect(isDueInExpiringWindow(new Date('2026-12-27T00:00:00.000Z'), now)).toBe(true);
    expect(isDueInExpiringWindow(new Date('2026-12-26T00:00:00.000Z'), now)).toBe(false);
    expect(isDueInExpiringWindow(new Date('2027-01-26T00:00:00.000Z'), now)).toBe(true);
    expect(isDueInExpiringWindow(new Date('2027-01-27T00:00:00.000Z'), now)).toBe(false);
    expect(isDueInExpiringWindow(null, now)).toBe(false);
  });
});
