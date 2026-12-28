import { calibrationExpired, inventoryShort, inventoryStatus } from './trucks.snapshot';

describe('inventoryStatus / inventoryShort', () => {
  it('needs a minimum someone set for LOW or CRITICAL', () => {
    expect(inventoryStatus(0, null)).toBe('OUT');
    expect(inventoryStatus(3, null)).toBe('STOCKED');
    expect(inventoryStatus(4, 10)).toBe('LOW');
    expect(inventoryStatus(3, 12)).toBe('CRITICAL');
    expect(inventoryStatus(12, 12)).toBe('STOCKED');
  });

  it('counts a line short when none is on hand or it is under its minimum', () => {
    expect(inventoryShort({ qty: 0, minimum: null })).toBe(true);
    expect(inventoryShort({ qty: 1 })).toBe(false);
    expect(inventoryShort({ qty: 1, minimum: 2 })).toBe(true);
  });
});

describe('calibrationExpired (yard days)', () => {
  // 2026-12-28 01:30 UTC = Dec 27, 7:30 PM CST.
  const evening = new Date('2026-12-28T01:30:00Z');
  const due = (ymd: string) => ({ status: 'CURRENT', nextDueAt: new Date(`${ymd}T00:00:00.000Z`) });

  it('is still valid on its due day in Texas and expired the day after', () => {
    expect(calibrationExpired(due('2026-12-27'), evening)).toBe(false);
    expect(calibrationExpired(due('2026-12-28'), evening)).toBe(false);
    expect(calibrationExpired(due('2026-12-26'), evening)).toBe(true);
  });

  it('treats no due date as unknown, and out of service as expired', () => {
    expect(calibrationExpired({ status: 'OVERDUE', nextDueAt: null }, evening)).toBe(false);
    expect(calibrationExpired({ status: 'OUT_OF_SERVICE', nextDueAt: null }, evening)).toBe(true);
  });
});
