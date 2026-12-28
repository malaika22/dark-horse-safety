import { DEMO_FLAG_WHERE, formatAge, GpsFlagsService, pastFenceLabel } from './gps-flags.service';
import { ageLabel, hideDollarDelta } from '../time-edit-requests/time-edit-requests.service';

describe('GPS flag labels', () => {
  const now = Date.parse('2026-12-27T12:00:00Z');
  it('rounds age down, like the Oldest Flag KPI', () => {
    expect(formatAge(new Date(now - 36 * 3_600_000), now)).toBe('1D AGO');
    expect(formatAge(new Date(now - 5.9 * 3_600_000), now)).toBe('5H AGO');
  });
  it('measures from the fence edge', () => {
    expect(pastFenceLabel(0.15, 500)).toBe('292 FT');
    expect(pastFenceLabel(0.2, 500)).toBe('0.1 MI');
    expect(pastFenceLabel(2.4, 500)).toBe('2.3 MI');
    expect(pastFenceLabel(0.05, 500)).toBe('0 FT');
  });
});

describe('time edit requests', () => {
  it('labels time since the request', () => {
    const now = Date.parse('2026-12-27T12:00:00Z');
    expect(ageLabel(new Date(now - 20 * 60_000), now)).toBe('JUST NOW');
    expect(ageLabel(new Date(now - 3 * 3_600_000), now)).toBe('3H AGO');
    expect(ageLabel(new Date(now - 50 * 3_600_000), now)).toBe('2D AGO');
  });
  it('drops the dollar delta for non-admins, in lists and single rows', () => {
    expect(hideDollarDelta({ data: { items: [{ id: 'r', dollarDelta: 12.5, dollarDeltaLabel: '+$12.50' }], total: 1 } })).toEqual({
      data: { items: [{ id: 'r', dollarDelta: null, dollarDeltaLabel: null }], total: 1 },
    });
    expect(hideDollarDelta({ data: { id: 'r', dollarDelta: 1 } })).toEqual({ data: { id: 'r', dollarDelta: null } });
  });
});

describe('GPS flag sample cleanup', () => {
  it('deletes only the old sample rows: no clock-in entry and one of their exact explanations', async () => {
    const deleteMany = jest.fn().mockResolvedValue({ count: 0 });
    await new GpsFlagsService({ hrGpsFlag: { deleteMany } } as never).onModuleInit();
    expect(deleteMany).toHaveBeenCalledWith({ where: DEMO_FLAG_WHERE });
    expect(DEMO_FLAG_WHERE).toMatchObject({ timeEntryId: null, geofenceFt: 500 });
    expect((DEMO_FLAG_WHERE.explanation as { in: string[] }).in).toContain('Traffic delay on Hwy 191; arrived 22 min late.');
  });
});
