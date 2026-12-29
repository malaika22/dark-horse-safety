import type { PrismaService } from '../../prisma/prisma.service';
import type { AssetsService, FleetAssetRow } from '../assets/assets.service';
import { calibrationExpired, currentTrucks, equipmentOn, inventoryShort, inventoryStatus, isOldTruck, truckProblems, truckStatus, withoutForm } from './trucks.snapshot';
import { lastOilChange, TrucksService } from './trucks.service';
import { truckJobWhere } from '../../crm/work-orders/job-trucks';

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
  });

  it('is ready only with equipment on it; an empty truck says so', () => {
    expect(truckStatus({ status: 'READY', inShop: false }, [{ exceptions: [] }])).toMatchObject({ label: 'READY', tone: 'success' });
    expect(truckStatus({ status: 'READY', inShop: false }, [])).toEqual({ key: 'NO_EQUIPMENT', label: 'NO EQUIPMENT LISTED', tone: 'neutral' });
    expect(truckStatus(review, []).key).toBe('NEED_REVIEW');
  });

  it('is not ready while anything on it has a problem', () => {
    expect(truckStatus({ status: 'READY', inShop: false }, [{ exceptions: [] }, { exceptions: ['OUT_OF_SERVICE'] }]).key).toBe('NEED_REVIEW');
  });

  it('counts each problem once: a failed form that put the item out of service is one', () => {
    expect(truckProblems([{ exceptions: ['OUT_OF_SERVICE', 'FAILED_INSPECTION'] }, { exceptions: ['FAILED_INSPECTION', 'UNCONFIRMED'] }, { exceptions: [] }])).toEqual({ OUT_OF_SERVICE: 1, FAILED_INSPECTION: 1, UNCONFIRMED: 1 });
  });
});

describe('which trucks count', () => {
  const vehicles = new Map([['DHS-9001', {}]]);

  it('are those on the vehicle list and those somebody drives', () => {
    expect(isOldTruck(vehicles, 'DHS-9001', 0)).toBe(false);
    expect(isOldTruck(vehicles, 'DHS-9002', 1)).toBe(false);
    expect(isOldTruck(vehicles, 'DHS-9003', 0)).toBe(true);
    expect(isOldTruck(new Map(), 'DHS-9003', 0)).toBe(false);
  });

  it('leaves out old numbers and locations', () => {
    const cards = [{ kind: 'TRUCK', old: false }, { kind: 'TRUCK', old: true }, { kind: 'LOCATION', old: false }];
    expect(currentTrucks(cards)).toEqual([cards[0]]);
  });

  it('miss a truck form only in months they were in use', () => {
    const forms = [{ truck: 'DHS-9001', month: '2026-08', day: '2026-08-04', id: 'f1' }];
    expect(withoutForm(forms, '2026-08', null)).toBe(false);
    expect(withoutForm(forms, '2026-09', '2026-09-30')).toBe(true);
    expect(withoutForm(forms, '2026-07', '2026-08-01')).toBe(false);
  });
});

describe('last oil change', () => {
  const form = (submission_date: string, last_oil_change_date: string) => ({ submission_date, last_oil_change_date });

  it('is the day on the latest form, the day of the form included', () => {
    expect(lastOilChange([form('2026-01-01', '2026-01-01'), form('2025-12-01', '2025-11-21')])).toEqual({ lastOilChange: '2026-01-01', lastOilChangeFrom: null, lastOilChangeTyped: null });
  });

  it('goes back to the form before when the latest gives a day after itself, and passes that day on', () => {
    expect(lastOilChange([form('2026-01-01', '2026-11-21'), form('2025-12-01', '2025-11-21')])).toEqual({ lastOilChange: '2025-11-21', lastOilChangeFrom: '2025-12-01', lastOilChangeTyped: '2026-11-21' });
    expect(lastOilChange([form('2026-01-01', '2026-11-21')])).toEqual({ lastOilChange: null, lastOilChangeFrom: null, lastOilChangeTyped: '2026-11-21' });
    expect(lastOilChange([])).toEqual({ lastOilChange: null, lastOilChangeFrom: null, lastOilChangeTyped: null });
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
    const service = new TrucksService({ workOrder: { findMany, count }, $queryRaw: () => Promise.resolve([]) } as unknown as PrismaService, { catalog: () => Promise.resolve(catalog) } as unknown as AssetsService);
    jest.spyOn(service as unknown as { placeName: () => Promise<string> }, 'placeName').mockResolvedValue('DHS-9001');
    const { data } = await service.equipmentJobs('dhs-9001', {});
    expect(data).toMatchObject({ total: 1, items: [{ code: '1001', date: '2026-08-03T00:00:00.000Z', assets: ['DHS-9101'] }] });
    const where = { archivedAt: null, assets: { some: { assetCode: { in: ['DHS-9101'] } } }, NOT: truckJobWhere('DHS-9001') };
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
