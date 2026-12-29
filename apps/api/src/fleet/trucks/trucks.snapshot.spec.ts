import type { PrismaService } from '../../prisma/prisma.service';
import type { AssetsService, FleetAssetRow } from '../assets/assets.service';
import { calibrationExpired, equipmentOn, inventoryShort, inventoryStatus, truckStatus } from './trucks.snapshot';
import { TrucksService } from './trucks.service';

const asset = (assetCode: string, parentTruck: string | null, exceptions: string[] = [], location: string | null = null) => ({ assetCode, parentTruck, location, exceptions }) as unknown as FleetAssetRow;

describe('truckStatus', () => {
  const review = { status: 'NEED_REVIEW', inShop: false } as const;

  it('is in the shop only when the truck itself has an open repair', () => {
    expect(truckStatus({ status: 'NEED_REVIEW', inShop: true }, []).label).toBe('IN SHOP');
    expect(truckStatus(review, [{ exceptions: ['OPEN_REPAIR', 'OUT_OF_SERVICE'] }]).label).toBe('NEED REVIEW');
  });

  it('says missing before not confirmed, and never calls not confirmed missing', () => {
    expect(truckStatus(review, [{ exceptions: ['UNCONFIRMED'] }, { exceptions: ['MISSING'] }])).toMatchObject({ label: '1 MISSING', tone: 'error' });
    expect(truckStatus(review, [{ exceptions: ['UNCONFIRMED'] }, { exceptions: ['UNCONFIRMED'] }])).toMatchObject({ label: '2 NOT CONFIRMED', tone: 'warning' });
    expect(truckStatus({ status: 'READY', inShop: false }, [])).toMatchObject({ label: 'READY', tone: 'success' });
  });
});

describe('equipment on a truck', () => {
  const catalog = [asset('DHS-9101', 'DHS-9001'), asset('DHS-9102', 'DHS-9002'), asset('DHS-9103', null, [], 'TEST YARD')];

  it('is every asset kept there, trucks and yards alike', () => {
    expect(equipmentOn(catalog, 'DHS-9001').map((row) => row.assetCode)).toEqual(['DHS-9101']);
    expect(equipmentOn(catalog, 'TEST YARD').map((row) => row.assetCode)).toEqual(['DHS-9103']);
  });

  it('lists the jobs that used it, without those the truck itself was on', async () => {
    const job = { id: 'w1', code: '1001', status: 'COMPLETE', serviceDate: new Date('2026-08-03T00:00:00Z'), customer: null, location: null, assets: [{ assetCode: 'DHS-9101' }] };
    const findMany = jest.fn().mockResolvedValue([job]);
    const count = jest.fn().mockResolvedValue(1);
    const service = new TrucksService({ workOrder: { findMany, count } } as unknown as PrismaService, { catalog: () => Promise.resolve(catalog) } as unknown as AssetsService);
    jest.spyOn(service as unknown as { placeName: () => Promise<string> }, 'placeName').mockResolvedValue('DHS-9001');
    const { data } = await service.equipmentJobs('dhs-9001', {});
    expect(data).toMatchObject({ total: 1, items: [{ code: '1001', date: '2026-08-03T00:00:00.000Z', assets: ['DHS-9101'] }] });
    const where = { archivedAt: null, assets: { some: { assetCode: { in: ['DHS-9101'] } }, none: { assetCode: 'DHS-9001' } } };
    expect(count).toHaveBeenCalledWith({ where });
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
  });
});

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
