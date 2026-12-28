import { MobileContext, dateOnly, hhmm } from './mobile-context.service';

describe('mobile clock times in yard time', () => {
  it('stores a 7:30 PM CT clock-in as 19:30 on that CT day, not the next UTC day', () => {
    const at = new Date('2026-12-28T01:30:00Z'); // Dec 27, 7:30 PM CST
    expect(hhmm(at)).toBe('19:30');
    expect(dateOnly(at).toISOString()).toBe('2026-12-27T00:00:00.000Z');
  });
  it('handles daylight time and midnight', () => {
    expect(hhmm(new Date('2026-07-01T05:05:00Z'))).toBe('00:05');
    expect(dateOnly(new Date('2026-07-01T05:05:00Z')).toISOString()).toBe('2026-07-01T00:00:00.000Z');
  });
  it('keeps a date-only value on its day', () => {
    expect(dateOnly(new Date('2026-12-27')).toISOString()).toBe('2026-12-27T00:00:00.000Z');
  });
});

describe('cycleLabelFor', () => {
  it('adds the missing cycles when none holds the clock-in day, then labels it', async () => {
    const cycle26 = { code: '2026-26', cycleNumber: 26 };
    const findFirst = jest
      .fn()
      .mockResolvedValueOnce(null) // no cycle for the day yet
      .mockResolvedValueOnce({ code: '2026-25', endDate: new Date('2026-12-12T00:00:00Z') }) // ensureCycles: last cycle
      .mockResolvedValueOnce(cycle26);
    const prisma = { payCycle: { findFirst, createMany: jest.fn().mockResolvedValue({ count: 1 }), updateMany: jest.fn() } };
    const ctx = new MobileContext(prisma as never, {} as never, {} as never);
    await expect(ctx.cycleLabelFor(new Date('2026-12-22T08:07:00Z'))).resolves.toBe('2026-26');
    expect(prisma.payCycle.createMany).toHaveBeenCalled();
  });
});
