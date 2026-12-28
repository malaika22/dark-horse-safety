import { buildGateList, onTimeOff, parseDay } from './dispatch.service';

describe('dispatch helpers', () => {
  it('reads a yard day as the UTC midnight @db.Date columns use', () => {
    expect(parseDay('2026-09-14')?.toISOString()).toBe(
      '2026-09-14T00:00:00.000Z',
    );
    // 8:30 pm Sunday in Texas is Monday in UTC: the yard day wins.
    expect(parseDay('2027-01-04T02:30:00.000Z')?.toISOString()).toBe(
      '2027-01-03T00:00:00.000Z',
    );
    expect(parseDay('')).toBeNull();
    expect(() => parseDay('14/09/2026')).toThrow();
  });

  it('counts single-day and last-day time off', () => {
    const d = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
    expect(
      onTimeOff(
        { startDate: d('2026-09-15'), endDate: d('2026-09-15') },
        '2026-09-15',
      ),
    ).toBe(true);
    expect(
      onTimeOff(
        { startDate: d('2026-09-14'), endDate: d('2026-09-16') },
        '2026-09-16',
      ),
    ).toBe(true);
    expect(
      onTimeOff(
        { startDate: d('2026-09-14'), endDate: d('2026-09-16') },
        '2026-09-17',
      ),
    ).toBe(false);
  });

  const none = {
    formsCompletedAt: null,
    equipmentAssignedAt: null,
    eligibilityVerifiedAt: null,
    crewAssignedAt: null,
  };
  const status = (g: ReturnType<typeof buildGateList>) =>
    Object.fromEntries(g.map((x) => [x.key, x.status]));

  it('uses filed forms and fleet assets on imported jobs, else "Not checked"', () => {
    expect(
      status(
        buildGateList({
          ...none,
          imported: true,
          certBlocked: 0,
          formsFiled: 2,
          assetsLinked: 1,
        }),
      ),
    ).toEqual({
      certifications: 'MET',
      customerRequests: 'NOT_CHECKED',
      assetReadiness: 'MET',
      requiredForms: 'MET',
    });
    expect(
      status(
        buildGateList({
          ...none,
          imported: true,
          certBlocked: 0,
          formsFiled: 0,
          assetsLinked: 0,
        }),
      ),
    ).toEqual({
      certifications: 'MET',
      customerRequests: 'NOT_CHECKED',
      assetReadiness: 'NOT_CHECKED',
      requiredForms: 'NOT_CHECKED',
    });
  });

  it('keeps the platform flags for jobs made in the app', () => {
    expect(
      status(
        buildGateList({
          ...none,
          imported: false,
          certBlocked: 1,
          formsFiled: 0,
          assetsLinked: 0,
        }),
      ),
    ).toEqual({
      certifications: 'BLOCKED',
      customerRequests: 'WARNING',
      assetReadiness: 'WARNING',
      requiredForms: 'BLOCKED',
    });
  });
});
