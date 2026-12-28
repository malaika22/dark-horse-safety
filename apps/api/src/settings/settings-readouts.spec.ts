import { payCycleReadout, sampleArchivedWhere } from './settings.service';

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

describe('sample archived GoCanvas cleanup', () => {
  const matches = (row: { name: string; version: string; subs: number }) =>
    (sampleArchivedWhere().OR as Array<{ name: string; version: string; subs: number }>).some(
      (where) => where.name === row.name && where.version === row.version && where.subs === row.subs,
    );

  it('matches exactly the 9 seeded samples', () => {
    expect(sampleArchivedWhere().OR).toHaveLength(9);
    expect(matches({ name: 'WORK ORDER (LEGACY)', version: 'GC V7', subs: 186 })).toBe(true);
    expect(matches({ name: 'TRAINING ROSTER', version: 'GC V3', subs: 64 })).toBe(true);
  });

  it('never matches a real import or an edited sample', () => {
    expect(matches({ name: 'TRAINING ROSTER', version: 'GOCANVAS', subs: 64 })).toBe(false);
    expect(matches({ name: 'TRUCK INVENTORY', version: 'GOCANVAS', subs: 3797 })).toBe(false);
    expect(matches({ name: 'TRUCK INSPECTION', version: 'GC V5', subs: 221 })).toBe(false);
  });
});
