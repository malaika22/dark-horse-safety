import { MobileProfileService } from './mobile-profile.service';

const shift = (over = {}) => ({ id: 's1', date: new Date('2026-11-08T00:00:00.000Z'), zone: 'NORTH', status: 'CONFIRMED', employeeId: 'e1', backupId: null, notes: null, startTime: null, endTime: null, responseMinutes: null, dispatchAssignment: null, ...over });
const rules = { shiftStart: '20:00', shiftEnd: '08:00', responseMinutes: 15, zoneAreas: { NORTH: { lat: 32, lng: -102, radiusFt: 5280 } } };

function setup(row: object, saved: object | null, sent: object[] = []) {
  const prisma = {
    onCallAssignment: { findFirst: () => Promise.resolve(row) },
    onCallRules: { findUnique: () => Promise.resolve(saved) },
    supervisorMessage: { findMany: () => Promise.resolve(sent), create: () => Promise.resolve({ createdAt: new Date() }) },
  };
  const ctx = {
    actor: () => Promise.resolve({ employee: { id: 'e1', supervisorId: null } }),
    mustFind: (p: unknown) => p,
    idempotent: (_u: string, _k: unknown, fn: () => unknown) => fn(),
  };
  const service = Object.create(MobileProfileService.prototype) as MobileProfileService;
  Object.assign(service, { ctx, prisma });
  return service;
}

describe('mobile on-call shift', () => {
  it('uses the default window, ending the next day, and the zone area', async () => {
    const { data } = await setup(shift(), rules).onCallShift('u', 's1');
    expect(data).toMatchObject({ startTime: '20:00', endTime: '08:00', responseMinutes: 15, area: { lat: 32, lng: -102, radiusFeet: 5280, radiusMeters: 1609 } });
    expect([data.startsAt?.toISOString(), data.endsAt?.toISOString()]).toEqual(['2026-11-09T02:00:00.000Z', '2026-11-09T14:00:00.000Z']);
  });

  it("puts the shift's own values first and links its job", async () => {
    const row = shift({ startTime: '08:30', endTime: '20:00', responseMinutes: 30, dispatchAssignment: { id: 'a1', employeeId: 'e1', workOrder: { code: 'WO-1' } } });
    expect((await setup(row, rules).onCallShift('u', 's1')).data).toMatchObject({ startTime: '08:30', endTime: '20:00', responseMinutes: 30, workOrderCode: 'WO-1', assignmentId: 'a1' });
  });

  it('is null, not a guess, until the office sets it', async () => {
    expect((await setup(shift(), null).onCallShift('u', 's1')).data).toMatchObject({ startTime: null, startsAt: null, endsAt: null, responseMinutes: null, area: null, workOrderCode: null });
  });

  it("names another person's job without a link this phone could not open", async () => {
    const row = shift({ dispatchAssignment: { id: 'a1', employeeId: 'e2', workOrder: { code: 'WO-1' } } });
    expect((await setup(row, rules).onCallShift('u', 's1')).data).toMatchObject({ workOrderCode: 'WO-1', assignmentId: null });
  });

  it.each([
    ['not yet', null, null, null],
    ['inside', 'On-call check-in at 32,-102 (inside the area)', '2026-11-08T14:00:00.000Z', true],
    ['outside', 'On-call check-in at 33,-102 (outside the area)', '2026-11-08T14:00:00.000Z', false],
    ['area unknown', 'On-call check-in at 32,-102', '2026-11-08T14:00:00.000Z', null],
  ])('remembers the check-in: %s', async (_n, body, at, withinArea) => {
    const sent = body ? [{ subject: 's1', body, createdAt: at }] : [];
    expect((await setup(shift(), rules, sent).onCallShift('u', 's1')).data).toMatchObject({ checkedInAt: at, withinArea });
  });

  it.each([
    ['inside', { lat: 32.001, lng: -102 }, rules, true],
    ['outside', { lat: 33, lng: -102 }, rules, false],
    ['no position', {}, rules, null],
    ['no area', { lat: 32, lng: -102 }, null, null],
  ])('checks in %s', async (_n, at, saved, expected) => {
    expect((await setup(shift(), saved).onCallCheckIn('u', 's1', at)).data.withinArea).toBe(expected);
  });
});
