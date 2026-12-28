import { LookupsService } from './lookups.service';

describe('LookupsService.loadPayCycles', () => {
  it('returns no cycles when none are recorded (nothing made up)', async () => {
    const prisma = { payCycle: { findMany: jest.fn().mockResolvedValue([]) } };
    const service = new LookupsService(prisma as never);
    await expect(service.loadPayCycles()).resolves.toEqual([]);
  });
});
