import { cyclesInYear, lockLabel } from './ops-cockpit.service';

describe('ops cockpit cycle header', () => {
  const d = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

  it('counts the cycles of the cycle year (R1), not every stored cycle', () => {
    expect(cyclesInYear(1, d('2027-01-09'))).toBe(26);
    expect(cyclesInYear(19, d('2026-09-19'))).toBe(26);
    expect(cyclesInYear(1, d('2022-01-01'))).toBe(27);
    expect(cyclesInYear(27, d('2022-12-31'))).toBe(27);
  });

  it('says "Not set" when the cycle has no lock time', () => {
    expect(lockLabel(null, new Date())).toBe('Not set');
    expect(
      lockLabel(
        new Date('2027-01-01T00:00:00Z'),
        new Date('2027-01-02T00:00:00Z'),
      ),
    ).toBe('LOCKED');
    expect(
      lockLabel(
        new Date('2027-01-03T05:00:00Z'),
        new Date('2027-01-02T00:00:00Z'),
      ),
    ).toBe('1 DAY 5H');
  });
});
