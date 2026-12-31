import { payCycleReadout } from './settings.service';

describe('pay cycle read-outs', () => {
  it('shows "—" when there is no pay cycle', () => {
    expect(payCycleReadout(null)).toEqual({ currentCycleStart: '—', payCycle: '—' });
  });

  it('reads the cycle dates in UTC', () => {
    const cycle = { code: '2027-01', startDate: new Date('2026-12-27T00:00:00Z'), endDate: new Date('2027-01-09T00:00:00Z') };
    expect(payCycleReadout(cycle)).toEqual({
      currentCycleStart: 'DEC 27, 2026',
      payCycle: 'CYCLE 2027-01 · DEC 27, 2026 – JAN 9, 2027',
    });
  });
});
